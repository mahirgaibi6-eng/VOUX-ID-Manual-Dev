import type { RuntimeDatabase } from '../database/runtime-database.ts';
import { auditEvent } from '../routes/account-audit.ts';

export function transactionalEmail() {
  const key = process.env.RESEND_API_KEY?.trim();
  const sender = process.env.TRANSACTIONAL_EMAIL_FROM?.trim() || process.env.PASSWORD_RESET_FROM?.trim();
  if (!key || !sender) return null;

  return async (to: string, subject: string, text: string): Promise<void> => {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: sender, to: [to], subject, text }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error('Transactional email rejected by provider.');
  };
}

export function emailLinkOrigin(): URL | null {
  const configured = process.env.TRANSACTIONAL_EMAIL_ORIGIN?.trim() || process.env.PASSWORD_RESET_ORIGIN?.trim();
  const origin = configured && URL.parse(configured);
  if (!origin || origin.origin !== configured) return null;
  const loopback = process.env.NODE_ENV !== 'production' && origin.protocol === 'http:'
    && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  return origin.protocol === 'https:' || loopback ? origin : null;
}

export function actionLink(origin: URL, path: string, token: string): string {
  const link = new URL(path, origin);
  link.hash = new URLSearchParams({ token }).toString();
  return link.href;
}

const notificationCopy = {
  login: ['New VOUX ID sign-in', 'Someone signed in to your VOUX ID account. Review Security Center if this was unexpected.'],
  guest: ['Your VOUX ID guest link was opened', 'A guest opened one of your VOUX ID links. Review Guest Access to manage or revoke links.'],
  lockout: ['VOUX ID sign-in has been temporarily blocked', 'Repeated failed attempts triggered a temporary sign-in lockout. Review Security Center when you can sign in.'],
} as const;

export function accountNotifications(database: RuntimeDatabase) {
  const send = transactionalEmail();
  return (userId: string, kind: keyof typeof notificationCopy): void => {
    if (!send) return;
    const user = database.prepare("SELECT voux_open(normalized_email, email_envelope, 'email:' || id) AS email FROM users WHERE id = ? AND email_verified = 1")
      .get(userId) as { email: string } | undefined;
    if (!user) return;
    const windowMs = (kind === 'lockout' ? 15 : 5) * 60_000;
    const slot = Math.floor(Date.now() / windowMs) * windowMs;
    const queued = database.prepare(`INSERT OR IGNORE INTO mail_notifications (user_id, kind, slot) VALUES (?, ?, ?)`)
      .run(userId, kind, slot);
    if (!queued.changes) return;
    database.prepare('DELETE FROM mail_notifications WHERE slot < ?').run(Date.now() - 24 * 60 * 60_000);
    const [subject, text] = notificationCopy[kind];
    void send(user.email, subject, text).then(
      () => auditEvent(database, userId, `mail_${kind}_accepted`),
      () => auditEvent(database, userId, `mail_${kind}_failed`),
    ).catch(() => console.error('Could not record security notification outcome.'));
  };
}
