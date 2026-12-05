import { useEffect, useState, type FormEvent } from 'react';
import { Button, Panel } from '../components/UI';
import { authApi } from '../lib/auth';

type Method = 'email' | 'totp' | 'disable';

export function TwoStepPanel() {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof authApi.mfa>> | null>(null);
  const [pending, setPending] = useState<(Awaited<ReturnType<typeof authApi.startMfa>> & { action: Method }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    authApi.mfa().then((data) => { if (active) setStatus(data); })
      .catch(() => { if (active) setError('Could not load two-step verification settings.'); });
    return () => { active = false; };
  }, []);

  async function start(action: Method) {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const challenge = await authApi.startMfa(action);
      setPending({ ...challenge, action });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not start verification.');
    } finally {
      setBusy(false);
    }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending || busy) return;
    const code = String(new FormData(event.currentTarget).get('code') ?? '');
    setBusy(true);
    setError('');
    try {
      await authApi.confirmMfa(pending.action, pending.challenge, code);
      const disabled = pending.action === 'disable';
      setStatus((value) => value && { ...value, method: disabled ? null : pending.method });
      setPending(null);
      setMessage(disabled ? 'Two-step verification disabled.' : 'Two-step verification enabled.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not verify the code.');
    } finally {
      setBusy(false);
    }
  }

  return <Panel title="Two-step verification">
    {status && <p>{status.method ? `Enabled · ${status.method === 'email' ? 'Email codes' : 'Authenticator app'}` : 'Disabled'}</p>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {pending ? <form className="auth-form password-change-form" onSubmit={confirm}>
      {pending.setupKey && <p>Add this setup key to your authenticator using time-based mode. <code>{pending.setupKey}</code></p>}
      <label className="field-label">{pending.method === 'email' ? 'Code sent to your email' : 'Code from your authenticator'}
        <input name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
      </label>
      <div className="settings-account-actions">
        <Button type="submit" disabled={busy}>Verify code</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => { setPending(null); setError(''); }}>Cancel</Button>
      </div>
    </form> : status && <div className="settings-account-actions">
      {status.method ? <Button variant="secondary" disabled={busy} onClick={() => void start('disable')}>Disable verification</Button> : <>
        {status.emailAvailable && <Button disabled={busy} variant="secondary" onClick={() => void start('email')}>Set up email codes</Button>}
        {status.totpAvailable && <Button disabled={busy} variant="secondary" onClick={() => void start('totp')}>Set up authenticator</Button>}
        {!status.emailAvailable && !status.totpAvailable && <p>Configure transactional email or an authenticator encryption key to enable a method.</p>}
      </>}
    </div>}
  </Panel>;
}

export function ChangeEmailPanel() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const email = String(new FormData(event.currentTarget).get('email') ?? '');
    setBusy(true);
    setError('');
    setMessage('');
    try {
      setMessage((await authApi.requestEmailChange(email)).message);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not request an email change.');
    } finally {
      setBusy(false);
    }
  }

  return <Panel title="Change sign-in email" subtitle="Confirm the link sent to the new address. Existing sessions end after confirmation.">
    <form className="auth-form password-change-form" onSubmit={submit}>
      <label className="field-label">New email address
        <input name="email" type="email" autoComplete="email" maxLength={254} required />
      </label>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      <Button type="submit" disabled={busy}>Send verification link</Button>
    </form>
  </Panel>;
}
