import { socialProviders } from '../../../shared/social-providers';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, Panel } from '../components/UI';
import { authApi } from '../lib/auth';

export function ExternalIdentityPanel() {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof authApi.externalIdentities>> | null>(null);
  const [enroll, setEnroll] = useState(false);
  const [challenge, setChallenge] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    authApi.externalIdentities().then((data) => { if (active) setStatus(data); })
      .catch(() => { if (active) setError('Could not load external sign-in methods.'); });
    return () => { active = false; };
  }, []);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update this sign-in method.');
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget);
    void run(async () => {
      if (!challenge) {
        const result = await authApi.phoneStart(String(input.get('phone') ?? ''), true);
        setChallenge(result.challenge);
        setMessage(result.message);
      } else {
        await authApi.phoneConfirm(challenge, String(input.get('code') ?? ''), true);
        setStatus(await authApi.externalIdentities());
        setEnroll(false);
        setChallenge('');
        setMessage('Phone number verified and linked.');
      }
    });
  }

  return <Panel title="Linked sign-in methods" subtitle="Linked sign-in methods are available when two-step verification is off.">
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {status && <>
      {status.phone && <p>Verified phone {status.phone}</p>}
      {socialProviders.map(({ id, name }) => status[id] && <p key={id}>{name} linked</p>)}
      {enroll ? <form key={Boolean(challenge).toString()} className="auth-form password-change-form" onSubmit={submit}>
        {challenge ? <label className="field-label">SMS code
          <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{4,10}" maxLength={10} required />
        </label> : <label className="field-label">International phone number
          <input name="phone" type="tel" autoComplete="tel" maxLength={20} placeholder="+country code and number" required />
        </label>}
        <div className="settings-account-actions">
          <Button type="submit" disabled={busy}>{challenge ? 'Confirm phone number' : 'Send SMS code'}</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => { setEnroll(false); setChallenge(''); }}>Cancel</Button>
        </div>
      </form> : <div className="settings-account-actions">
        {status.phoneAvailable && <Button disabled={busy} variant="secondary" onClick={() => setEnroll(true)}>{status.phone ? 'Change phone' : 'Link phone'}</Button>}
        {status.phone && <Button disabled={busy} variant="secondary" onClick={() => void run(async () => {
          await authApi.phoneRemove(); setStatus(await authApi.externalIdentities());
        })}>Remove phone</Button>}
        {socialProviders.map(({ id, name }) => status[id] ?
          <Button key={id} disabled={busy} variant="secondary" onClick={() => void run(async () => {
            await authApi.socialRemove(id);
            setStatus(await authApi.externalIdentities());
          })}>Unlink {name}</Button>
          : status[`${id}Available`] && <Button key={id} disabled={busy} variant="secondary" onClick={() => void run(async () => {
            window.location.assign((await authApi.socialStart(id, true)).url);
          })}>Link {name}</Button>)}
        {!status.phoneAvailable && !socialProviders.some(({ id }) => status[`${id}Available`]) &&
          <p>Linked sign-in providers are unavailable on this server.</p>}
      </div>}
    </>}
  </Panel>;
}
