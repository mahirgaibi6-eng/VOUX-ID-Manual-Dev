import { useEffect, useRef, useState, type FormEvent } from 'react';
import { authApi, registerPasswordConfirmation } from '../lib/auth';
import { Button } from './UI';

export function ReauthenticationDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<{ result: Promise<boolean>; resolve: (value: boolean) => void } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const unregister = registerPasswordConfirmation(() => {
      if (pending.current) return pending.current.result;
      let resolve!: (value: boolean) => void;
      const result = new Promise<boolean>((finish) => { resolve = finish; });
      pending.current = { result, resolve };
      setError('');
      dialog.current?.showModal();
      return result;
    });
    return () => {
      unregister();
      pending.current?.resolve(false);
      pending.current = null;
    };
  }, []);

  function finish(success: boolean) {
    pending.current?.resolve(success);
    pending.current = null;
    dialog.current?.querySelector('form')?.reset();
    dialog.current?.close();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !pending.current) return;
    const password = String(new FormData(event.currentTarget).get('password') ?? '');
    setBusy(true);
    setError('');
    try {
      await authApi.reauthenticate(password);
      finish(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not verify your password.');
    } finally {
      setBusy(false);
    }
  }

  return <dialog className="reauthentication-dialog" aria-labelledby="reauth-title" ref={dialog} onCancel={(event) => {
    event.preventDefault();
    if (!busy) finish(false);
  }}>
    <h2 id="reauth-title">Confirm your password</h2>
    <form className="auth-form" onSubmit={submit}>
      <label className="field-label">Current password
        <input type="password" name="password" autoComplete="current-password" maxLength={256} required autoFocus />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="settings-account-actions">
        <Button type="submit" disabled={busy}>{busy ? 'Verifying…' : 'Verify password'}</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => finish(false)}>Cancel</Button>
      </div>
    </form>
  </dialog>;
}
