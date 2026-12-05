import type { RuntimeDatabase } from '../database/runtime-database.ts';

const RETENTION_MS = 90 * 24 * 60 * 60_000;

export function auditEvent(database: RuntimeDatabase, userId: string, event: string): void {
  database.prepare('INSERT INTO account_audit_events (user_id, event, occurred_at) SELECT id, ?, ? FROM users WHERE id = ?')
    .run(event, new Date().toISOString(), userId);
}

export function readAudit(database: RuntimeDatabase, userId: string, beforeId: number) {
  const cutoff = new Date(Date.now() - RETENTION_MS).toISOString();
  database.prepare('DELETE FROM account_audit_events WHERE occurred_at < ?').run(cutoff);
  const rows = database.prepare(`SELECT id, event, occurred_at AS occurredAt FROM account_audit_events
    WHERE user_id = ? AND id < ? AND occurred_at >= ? ORDER BY id DESC LIMIT 26`)
    .all(userId, beforeId, cutoff);
  const events = rows.slice(0, 25);
  return { events, nextBefore: rows.length > events.length ? events.at(-1)?.id ?? null : null };
}
