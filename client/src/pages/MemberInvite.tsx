import { protectedFetch } from '../lib/auth';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/UI';
import { Icon } from '../components/Icon';

const subject = 'Invitation to VOUX ID';

export function MemberInvite({ onClose, onSignIn }: { onClose: () => void; onSignIn: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [link, setLink] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const localOnly = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  const message = `You’re invited to view my VOUX ID profile. This guest link expires 24 hours after creation.\n\n${link}`;
  const digits = phone.replace(/[\s().-]/g, '');
  const validPhone = !phone.trim() || /^\+?[1-9][0-9]{6,14}$/.test(digits);
  const encodedMessage = encodeURIComponent(message);
  const gmail = new URL('https://mail.google.com/mail/');
  gmail.search = new URLSearchParams({ view: 'cm', fs: '1', to: email.trim(), su: subject, body: message }).toString();
  const telegram = new URL('https://t.me/share/url');
  telegram.search = new URLSearchParams({ url: link, text: 'You’re invited to view my VOUX ID profile.' }).toString();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  async function createInvitation() {
    if (busy) return;
    setBusy(true);
    setError('');
    setNeedsSignIn(false);
    try {
      const response = await protectedFetch('/api/guest-links', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'Team invitation', expiresInHours: 24, oneTime: false, accessMode: 'view_only' }),
      });
      if (response.status === 401) {
        setNeedsSignIn(true);
        throw new Error('Sign in to create an invitation link.');
      }
      const result = await response.json() as { url?: string; error?: { message?: string } };
      if (!response.ok || !result.url) throw new Error(result.error?.message ?? 'Could not create the invitation link.');
      setLink(new URL(result.url, window.location.origin).href);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the invitation link.');
    } finally {
      setBusy(false);
    }
  }

  async function copyInvitation() {
    try {
      await navigator.clipboard.writeText(message);
      setStatus('Invitation copied.');
    } catch {
      setStatus('Select and copy the invitation text below.');
    }
  }

  async function shareInvitation() {
    try {
      await navigator.share({ title: subject, text: message });
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) await copyInvitation();
    }
  }

  return <dialog className="member-invite-dialog" ref={dialog} onCancel={(event) => { if (busy) event.preventDefault(); else onClose(); }} aria-labelledby="invite-member-title">
    <header className="member-invite-heading">
      <h2 id="invite-member-title">Invite member</h2>
      <button type="button" className="icon-button" aria-label="Close invitation" disabled={busy} onClick={onClose}><Icon name="close" size={18} /></button>
    </header>
    <p>Create a 24-hour, view-only guest link to share through WhatsApp, Gmail, SMS, Telegram or Discord.</p>
    {localOnly && <p className="member-invite-note">This app is running on localhost. Recipients on other devices need a hosted VOUX ID link.</p>}
    {error && <p className="auth-message auth-message-error" role="alert">{error}</p>}
    {!link ? <div className="member-invite-actions">
      {needsSignIn
        ? <Button onClick={onSignIn}>Sign in</Button>
        : <Button onClick={() => void createInvitation()} disabled={busy}>{busy ? 'Creating…' : 'Create invitation link'}</Button>}
    </div> : <>
      <div className="member-invite-fields">
        <label className="field-label">Phone number (optional)
          <input type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+91 98765 43210" aria-invalid={!validPhone} />
        </label>
        <label className="field-label">Email (optional)
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" />
        </label>
      </div>
      {!validPhone && <p className="member-invite-note">Enter a phone number with its country code, or leave it blank to pick a contact.</p>}
      <div className="member-invite-actions">
        {validPhone ? <>
          <a className="button button-secondary" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${digits.replace(/^\+/, '')}?text=${encodedMessage}`}>WhatsApp</a>
          <a className="button button-secondary" href={`sms:${digits}?body=${encodedMessage}`}>Messages (SMS)</a>
        </> : <>
          <Button variant="secondary" disabled>WhatsApp</Button>
          <Button variant="secondary" disabled>Messages (SMS)</Button>
        </>}
        <a className="button button-secondary" href={gmail.href} target="_blank" rel="noopener noreferrer">Gmail</a>
        <a className="button button-secondary" href={telegram.href} target="_blank" rel="noopener noreferrer">Telegram</a>
        <a className="button button-secondary" href="https://discord.com/channels/@me" target="_blank" rel="noopener noreferrer" onClick={() => void copyInvitation()}>Copy & open Discord</a>
        {typeof navigator.share === 'function' && <Button variant="secondary" onClick={() => void shareInvitation()}>More apps</Button>}
        <Button variant="secondary" onClick={() => void copyInvitation()}><Icon name="copy" size={15} /> Copy invitation</Button>
      </div>
      <label className="field-label">Invitation message
        <textarea readOnly value={message} rows={4} />
      </label>
      {status && <p role="status">{status}</p>}
    </>}
  </dialog>;
}
