import { recoveryQuestions } from '../../../shared/recovery-questions';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, Panel } from '../components/UI';
import { authApi, type LoginHours } from '../lib/auth';

const formatHour = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

export function LoginHoursPanel() {
  const [hours, setHours] = useState<LoginHours | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [start, setStart] = useState(8);
  const [end, setEnd] = useState(18);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    authApi.loginHours().then((saved) => {
      if (!active) return;
      setHours(saved);
      setEnabled(saved.startHour !== null);
      setStart(saved.startHour ?? 8);
      setEnd(saved.endHour ?? 18);
    }).catch(() => { if (active) setError('Could not load login hours.'); });
    return () => { active = false; };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hours || busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const next = enabled ? { startHour: start, endHour: end } : { startHour: null, endHour: null };
      await authApi.setLoginHours(next);
      setHours(next);
      setMessage('Login hours saved.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save login hours.');
    } finally {
      setBusy(false);
    }
  }

  return <Panel title="Login hours" subtitle="Limit new sign-ins to a daily UTC range. Existing sessions stay signed in.">
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {hours && <form className="auth-form password-change-form" onSubmit={save}>
      <label className="guest-onetime"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> Restrict sign-in hours</label>
      {enabled && <div className="login-hours-fields">
        <label className="field-label">From (UTC)
          <select value={start} onChange={(event) => setStart(Number(event.target.value))}>
            {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{formatHour(hour)}</option>)}
          </select>
        </label>
        <label className="field-label">Until (UTC)
          <select value={end} onChange={(event) => setEnd(Number(event.target.value))}>
            {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{formatHour(hour)}</option>)}
          </select>
        </label>
      </div>}
      <Button type="submit" disabled={busy || (enabled && start === end)}>Save login hours</Button>
    </form>}
  </Panel>;
}

export function RecoveryCodesPanel() {
  const [remaining, setRemaining] = useState<number | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    authApi.recoveryCodes().then((result) => { if (active) setRemaining(result.remaining); })
      .catch(() => { if (active) setError('Could not load recovery-code status.'); });
    return () => { active = false; };
  }, []);

  async function generate() {
    if (busy || (remaining && !window.confirm('Replace all existing recovery codes?'))) return;
    setBusy(true);
    setError('');
    try {
      const result = await authApi.generateRecoveryCodes();
      setCodes(result.codes);
      setRemaining(result.codes.length);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not generate recovery codes.');
    } finally {
      setBusy(false);
    }
  }

  return <Panel title="Backup recovery codes" subtitle="Use a saved code to reset your password if you cannot access your email.">
    {remaining !== null && <p>{remaining} unused {remaining === 1 ? 'code' : 'codes'}</p>}
    {error && <p role="alert">{error}</p>}
    <Button variant="secondary" disabled={busy} onClick={() => void generate()}>{remaining ? 'Replace codes' : 'Generate codes'}</Button>
    {codes.length > 0 && <>
      <p>Save these codes now. Each code can be used once, and this is the only time they are shown.</p>
      <ul className="recovery-codes">{codes.map((code) => <li key={code}><code>{code}</code></li>)}</ul>
      <Button variant="secondary" onClick={() => setCodes([])}>Hide codes</Button>
    </>}
  </Panel>;
}

export function DeleteAccountPanel({ onDeleted }: { onDeleted: () => void }) {
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (confirmation !== 'DELETE' || busy) return;
    setBusy(true);
    setError('');
    try {
      await authApi.deleteAccount(confirmation);
      onDeleted();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not delete the account.');
    } finally {
      setBusy(false);
    }
  }

  return <Panel title="Delete account" subtitle="Permanently remove this account, its guest links, sessions and recovery codes.">
    {confirmation === null ? <Button variant="secondary" onClick={() => setConfirmation('')}>Delete account</Button> : (
      <form className="auth-form password-change-form" onSubmit={remove}>
        <label className="field-label">Type DELETE to confirm
          <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" maxLength={6} required />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="settings-account-actions">
          <Button type="submit" disabled={busy || confirmation !== 'DELETE'}>Permanently delete account</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => { setConfirmation(null); setError(''); }}>Cancel</Button>
        </div>
      </form>
    )}
  </Panel>;
}

export function SecurityQuestionPanel() {
  const [question, setQuestion] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    authApi.securityQuestion().then((value) => {
      if (active) { setSaved(value.question); setQuestion(value.question ?? ''); }
    }).catch(() => { if (active) setError('Could not load the security question.'); });
    return () => { active = false; };
  }, []);

  async function update(next: string | null, answer = '') {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await authApi.setSecurityQuestion(next, answer);
      setSaved(next);
      setQuestion(next ?? '');
      setMessage(next ? 'Security question saved.' : 'Security question removed.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not change the security question.');
    } finally {
      setBusy(false);
    }
  }

  return <Panel title="Backup recovery question" subtitle="Add a private answer that must be provided with a saved backup code.">
    <form className="auth-form password-change-form" onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const answer = String(new FormData(form).get('answer') ?? '');
      form.querySelector<HTMLInputElement>('[name="answer"]')!.value = '';
      void update(question, answer);
    }}>
      <label className="field-label">Question
        <select value={question} onChange={(event) => setQuestion(event.target.value)} required>
          <option value="">Choose a question</option>
          {Object.entries(recoveryQuestions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <label className="field-label">Private answer
        <input name="answer" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
      </label>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="settings-account-actions">
        <Button type="submit" disabled={busy || !question}>Save question</Button>
        {saved && <Button type="button" variant="secondary" disabled={busy} onClick={() => void update(null)}>Remove question</Button>}
      </div>
    </form>
  </Panel>;
}
