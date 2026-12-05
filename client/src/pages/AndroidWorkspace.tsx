import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, PageHeading } from '../components/UI';
import { androidApps, androidAppSections, type NativeApp } from '../../../shared/android-apps';
import { toFDroidApps, type FDroidApp, type FDroidCatalog } from '../../../shared/fdroid-apps';
import { androidCatalogs, type Preferences } from '../lib/preferences';
import { Icon } from '../components/Icon';

const pageSize = 24;
const formatCount = new Intl.NumberFormat();
const emptyCatalog: FDroidApp[] = [];

const webApps: Record<string, string> = {
  'com.autodesk.autocadws': 'https://web.autocad.com/',
  'com.onshape.app': 'https://cad.onshape.com/',
  'org.geogebra.android.calculator.suite': 'https://www.geogebra.org/calculator',
  'com.teamviewer.teamviewer.market.mobile': 'https://web.teamviewer.com/',
  'io.heckel.ntfy': 'https://ntfy.sh/app',
  'com.noctuasoftware.stellarium_free': 'https://stellarium.com/sky/',
  'com.everycircuit.free': 'https://everycircuit.com/app/',
  'com.ichi2.anki': 'https://ankiweb.net/',
  'im.vector.app': 'https://app.element.io/',
  'io.element.android.x': 'https://app.element.io/',
  'org.lichess.mobileV2': 'https://lichess.org/',
  'org.wikipedia': 'https://www.wikipedia.org/',
  'openfoodfacts.github.scrachx.openfood': 'https://world.openfoodfacts.org/',
  'tv.parsec.client': 'https://web.parsec.app/',
  'org.jitsi.meet': 'https://meet.jit.si/',
  'io.ente.photos.fdroid': 'https://photos.ente.com/',
  'io.ente.auth': 'https://auth.ente.com/',
  'io.ente.locker.fdroid': 'https://locker.ente.com/',
  'de.tutao.tutanota': 'https://app.tuta.com/',
  'de.tutao.calendar': 'https://app.tuta.com/',
  'proton.android.pass.fdroid': 'https://pass.proton.me/',
  'net.osmand.plus': 'https://osmand.net/map/',
  'chat.fluffy.fluffychat': 'https://fluffychat.im/web/',
  'app.vger.voyager': 'https://vger.app/',
};

function intentUrl(app: NativeApp, browserUrl?: string) {
  const fallback = new URL('/android-workspace', window.location.origin);
  fallback.searchParams.set('native-app-unavailable', app.id);
  const component = app.component ? `;component=${app.component}` : '';
  return `intent:#Intent;package=${app.packageName}${component};action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;S.browser_fallback_url=${encodeURIComponent(browserUrl ?? fallback.toString())};end`;
}

export function AndroidWorkspaceView({ defaultCatalog, linksInNewTab }: {
  defaultCatalog: Preferences['androidCatalog'];
  linksInNewTab: boolean;
}) {
  const [feedback, setFeedback] = useState(() => {
    const appId = new URLSearchParams(window.location.search).get('native-app-unavailable');
    if (appId?.startsWith('fdroid:')) return { appId, message: 'The app did not open. Check whether it is installed, then open it from the Android app drawer.' };
    const app = androidApps.find((item) => item.id === appId);
    return app ? { appId: app.id, message: `${app.name} did not open. Check whether it is installed, then open it from the Android app drawer.` } : null;
  });
  const [view, setView] = useState<Preferences['androidCatalog']>(() =>
    feedback ? (feedback.appId.startsWith('fdroid:') ? 'catalog' : 'tools') : defaultCatalog);
  const [search, setSearch] = useState(() => feedback?.appId.startsWith('fdroid:') ? feedback.appId.slice('fdroid:'.length) : '');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [loadedPages, setLoadedPages] = useState(1);
  const pageSections = useRef(new Map<number, HTMLDivElement>());
  const endOfResults = useRef<HTMLDivElement>(null);
  const requestedPage = useRef<number | null>(null);
  const [catalog, setCatalog] = useState<FDroidApp[] | null>(null);
  const [catalogLoadError, setCatalogLoadError] = useState(false);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const launchRequest = useRef<AbortController | null>(null);
  const [launching, setLaunching] = useState<string | null>(null);
  const isAndroid = /Android/i.test(navigator.userAgent);
  const localLauncher = import.meta.env.DEV &&
    ['127.0.0.1:5173', 'localhost:5173'].includes(window.location.host);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has('native-app-unavailable')) {
      url.searchParams.delete('native-app-unavailable');
      window.history.replaceState(null, '', url);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${import.meta.env.BASE_URL}fdroid-catalog.json`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('F-Droid catalog unavailable');
        return response.json() as Promise<FDroidCatalog>;
      })
      .then((data) => { if (!controller.signal.aborted) setCatalog(toFDroidApps(data)); })
      .catch(() => { if (!controller.signal.aborted) setCatalogLoadError(true); });
    return () => controller.abort();
  }, [catalogRetry]);

  useEffect(() => () => launchRequest.current?.abort(), []);

  async function openNativeApp(app: NativeApp, browserUrl?: string) {
    if (launchRequest.current) return;
    const controller = new AbortController();
    const report = (message: string) => {
      if (!controller.signal.aborted) setFeedback({ appId: app.id, message });
    };
    const openFallback = (message: string) => {
      if (controller.signal.aborted) return;
      if (browserUrl) window.location.assign(browserUrl);
      else report(message);
    };

    if (!localLauncher && !isAndroid) {
      openFallback('Open this page in an Android browser to launch the installed app.');
      return;
    }

    launchRequest.current = controller;
    setLaunching(app.id);
    report('Asking Android to open the app…');
    let leftBrowser = document.visibilityState === 'hidden';
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') leftBrowser = true;
    };
    document.addEventListener('visibilitychange', onVisibilityChange);


    try {
      if (localLauncher) {
        const response = await fetch(`/__voux/android-launch?app=${encodeURIComponent(app.id)}`, {
          method: 'POST',
          headers: { 'X-VOUX-Launch': '1' },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
        });
        if (!response.ok) {
          const result = await response.json();
          openFallback(result.message);
          return;
        }
      } else {
        window.location.href = intentUrl(app, browserUrl);
      }

      // Android can accept a launch request while leaving the browser visible.
      if (!leftBrowser) await new Promise((resolve) => window.setTimeout(resolve, 1800));
      if (leftBrowser) {
        report('Android launch requested. You can open it again here.');
      } else {
        openFallback('The app stayed closed. Try opening it from the Android app drawer.');
      }
    } catch {
      if (leftBrowser) {
        report('Android launch requested. You can open it again here.');
      } else {
        openFallback('The launcher did not respond. Try opening the app from the Android app drawer.');
      }
    } finally {
      launchRequest.current = null;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (!controller.signal.aborted) setLaunching(null);
    }
  }

  const canLaunch = isAndroid || localLauncher;
  const filteredApps = useMemo(() => {
    const fdroidApps = catalog ?? emptyCatalog;
    const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!category && terms.length === 0) return fdroidApps;
    return fdroidApps.filter((app) => {
      if (category && !app.categories.includes(category)) return false;
      const searchable = `${app.name} ${app.packageName} ${app.subtitle}`.toLowerCase();
      return terms.every((term) => searchable.includes(term));
    });
  }, [catalog, category, search]);
  const fdroidAppsByPackage = useMemo(() => new Map((catalog ?? emptyCatalog).map((app) => [app.packageName, app])), [catalog]);
  const browserApps = useMemo(() => {
    const webSupportedApps = new Map<string, NativeApp>();
    for (const app of androidApps) {
      if (webApps[app.packageName]) webSupportedApps.set(app.packageName, app);
    }
    for (const packageName of Object.keys(webApps)) {
      const app = fdroidAppsByPackage.get(packageName);
      if (app && !webSupportedApps.has(packageName)) webSupportedApps.set(packageName, app);
    }
    return [...webSupportedApps.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [fdroidAppsByPackage]);
  const categories = useMemo(() => [...new Set((catalog ?? emptyCatalog).flatMap((app) => app.categories))].sort(), [catalog]);
  const pageCount = Math.ceil(filteredApps.length / pageSize);
  const renderedPages = Math.min(loadedPages, pageCount);
  const firstResult = (page - 1) * pageSize + 1;
  const lastResult = Math.min(page * pageSize, filteredApps.length);

  useEffect(() => {
    const end = endOfResults.current;
    if (view !== 'catalog' || !end || renderedPages >= pageCount || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setLoadedPages((previous) => Math.max(previous, renderedPages + 1));
      }
    }, { rootMargin: '0px 0px 600px 0px' });

    observer.observe(end);
    return () => observer.disconnect();
  }, [filteredApps, pageCount, renderedPages, view]);

  useEffect(() => {
    if (view !== 'catalog' || renderedPages === 0) return;
    let frame: number | undefined;

    function updatePage() {
      frame = undefined;
      const firstSection = pageSections.current.get(1);
      if (!firstSection) return;

      const boundary = Number.parseFloat(window.getComputedStyle(firstSection).scrollMarginTop) + 2;
      const end = endOfResults.current;
      if (renderedPages === pageCount && end && end.getBoundingClientRect().bottom <= window.innerHeight) {
        setPage(renderedPages);
        return;
      }
      for (let current = renderedPages; current > 1; current--) {
        const section = pageSections.current.get(current);
        if (section && section.getBoundingClientRect().top <= boundary) {
          setPage(current);
          return;
        }
      }
      setPage(1);
    }

    function schedulePageUpdate() {
      frame ??= window.requestAnimationFrame(updatePage);
    }

    schedulePageUpdate();
    window.addEventListener('scroll', schedulePageUpdate, { passive: true });
    window.addEventListener('resize', schedulePageUpdate);
    return () => {
      window.removeEventListener('scroll', schedulePageUpdate);
      window.removeEventListener('resize', schedulePageUpdate);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, [filteredApps, pageCount, renderedPages, view]);

  useLayoutEffect(() => {
    const next = requestedPage.current;
    const section = next === null ? undefined : pageSections.current.get(next);
    if (!section) return;
    requestedPage.current = null;
    section.scrollIntoView({ block: 'start', behavior: 'instant' });
  });

  function changePage(next: number) {
    requestedPage.current = next;
    setLoadedPages((previous) => Math.max(previous, next));
    setPage(next);
  }

  function resetPagination() {
    requestedPage.current = null;
    setLoadedPages(1);
    setPage(1);
  }

  function renderApp(app: NativeApp) {
    const fdroidApp = fdroidAppsByPackage.get(app.packageName) ??
      (app.alternatePackageName ? fdroidAppsByPackage.get(app.alternatePackageName) : undefined);
    const legacyUrl = import.meta.env.VITE_EXAGEAR_GOLD_DOWNLOAD_URL;
    const downloadUrl = fdroidApp?.downloadUrl ??
      (app.id === 'exagear-gold' && legacyUrl?.startsWith('https://') ? legacyUrl : app.downloadUrl);
    const icon = fdroidApp?.icon || app.icon;
    const webAppUrl = webApps[app.packageName];
    const browserUrl = webAppUrl ?? downloadUrl;
    return <article className="native-app-card" key={app.id}>
      <div className="native-app-heading">
        <span className="native-app-icon">
          <Icon name="apps" size={22} />
          {icon && <img key={icon} src={icon} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.hidden = true; }} />}
        </span>
        <div><span className="native-app-subtitle">{app.subtitle}</span>{app.status === 'legacy' && <Badge tone="gold">LEGACY</Badge>}</div>
      </div>
      <h2>{app.name}</h2>{app.description && <p className="native-app-description">{app.description}</p>}
      {app.note && <div className="native-app-note"><Icon name="info" size={14} /><span>{app.note}</span></div>}
      <div className="native-app-actions">
        <Button onClick={() => openNativeApp(app, browserUrl)} disabled={launching !== null} aria-label={`Open ${app.name}`}>
          <Icon name="external" size={15} />{launching === app.id ? 'Opening…' : 'Open App'}
        </Button>
        {webAppUrl
          ? <a className="button button-secondary button-md" href={webAppUrl} target={linksInNewTab ? '_blank' : undefined} rel={linksInNewTab ? 'noopener noreferrer' : undefined} aria-label={`Open with Browser: ${app.name}`}>
              Open with Browser <Icon name="external" size={15} />
            </a>
          : <span className="native-app-subtitle">No browser version linked</span>}
        {downloadUrl
          ? <a className="button button-secondary button-md" href={downloadUrl} target="_blank" rel="noopener noreferrer">
              {downloadUrl.startsWith('https://f-droid.org/') ? 'Download from F-Droid' : 'Download'} <Icon name="external" size={15} />
            </a>
          : <p>No verified download link is configured.</p>}
      </div>
      {feedback?.appId === app.id && <div className="native-launch-status" role="status">{feedback.message}</div>}
    </article>;
  }

  return <>
    <PageHeading eyebrow="WORKSPACE · ANDROID APPS" title="Android Workspace" description="Browse F-Droid apps and desktop workflow tools. Installed apps open on Android." action={<Badge tone={canLaunch ? 'green' : 'blue'} dot>{canLaunch ? 'ANDROID WORKSPACE' : 'ANDROID REQUIRED'}</Badge>} />
    <div className="native-catalog-switch" role="group" aria-label="App catalogs">
      {(Object.keys(androidCatalogs) as Preferences['androidCatalog'][]).map((id) => (
        <button key={id} type="button" className={`button button-${view === id ? 'primary' : 'secondary'} button-md`} aria-pressed={view === id} onClick={() => setView(id)}>{androidCatalogs[id]}</button>
      ))}
    </div>
    {view === 'catalog' ? <section className="native-app-section" aria-labelledby="fdroid-catalog">
      <h2 id="fdroid-catalog">F-Droid catalog</h2>
      {catalogLoadError ? <div className="native-catalog-switch" role="alert">
        <span>The F-Droid catalog could not be loaded.</span>
        <Button variant="secondary" onClick={() => { setCatalogLoadError(false); setCatalogRetry(catalogRetry + 1); }}>Retry</Button>
      </div> : !catalog ? <p role="status">Loading F-Droid catalog…</p> : <>
      <div className="native-catalog-filters">
        <label className="field-label">Search apps
          <input type="search" placeholder="App name or package" value={search} onChange={(event) => { setSearch(event.target.value); resetPagination(); }} />
        </label>
        <label className="field-label">Category
          <select value={category} onChange={(event) => { setCategory(event.target.value); resetPagination(); }}>
            <option value="">All categories</option>
            {categories.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
      </div>
      {pageCount > 0 ? <>
        {Array.from({ length: renderedPages }, (_, index) => (
          <div key={index + 1} className="native-app-grid native-catalog-grid" ref={(element) => {
            if (element) pageSections.current.set(index + 1, element);
            else pageSections.current.delete(index + 1);
          }}>
            {filteredApps.slice(index * pageSize, (index + 1) * pageSize).map(renderApp)}
          </div>
        ))}
        <nav className="native-catalog-pagination" aria-label="F-Droid catalog pages">
          <Button size="sm" variant="secondary" onClick={() => changePage(page - 1)} disabled={page === 1}>Previous</Button>
          <div className="native-catalog-position" role="status">
            <span>Page {formatCount.format(page)} of {formatCount.format(pageCount)}</span>
            <span className="native-catalog-count">{formatCount.format(firstResult)}–{formatCount.format(lastResult)} of {formatCount.format(filteredApps.length)} apps</span>
          </div>
          <Button size="sm" variant="secondary" onClick={() => changePage(page + 1)} disabled={page === pageCount}>Next</Button>
        </nav>
        <div className="native-catalog-end" ref={endOfResults} aria-hidden="true" />
      </> : <p className="native-catalog-count" role="status">No apps match your search.</p>}
      </>}
    </section> : view === 'browser' ? <section className="native-app-section" aria-labelledby="browser-apps">
      <h2 id="browser-apps">Browser apps</h2>
      <div className="native-app-grid">{browserApps.map(renderApp)}</div>
    </section> : androidAppSections.map(({ title, description, apps }, index) => (
      <section key={title} aria-labelledby={`native-app-section-${index}`} className="native-app-section">
        <h2 id={`native-app-section-${index}`}>{title}</h2>
        {description && <p>{description}</p>}
        <div className="native-app-grid">{apps.map(renderApp)}</div>
      </section>
    ))}
  </>;
}
