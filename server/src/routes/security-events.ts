import { isIP } from 'node:net';
import type { RuntimeDatabase } from '../database/runtime-database.ts';
import type { Response } from 'express';

const DAY_MS = 24 * 60 * 60_000;
const KEEP_MS = 30 * DAY_MS;
const BROWSER_MS = 90 * DAY_MS;

type AlertKind = 'new_browser' | 'unfamiliar_network' | 'login_after_failures' | 'login_blocked';

export function networkPrefix(address: string): string | null {
  const host = address.split('%')[0];
  if (isIP(host) === 4) return host.split('.').slice(0, 3).join('.') + '.0/24';
  if (isIP(host) !== 6) return null;

  // URL normalizes compressed and IPv4-mapped IPv6 forms before prefix calculation.
  const normalized = new URL(`http://[${host}]`).hostname.slice(1, -1);
  if (normalized === '::1') return '::1';
  if (normalized.startsWith('::ffff:')) {
    const segments = normalized.slice('::ffff:'.length).split(':');
    if (segments.length === 2) {
      const [high, low] = segments.map((segment) => parseInt(segment, 16));
      return `${high >> 8}.${high & 255}.${low >> 8}.0/24`;
    }
  }
  const [head, tail] = normalized.split('::');
  const leading = head ? head.split(':') : [];
  const trailing = tail ? tail.split(':') : [];
  const full = tail === undefined ? leading : [...leading, ...Array<string>(8 - leading.length - trailing.length).fill('0'), ...trailing];
  return full.slice(0, 4).join(':') + '::/64';
}

export function createSecurityEvents(database: RuntimeDatabase) {
  const subscribers = new Map<string, Set<() => void>>();
  const recent = database.prepare(`SELECT id, kind, source_network AS sourceNetwork,
    user_agent AS userAgent, occurred_at AS occurredAt FROM security_events
    WHERE user_id = ? AND occurred_at >= ? ORDER BY id DESC LIMIT 20`);
  const insert = database.prepare(`INSERT INTO security_events (user_id, kind, source_network, user_agent, occurred_at, dedupe_key)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(dedupe_key) DO NOTHING`);
  const deleteOld = database.prepare('DELETE FROM security_events WHERE occurred_at < ?');
  const deleteOldBrowsers = database.prepare('DELETE FROM known_login_browsers WHERE last_seen_at < ?');
  const knownBrowser = database.prepare('SELECT 1 FROM known_login_browsers WHERE user_id = ? AND browser_hash = ?');
  const saveBrowser = database.prepare(`INSERT INTO known_login_browsers (user_id, browser_hash, last_seen_at)
    VALUES (?, ?, ?) ON CONFLICT (user_id, browser_hash) DO UPDATE SET last_seen_at = excluded.last_seen_at`);
  const previouslySeenNetwork = database.prepare(`SELECT 1 FROM authentication_attempts
    WHERE email_hash = ? AND succeeded = 1 AND source_network = ? AND attempted_at >= ? LIMIT 1`);
  const anyTrackedNetwork = database.prepare(`SELECT 1 FROM authentication_attempts
    WHERE email_hash = ? AND succeeded = 1 AND source_network IS NOT NULL AND attempted_at >= ? LIMIT 1`);

  function list(userId: string) {
    return recent.all(userId, new Date(Date.now() - KEEP_MS).toISOString());
  }

  function publish(userId: string) {
    for (const send of subscribers.get(userId) ?? []) send();
  }

  function failedLimit(userId: string | null, sourceHash: string, network: string | null, userAgent: string | null) {
    const now = new Date();
    const window = Math.floor(now.getTime() / (15 * 60_000));
    const key = `blocked:${userId ?? sourceHash}:${window}`;
    deleteOld.run(new Date(now.getTime() - KEEP_MS).toISOString());
    if (insert.run(userId, 'login_blocked', network, userAgent, now.toISOString(), key).changes && userId) publish(userId);
  }

  function recordSignIn(
    userId: string, emailHash: string, browserHash: string, network: string | null,
    userAgent: string | null, recentFailures: number, timestamp: string,
  ): boolean {
    const now = Date.parse(timestamp);
    const since = new Date(now - KEEP_MS).toISOString();
    deleteOld.run(since);
    deleteOldBrowsers.run(new Date(now - BROWSER_MS).toISOString());
    const kinds: AlertKind[] = [];
    if (!knownBrowser.get(userId, browserHash)) kinds.push('new_browser');
    if (network && anyTrackedNetwork.get(emailHash, since) && !previouslySeenNetwork.get(emailHash, network, since)) {
      kinds.push('unfamiliar_network');
    }
    if (recentFailures >= 3) kinds.push('login_after_failures');
    let recorded = false;
    for (const kind of kinds) {
      const dedupe = kind === 'login_after_failures' ? `failures:${userId}:${Math.floor(now / (15 * 60_000))}` : null;
      if (insert.run(userId, kind, network, userAgent, timestamp, dedupe).changes) recorded = true;
    }
    saveBrowser.run(userId, browserHash, timestamp);
    return recorded;
  }

  function stream(userId: string, response: Response, sessionActive: () => boolean) {
    const listeners = subscribers.get(userId) ?? new Set<() => void>();
    if (listeners.size >= 6) {
      response.status(429).json({ error: { code: 'ALERT_STREAM_LIMIT', message: 'Too many open alert streams.' } });
      return;
    }
    subscribers.set(userId, listeners);
    response.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
    response.flushHeaders();
    function send(snapshot: boolean) {
      if (response.destroyed || response.writableEnded) return;
      try {
        if (!sessionActive()) {
          response.end('event: session-ended\ndata: {}\n\n');
          return;
        }
        const message = snapshot ? `event: alerts\ndata: ${JSON.stringify(list(userId))}\n\n` : ': keepalive\n\n';
        if (!response.write(message)) response.end();
      } catch {
        response.end();
      }
    }
    const onEvent = () => send(true);
    listeners.add(onEvent);
    const heartbeat = setInterval(() => send(false), 15_000);
    response.once('close', () => {
      clearInterval(heartbeat);
      listeners.delete(onEvent);
      if (listeners.size === 0) subscribers.delete(userId);
    });
    onEvent();
  }

  return { list, stream, recordSignIn, publish, failedLimit, browserSeconds: BROWSER_MS / 1000 };
}
