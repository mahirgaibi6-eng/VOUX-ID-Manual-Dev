import { useEffect, useState, type FormEvent } from 'react';
import { Avatar, Badge, Button, PageHeading, Panel, SwitchPreview } from '../components/UI';
import { Icon, type IconName } from '../components/Icon';
import { authApi, type AuthUser } from '../lib/auth';
import { androidCatalogs, startPages, type Preferences } from '../lib/preferences';
import { DeleteAccountPanel, LoginHoursPanel, RecoveryCodesPanel, SecurityQuestionPanel } from './AccountControls';
import { ExternalIdentityPanel } from './ExternalIdentityPanel';
import { ChangeEmailPanel, TwoStepPanel } from './EmailSecurityPanels';
import type { ViewId } from './Views';

type SettingsProps = {
  preferences: Preferences;
  user: AuthUser | null;
  authStatus: 'checking' | 'signed-in' | 'signed-out' | 'error';
  onChange: (changes: Partial<Preferences>) => void;
  onReset: () => void;
  onNavigate: (page: ViewId) => void;
  onSignIn: () => void;
  signingOut: boolean;
  onSignOut: () => void;
  onPasswordChanged: () => void;
  onAccountFrozen: (frozenUntil: string) => void;
  onAccountDeleted: () => void;
};

function SettingsAction({ icon, title, detail, label, onClick }: {
  icon: IconName;
  title: string;
  detail: string;
  label: string;
  onClick: () => void;
}) {
  return <div className="setting-action-row">
    <span className="setting-action-icon"><Icon name={icon} size={17} /></span>
    <div><strong>{title}</strong><span>{detail}</span></div>
    <Button size="sm" variant="secondary" onClick={onClick}>{label}</Button>
  </div>;
}

function ChangePassword({ onChanged }: { onChanged: () => void }) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const currentPassword = String(values.get('currentPassword') ?? '');
    const newPassword = String(values.get('newPassword') ?? '');
    if (newPassword !== values.get('confirmation')) {
      setError('The new passwords do not match.');
      return;
    }

    setError('');
    setSubmitting(true);
    try {
      await authApi.changePassword(currentPassword, newPassword);
      form.reset();
      onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not change your password.');
    } finally {
      setSubmitting(false);
    }
  }

  return <Panel title="Change password" subtitle="Use 15–128 characters. Changing your password signs you out of all sessions.">
    <form className="auth-form password-change-form" onSubmit={submit}>
      {error && <p role="alert">{error}</p>}
      <label className="field-label">Current password
        <input type="password" name="currentPassword" autoComplete="current-password" maxLength={256} required />
      </label>
      <label className="field-label">New password
        <input type="password" name="newPassword" autoComplete="new-password" maxLength={256} required />
      </label>
      <label className="field-label">Confirm new password
        <input type="password" name="confirmation" autoComplete="new-password" maxLength={256} required />
      </label>
      <Button type="submit" disabled={submitting}>{submitting ? 'Changing password…' : 'Change password'}</Button>
    </form>
  </Panel>;
}

function FreezeAccount({ onFrozen }: { onFrozen: (until: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const password = String(new FormData(form).get('currentPassword') ?? '');
    setBusy(true);
    setError('');
    try {
      const { frozenUntil } = await authApi.freezeAccount(password);
      form.reset();
      onFrozen(frozenUntil);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not freeze the account.');
    } finally {
      setBusy(false);
    }
  }

  return <Panel title="Freeze account" subtitle="Pause sign-in for 24 hours. All sessions and active guest links are revoked immediately.">
    {confirming ? <form className="auth-form password-change-form" onSubmit={submit}>
      {error && <p role="alert">{error}</p>}
      <label className="field-label">Current password
        <input type="password" name="currentPassword" autoComplete="current-password" maxLength={256} required />
      </label>
      <div className="settings-account-actions">
        <Button type="submit" disabled={busy}>{busy ? 'Freezing…' : 'Confirm 24-hour freeze'}</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => { setConfirming(false); setError(''); }}>Cancel</Button>
      </div>
    </form> : <Button variant="secondary" onClick={() => setConfirming(true)}>Freeze account</Button>}
  </Panel>;
}

function ProfileLock() {
  const [locked, setLocked] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    authApi.profileLock().then((data) => {
      if (active) setLocked(data.locked);
    }).catch(() => {
      if (active) setError('Could not load Profile Lock.');
    });
    return () => { active = false; };
  }, []);

  async function toggle() {
    if (locked === null || busy) return;
    setBusy(true);
    setError('');
    try {
      await authApi.setProfileLock(!locked);
      setLocked(!locked);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update Profile Lock.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="preference-row">
    <div>
      <strong>Profile Lock</strong>
      <span>{locked ? 'Guest note edits are blocked.' : 'Block guest note edits on every link.'}</span>
      {error && <span role="alert">{error}</span>}
    </div>
    <Button size="sm" variant="secondary" disabled={locked === null || busy} onClick={() => void toggle()}>
      {locked ? 'Unlock profile' : 'Lock profile'}
    </Button>
  </div>;
}

export function SettingsView({ preferences, user, authStatus, onChange, onReset, onNavigate, onSignIn, signingOut, onSignOut, onPasswordChanged, onAccountFrozen, onAccountDeleted }: SettingsProps) {
  const accountStatus = authStatus === 'error' ? 'Account service unavailable'
    : authStatus === 'checking' ? 'Checking your session…'
    : 'Sign in to manage guest links from your account.';

  return <>
    <PageHeading eyebrow="WORKSPACE PREFERENCES" title="Settings" description="Manage your account, privacy and how VOUX ID works on this device." />
    <div className="settings-grid workspace-settings">
      <div className="settings-main">
        <Panel title="Account">
          <div className="profile-editor">
            <Avatar name={user?.displayName ?? 'Guest'} size="lg" />
            <div><strong>{user?.displayName ?? 'Guest'}</strong><span>{user?.email ?? accountStatus}</span></div>
            {user && <Badge tone="green" dot>Signed in</Badge>}
          </div>
          <div className="settings-account-actions">
            {user
              ? <Button variant="secondary" onClick={onSignOut} disabled={signingOut}><Icon name="logout" size={15} /> Sign out</Button>
              : <Button onClick={onSignIn} disabled={authStatus === 'checking'}><Icon name="lock" size={15} /> Sign in</Button>}
          </div>
        </Panel>

        {user && <>
          <ChangePassword onChanged={onPasswordChanged} />
          <ChangeEmailPanel />
          <TwoStepPanel />
          <ExternalIdentityPanel />
          <LoginHoursPanel />
          <RecoveryCodesPanel />
          <SecurityQuestionPanel />
          <FreezeAccount onFrozen={onAccountFrozen} />
          <DeleteAccountPanel onDeleted={onAccountDeleted} />
        </>}

        <Panel title="Privacy & sharing">
          {user && <ProfileLock key={user.id} />}
          <SettingsAction icon="link" title="Guest links" detail="Review active links and revoke access from Guest access." label="Manage links" onClick={() => onNavigate('guests')} />
          <SettingsAction icon="shield" title="Security Center" detail="Review the workspace’s sign-in and security overview." label="View security" onClick={() => onNavigate('security')} />
          <div className="preference-row">
            <div><strong>Hide email in sidebar</strong><span>Keep your email address out of the sidebar profile.</span></div>
            <SwitchPreview checked={preferences.hideSidebarEmail} label="Hide email in sidebar" onClick={() => onChange({ hideSidebarEmail: !preferences.hideSidebarEmail })} />
          </div>
          <p className="settings-note">Preferences are stored in this browser. When you open a third-party website, its privacy policy applies.</p>
        </Panel>

        <Panel title="Devices & activity">
          <SettingsAction icon="devices" title="Devices & sessions" detail="Review or revoke active sessions." label="View devices" onClick={() => onNavigate('devices')} />
          <SettingsAction icon="activity" title="Activity log" detail="Review account, security and guest-sharing events." label="View activity" onClick={() => onNavigate('activity')} />
        </Panel>
      </div>

      <div className="settings-aside">
        <Panel title="Workspace preferences" subtitle="Changes are saved automatically in this browser.">
          <label className="field-label settings-select">Start page
            <select value={preferences.startPage} onChange={(event) => onChange({ startPage: event.target.value as Preferences['startPage'] })}>
              {Object.entries(startPages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <div className="preference-row">
            <div><strong>Reduce motion</strong><span>Minimize animations and smooth scrolling.</span></div>
            <SwitchPreview checked={preferences.reduceMotion} label="Reduce motion" onClick={() => onChange({ reduceMotion: !preferences.reduceMotion })} />
          </div>
          <div className="preference-row">
            <div><strong>Demo preview controls</strong><span>Show the Loading, Empty and Error preview buttons.</span></div>
            <SwitchPreview checked={preferences.showPreviewControls} label="Demo preview controls" onClick={() => onChange({ showPreviewControls: !preferences.showPreviewControls })} />
          </div>
        </Panel>

        <Panel title="Android Workspace">
          <label className="field-label settings-select">Default catalog
            <select value={preferences.androidCatalog} onChange={(event) => onChange({ androidCatalog: event.target.value as Preferences['androidCatalog'] })}>
              {Object.entries(androidCatalogs).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <div className="preference-row">
            <div><strong>Open web apps in a new tab</strong><span>Applies to Open with Browser in Android Workspace.</span></div>
            <SwitchPreview checked={preferences.androidLinksInNewTab} label="Open Android Workspace web apps in a new tab" onClick={() => onChange({ androidLinksInNewTab: !preferences.androidLinksInNewTab })} />
          </div>
          <div className="settings-account-actions">
            <Button variant="secondary" onClick={() => onNavigate('android-workspace')}>Open Android Workspace</Button>
          </div>
        </Panel>

        <Panel title="Local data" subtitle="Reset your workspace preferences to their defaults.">
          <Button variant="secondary" onClick={onReset}><Icon name="refresh" size={15} /> Reset preferences</Button>
        </Panel>
      </div>
    </div>
  </>;
}
