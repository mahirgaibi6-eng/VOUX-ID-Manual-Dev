import type { DatabaseSync, SQLInputValue, SQLOutputValue, StatementResultingChanges } from 'node:sqlite';
import { prepareAccountEncryption } from '../auth/account-encryption.ts';
import { snapshot, snapshotChanges, snapshotDigest } from './mongo-snapshot.ts';
import type { Change } from './mongo-snapshot.ts';

type Query = {
  all(...params: SQLInputValue[]): Record<string, SQLOutputValue>[];
  get(...params: SQLInputValue[]): Record<string, SQLOutputValue> | undefined;
  run(...params: SQLInputValue[]): StatementResultingChanges;
};
export type RuntimeDatabase = { prepare(sql: string): Query; exec(sql: string): void; close(): void };

export function durableDatabase(database: DatabaseSync, persist: (changes: Change[], digest: string) => void): RuntimeDatabase {
  let baseline = snapshot(database);
  let active = false;
  let unusable = false;

  function assertAvailable() {
    if (unusable) throw new Error('MongoDB persistence is unavailable. Restart the application after restoring connectivity.');
  }

  function begin() {
    assertAvailable();
    if (active) throw new Error('Nested database transaction.');
    database.exec('BEGIN IMMEDIATE');
    active = true;
  }

  function rollback() {
    if (!active) return;
    database.exec('ROLLBACK');
    active = false;
  }

  function commit() {
    if (!active) throw new Error('No database transaction.');
    try {
      const next = snapshot(database);
      const changes = snapshotChanges(baseline, next);
      if (changes.length) persist(changes, snapshotDigest(next));
      database.exec('COMMIT');
      active = false;
      baseline = next;
    } catch (error) {
      // Whether a timed-out remote commit took effect can be ambiguous. Do not serve the cached copy.
      unusable = true;
      rollback();
      throw error;
    }
  }

  function write<T>(operation: () => T): T {
    assertAvailable();
    if (active) return operation();
    begin();
    try {
      const result = operation();
      commit();
      return result;
    } catch (error) {
      rollback();
      throw error;
    }
  }

  // Register the decrypt function, verify the configured key and encrypt legacy plaintext if needed.
  // That startup upgrade must be persisted before routes can see the database.
  prepareAccountEncryption(database);
  const encrypted = snapshot(database);
  const encryptionChanges = snapshotChanges(baseline, encrypted);
  if (encryptionChanges.length) persist(encryptionChanges, snapshotDigest(encrypted));
  baseline = encrypted;

  return {
    prepare(sql) {
      const statement = database.prepare(sql);
      const readOnly = /^\s*SELECT\b/i.test(sql);
      return {
        get(...params: SQLInputValue[]) {
          assertAvailable();
          return readOnly ? statement.get(...params) : write(() => statement.get(...params));
        },
        all(...params: SQLInputValue[]) {
          assertAvailable();
          return readOnly ? statement.all(...params) : write(() => statement.all(...params));
        },
        run(...params: SQLInputValue[]) {
          return write(() => statement.run(...params));
        },
      };
    },
    exec(sql) {
      switch (sql.trim().toUpperCase()) {
        case 'BEGIN':
        case 'BEGIN IMMEDIATE': begin(); break;
        case 'COMMIT': commit(); break;
        case 'ROLLBACK': rollback(); break;
        default: throw new Error('Unsupported runtime database command.');
      }
    },
    close() { database.close(); },
  };
}
