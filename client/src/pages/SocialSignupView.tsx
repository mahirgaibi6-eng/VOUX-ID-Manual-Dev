import { useState, type FormEvent } from 'react';
import type { SocialProvider } from '../../../shared/social-providers';
import { authApi } from '../lib/auth';
import { Button } from '../components/UI';

export function SocialSignupView({ provider, name }: { provider: SocialProvider; name: string }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim();
    setBusy(true);
    setError('');
    try {
      if (sent) {
        await authApi.socialSignupConfirm(provider, email, code);
        window.location.assign('/');
      } else {
        await authApi.socialSignupRequest(provider, email);
        setSent(true);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not verify your email.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="guest-share-page"><section className="guest-share-card">
    <h1>Verify your VOUX ID email</h1>
    <p>{sent ? 'Enter the verification code sent to ' + email + '.' : 'Confirm your email to finish signing up with ' + name + '.'}</p>
    {error && <p role="alert">{error}</p>}
    <form className="auth-form" onSubmit={(event) => void submit(event)}>
      {sent ? <label className="field-label">Verification code
        <input key="code" name="code" autoComplete="one-time-code" autoCapitalize="off" spellCheck={false} maxLength={22} required />
      </label> : <label className="field-label">Email address
        <input key="email" name="email" type="email" autoComplete="email" maxLength={254}
          value={email} onChange={(event) => setEmail(event.currentTarget.value)} required />
      </label>}
      <Button type="submit" disabled={busy}>{sent ? 'Verify email' : 'Send verification code'}</Button>
    </form>
    <a className="text-link" href="/?sign-in=1">Back to sign in</a>
  </section></main>;
}
