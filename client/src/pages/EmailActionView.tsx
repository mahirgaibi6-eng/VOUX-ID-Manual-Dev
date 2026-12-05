import { useEffect, useState } from 'react';
import { Button } from '../components/UI';
import { authApi } from '../lib/auth';

export function EmailActionView({ changeEmail }: { changeEmail: boolean }) {
  const [token, setToken] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token'));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  async function confirm() {
    if (!token || busy) return;
    setBusy(true);
    setError('');
    try {
      if (changeEmail) {
        setMessage((await authApi.verifyEmailChange(token)).message);
        setToken(null);
      } else {
        await authApi.redeemMagicLink(token);
        window.location.assign('/');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not verify this link.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="guest-share-page">
    <meta name="referrer" content="no-referrer" />
    <section className="guest-share-card">
      <span className="brand-mark">V</span>
      <h1>{changeEmail ? 'Verify your new email' : 'Sign in to VOUX ID'}</h1>
      {token && <Button disabled={busy} onClick={() => void confirm()}>
        {busy ? 'Verifying…' : changeEmail ? 'Confirm email change' : 'Continue sign-in'}
      </Button>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {!token && !message && <p role="alert">Open the complete link from your email.</p>}
      <a className="text-link" href="/">Back to VOUX ID</a>
    </section>
  </main>;
}
