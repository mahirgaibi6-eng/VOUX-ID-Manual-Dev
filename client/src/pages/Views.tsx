import { useEffect, useState } from 'react';
import { Avatar, Badge, Button, EmptyState, MetricCard, PageHeading, Panel } from '../components/UI';
import { Icon } from '../components/Icon';
import { authApi, AuthApiError, protectedFetch, sessionDevice, type AuthUser, type SessionList, type AuditPage } from '../lib/auth';
import { MemberInvite } from './MemberInvite';
import { directoryLaunchId } from '../../../shared/directory-android-apps';

export type ViewId = 'overview' | 'security' | 'employees' | 'guests' | 'apps' | 'android-workspace' | 'devices' | 'activity' | 'settings';

const recentEvents = [
  { icon: 'lock' as const, title: 'Password updated', detail: 'Account security · This is sample activity', time: 'Today, 10:42 AM', tone: 'gold' },
  { icon: 'smartphone' as const, title: 'New device preview', detail: 'Pixel 8 · Mumbai, India', time: 'Yesterday', tone: 'blue' },
  { icon: 'users' as const, title: 'Employee invited', detail: 'team.member@example.test', time: 'Oct 24, 2026', tone: 'purple' },
];

export function OverviewView({ navigate, notify }: { navigate: (view: ViewId) => void; notify: (message: string) => void }) {
  return <>
    <PageHeading eyebrow={new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date()).toUpperCase()} title="Good evening, Alex" description="A clear view of your identity workspace." action={<Button onClick={() => navigate('security')}><Icon name="shield" size={16} /> Open Security Center</Button>} />
    <section className="overview-hero">
      <div className="hero-copy">
        <span className="hero-kicker"><span className="live-dot" /> VOUX IDENTITY OVERVIEW <span className="mock-pill">DEMO DATA</span></span>
        <h2>Your identity,<br /><em>beautifully</em> protected.</h2>
        <p>Your workspace overview is ready. Explore the interface using sample content only.</p>
        <button className="hero-link" onClick={() => navigate('security')}>Explore your Security Center <Icon name="arrow" size={15} /></button>
      </div>
      <div className="hero-orbit" aria-hidden="true"><div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="orbit-core"><span>V</span><i><Icon name="shield" size={18} /></i></div><div className="orbit-point point-one" /><div className="orbit-point point-two" /><div className="orbit-point point-three" /></div>
      <div className="hero-foot"><span>Workspace status</span><span><i className="status-dot" /> All systems shown are illustrative</span></div>
    </section>
    <div className="metrics-grid">
      <MetricCard icon="users" label="Workspace members" value="08" detail="Owner and team preview" tone="gold" />
      <MetricCard icon="link" label="Active guest links" value="03" detail="Mock links · 1 expiring soon" tone="blue" />
      <MetricCard icon="apps" label="Connected apps" value="12" detail="Directory preview" tone="purple" />
      <MetricCard icon="devices" label="Trusted devices" value="04" detail="Last seen across 3 devices" tone="green" />
    </div>
    <div className="content-grid content-grid-main">
      <Panel title="Recent activity" subtitle="A sample of your latest workspace events" action={<button className="text-link" onClick={() => navigate('activity')}>View activity <Icon name="chevron" size={14} /></button>}>
        <div className="activity-list">
          {recentEvents.map((event) => <div className="activity-row" key={event.title}><span className={`activity-icon tone-${event.tone}`}><Icon name={event.icon} size={16} /></span><div className="activity-copy"><strong>{event.title}</strong><span>{event.detail}</span></div><time>{event.time}</time></div>)}
        </div>
      </Panel>
      <Panel title="Account security" subtitle="View your protection score and recent sign-ins.">
        <Button variant="secondary" onClick={() => navigate('security')}><Icon name="shield" size={15} /> Open Security Center</Button>
      </Panel>
    </div>
    <div className="content-grid content-grid-secondary">
      <Panel title="Your workspace" subtitle="The essentials, in one place">
        <div className="workspace-row"><span className="workspace-symbol">V</span><div><strong>Voux Atelier</strong><span>Owner workspace · Demo</span></div><Badge tone="gold">OWNER</Badge></div>
        <div className="workspace-bottom"><span><Icon name="users" size={15} /> 8 members</span><span><Icon name="calendar" size={15} /> Created in this preview</span></div>
      </Panel>
      <Panel title="Quick actions" subtitle="Common workspace tasks">
        <div className="quick-actions"><button onClick={() => navigate('employees')}><span><Icon name="users" /></span><strong>Manage team</strong><Icon name="chevron" size={15} /></button><button onClick={() => navigate('guests')}><span><Icon name="link" /></span><strong>Create guest link</strong><Icon name="chevron" size={15} /></button><button onClick={() => navigate('apps')}><span><Icon name="apps" /></span><strong>Browse directory</strong><Icon name="chevron" size={15} /></button></div>
      </Panel>
    </div>
  </>;
}

const employees = [
  { name: 'Alex Morgan', email: 'alex@vouxatelier.test', role: 'Owner', access: 'Full access', status: 'You', initials: 'AM' },
  { name: 'Maya Chen', email: 'maya@vouxatelier.test', role: 'Employee', access: 'Workspace access', status: 'Active', initials: 'MC' },
  { name: 'Noah Williams', email: 'noah@vouxatelier.test', role: 'Employee', access: 'Apps directory', status: 'Active', initials: 'NW' },
  { name: 'Olivia Patel', email: 'olivia@vouxatelier.test', role: 'Employee', access: 'Guest links', status: 'Invited', initials: 'OP' },
];

export function EmployeesView({ notify, onSignIn }: { notify: (message: string) => void; onSignIn: () => void }) {
  const [inviteOpen, setInviteOpen] = useState(false);
  const [memberLinks, setMemberLinks] = useState<Record<string, string>>({});
  const [busyMember, setBusyMember] = useState('');
  const [sharingMember, setSharingMember] = useState('');
  const [memberChannelUrl, setMemberChannelUrl] = useState('');
  async function createMemberLink(name: string, channelUrl: string) {
    if (busyMember) return;
    setBusyMember(name);
    try {
      const res = await protectedFetch('/api/guest-links', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: `Team access · ${name}`, expiresInHours: 24, oneTime: false, accessMode: 'view_only', appSlug: 'youtube', appTargetUrl: channelUrl }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Could not create guest link.');
      setMemberLinks((current) => ({ ...current, [name]: guestShareUrl(data.url) }));
      notify('Guest link created for ' + name + '.');
    } catch (error) { notify(error instanceof Error ? error.message : 'Could not create guest link.'); }
    finally { setBusyMember(''); }
  }
  async function copyMemberLink(name: string) {
    const url = memberLinks[name];
    if (!url) return;
    try { await navigator.clipboard.writeText(url); notify('Guest link copied.'); }
    catch { notify('Copy failed. Select the link to copy it.'); }
  }
  return <>
    <PageHeading eyebrow="PEOPLE & PERMISSIONS" title="Team members" description="Share a public YouTube channel with a member. They can browse public content, but cannot edit or publish to the owner’s account." action={<Button onClick={() => setInviteOpen(true)}><Icon name="plus" size={16} /> Invite member</Button>} />
    {inviteOpen && <MemberInvite onClose={() => setInviteOpen(false)} onSignIn={onSignIn} />}
    <div className="metrics-grid compact-metrics"><MetricCard icon="users" label="Total members" value="08" detail="Across this workspace" /><MetricCard icon="check" label="Active" value="07" detail="One pending invitation" tone="green" /><MetricCard icon="shield" label="Owner" value="01" detail="Owner controls stay protected" tone="purple" /></div>
    <Panel title="Workspace access" subtitle="Sample members · owner chooses each guest link’s access level">
      <div className="table-wrap"><table><thead><tr><th>MEMBER</th><th>ROLE</th><th>ACCESS</th><th>STATUS</th><th>GUEST LINK</th></tr></thead><tbody>{employees.map((person) => <tr key={person.email}><td><div className="person-cell"><Avatar name={person.name} /><div><strong>{person.name}</strong><span>{person.email}</span></div></div></td><td>{person.role === 'Owner' ? <Badge tone="gold">Owner</Badge> : <span className="table-text">{person.role}</span>}</td><td className="table-text">{person.access}</td><td><Badge tone={person.status === 'Active' || person.status === 'You' ? 'green' : 'neutral'} dot={person.status !== 'Invited'}>{person.status}</Badge></td><td>{person.role === 'Owner' ? <span className="table-text">Owner shares guest links</span> : memberLinks[person.name] ? <div className="member-share-result"><a href={memberLinks[person.name]} target="_blank" rel="noopener noreferrer">{memberLinks[person.name]}</a><button className="button button-secondary button-small member-share-button" onClick={() => copyMemberLink(person.name)}>Copy guest link</button></div> : sharingMember === person.name ? <form className="member-share-form" onSubmit={(event) => { event.preventDefault(); void createMemberLink(person.name, memberChannelUrl); }}><input type="url" required value={memberChannelUrl} onChange={(event) => setMemberChannelUrl(event.target.value)} placeholder="https://youtube.com/@channel" aria-label={person.name + ' public YouTube channel URL'} /><button className="button button-secondary button-small member-share-button" disabled={Boolean(busyMember)}>{busyMember === person.name ? 'Sharing…' : 'Share link'}</button></form> : <button className="button button-secondary button-small member-share-button" disabled={Boolean(busyMember)} onClick={() => { setSharingMember(person.name); setMemberChannelUrl(''); }}><Icon name="link" size={13} />Share guest link</button>}</td></tr>)}</tbody></table></div>
      <div className="table-footer"><span>Showing 4 of 8 sample members</span><div><button disabled aria-label="Previous page">‹</button><span>1</span><button onClick={() => notify('This sample table has one page.')}>›</button></div></div>
    </Panel>
    <div className="callout callout-gold"><span><Icon name="shield" /></span><div><strong>Owner-controlled access</strong><p>Only the signed-in owner can create or revoke guest links. Guest access cannot change account email, password, or security settings.</p></div><Badge tone="gold">OWNER CONTROL</Badge></div>
  </>;
}

function guestShareUrl(path: string): string {
  return window.location.protocol === 'file:' ? `${window.location.href.split('#')[0]}#${path}` : `${window.location.origin}${path}`;
}

type GuestLinkRow = { id: string; label: string; expiresAt: string; createdAt: string; oneTime: number; browserRestricted: number; guestNote: string; appSlug: string | null; accessMode: 'view_only' | 'workspace_editor'; status: string };
const publicTargetApps: Record<string, { label: string; placeholder: string }> = {
  youtube: { label: 'Public YouTube channel URL', placeholder: 'https://www.youtube.com/@yourchannel' },
  facebook: { label: 'Public Facebook page or profile URL', placeholder: 'https://www.facebook.com/yourpage' },
  whatsapp: { label: 'Public WhatsApp link', placeholder: 'https://wa.me/1234567890' },
  chatgpt: { label: 'Public ChatGPT URL', placeholder: 'https://chatgpt.com/g/your-public-gpt' },
  gemini: { label: 'Public Google Gemini URL', placeholder: 'https://gemini.google.com/' },
  instagram: { label: 'Public Instagram URL', placeholder: 'https://www.instagram.com/yourprofile' },
  snapchat: { label: 'Public Snapchat URL', placeholder: 'https://www.snapchat.com/add/yourname' },
  phonepe: { label: 'Public PhonePe URL', placeholder: 'https://www.phonepe.com/' },
  meesho: { label: 'Public Meesho URL', placeholder: 'https://www.meesho.com/' },
  flipkart: { label: 'Public Flipkart URL', placeholder: 'https://www.flipkart.com/' },
  'amazon-shopping': { label: 'Public Amazon URL', placeholder: 'https://www.amazon.in/' },
  'google-pay': { label: 'Public Google Pay URL', placeholder: 'https://pay.google.com/' },
  paytm: { label: 'Public Paytm URL', placeholder: 'https://paytm.com/' },
  navi: { label: 'Public Navi URL', placeholder: 'https://navi.com/' },
  telegram: { label: 'Public Telegram URL', placeholder: 'https://t.me/yourchannel' },
  spotify: { label: 'Public Spotify URL', placeholder: 'https://open.spotify.com/' },
  netflix: { label: 'Public Netflix URL', placeholder: 'https://www.netflix.com/' },
  'google-maps': { label: 'Public Google Maps URL', placeholder: 'https://maps.google.com/' },
  gmail: { label: 'Public Gmail URL', placeholder: 'https://mail.google.com/' },
  chrome: { label: 'Public Google Chrome URL', placeholder: 'https://www.google.com/chrome/' },
  'google-drive': { label: 'Public Google Drive URL', placeholder: 'https://drive.google.com/' },
  truecaller: { label: 'Public Truecaller URL', placeholder: 'https://www.truecaller.com/' },
  canva: { label: 'Public Canva URL', placeholder: 'https://www.canva.com/' },
  jiohotstar: { label: 'Public JioHotstar URL', placeholder: 'https://www.hotstar.com/' },
  uber: { label: 'Public Uber URL', placeholder: 'https://www.uber.com/' },
  swiggy: { label: 'Public Swiggy URL', placeholder: 'https://www.swiggy.com/' },
  zomato: { label: 'Public Zomato URL', placeholder: 'https://www.zomato.com/' },
  myntra: { label: 'Public Myntra URL', placeholder: 'https://www.myntra.com/' },
  linkedin: { label: 'Public LinkedIn URL', placeholder: 'https://www.linkedin.com/in/yourprofile' },
  x: { label: 'Public X URL', placeholder: 'https://x.com/yourprofile' },
  pinterest: { label: 'Public Pinterest URL', placeholder: 'https://www.pinterest.com/yourprofile' },
  reddit: { label: 'Public Reddit URL', placeholder: 'https://www.reddit.com/user/yourname' },
  discord: { label: 'Public Discord URL', placeholder: 'https://discord.com/invite/yourinvite' },
  zoom: { label: 'Public Zoom URL', placeholder: 'https://zoom.us/' },
  'microsoft-teams': { label: 'Public Microsoft Teams URL', placeholder: 'https://teams.microsoft.com/' },
  'myjio': { label: 'Public MyJio URL', placeholder: 'https://www.jio.com/' },
  'airtel-thanks': { label: 'Public Airtel Thanks URL', placeholder: 'https://www.airtel.in/' },
  'irctc-rail-connect': { label: 'Public IRCTC Rail Connect URL', placeholder: 'https://www.irctc.co.in/' },
  'ola': { label: 'Public Ola URL', placeholder: 'https://www.ola.com/' },
  'rapido': { label: 'Public Rapido URL', placeholder: 'https://www.rapido.bike/' },
  'bookmyshow': { label: 'Public BookMyShow URL', placeholder: 'https://in.bookmyshow.com/' },
  'ajio': { label: 'Public AJIO URL', placeholder: 'https://www.ajio.com/' },
  'nykaa': { label: 'Public Nykaa URL', placeholder: 'https://www.nykaa.com/' },
  'tata-1mg': { label: 'Public Tata 1mg URL', placeholder: 'https://www.1mg.com/' },
  'practo': { label: 'Public Practo URL', placeholder: 'https://www.practo.com/' },
  'groww': { label: 'Public Groww URL', placeholder: 'https://groww.in/' },
  'zerodha-kite': { label: 'Public Zerodha Kite URL', placeholder: 'https://zerodha.com/' },
  'cred': { label: 'Public CRED URL', placeholder: 'https://cred.club/' },
  'bajaj-finserv': { label: 'Public Bajaj Finserv URL', placeholder: 'https://www.bajajfinserv.in/' },
  'google-photos': { label: 'Public Google Photos URL', placeholder: 'https://photos.google.com/' },
  'google-calendar': { label: 'Public Google Calendar URL', placeholder: 'https://calendar.google.com/' },
  'google-meet': { label: 'Public Google Meet URL', placeholder: 'https://meet.google.com/' },
  'google-keep': { label: 'Public Google Keep URL', placeholder: 'https://keep.google.com/' },
  'microsoft-outlook': { label: 'Public Microsoft Outlook URL', placeholder: 'https://outlook.live.com/' },
  'adobe-acrobat': { label: 'Public Adobe Acrobat Reader URL', placeholder: 'https://www.adobe.com/acrobat/' },
  'adobe-lightroom': { label: 'Public Adobe Lightroom URL', placeholder: 'https://lightroom.adobe.com/' },
  'capcut': { label: 'Public CapCut URL', placeholder: 'https://www.capcut.com/' },
  'picsart': { label: 'Public Picsart URL', placeholder: 'https://picsart.com/' },
  'snapseed': { label: 'Public Snapseed URL', placeholder: 'https://snapseed.com/' },
  'inshot': { label: 'Public InShot URL', placeholder: 'https://inshot.com/' },
  'kinemaster': { label: 'Public KineMaster URL', placeholder: 'https://www.kinemaster.com/' },
  'duolingo': { label: 'Public Duolingo URL', placeholder: 'https://www.duolingo.com/' },
  'coursera': { label: 'Public Coursera URL', placeholder: 'https://www.coursera.org/' },
  'udemy': { label: 'Public Udemy URL', placeholder: 'https://www.udemy.com/' },
  'khan-academy': { label: 'Public Khan Academy URL', placeholder: 'https://www.khanacademy.org/' },
  'audible': { label: 'Public Audible URL', placeholder: 'https://www.audible.in/' },
  'amazon-music': { label: 'Public Amazon Music URL', placeholder: 'https://music.amazon.in/' },
  'youtube-music': { label: 'Public YouTube Music URL', placeholder: 'https://music.youtube.com/' },
  'jiosaavn': { label: 'Public JioSaavn URL', placeholder: 'https://www.jiosaavn.com/' },
  'gaana': { label: 'Public Gaana URL', placeholder: 'https://gaana.com/' },
  'mx-player': { label: 'Public MX Player URL', placeholder: 'https://www.mxplayer.in/' },
  'sony-liv': { label: 'Public Sony LIV URL', placeholder: 'https://www.sonyliv.com/' },
  'zee5': { label: 'Public ZEE5 URL', placeholder: 'https://www.zee5.com/' },
  'prime-video': { label: 'Public Amazon Prime Video URL', placeholder: 'https://www.primevideo.com/' },
  'google-tv': { label: 'Public Google TV URL', placeholder: 'https://tv.google/' },
  'blinkit': { label: 'Public Blinkit URL', placeholder: 'https://blinkit.com/' },
  'zepto': { label: 'Public Zepto URL', placeholder: 'https://www.zeptonow.com/' },
  'bigbasket': { label: 'Public bigbasket URL', placeholder: 'https://www.bigbasket.com/' },
  'tata-neu': { label: 'Public Tata Neu URL', placeholder: 'https://www.tataneu.com/' },
  'makemytrip': { label: 'Public MakeMyTrip URL', placeholder: 'https://www.makemytrip.com/' },
  'redbus': { label: 'Public redBus URL', placeholder: 'https://www.redbus.in/' },
  'google-authenticator': { label: 'Public Google Authenticator URL', placeholder: 'https://myaccount.google.com/' },
  'microsoft-authenticator': { label: 'Public Microsoft Authenticator URL', placeholder: 'https://www.microsoft.com/' },
  'bitwarden': { label: 'Public Bitwarden URL', placeholder: 'https://bitwarden.com/' },
  'amazon-alexa': { label: 'Public Amazon Alexa URL', placeholder: 'https://alexa.amazon.com/' },
};

type GuestLinkCreated = { id: string; url: string; token: string; expiresAt: string; oneTime: boolean; accessMode: 'view_only' | 'workspace_editor' };

export type GuestDraft = {
  label: string;
  appSlug: string;
  appTargetUrl: string;
  hours: string;
  oneTime: boolean;
  browserRestricted: boolean;
  showName: boolean;
  showMemberSince: boolean;
  accessMode: 'view_only' | 'workspace_editor';
};

export function GuestsView({ draft, notify, onSignIn }: {
  draft: Partial<GuestDraft>;
  notify: (message: string) => void;
  onSignIn: (draft: GuestDraft) => void;
}) {
  const [links, setLinks] = useState<GuestLinkRow[]>([]);
  const [label, setLabel] = useState(draft.label ?? '');
  const appSlug = draft.appSlug ?? '';
  const [appTargetUrl, setAppTargetUrl] = useState(draft.appTargetUrl ?? '');
  const targetConfig = publicTargetApps[appSlug];
  const [hours, setHours] = useState(draft.hours ?? '24');
  const [oneTime, setOneTime] = useState(draft.oneTime ?? false);
  const [browserRestricted, setBrowserRestricted] = useState(draft.browserRestricted ?? false);
  const [showName, setShowName] = useState(draft.showName ?? true);
  const [showMemberSince, setShowMemberSince] = useState(draft.showMemberSince ?? false);
  const [accessMode, setAccessMode] = useState(draft.accessMode ?? 'view_only');
  const [created, setCreated] = useState<GuestLinkCreated | null>(null);
  const [error, setError] = useState('');
  const [authRequired, setAuthRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revoking, setRevoking] = useState<string | null>(null);
  async function load(signal?: AbortSignal) {
    try {
      const res = await protectedFetch('/api/guest-links', { credentials: 'same-origin', signal });
      const data = await res.json();
      if (signal?.aborted) return;
      if (res.status === 401) { setAuthRequired(true); setLinks([]); return; }
      if (!res.ok) throw new Error(data.error?.message || 'Could not load guest links.');
      setAuthRequired(false);
      setLinks(data.links);
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : 'Could not load guest links.');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, []);

  function signInAndReturn() {
    onSignIn({ label, appSlug, appTargetUrl, hours, oneTime, browserRestricted, showName, showMemberSince, accessMode });
  }
  const mutationPending = loading || busy || revoking !== null || authRequired;
  const cannotCreate = mutationPending || !label.trim() || Boolean(targetConfig && !appTargetUrl.trim()) || (!appSlug && !showName && !showMemberSince);

  async function create() {
    if (cannotCreate) return;
    setBusy(true);
    setError('');
    try {
      const res = await protectedFetch('/api/guest-links', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label,
          expiresInHours: Number(hours),
          oneTime,
          browserRestricted,
          accessMode,
          ...(!appSlug ? { showName, showMemberSince } : {}),
          ...(appSlug ? { appSlug } : {}),
          ...(appTargetUrl.trim() ? { appTargetUrl: appTargetUrl.trim() } : {}),
        }),
      });
      if (res.status === 401) {
        setAuthRequired(true);
        setLinks([]);
        throw new Error('Sign in to your VOUX ID account before creating a guest link.');
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Could not create link.');
      setCreated(data);
      setLabel('');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create guest link.');
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    if (mutationPending) return;
    setRevoking(id);
    setError('');
    try {
      const res = await protectedFetch('/api/guest-links/' + encodeURIComponent(id), { method: 'DELETE', credentials: 'same-origin' });
      if (res.status === 401) {
        setAuthRequired(true);
        setLinks([]);
        throw new Error('Sign in to revoke guest links.');
      }
      if (!res.ok) throw new Error('Could not revoke link.');
      if (created?.id === id) setCreated(null);
      setLinks((current) => current.map((link) => link.id === id ? { ...link, status: 'revoked' } : link));
      notify('Guest link revoked.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not revoke link.');
    } finally {
      setRevoking(null);
    }
  }
  const canRevoke = (link: GuestLinkRow) =>
    link.status === 'active' || link.status === 'used';
  const active = links.filter(canRevoke).length;
  return <>
    <PageHeading eyebrow="SHARED ACCESS" title="Guest access" description={appSlug ? `Share a public ${appSlug.replaceAll('-', ' ')} destination with view-only access. Guests cannot use the owner’s account to edit or publish.` : 'Choose view-only or workspace-editor access for each link. Personal account settings stay protected.'} action={authRequired ? <Button onClick={signInAndReturn}><Icon name="lock" size={15} /> Sign in to continue</Button> : undefined} />
    <div className="callout callout-blue"><span><Icon name="shield" /></span><div><strong>{authRequired ? 'Sign in to manage guest links' : appSlug ? 'View-only app access' : 'Link permissions'}</strong><p>{authRequired ? 'Guest links belong to your account. Sign in first; you will return here with your app name kept in the form.' : appSlug ? 'Guests are sent to the selected app’s public destination. Your VOUX login, personal settings, and editing controls are never shared.' : 'The selected permission is saved per link. Account email, password, and security settings stay locked.'}</p></div>{authRequired ? <Button variant="secondary" onClick={signInAndReturn}>Sign in</Button> : <Badge tone="green">SERVER ENFORCED</Badge>}</div>
    <div className="metrics-grid compact-metrics"><MetricCard icon="link" label="Total links" value={String(links.length).padStart(2,'0')} detail="Your share links" /><MetricCard icon="check" label="Active now" value={String(active).padStart(2,'0')} detail="Can be revoked instantly" tone="green" /><MetricCard icon="clock" label="Links expiring soon" value={String(links.filter((l) => canRevoke(l) && new Date(l.expiresAt).getTime() - Date.now() < 86400000).length).padStart(2,'0')} detail="Expire within 24 hours" tone="blue" /></div>
    <Panel title="Create a secure link" subtitle="Guest sessions expire after 15 minutes of inactivity. First-browser links stay with the browser that opens them.">
      <form onSubmit={(event) => { event.preventDefault(); void create(); }}>
      {targetConfig && <label className="guest-youtube-target">{targetConfig.label}<input type="url" value={appTargetUrl} onChange={(e) => setAppTargetUrl(e.target.value)} placeholder={targetConfig.placeholder} required /><small>Enter a public URL on this app’s official website.</small></label>}<div className="guest-create-form"><label>Link name<input value={label} maxLength={80} required onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Portfolio review" /></label><label>Expires in<select value={hours} onChange={(e) => setHours(e.target.value)}><option value="1">1 hour</option><option value="24">24 hours</option><option value="72">3 days</option><option value="168">7 days</option></select></label><label className="guest-onetime"><input type="checkbox" checked={oneTime} onChange={(e) => setOneTime(e.target.checked)} />One-time link</label><label className="guest-onetime"><input type="checkbox" checked={browserRestricted} onChange={(e) => setBrowserRestricted(e.target.checked)} />First browser only</label></div>
      {appSlug ? <div className="guest-youtube-readonly">Read-only public app access · editing and publishing are unavailable.</div> : <fieldset className="guest-permissions"><legend>Guest permissions · owner decides</legend>
        <label className={`guest-permission-option ${accessMode === 'view_only' ? 'selected' : ''}`}><input type="radio" name="guest-access-mode" checked={accessMode === 'view_only'} onChange={() => setAccessMode('view_only')} /><span><strong>View only</strong><small>Guest can view shared information. No editing or publishing.</small></span></label>
        <label className={`guest-permission-option ${accessMode === 'workspace_editor' ? 'selected' : ''}`}><input type="radio" name="guest-access-mode" checked={accessMode === 'workspace_editor'} onChange={() => setAccessMode('workspace_editor')} /><span><strong>Workspace editor</strong><small>Guest can edit a note attached to this link. All owner profile fields stay locked.</small></span></label>
        <label className="guest-onetime"><input type="checkbox" checked={showName}
          onChange={(event) => setShowName(event.target.checked)} />Show display name</label>
        <label className="guest-onetime"><input type="checkbox" checked={showMemberSince}
          onChange={(event) => setShowMemberSince(event.target.checked)} />Show member-since date</label>
      </fieldset>}
      <Button type="submit" disabled={cannotCreate}><Icon name="plus" size={16} />{busy ? 'Creating…' : 'Create link'}</Button>
      </form>
      {created && <div className="guest-created" role="status"><div><strong>Link created. Copy it now; it will not be shown again.</strong><a className="guest-share-url" href={guestShareUrl(created.url)} target="_blank" rel="noopener noreferrer">{guestShareUrl(created.url)}</a></div><Button variant="secondary" onClick={async () => { try { await navigator.clipboard.writeText(guestShareUrl(created.url)); notify('Secure link copied.'); } catch { notify('Copy failed. Select the link to copy it.'); } }}>Copy link</Button></div>}
      {error && <p className="guest-error" role="alert">{error}</p>}
    </Panel>
    <Panel title="Your guest links" subtitle="Revoke a link to end access, including editing access after a one-time link has been opened.">
      {loading ? <p role="status">Loading guest links…</p> : links.length ? <div className="table-wrap"><table className="guest-table"><thead><tr><th>LINK</th><th>ACCESS</th><th>EXPIRES</th><th>STATUS</th><th aria-label="Actions" /></tr></thead><tbody>{links.map((link) => <tr key={link.id}><td><div className="guest-name"><strong>{link.label}</strong><span>{link.appSlug ? link.appSlug.replaceAll('-', ' ') : link.accessMode === 'workspace_editor' ? 'Workspace editor' : 'View-only profile'}{link.oneTime ? ' · One-time' : ''}{link.browserRestricted ? ' · First browser only' : ''}</span>{link.guestNote && <small className="guest-owner-note">{link.guestNote}</small>}</div></td><td className="table-text">{link.accessMode === 'workspace_editor' ? 'Workspace editor' : 'View only'}</td><td><span className="table-text">{new Date(link.expiresAt).toLocaleString()}</span><small className="table-subtext">Created {new Date(link.createdAt).toLocaleDateString()}</small></td><td><Badge tone={link.status === 'active' ? 'green' : link.status === 'expired' ? 'neutral' : 'gold'} dot>{link.status}</Badge></td><td>{canRevoke(link) && <button className="button button-secondary button-small" disabled={mutationPending} onClick={() => void revoke(link.id)}>{revoking === link.id ? 'Revoking…' : 'Revoke'}</button>}</td></tr>)}</tbody></table></div> : <EmptyState title="No guest links yet" description="Create a time-limited link to share a safe, view-only profile." icon="link" />}
    </Panel>
  </>;
}

type DirectoryApp = { slug: string; name: string; category: string; desc: string; icon: string; color: string; externalUrl?: string; imageUrl?: string };
function AppLogo({ app }: { app: DirectoryApp }) {
  if (app.slug === 'youtube') return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 31 31 0 0 0 0 12a31 31 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1A31 31 0 0 0 24 12a31 31 0 0 0-.5-5.8ZM9.6 15.6V8.4l6.3 3.6-6.3 3.6Z"/></svg>;
  if (app.slug === 'facebook') return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M13.5 21v-8.2h2.8l.4-3.2h-3.2v-2c0-.9.3-1.5 1.6-1.5h1.7V3.2c-.3 0-1.3-.2-2.5-.2-2.5 0-4.2 1.5-4.2 4.3v2.3H7.3v3.2h2.8V21h3.4Z"/></svg>;
  if (app.slug === 'whatsapp') return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a9.8 9.8 0 0 0-8.4 14.8L2 22l5.4-1.4A10 10 0 1 0 12 2Zm0 18a8 8 0 0 1-4.1-1.1l-.3-.2-3.2.8.9-3.1-.2-.3A8 8 0 1 1 12 20Zm4.4-6c-.2-.1-1.5-.8-1.8-.9-.2-.1-.4-.1-.6.1-.2.2-.7.9-.9 1-.2.2-.3.2-.6.1-.3-.1-1.1-.4-2.1-1.3-.8-.7-1.3-1.6-1.4-1.8-.1-.3 0-.4.1-.5l.4-.5.3-.4c.1-.2.1-.3 0-.5-.1-.1-.6-1.4-.8-1.9-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.5.1-.7.3-.2.2-.9.9-.9 2.1s.9 2.4 1 2.6c.1.2 1.8 2.8 4.3 3.8.6.2 1 .4 1.4.5.6.2 1.1.2 1.5.1.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2-.1-.1-.2-.2-.5-.3Z"/></svg>;
  return <span>{app.icon}</span>;
}

const appIconExtensions: Record<string, string> = { 'google-maps': 'jpg', meesho: 'jpg', myntra: 'jpg', reddit: 'jpg', spotify: 'jpg', x: 'jpg', bigbasket: 'jpg', 'makemytrip': 'jpg', 'tata-neu': 'jpg', zee5: 'jpg' };

const appDirectory: DirectoryApp[] = [
  { slug: 'youtube', name: 'YouTube', category: 'Video & entertainment', desc: 'Watch videos, music, live streams and creator channels.', icon: 'Y', color: 'youtube', imageUrl: '/app-icons/youtube.png', externalUrl: 'https://www.youtube.com/' },
  { slug: 'facebook', name: 'Facebook', category: 'Social networking', desc: 'Connect with people, communities, pages and events.', icon: 'f', color: 'facebook', imageUrl: '/app-icons/facebook.png', externalUrl: 'https://www.facebook.com/' },
  { slug: 'whatsapp', name: 'WhatsApp', category: 'Messaging', desc: 'Open WhatsApp on the web to message and call privately.', icon: 'W', color: 'whatsapp', imageUrl: '/app-icons/whatsapp.png', externalUrl: 'https://web.whatsapp.com/' },
  ...[
    ['chatgpt', 'ChatGPT', 'AI & productivity', 'Ask questions, write, brainstorm and work with AI.', 'C', 'https://chatgpt.com/'],
    ['gemini', 'Google Gemini', 'AI & productivity', 'Google’s AI assistant for writing, planning and research.', 'G', 'https://gemini.google.com/'],
    ['instagram', 'Instagram', 'Social networking', 'Share photos, videos, messages and reels.', 'I', 'https://www.instagram.com/'],
    ['snapchat', 'Snapchat', 'Social networking', 'Share moments and chat with friends.', 'S', 'https://web.snapchat.com/'],
    ['phonepe', 'PhonePe', 'Payments & finance', 'Make UPI payments, recharge and pay bills.', 'P'],
    ['meesho', 'Meesho', 'Shopping', 'Shop across fashion, home and everyday categories.', 'M', 'https://www.meesho.com/'],
    ['flipkart', 'Flipkart', 'Shopping', 'Shop for electronics, fashion, home and more.', 'F', 'https://www.flipkart.com/'],
    ['amazon-shopping', 'Amazon India', 'Shopping', 'Browse products, orders and daily deals.', 'A', 'https://www.amazon.in/'],
    ['google-pay', 'Google Pay', 'Payments & finance', 'Send money and make payments with UPI.', 'G'],
    ['paytm', 'Paytm', 'Payments & finance', 'Pay bills, recharge and use UPI payments.', 'P', 'https://paytm.com/'],
    ['navi', 'Navi', 'Payments & finance', 'Explore UPI, insurance and financial services.', 'N'],
    ['telegram', 'Telegram', 'Messaging', 'Message, call and join channels and groups.', 'T', 'https://web.telegram.org/'],
    ['spotify', 'Spotify', 'Music & audio', 'Listen to music, podcasts and playlists.', 'S', 'https://open.spotify.com/'],
    ['netflix', 'Netflix', 'Video & entertainment', 'Stream series, films and documentaries.', 'N', 'https://www.netflix.com/browse/'],
    ['google-maps', 'Google Maps', 'Travel & navigation', 'Find places, routes and local businesses.', 'M', 'https://www.google.com/maps/'],
    ['gmail', 'Gmail', 'Productivity', 'Read and manage email from Google.', 'G', 'https://mail.google.com/'],
    ['chrome', 'Google Chrome', 'Tools', 'Browse the web with Google Chrome.', 'C'],
    ['google-drive', 'Google Drive', 'Productivity', 'Store, share and access your files.', 'D', 'https://drive.google.com/'],
    ['truecaller', 'Truecaller', 'Communication', 'Identify calls and manage unwanted spam.', 'T', 'https://web.truecaller.com/'],
    ['canva', 'Canva', 'Creativity', 'Design presentations, posts, videos and more.', 'C', 'https://www.canva.com/'],
    ['jiohotstar', 'JioHotstar', 'Video & entertainment', 'Watch movies, shows, sports and live events.', 'J', 'https://www.hotstar.com/'],
    ['uber', 'Uber', 'Travel & navigation', 'Request rides and plan trips in your city.', 'U', 'https://m.uber.com/'],
    ['swiggy', 'Swiggy', 'Food & delivery', 'Order meals and groceries for delivery.', 'S', 'https://www.swiggy.com/'],
    ['zomato', 'Zomato', 'Food & delivery', 'Discover restaurants and order food online.', 'Z', 'https://www.zomato.com/'],
    ['myntra', 'Myntra', 'Shopping', 'Shop fashion, beauty and lifestyle products.', 'M', 'https://www.myntra.com/'],
    ['linkedin', 'LinkedIn', 'Professional', 'Build your professional network and find jobs.', 'L', 'https://www.linkedin.com/'],
    ['x', 'X', 'News & social', 'Follow conversations, news and communities.', 'X', 'https://x.com/'],
    ['pinterest', 'Pinterest', 'Creativity', 'Discover ideas and save inspiration.', 'P', 'https://www.pinterest.com/'],
    ['reddit', 'Reddit', 'News & social', 'Join communities and discussions on your interests.', 'R', 'https://www.reddit.com/'],
    ['discord', 'Discord', 'Communication', 'Chat and connect with communities.', 'D', 'https://discord.com/app/'],
    ['zoom', 'Zoom Workplace', 'Productivity', 'Join video meetings and collaborate online.', 'Z', 'https://app.zoom.us/wc/'],
    ['microsoft-teams', 'Microsoft Teams', 'Productivity', 'Chat, meet and collaborate with your team.', 'T', 'https://teams.microsoft.com/'],
    ['myjio', 'MyJio', 'Communication', 'Manage Jio services, accounts and recharges.', 'J', 'https://www.jio.com/selfcare/'],
    ['airtel-thanks', 'Airtel Thanks', 'Communication', 'Manage Airtel services, recharges and bills.', 'A', 'https://www.airtel.in/'],
    ['irctc-rail-connect', 'IRCTC Rail Connect', 'Travel & navigation', 'Book and manage train journeys in India.', 'I', 'https://www.irctc.co.in/'],
    ['ola', 'Ola', 'Travel & navigation', 'Find rides and travel around your city.', 'O'],
    ['rapido', 'Rapido', 'Travel & navigation', 'Book bike taxi, auto and cab rides.', 'R'],
    ['bookmyshow', 'BookMyShow', 'Entertainment', 'Discover and book movies, events and shows.', 'B', 'https://in.bookmyshow.com/'],
    ['ajio', 'AJIO', 'Shopping', 'Shop fashion, footwear and lifestyle products.', 'A', 'https://www.ajio.com/'],
    ['nykaa', 'Nykaa', 'Shopping', 'Explore beauty, wellness and fashion products.', 'N', 'https://www.nykaa.com/'],
    ['tata-1mg', 'Tata 1mg', 'Health & wellness', 'Find medicines, lab tests and healthcare services.', '1', 'https://www.1mg.com/'],
    ['practo', 'Practo', 'Health & wellness', 'Find doctors and book healthcare appointments.', 'P', 'https://www.practo.com/'],
    ['groww', 'Groww', 'Finance', 'Explore stocks, mutual funds and investments.', 'G', 'https://groww.in/'],
    ['zerodha-kite', 'Zerodha Kite', 'Finance', 'Track and trade investments with Zerodha.', 'Z', 'https://kite.zerodha.com/'],
    ['cred', 'CRED', 'Finance', 'Manage credit card payments and rewards.', 'C'],
    ['bajaj-finserv', 'Bajaj Finserv', 'Finance', 'Access payments and financial services.', 'B', 'https://www.bajajfinserv.in/'],
    ['google-photos', 'Google Photos', 'Productivity', 'Back up, organize and share photos and videos.', 'P', 'https://photos.google.com/'],
    ['google-calendar', 'Google Calendar', 'Productivity', 'Manage events, reminders and schedules.', 'C', 'https://calendar.google.com/'],
    ['google-meet', 'Google Meet', 'Communication', 'Make video calls and join meetings.', 'M', 'https://meet.google.com/'],
    ['google-keep', 'Google Keep', 'Productivity', 'Save notes, lists and reminders.', 'K', 'https://keep.google.com/'],
    ['microsoft-outlook', 'Microsoft Outlook', 'Productivity', 'Manage email, calendar and contacts.', 'O', 'https://outlook.live.com/'],
    ['adobe-acrobat', 'Adobe Acrobat Reader', 'Productivity', 'View, sign and share PDF documents.', 'A', 'https://acrobat.adobe.com/'],
    ['adobe-lightroom', 'Adobe Lightroom', 'Creativity', 'Edit photos with Lightroom tools and presets.', 'L', 'https://lightroom.adobe.com/'],
    ['capcut', 'CapCut', 'Creativity', 'Edit videos and create clips with creative tools.', 'C', 'https://www.capcut.com/editor/'],
    ['picsart', 'Picsart', 'Creativity', 'Edit photos and create designs and videos.', 'P', 'https://picsart.com/editor/'],
    ['snapseed', 'Snapseed', 'Creativity', 'Edit photos with precise image tools.', 'S'],
    ['inshot', 'InShot', 'Creativity', 'Edit videos and photos for social sharing.', 'I'],
    ['kinemaster', 'KineMaster', 'Creativity', 'Create and edit videos on your device.', 'K'],
    ['duolingo', 'Duolingo', 'Education', 'Learn languages with short interactive lessons.', 'D', 'https://www.duolingo.com/'],
    ['coursera', 'Coursera', 'Education', 'Learn skills through online courses and programs.', 'C', 'https://www.coursera.org/'],
    ['udemy', 'Udemy', 'Education', 'Explore online courses across many subjects.', 'U', 'https://www.udemy.com/'],
    ['khan-academy', 'Khan Academy', 'Education', 'Study math, science and other subjects.', 'K', 'https://www.khanacademy.org/'],
    ['audible', 'Audible', 'Music & audio', 'Listen to audiobooks and podcasts.', 'A', 'https://www.audible.in/'],
    ['amazon-music', 'Amazon Music', 'Music & audio', 'Stream songs, playlists and podcasts.', 'M', 'https://music.amazon.in/'],
    ['youtube-music', 'YouTube Music', 'Music & audio', 'Listen to songs, albums, mixes and music videos.', 'Y', 'https://music.youtube.com/'],
    ['jiosaavn', 'JioSaavn', 'Music & audio', 'Stream music, podcasts and curated playlists.', 'J', 'https://www.jiosaavn.com/'],
    ['gaana', 'Gaana', 'Music & audio', 'Listen to songs, radio and podcasts.', 'G', 'https://gaana.com/'],
    ['mx-player', 'MX Player', 'Video & entertainment', 'Watch videos and entertainment content.', 'M', 'https://www.mxplayer.in/'],
    ['sony-liv', 'Sony LIV', 'Video & entertainment', 'Stream shows, movies and live sports.', 'S', 'https://www.sonyliv.com/'],
    ['zee5', 'ZEE5', 'Video & entertainment', 'Watch movies, shows and live entertainment.', 'Z', 'https://www.zee5.com/'],
    ['prime-video', 'Amazon Prime Video', 'Video & entertainment', 'Stream movies, series and live events.', 'P', 'https://www.primevideo.com/'],
    ['google-tv', 'Google TV', 'Video & entertainment', 'Discover movies and shows across your services.', 'T'],
    ['blinkit', 'Blinkit', 'Shopping & delivery', 'Order groceries and essentials for quick delivery.', 'B', 'https://blinkit.com/'],
    ['zepto', 'Zepto', 'Shopping & delivery', 'Order groceries and everyday essentials.', 'Z', 'https://www.zeptonow.com/'],
    ['bigbasket', 'bigbasket', 'Shopping & delivery', 'Shop groceries and household essentials online.', 'B', 'https://www.bigbasket.com/'],
    ['tata-neu', 'Tata Neu', 'Shopping & services', 'Explore shopping, travel and Tata services.', 'T', 'https://www.tataneu.com/'],
    ['makemytrip', 'MakeMyTrip', 'Travel & navigation', 'Plan flights, hotels, buses and holidays.', 'M', 'https://www.makemytrip.com/'],
    ['redbus', 'redBus', 'Travel & navigation', 'Search and book bus and train tickets.', 'R', 'https://www.redbus.in/'],
    ['google-authenticator', 'Google Authenticator', 'Security', 'Generate verification codes for sign-in.', 'G'],
    ['microsoft-authenticator', 'Microsoft Authenticator', 'Security', 'Verify sign-ins and manage work accounts.', 'M'],
    ['bitwarden', 'Bitwarden', 'Security', 'Store and manage passwords securely.', 'B', 'https://vault.bitwarden.com/'],
    ['amazon-alexa', 'Amazon Alexa', 'Tools', 'Control Alexa devices and manage smart home settings.', 'A', 'https://alexa.com/'],
  ].map(([slug, name, category, desc, icon, externalUrl]) => ({
    slug, name, category, desc, icon, color: 'blue',
    imageUrl: '/app-icons/' + slug + '.' + (appIconExtensions[slug] || 'png'),
    externalUrl,
  })),
];

export function AppsView({ notify, onGuestAccess }: { notify: (message: string) => void; onGuestAccess: (draft: Partial<GuestDraft>) => void }) {
  const [filter, setFilter] = useState('All apps');
  const [query, setQuery] = useState('');
  const [launching, setLaunching] = useState<string | null>(null);
  const [installedIds, setInstalledIds] = useState<Set<string> | null>(null);
  const localLauncher = import.meta.env.DEV &&
    ['127.0.0.1:5173', 'localhost:5173'].includes(window.location.host);

  useEffect(() => {
    if (!localLauncher) return;
    let activeRequest: AbortController | undefined;

    async function refreshInstalledApps() {
      if (document.visibilityState !== 'visible') return;
      activeRequest?.abort();
      const controller = new AbortController();
      activeRequest = controller;
      try {
        const response = await fetch('/__voux/android-launch?action=status&format=installed', {
          method: 'POST',
          headers: { 'X-VOUX-Launch': '1' },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]),
        });
        if (!response.ok) throw new Error('Installation status unavailable');
        const { installedIds } = await response.json() as { installedIds: string[] };
        if (!controller.signal.aborted) setInstalledIds(new Set(installedIds));
      } catch {
        if (!controller.signal.aborted) setInstalledIds(null);
      }
    }

    void refreshInstalledApps();
    document.addEventListener('visibilitychange', refreshInstalledApps);
    return () => {
      activeRequest?.abort();
      document.removeEventListener('visibilitychange', refreshInstalledApps);
    };
  }, [localLauncher]);

  async function openInstalledApp(app: DirectoryApp) {
    if (!localLauncher) {
      notify('Open VOUX ID on your Android device at localhost to launch installed apps.');
      return;
    }

    setLaunching(app.slug);
    try {
      const id = encodeURIComponent(directoryLaunchId(app.slug));
      const response = await fetch(`/__voux/android-launch?app=${id}`, {
        method: 'POST',
        headers: { 'X-VOUX-Launch': '1' },
        signal: AbortSignal.timeout(20000),
      });
      const { message } = await response.json() as { message: string };
      notify(response.status === 404
        ? `${app.name} isn't installed. Please install it on this device, then tap Open again.`
        : message);
    } catch {
      notify('The Android launcher did not respond. Try opening the app from your Android app drawer.');
    } finally {
      setLaunching(null);
    }
  }

  const shown = appDirectory.filter((app) => {
    const matchesFilter = filter === 'All apps' || Boolean(app.externalUrl);
    const matchesQuery = `${app.name} ${app.category} ${app.desc}`.toLowerCase().includes(query.trim().toLowerCase());
    return matchesFilter && matchesQuery;
  });
  return <>
    <PageHeading eyebrow="YOUR ECOSYSTEM" title="Apps & websites" description="Open available web apps and websites directly in your browser." />
    <div className="directory-toolbar"><div className="search-field"><Icon name="search" size={16} /><input aria-label="Search apps" placeholder="Search apps and websites" value={query} onChange={(event) => setQuery(event.target.value)} /></div><div className="segmented-control" role="group" aria-label="Directory filter">{['All apps', 'Browser available'].map((item) => <button key={item} className={filter === item ? 'active' : ''} aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>)}</div></div>
    <div className="directory-count"><span>{shown.length} {shown.length === 1 ? 'app or website' : 'apps and websites'}</span><span>Popular picks · India</span></div>
    {shown.length ? <div className="app-grid">{shown.map((app) => {
      const appMissing = installedIds !== null && !installedIds.has(directoryLaunchId(app.slug));
      const logo = <span className={`app-symbol app-${app.color}`}>{app.imageUrl ? <img src={app.imageUrl} alt="" loading="lazy" /> : <AppLogo app={app} />}</span>;
      return <article className="app-card" key={app.slug}>
        <div className="app-card-top">
          {app.externalUrl
            ? <a className="app-launch-icon" href={app.externalUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open ${app.name} with browser`}>{logo}</a>
            : logo}
          <button className="more-button" aria-label={`More about ${app.name}`} onClick={() => notify('Directory actions are visual only.')}><Icon name="more" /></button>
        </div>
        <span className="eyebrow app-category">{app.category}</span>
        <h2>{app.name}</h2>
        <p>{app.desc}</p>
        <div className="app-card-bottom">
          <div className="app-card-actions">
            <button type="button" className={`app-action-open${appMissing ? ' app-action-dimmed' : ''}`} disabled={launching !== null} aria-label={appMissing ? `Open ${app.name} (not installed)` : `Open installed ${app.name}`} title={appMissing ? 'App is not installed' : undefined} onClick={() => void openInstalledApp(app)}>
              {launching === app.slug ? 'Opening…' : 'Open'}
            </button>
            {app.externalUrl
              ? <a className="app-action-open" href={app.externalUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open with Browser: ${app.name}`}>Open with Browser</a>
              : <button type="button" className="app-action-open" disabled>Open with Browser · Unavailable</button>}
            <button className="app-action-guest" title={`Create a temporary guest link to ${app.name}`} onClick={() => {
              onGuestAccess({ label: app.name + ' guest', appSlug: app.slug });
              notify('Create a guest link that opens ' + app.name + '.');
            }}>Guest link</button>
          </div>
        </div>
      </article>;
    })}</div> : <EmptyState title="No destinations found" description="Try a different search or switch the directory filter." icon="search" />}
  </>;
}

export function PublicAppView() {
  const slug = window.location.pathname.split('/').filter(Boolean)[1] || '';
  const app = appDirectory.find((item) => item.slug === slug);
  if (!app) return <main className="public-app-page"><section className="public-app-card"><span className="eyebrow">VOUX ID · PUBLIC PREVIEW</span><h1>Website not found</h1><p>This demo destination is unavailable.</p><a className="button button-secondary" href="/">Back to VOUX ID</a></section></main>;
  return <main className="public-app-page"><header className="public-app-nav"><a className="brand-lockup" href="/"><span className="brand-mark">V</span><span>VOUX<span className="brand-light"> ID</span></span></a><span className="public-access-label"><i /> PUBLIC · NO SIGN-IN</span></header><section className="public-app-hero"><span className={`app-symbol app-${app.color} public-app-symbol`}>{app.imageUrl ? <img src={app.imageUrl} alt="" /> : app.icon}</span><span className="eyebrow">{app.category.toUpperCase()} · PUBLIC PREVIEW</span><h1>Welcome to<br /><em>{app.name}</em></h1><p>{app.desc} Explore this sample destination directly. You do not need a VOUX ID session to open this page.</p><a className="button button-secondary" href="/apps">Back to Apps & websites <Icon name="arrow" size={15} /></a></section><section className="public-app-info"><div><Icon name="globe" size={17} /><strong>Open access</strong><span>This page is available without signing in.</span></div><div><Icon name="shield" size={17} /><strong>Preview only</strong><span>This destination is sample content, not a connected third-party service.</span></div></section><footer className="public-app-footer">VOUX ID · Public destination preview</footer></main>;
}

export function DevicesView({ user, checking, onSignIn, onSessionEnded }: {
  user: AuthUser | null;
  checking: boolean;
  onSignIn: () => void;
  onSessionEnded: (message: string) => void;
}) {
  const [data, setData] = useState<SessionList | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const userId = user?.id;

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void authApi.sessions().then((list) => {
      if (active) setData(list);
    }).catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : 'Could not load sessions.');
    });
    return () => { active = false; };
  }, [userId]);

  async function update(action?: () => Promise<void>, endsSession = false) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action?.();
      if (endsSession) {
        onSessionEnded('You signed out on all devices.');
        return;
      }
      setData(await authApi.sessions());
    } catch (failure) {
      if (failure instanceof AuthApiError && failure.status === 401) {
        onSessionEnded('Your session ended. Sign in again to continue.');
      } else {
        setError(failure instanceof Error ? failure.message : 'Could not update sessions.');
      }
    } finally {
      setBusy(false);
    }
  }

  return <>
    <PageHeading eyebrow="ACCESS MANAGEMENT" title="Devices & sessions"
      description="Review and revoke active sign-in sessions."
      action={user && <Button variant="secondary" disabled={busy} onClick={() => void update()}>
        <Icon name="refresh" size={15} /> Refresh list
      </Button>} />
    {checking ? <p role="status">Checking your session…</p> : !user ? (
      <Button onClick={onSignIn}>Sign in to manage sessions</Button>
    ) : <>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading sessions…</p>}
      {data && <>
        <Panel title="Active sessions" subtitle={`${data.sessions.length} signed in · Device labels come from browser information`}>
          <div className="device-list">
            {data.sessions.map((session) => <div className="device-row" key={session.id}>
              <span className="device-icon"><Icon name="devices" size={19} /></span>
              <div className="device-main">
                <div><strong>{sessionDevice(session.userAgent)}</strong>
                  {session.current && <Badge tone="green" dot>Current session</Badge>}</div>
                {session.sourceNetwork && <span>Sign-in network {session.sourceNetwork}</span>}
                {session.countryCode && <span>Approximate country {session.countryCode}{session.networkType && session.networkType !== 'direct'
                  ? ` · ${session.networkType.toUpperCase()}` : ''}</span>}
                <time dateTime={session.lastSeenAt}>Last active {new Date(session.lastSeenAt).toLocaleString()}</time>
              </div>
              {!session.current && <Button variant="secondary" disabled={busy}
                onClick={() => void update(() => authApi.revokeSession(session.id))}>Revoke</Button>}
            </div>)}
          </div>
        </Panel>
        <Panel title="Session controls" subtitle="Sessions expire after 30 minutes of inactivity or seven days.">
          <div className="device-list">
            <div className="device-row">
              <div className="device-main"><strong>Single-device mode</strong>
                <span>{data.singleDevice ? 'Enabled. A new sign-in replaces the current session.' : 'Disabled. Enabling this signs out other sessions.'}</span></div>
              <Button variant="secondary" disabled={busy} onClick={() => void update(() => authApi.setSingleDevice(!data.singleDevice))}>
                {data.singleDevice ? 'Disable' : 'Enable'}
              </Button>
            </div>
            <div className="device-row">
              <div className="device-main"><strong>Sign out on all devices</strong><span>This includes your current session.</span></div>
              <Button variant="secondary" disabled={busy} onClick={() => {
                if (window.confirm('Sign out on all devices, including this one?')) void update(authApi.logoutAll, true);
              }}>Sign out everywhere</Button>
            </div>
          </div>
        </Panel>
      </>}
    </>}
  </>;
}

const auditLabels: Record<string, string> = {
  guest_view: 'Guest link opened',
  guest_created: 'Guest link created',
  guest_revoked: 'Guest link revoked',
  guest_profile_updated: 'Guest updated profile',
  guest_note_updated: 'Guest updated share note',
  login_blocked_frozen: 'Sign-in blocked by account freeze',
  login_blocked_schedule: 'Sign-in blocked by login hours',
  reset_send_accepted: 'Reset email accepted by provider',
  reset_send_failed: 'Reset email delivery failed',
};
const auditLabel = (event: string) => auditLabels[event] ?? (event[0].toUpperCase() + event.slice(1)).replaceAll('_', ' ');

export function ActivityView({ signedIn, checking, onSignIn }: { signedIn: boolean; checking: boolean; onSignIn: () => void }) {
  const [data, setData] = useState<AuditPage | null>(null);
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!signedIn) return;
    let current = true;
    authApi.audit().then((page) => {
      if (current) { setData(page); setError(''); }
    }).catch(() => { if (current) setError('Could not load the activity log.'); });
    return () => { current = false; };
  }, [signedIn, refresh]);

  async function loadMore(before: number) {
    if (loadingMore) return;
    setLoadingMore(true);
    setError('');
    try {
      const page = await authApi.audit(before);
      setData((previous) => ({ events: [...(previous?.events ?? []), ...page.events], nextBefore: page.nextBefore }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not load more events.');
    } finally {
      setLoadingMore(false);
    }
  }

  return <>
    <PageHeading eyebrow="ACCOUNT HISTORY" title="Activity log" description="Sign-ins, account changes, security events and guest-link activity."
      action={signedIn && <Button variant="secondary" disabled={loadingMore} onClick={() => setRefresh((revision) => revision + 1)}>Refresh</Button>} />
    {checking ? <p role="status">Checking your session…</p> : !signedIn ? (
      <Button onClick={onSignIn}>Sign in to view activity</Button>
    ) : <Panel title="Account events" subtitle="Events recorded within the last 90 days.">
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading account events…</p>}
      {data && (data.events.length ? <ul className="security-data-list">
        {data.events.map(({ id, event, occurredAt }) => <li key={id}>
          <strong>{auditLabel(event)}</strong>
          <time dateTime={occurredAt}>{new Date(occurredAt).toLocaleString()}</time>
        </li>)}
      </ul> : <p>No recorded events yet.</p>)}
      {data?.nextBefore != null && <Button variant="secondary" disabled={loadingMore}
        onClick={() => void loadMore(data.nextBefore!)}>{loadingMore ? 'Loading…' : 'Load more'}</Button>}
    </Panel>}
  </>;
}

export function DemoEmptyView({ onReset }: { onReset: () => void }) {
  return <div className="state-page"><EmptyState title="Nothing to show here yet" description="When your workspace has activity, it will appear here. This is a demo empty state." icon="activity" /><Button variant="secondary" onClick={onReset}>Return to overview</Button></div>;
}
