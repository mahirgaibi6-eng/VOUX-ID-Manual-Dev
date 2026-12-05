import { socialProviders } from '../../shared/social-providers';
import { SocialSignupView } from './pages/SocialSignupView';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { authApi, AuthApiError, type AuthUser, type SecurityAlert } from './lib/auth';
import { ReauthenticationDialog } from './components/ReauthenticationDialog';
import { Icon, type IconName } from './components/Icon';
import { Avatar, Button, DemoNotice, ErrorState, LoadingState } from './components/UI';
import { GuestShareView } from './pages/GuestShareView';
import { EmailActionView } from './pages/EmailActionView';
import { AuthView } from './pages/AuthView';
import { SecurityView } from './pages/SecurityView';
import { SettingsView } from './pages/SettingsView';
import { defaultPreferences, readPreferences, writePreferences, type Preferences } from './lib/preferences';
import { AtelierStore } from './pages/AtelierStore';
import { ActivityView, AppsView, DevicesView, EmployeesView, GuestsView, OverviewView, PublicAppView, type GuestDraft, type ViewId } from './pages/Views';

const AndroidWorkspaceView = lazy(async () => ({ default: (await import('./pages/AndroidWorkspace')).AndroidWorkspaceView }));

const navGroups: { label: string; items: { id: ViewId; label: string; icon: IconName }[] }[] = [
  { label: 'WORKSPACE', items: [{ id: 'overview', label: 'Overview', icon: 'grid' }] },
  { label: 'BROWSER TOOLS', items: [{ id: 'android-workspace', label: 'Android Workspace', icon: 'monitor' }] },
  { label: 'IDENTITY', items: [{ id: 'security', label: 'Security Center', icon: 'shield' }, { id: 'employees', label: 'Team members', icon: 'users' }, { id: 'guests', label: 'Guest access', icon: 'link' }] },
  { label: 'DIRECTORY', items: [{ id: 'apps', label: 'Apps & websites', icon: 'apps' }, { id: 'devices', label: 'Devices & sessions', icon: 'devices' }, { id: 'activity', label: 'Activity log', icon: 'activity' }] },
];

const pageNames: Record<ViewId, string> = { overview: 'Overview', security: 'Security Center', employees: 'Team members', guests: 'Guest access', apps: 'Apps & websites', devices: 'Devices & sessions', activity: 'Activity log', settings: 'Settings', 'android-workspace': 'Android Workspace' };

type PreviewState = 'normal' | 'loading' | 'empty' | 'error';

function guestSharePathFromSearch(value: string): string | null {
  const input = value.trim();
  if (!input) return null;
  try {
    const url = new URL(input, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    const path = url.hash.startsWith('#/share/') ? url.hash.slice(1) : url.pathname;
    const match = path.match(/^\/share\/([A-Za-z0-9_-]{40,64})\/?$/);
    return match ? '/share/' + match[1] : null;
  } catch {
    return null;
  }
}

export default function App() {
  if (window.location.pathname === '/social-result') {
    const result = new URLSearchParams(window.location.search);
    const status = result.get('status');
    const linked = status === 'linked';
    const { id, name: provider } = socialProviders.find(({ id }) => id === result.get('provider')) ?? socialProviders[0];
    if (status === 'verify-email' && (id === 'microsoft' || id === 'apple' || id === 'organization')) {
      return <SocialSignupView provider={id} name={provider} />;
    }
    const message = linked ? provider + ' is now linked to your VOUX ID account.'
      : status === 'email-conflict' ? 'This email already has a VOUX ID account. Sign in to that account and select Link ' + provider + ' in Settings.'
      : status === 'unverified-email' ? 'Verify your email with Google before using it to create a VOUX ID account.'
      : status === 'email-unavailable' ? 'Email verification is unavailable. Try again later or sign in to an existing account.'
      : id === 'facebook' ? 'Sign in with email and link Facebook in Settings. Accounts with two-step verification use email and password.'
      : 'Try again or sign in with email. Accounts with two-step verification use email and password.';
    return <main className="guest-share-page"><section className="guest-share-card">
      <h1>{linked ? provider + ' account linked' : provider + ' sign-in could not be completed'}</h1>
      <p>{message}</p>
      <a className="text-link" href={linked ? "/settings" : "/?sign-in=1"}>{linked ? "Back to Settings" : "Back to sign in"}</a>
    </section></main>;
  }
  if (['/email-sign-in', '/email-sign-in/'].includes(window.location.pathname)) return <EmailActionView changeEmail={false} />;
  if (['/verify-email-change', '/verify-email-change/'].includes(window.location.pathname)) return <EmailActionView changeEmail />;
  if (window.location.pathname === '/reset-password' || window.location.pathname === '/reset-password/') {
    return <><meta name="referrer" content="no-referrer" /><AuthView resetPage
      onBack={() => window.location.assign('/')} onAuthenticated={() => window.location.assign('/')} /></>;
  }
  if (window.location.pathname === '/store' || window.location.pathname === '/store/') return <AtelierStore />;
  if (window.location.pathname.startsWith('/share/') || window.location.hash.startsWith('#/share/')) return <GuestShareView />;
  if (window.location.pathname.startsWith('/apps/') && window.location.pathname !== '/apps/') return <PublicAppView />;
  return <AppShell />;
}

function AppShell() {
  const [preferences, setPreferences] = useState(readPreferences);
  const [view, setView] = useState<ViewId | 'auth'>(() => {
    const { pathname, search } = window.location;
    if (pathname === '/' && new URLSearchParams(search).get('sign-in') === '1') return 'auth';
    if (pathname === '/android-workspace' || pathname === '/android-workspace/' || new URLSearchParams(search).has('native-app-unavailable')) return 'android-workspace';
    if (pathname === '/apps' || pathname === '/apps/') return 'apps';
    if (pathname === '/devices' || pathname === '/devices/') return 'devices';
    if (pathname === '/guests' || pathname === '/guests/') return 'guests';
    if (pathname === '/activity' || pathname === '/activity/') return 'activity';
    if (pathname === '/security' || pathname === '/security/') return 'security';
    if (pathname === '/settings' || pathname === '/settings/') return 'settings';
    return preferences.startPage;
  });
  const [authReturnView, setAuthReturnView] = useState<ViewId>('overview');
  const [guestDraft, setGuestDraft] = useState<Partial<GuestDraft>>({});
  const sessionChanged = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const [sessionVersion, setSessionVersion] = useState(0);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authStatus, setAuthStatus] = useState<'checking' | 'signed-in' | 'signed-out' | 'error'>('checking');
  const [mobileNav, setMobileNav] = useState(false);
  const [previewState, setPreviewState] = useState<PreviewState>('normal');
  const [toast, setToast] = useState('');
  const [alerts, setAlerts] = useState<SecurityAlert[] | null>(null);
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const alertUserId = authUser?.id;
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchValue, setSearchValue] = useState('');
  const searchQuery = searchValue.trim().toLowerCase();
  const guestSearchResult = guestSharePathFromSearch(searchValue);
  const matchingViews = searchQuery
    ? (Object.keys(pageNames) as ViewId[]).filter((id) => pageNames[id].toLowerCase().includes(searchQuery))
    : [];

  useEffect(() => {
    let active = true;
    authApi.me().then((user) => {
      if (active && !sessionChanged.current) { setAuthUser(user); setAuthStatus('signed-in'); }
    }).catch((error: unknown) => {
      if (!active || sessionChanged.current) return;
      setAuthUser(null);
      setAuthStatus(error instanceof AuthApiError && error.status === 401 ? 'signed-out' : 'error');
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!authUser) return;
    let active = true;
    let lastActivity = Date.now();
    function check(request: Promise<unknown>) {
      void request.catch((error: unknown) => {
        if (active && error instanceof AuthApiError && error.status === 401) {
          clearAuth('Your session ended. Sign in again to continue.');
        }
      });
    }
    function recordActivity() {
      if (Date.now() - lastActivity < 30_000) return;
      lastActivity = Date.now();
      check(authApi.me());
    }
    function onVisibilityChange() {
      if (!document.hidden) check(authApi.sessionStatus());
    }
    const interval = window.setInterval(() => check(authApi.sessionStatus()), 30_000);
    window.addEventListener('pointerdown', recordActivity);
    window.addEventListener('keydown', recordActivity);
    window.addEventListener('scroll', recordActivity);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('pointerdown', recordActivity);
      window.removeEventListener('keydown', recordActivity);
      window.removeEventListener('scroll', recordActivity);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [authUser]);

  useEffect(() => {
    if (!alertUserId) return;
    setAlerts(null);
    setUnreadAlerts(0);
    let active = true;
    let latestId: number | undefined;
    function update(next: SecurityAlert[]) {
      if (!active) return;
      const newest = next[0]?.id ?? 0;
      if (latestId !== undefined && newest < latestId) return;
      const previous = latestId;
      if (previous !== undefined && newest > previous) {
        const count = next.filter(({ id }) => id > previous).length;
        setUnreadAlerts((unread) => unread + count);
        setToast(count === 1 ? 'New security alert' : `${count} new security alerts`);
      }
      latestId = newest;
      setAlerts(next);
    }

    const stream = new EventSource('/api/auth/security/alerts/stream');
    stream.addEventListener('alerts', (event: MessageEvent<string>) => {
      try {
        const next: SecurityAlert[] = JSON.parse(event.data);
        if (Array.isArray(next)) update(next);
      } catch {
        // A malformed event cannot replace the current alert list.
      }
    });
    stream.addEventListener('session-ended', () => stream.close());
    const fallback = () => void authApi.securityAlerts().then(({ alerts: next }) => update(next)).catch(() => undefined);
    stream.onerror = fallback;
    const interval = window.setInterval(() => {
      if (!document.hidden && stream.readyState !== EventSource.OPEN) fallback();
    }, 30_000);
    return () => {
      active = false;
      stream.close();
      window.clearInterval(interval);
    };
  }, [alertUserId]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 3600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (previewState !== 'loading') return;
    const timer = window.setTimeout(() => setPreviewState('normal'), 1100);
    return () => window.clearTimeout(timer);
  }, [previewState]);

  function navigate(next: ViewId | 'auth') {
    if (next === 'security') setUnreadAlerts(0);
    if (next !== 'guests' && next !== 'auth') setGuestDraft({});
    setView(next);
    setSearchOpen(false);
    setSearchValue('');
    setMobileNav(false);
    setPreviewState('normal');
    window.scrollTo({ top: 0, behavior: preferences.reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await authApi.logout();
      clearAuth('You have signed out.');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Sign out could not be completed.');
    } finally {
      setSigningOut(false);
    }
  }

  function clearAuth(message: string) {
    sessionChanged.current = true;
    setGuestDraft({});
    setAuthUser(null);
    setAlerts(null);
    setUnreadAlerts(0);
    setAuthStatus('signed-out');
    setSessionVersion((version) => version + 1);
    notify(message);
  }

  function notify(message: string) {
    setToast(message);
  }

  function savePreferences(changes: Partial<Preferences> | null) {
    const next = changes ? { ...preferences, ...changes } : defaultPreferences;
    setPreferences(next);
    try {
      writePreferences(changes ? next : null);
      if (!changes) notify('Workspace preferences reset.');
    } catch {
      notify('Browser storage is unavailable. Preferences apply until you reload.');
    }
  }

  function showLoading() {
    setPreviewState('loading');
  }

  function renderView() {
    if (previewState === 'loading') return <div className="loading-page"><div className="loading-copy"><span className="eyebrow">PREVIEW STATE</span><h1>Loading state</h1><p>A short visual loading example. No request is made.</p></div><LoadingState /></div>;
    if (previewState === 'empty') return <div className="state-page"><div className="preview-state-heading"><span className="eyebrow">PREVIEW STATE</span><h1>Empty state</h1><p>A polished blank slate for when there is no content to show.</p></div><div className="empty-preview-card"><div className="empty-art"><span><Icon name="sparkle" size={23} /></span></div><strong>Your workspace is ready for its first step</strong><p>New members, access links and events will appear here when you add them.</p><Button variant="secondary" onClick={() => setPreviewState('normal')}>Back to sample dashboard</Button></div></div>;
    if (previewState === 'error') return <div className="state-page"><div className="preview-state-heading"><span className="eyebrow">PREVIEW STATE</span><h1>Error state</h1><p>A clear recovery path when something cannot be loaded.</p></div><ErrorState onRetry={() => setPreviewState('normal')} /></div>;
    switch (view) {
      case 'security': return <SecurityView
        key={authUser?.id}
        signedIn={Boolean(authUser)}
        alerts={alerts}
        checking={authStatus === 'checking'}
        onSignIn={() => { setAuthReturnView('security'); navigate('auth'); }}
        onSettings={() => navigate('settings')}
        onDevices={() => navigate('devices')}
      />;
      case 'employees': return <EmployeesView notify={notify} onSignIn={() => { setAuthReturnView('employees'); navigate('auth'); }} />;
      case 'guests': return <GuestsView draft={guestDraft} notify={notify} onSignIn={(draft) => { setGuestDraft(draft); setAuthReturnView('guests'); navigate('auth'); }} />;
      case 'apps': return <AppsView notify={notify} onGuestAccess={(draft) => { setGuestDraft(draft); navigate('guests'); }} />;
      case 'android-workspace': return <Suspense fallback={<LoadingState label="Loading Android Workspace" />}><AndroidWorkspaceView defaultCatalog={preferences.androidCatalog} linksInNewTab={preferences.androidLinksInNewTab} /></Suspense>;
      case 'devices': return <DevicesView
        user={authUser}
        checking={authStatus === 'checking'}
        onSignIn={() => { setAuthReturnView('devices'); navigate('auth'); }}
        onSessionEnded={clearAuth}
      />;
      case 'activity': return <ActivityView key={authUser?.id} signedIn={Boolean(authUser)} checking={authStatus === 'checking'}
        onSignIn={() => { setAuthReturnView('activity'); navigate('auth'); }} />;
      case 'settings': return <SettingsView
        preferences={preferences}
        user={authUser}
        authStatus={authStatus}
        onChange={savePreferences}
        onReset={() => savePreferences(null)}
        onNavigate={navigate}
        onSignIn={() => { setAuthReturnView('settings'); navigate('auth'); }}
        signingOut={signingOut}
        onSignOut={() => void signOut()}
        onAccountDeleted={() => { clearAuth('Account permanently deleted.'); navigate('overview'); }}
        onAccountFrozen={(until) => {
          clearAuth(`Account frozen until ${new Date(until).toLocaleString()}.`);
        }}
        onPasswordChanged={() => { clearAuth('Password changed. Sign in with your new password.'); setAuthReturnView('settings'); navigate('auth'); }}
      />;
      default: return <OverviewView navigate={navigate} notify={notify} />;
    }
  }

  if (view === 'auth') return <><AuthView onBack={() => navigate(authReturnView)} onAuthenticated={(user) => { sessionChanged.current = true; setAuthUser(user); setAuthStatus('signed-in'); navigate(authReturnView); notify('You are signed in.'); }} /><Toast message={toast} /></>;

  return <div className={`app-shell${preferences.reduceMotion ? ' app-reduced-motion' : ''}`}>
    {authUser && <ReauthenticationDialog key={authUser.id} />}
    {mobileNav && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
      <button className="brand-lockup" onClick={() => navigate('overview')} aria-label="VOUX ID overview"><span className="brand-mark">V</span><span>VOUX<span className="brand-light"> ID</span></span></button>
      <div className="workspace-switch"><span className="workspace-mini">V</span><div><strong>Voux Atelier</strong><span>Personal workspace</span></div><Icon name="chevron" size={14} /></div>
      <div className="demo-workspace-line"><span className="live-dot" /> DEMO WORKSPACE</div>
      <nav className="side-navigation" aria-label="Main navigation">
        {navGroups.map((group) => <div className="nav-group" key={group.label}><div className="nav-label">{group.label}</div>{group.items.map((item) => <button key={item.id} className={`nav-item ${view === item.id ? 'nav-active' : ''}`} onClick={() => navigate(item.id)}><Icon name={item.icon} size={17} /><span>{item.label}</span>{item.id === 'security' && <i className="nav-indicator" />}</button>)}</div>)}
      </nav>
      <div className="sidebar-bottom"><button className={`nav-item ${view === 'settings' ? 'nav-active' : ''}`} onClick={() => navigate('settings')}><Icon name="settings" size={17} /><span>Settings</span></button><div className="sidebar-help"><span className="help-icon"><Icon name="help" size={16} /></span><div><strong>Need a hand?</strong><span>Visit the help center</span></div><Icon name="arrow" size={13} /></div><button className="sidebar-profile" onClick={() => navigate('settings')}><Avatar name={authUser?.displayName ?? 'Preview account'} /><span><strong>{authUser?.displayName ?? 'Preview account'}</strong><small>{authUser ? (preferences.hideSidebarEmail ? 'Signed in' : authUser.email) : 'Not signed in'}</small></span><Icon name="more" size={17} /></button></div>
    </aside>

    <div className="main-column">
      <header className="topbar"><div className="topbar-left"><button className="mobile-menu-button" aria-label="Open navigation" onClick={() => setMobileNav(true)}><Icon name="menu" /></button><div className="breadcrumb"><span>Workspace</span><Icon name="chevron" size={13} /><strong>{pageNames[view as ViewId]}</strong></div></div><div className="topbar-actions">{searchOpen ? <div className="top-search"><Icon name="search" size={16} /><input autoFocus aria-label="Search screens or paste a guest link" placeholder="Search screens or paste a guest link" value={searchValue} onChange={(event) => setSearchValue(event.target.value)} onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setSearchOpen(false);
          setSearchValue('');
        }
        if (event.key === 'Enter') {
          if (guestSearchResult) window.location.assign(guestSearchResult);
          else if (matchingViews.length) navigate(matchingViews[0]);
        }
      }} /><button aria-label="Close search" onClick={() => { setSearchOpen(false); setSearchValue(''); }}><Icon name="close" size={15} /></button>{searchQuery && <div className="top-search-results">
        {guestSearchResult && <button onClick={() => window.location.assign(guestSearchResult)}><Icon name="link" size={15} />Open guest link<Icon name="arrow" size={13} /></button>}
        {matchingViews.map((id) => <button key={id} onClick={() => navigate(id)}>{pageNames[id]}<Icon name="chevron" size={13} /></button>)}
        {!guestSearchResult && matchingViews.length === 0 && <span>No matching screens or guest links</span>}
      </div>}</div> : <button className="icon-button search-trigger" aria-label="Search" onClick={() => setSearchOpen(true)}><Icon name="search" size={18} /></button>}<span className="topbar-divider" /><button className="icon-button notification-button" aria-label={unreadAlerts ? `Security alerts, ${unreadAlerts} new` : 'Security alerts'} onClick={() => navigate('security')}><Icon name="bell" size={18} />{unreadAlerts > 0 && <i />}</button>{authUser ? <button className="button button-secondary button-small auth-preview-button" disabled={signingOut} onClick={() => void signOut()}><Icon name="logout" size={14} /> Sign out</button> : <button className="button button-secondary button-small auth-preview-button" onClick={() => { setAuthReturnView(view); navigate('auth'); }} disabled={authStatus === 'checking'}><Icon name="lock" size={14} /> {authStatus === 'checking' ? 'Checking…' : 'Sign in'}</button>}<button className="top-avatar-button" aria-label="Account settings" onClick={() => navigate('settings')}><Avatar name={authUser?.displayName ?? 'Preview account'} size="sm" /></button></div></header>
      <main className="page-content">
        <DemoNotice authStatus={authStatus} />
        {preferences.showPreviewControls && <div className="preview-state-controls" aria-label="Demo state previews"><span>Preview states</span><button onClick={showLoading}>Loading</button><button onClick={() => setPreviewState('empty')}>Empty</button><button onClick={() => setPreviewState('error')}>Error</button></div>}
        <div className="page-view" key={sessionVersion}>{renderView()}</div>
        <footer className="app-footer"><span>© 2026 VOUX ID · Local development</span><span><i /> Authentication {authUser ? 'connected' : authStatus === 'error' ? 'service unavailable' : 'not signed in'} · workspace data is sample content</span></footer>
      </main>
    </div>
    <nav className="mobile-bottom-nav" aria-label="Quick navigation">{([{ id: 'overview', icon: 'grid', label: 'Home' }, { id: 'security', icon: 'shield', label: 'Security' }, { id: 'guests', icon: 'link', label: 'Guests' }, { id: 'settings', icon: 'settings', label: 'Settings' }] as const).map((item) => <button key={item.id} className={view === item.id ? 'mobile-nav-active' : ''} onClick={() => navigate(item.id)}><Icon name={item.icon} size={18} /><span>{item.label}</span></button>)}</nav>
    <Toast message={toast} />
  </div>;
}

function Toast({ message }: { message: string }) {
  return <div className={`toast ${message ? 'toast-visible' : ''}`} role="status" aria-live="polite"><span><Icon name="check" size={15} /></span>{message}</div>;
}
