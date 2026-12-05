import { useEffect, useState, type CSSProperties } from 'react';
import { Badge, Button, PageHeading, Panel } from '../components/UI';
import { Icon } from '../components/Icon';
import { authApi, sessionDevice, type AccountSecurity, type SecurityAlert } from '../lib/auth';

type SecurityViewProps = {
  signedIn: boolean;
  checking: boolean;
  alerts: SecurityAlert[] | null;
  onSignIn: () => void;
  onSettings: () => void;
  onDevices: () => void;
};

const scoreDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

const alertLabels: Record<SecurityAlert['kind'], string> = {
  new_browser: 'Sign-in from a new browser',
  unfamiliar_network: 'Sign-in from an unfamiliar network',
  login_after_failures: 'Sign-in after repeated failures',
  login_blocked: 'Sign-in temporarily blocked',
};

export function SecurityView({ signedIn, checking, alerts, onSignIn, onSettings, onDevices }: SecurityViewProps) {
  const [data, setData] = useState<AccountSecurity | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const result = await authApi.security();
        if (active) {
          setData(result);
          setError('');
        }
      } catch (failure) {
        if (active) setError(failure instanceof Error ? failure.message : 'Could not load account security.');
      } finally {
        pending = false;
      }
    }
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [signedIn, refresh]);

  return <>
    <PageHeading eyebrow="YOUR PROTECTION" title="Security Center"
      description="Review your account protection, score history and recent sign-ins."
      action={signedIn && <Button variant="secondary" onClick={() => setRefresh((revision) => revision + 1)}>
        <Icon name="refresh" size={15} /> Refresh
      </Button>} />
    {checking ? <p role="status">Checking your session…</p> : !signedIn ? (
      <Button onClick={onSignIn}>Sign in to view account security</Button>
    ) : <>
      <Panel title="Security alerts" subtitle="The latest 20 in-app alerts from the last 30 days.">
        {alerts === null ? <p role="status">Waiting for security alerts…</p> : alerts.length ? (
          <ul className="security-data-list">
            {alerts.map((alert) => <li key={alert.id}>
              <div>
                <strong>{alertLabels[alert.kind]}</strong>
                <span>{sessionDevice(alert.userAgent)}{alert.sourceNetwork && ` · Network ${alert.sourceNetwork}`}</span>
                <time dateTime={alert.occurredAt}>{new Date(alert.occurredAt).toLocaleString()}</time>
              </div>
              <Icon name="alert" size={18} />
            </li>)}
          </ul>
        ) : <p>No recent security alerts.</p>}
      </Panel>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading account security…</p>}
      {data && <>
        <div className="security-score-banner">
          <div className="score-ring score-ring-small" style={{ '--account-score': `${data.score}%` } as CSSProperties}><div><strong>{data.score}</strong><span>OUT OF 100</span></div></div>
          <div className="score-banner-copy">
            <h2>Protection score</h2>
            <p>Each check below contributes 20 points. The score refreshes every 30 seconds while this page is visible.</p>
          </div>
        </div>
        <div className="content-grid content-grid-secondary security-bottom">
          <Panel title="Account checks">
            <ul className="security-data-list">
              {data.controls.map((control) => <li key={control.label}>
                <span>{control.label}</span><Badge tone={control.enabled ? 'green' : 'neutral'}>
                  {control.enabled ? 'Met' : 'Needs review'}
                </Badge>
              </li>)}
            </ul>
            <div className="settings-account-actions">
              <Button variant="secondary" onClick={onSettings}>Account settings</Button>
              <Button variant="secondary" onClick={onDevices}>Manage sessions</Button>
            </div>
          </Panel>
          <Panel title="Score history" subtitle="Latest score on each UTC day you opened Security Center, within the past 30 days.">
            <ul className="security-data-list score-history">
              {data.history.map(({ day, score }) => <li key={day}>
                <time dateTime={day}>{scoreDay.format(new Date(day))}</time>
                <meter min={0} max={100} value={score} aria-label={`Protection score on ${day}`} />
                <strong>{score}</strong>
              </li>)}
            </ul>
          </Panel>
        </div>
        <Panel title="Sign-in history" subtitle="Up to 20 password sign-in attempts from the last 30 days.">
          {data.attempts.length ? <ul className="security-data-list">
            {data.attempts.map((attempt) => <li key={attempt.id}>
              <div>
                <strong>{sessionDevice(attempt.userAgent)}</strong>
                {attempt.sourceNetwork && <span>Network {attempt.sourceNetwork}</span>}
                {attempt.countryCode && <span>Approximate IP location {attempt.city ? `${attempt.city}, ` : ''}{attempt.countryCode}</span>}
                {attempt.networkType && attempt.networkType !== 'direct' && <Badge tone="gold">{attempt.networkType.toUpperCase()} network</Badge>}
                <time dateTime={attempt.attemptedAt}>{new Date(attempt.attemptedAt).toLocaleString()}</time>
              </div>
              <Badge tone={attempt.succeeded ? 'green' : 'neutral'}>{attempt.succeeded ? 'Successful' : 'Failed'}</Badge>
            </li>)}
          </ul> : <p>No recent sign-in attempts.</p>}
        </Panel>
      </>}
    </>}
  </>;
}
