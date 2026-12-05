import { useEffect, useState, type FormEvent } from 'react';
import { Icon } from '../components/Icon';

type GuestShare = {
  profile: { displayName?: string; memberSince?: string };
  guestNote: string | null;
  accessMode: 'view_only' | 'workspace_editor';
  appSlug: string | null;
  appTargetUrl: string | null;
};

const memberDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

export function GuestShareView() {
  const sharePath = window.location.hash.startsWith('#/share/') ? window.location.hash.slice(1) : window.location.pathname;
  const token = sharePath.split('/')[2] ?? '';
  const path = '/api/guest/' + encodeURIComponent(token);
  const [share, setShare] = useState<GuestShare | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const active = share !== null;

  useEffect(() => {
    const controller = new AbortController();
    fetch(path + '/session', { signal: controller.signal, cache: 'no-store' }).then(async (response) => {
      if (response.ok) setShare(await response.json() as GuestShare);
      else if (response.status !== 404) throw new Error('Could not check the guest session.');
    }).catch(() => {
      if (!controller.signal.aborted) setError('Could not check the guest session.');
    }).finally(() => {
      if (!controller.signal.aborted) setChecking(false);
    });
    return () => controller.abort();
  }, [path]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let lastActivity = Date.now();
    async function check(isActivity: boolean) {
      try {
        const response = await fetch(path + '/session', {
          method: isActivity ? 'POST' : 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (response.status === 404) {
          setShare(null);
          setDraft(null);
          setMessage('');
          setError('This guest session ended. Open the link again if it can still be used.');
        } else if (!isActivity && response.ok) {
          const latest = await response.json() as GuestShare;
          setShare(latest);
          if (latest.accessMode !== 'workspace_editor') setDraft(null);
        }
      } catch {
        // A temporary connection failure is retried at the next check.
      }
    }
    function onActivity() {
      if (Date.now() - lastActivity < 30_000) return;
      lastActivity = Date.now();
      void check(true);
    }
    function onVisible() {
      if (!document.hidden) void check(false);
    }
    const timer = window.setInterval(onVisible, 30_000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pointerdown', onActivity);
    window.addEventListener('keydown', onActivity);
    window.addEventListener('scroll', onActivity);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
      window.removeEventListener('scroll', onActivity);
    };
  }, [active, path]);

  async function openShare() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(path, { method: 'POST', cache: 'no-store' });
      if (response.status === 404) throw new Error('This link expired, was revoked, or has already been claimed.');
      if (!response.ok) throw new Error('Could not open this guest link.');
      setShare(await response.json() as GuestShare);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not open this guest link.');
    } finally {
      setBusy(false);
    }
  }

  async function saveGuestNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !share || draft === null) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch(path + '/note', {
        method: 'PUT',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: draft }),
      });
      const data = await response.json();
      if (response.status === 404) {
        setShare(null);
        setDraft(null);
      }
      if (!response.ok) throw new Error(data.error?.message || 'Could not save changes.');
      setShare((current) => current && { ...current, guestNote: data.guestNote });
      setDraft(null);
      setMessage('Share note updated.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save changes.');
    } finally {
      setBusy(false);
    }
  }

  const editable = share?.accessMode === 'workspace_editor';
  const destination = share?.appTargetUrl || (share?.appSlug && '/apps/' + encodeURIComponent(share.appSlug));
  const safeDestination = destination && (/^https:\/\//.test(destination) || /^\/apps\/[a-z0-9-]+$/.test(destination));

  return <main className="guest-share-page">
    <meta name="referrer" content="no-referrer" />
    <div className="guest-share-card">
      <div className="brand-mark">V</div>
      <span className="eyebrow">VOUX ID · PRIVATE SHARE</span>
      <h1>{editable ? 'Workspace editor access' : share?.appSlug ? 'Shared app' : 'Shared profile'}</h1>
      {checking ? <p role="status">Checking guest session…</p> : !share ? (
        <button className="button" disabled={busy} onClick={() => void openShare()}>{busy ? 'Opening…' : 'Open guest link'}</button>
      ) : <>
        {safeDestination && <a className="button" href={destination} rel="noreferrer">Open public destination</a>}
        {share.profile.displayName && <div className="guest-profile-field">
          <span>DISPLAY NAME</span><strong>{share.profile.displayName}</strong>
        </div>}
        {editable && <form className="guest-profile-edit" onSubmit={(event) => void saveGuestNote(event)}>
          <label htmlFor="guest-note">SHARE NOTE</label>
          <textarea id="guest-note" value={draft ?? share.guestNote ?? ''} maxLength={280}
            onChange={(event) => setDraft(event.target.value)} />
          <button type="submit" disabled={busy || draft === null}>{busy ? 'Saving…' : 'Save note'}</button>
        </form>}
        {!editable && share.guestNote && <div className="guest-profile-field">
          <span>SHARE NOTE</span><strong>{share.guestNote}</strong>
        </div>}
        {share.profile.memberSince && <div className="guest-profile-field">
          <span>MEMBER SINCE</span><strong>{memberDate.format(new Date(share.profile.memberSince))}</strong>
        </div>}
        <div className="guest-share-note"><Icon name="lock" size={15} /> Guest sessions end after 15 minutes of inactivity.</div>
      </>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  </main>;
}
