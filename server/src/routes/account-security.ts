import type { RuntimeDatabase } from '../database/runtime-database.ts';

const DAY_MS = 24 * 60 * 60_000;

export function readAccountSecurity(database: RuntimeDatabase, userId: string, emailHash: string) {
  const now = new Date();
  const nowIso = now.toISOString();
  const yesterday = new Date(now.getTime() - DAY_MS).toISOString();
  const firstDay = new Date(now.getTime() - 29 * DAY_MS).toISOString().slice(0, 10);
  const today = nowIso.slice(0, 10);
  const account = database.prepare('SELECT password_hash, single_device, created_at FROM users WHERE id = ?')
    .get(userId) as { password_hash: string | null; single_device: number; created_at: string };
  const attempts = database.prepare(`SELECT id, attempted_at AS attemptedAt, succeeded, user_agent AS userAgent, source_network AS sourceNetwork, country_code AS countryCode, country_city AS city, network_type AS networkType
    FROM authentication_attempts WHERE attempted_at >= ? AND (account_id = ? OR (account_id IS NULL AND email_hash = ? AND attempted_at >= ?))
    ORDER BY attempted_at DESC, id DESC LIMIT 20`).all(new Date(now.getTime() - 30 * DAY_MS).toISOString(), userId, emailHash, account.created_at);
  const controls = [
    { label: 'Argon2id password storage', enabled: account.password_hash?.startsWith('$argon2id$') ?? false },
    { label: 'Session inactivity timeout', enabled: true },
    { label: 'Single-device mode', enabled: account.single_device === 1 },
    { label: 'No failed sign-ins in 24 hours', enabled: !database.prepare(`SELECT 1 FROM authentication_attempts
      WHERE attempted_at >= ? AND (account_id = ? OR (account_id IS NULL AND email_hash = ? AND attempted_at >= ?)) AND succeeded = 0 LIMIT 1`).get(yesterday, userId, emailHash, account.created_at) },
    { label: 'No active guest note editor links', enabled: !database.prepare(`SELECT 1 FROM guest_links
      WHERE owner_id = ? AND access_mode = 'workspace_editor' AND app_slug IS NULL
      AND revoked_at IS NULL AND expires_at > ? LIMIT 1`).get(userId, nowIso) },
  ];
  const score = controls.filter(({ enabled }) => enabled).length * 20;
  database.prepare(`INSERT INTO security_score_history (user_id, day, score) VALUES (?, ?, ?)
    ON CONFLICT (user_id, day) DO UPDATE SET score = excluded.score WHERE score <> excluded.score`)
    .run(userId, today, score);
  database.prepare('DELETE FROM security_score_history WHERE user_id = ? AND day < ?').run(userId, firstDay);
  const history = database.prepare('SELECT day, score FROM security_score_history WHERE user_id = ? AND day >= ? ORDER BY day')
    .all(userId, firstDay);

  return { score, controls, history, attempts: attempts.map((attempt) => ({ ...attempt, succeeded: Boolean(attempt.succeeded) })) };
}
