import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

export function PageHeading({ eyebrow, title, description, action }: { eyebrow?: string; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
      {action && <div className="page-heading-action">{action}</div>}
    </div>
  );
}

export function DemoNotice({ authStatus }: { authStatus: 'checking' | 'signed-in' | 'signed-out' | 'error' }) {
  const copy = authStatus === 'signed-in'
    ? ['Authenticated session active', 'Your account session was verified. Your sessions, guest links and Security Center use live data. Team and Overview screens include sample data.', 'AUTHENTICATED']
    : authStatus === 'error'
      ? ['Authentication service unavailable', 'The local API could not verify your session. Account state is unknown; workspace content remains sample data.', 'API OFFLINE']
      : authStatus === 'checking'
        ? ['Checking authentication', 'The local API is checking whether a valid session exists.', 'CHECKING']
        : ['Authentication ready', 'Sign in or create a local account. Your sessions, guest links and Security Center use live data. Team and Overview screens include sample data.', 'LOCAL AUTH'];
  return (
    <div className="demo-notice">
      <span className="demo-mark"><Icon name="sparkle" size={15} /></span>
      <div><strong>{copy[0]}</strong><span>{copy[1]}</span></div>
      <span className="demo-tag">{copy[2]}</span>
    </div>
  );
}

export function Panel({ title, subtitle, action, children, className = '' }: { title?: string; subtitle?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      {(title || subtitle || action) && <div className="panel-heading"><div>{title && <h2>{title}</h2>}{subtitle && <p>{subtitle}</p>}</div>{action}</div>}
      {children}
    </section>
  );
}

export function MetricCard({ icon, label, value, detail, trend, tone = 'gold' }: { icon: IconName; label: string; value: string; detail: string; trend?: string; tone?: 'gold' | 'green' | 'blue' | 'purple' }) {
  return (
    <article className="metric-card">
      <div className={`metric-icon tone-${tone}`}><Icon name={icon} size={18} /></div>
      <div className="metric-label">{label}</div>
      <div className="metric-value-row"><strong>{value}</strong>{trend && <span className="metric-trend">{trend}</span>}</div>
      <div className="metric-detail">{detail}</div>
    </article>
  );
}

export function Badge({ children, tone = 'neutral', dot = false }: { children: ReactNode; tone?: 'neutral' | 'gold' | 'green' | 'red' | 'blue'; dot?: boolean }) {
  return <span className={`badge badge-${tone}`}>{dot && <i />}{children}</span>;
}

export function Avatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const initials = name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase();
  return <span className={`avatar avatar-${size}`} aria-label={name}>{initials}</span>;
}

export function EmptyState({ title, description, icon = 'grid' }: { title: string; description: string; icon?: IconName }) {
  return <div className="state-card"><span className="state-icon"><Icon name={icon} size={21} /></span><strong>{title}</strong><p>{description}</p></div>;
}

export function LoadingState({ label = 'Loading preview' }: { label?: string }) {
  return <div className="loading-state" role="status" aria-label={label}><span /><span /><span /><span /></div>;
}

export function ErrorState({ onRetry }: { onRetry: () => void }) {
  return <div className="state-card error-state"><span className="state-icon"><Icon name="alert" size={21} /></span><strong>We couldn’t load this preview</strong><p>This demo error is local UI only. No account data was requested.</p><button className="button button-secondary button-small" onClick={onRetry}><Icon name="refresh" size={14} /> Try again</button></div>;
}

export function Button({ children, variant = 'primary', size = 'md', onClick, type = 'button', disabled = false }: { children: ReactNode; variant?: 'primary' | 'secondary' | 'ghost'; size?: 'sm' | 'md'; onClick?: () => void; type?: 'button' | 'submit'; disabled?: boolean }) {
  return <button className={`button button-${variant} button-${size}`} onClick={onClick} type={type} disabled={disabled}>{children}</button>;
}

export function SwitchPreview({ checked, label, onClick }: { checked: boolean; label: string; onClick?: () => void }) {
  return <button className={`switch-preview ${checked ? 'is-on' : ''}`} role="switch" aria-checked={checked} aria-label={label} onClick={onClick}><span /></button>;
}

export function ProgressBar({ value }: { value: number }) {
  return <div className="progress-track" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${value}%` }} /></div>;
}
