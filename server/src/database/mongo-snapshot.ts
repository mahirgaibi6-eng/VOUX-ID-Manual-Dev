import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { BSON } from 'mongodb';
import { applyMigrations } from './database.ts';

export type Cell = string | number | bigint | null;
export type Row = { _id: string; row: Record<string, Cell> };
export type Snapshot = Record<string, Row[]>;

export function identifier(name: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error('Unexpected database identifier.');
  return '"' + name + '"';
}

export function memorySchema(): DatabaseSync {
  const database = new DatabaseSync(':memory:');
  try {
    database.exec('PRAGMA foreign_keys = ON');
    applyMigrations(database);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

export function tableNames(database: DatabaseSync): string[] {
  return database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all()
    .map(({ name }) => String(name));
}

export function snapshot(database: DatabaseSync): Snapshot {
  return Object.fromEntries(tableNames(database).map((table) => {
    const statement = database.prepare('SELECT rowid AS storage_rowid, * FROM ' + identifier(table) + ' ORDER BY rowid');
    statement.setReadBigInts(true);
    const rows = statement.all().map(({ storage_rowid, ...row }) => ({ _id: String(storage_rowid), row: row as Row['row'] }));
    return [table, rows];
  }));
}

export function assertReferences(database: DatabaseSync): void {
  const broken = database.prepare('PRAGMA foreign_key_check').get();
  if (broken) {
    identifier(String(broken.table));
    throw new Error('Unresolved foreign key in table ' + broken.table + '.');
  }
}

export function verifySchema(database: DatabaseSync, records: Snapshot): void {
  const tables = tableNames(database);
  const migrationNames = database.prepare('SELECT name FROM schema_migrations ORDER BY name').all().map(({ name }) => name);
  const importedMigrations = records.schema_migrations?.map(({ row }) => row.name).sort();
  if (tables.join(',') !== Object.keys(records).sort().join(',') ||
      JSON.stringify(migrationNames) !== JSON.stringify(importedMigrations)) {
    throw new Error('Database schema differs from this application version. Migrate a SQLite copy with this version first.');
  }
}

export function restore(database: DatabaseSync, records: Snapshot): void {
  verifySchema(database, records);
  const triggers = database.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'trigger'").all();
  database.exec('PRAGMA foreign_keys = OFF');
  database.exec('BEGIN IMMEDIATE');
  try {
    for (const trigger of triggers) database.exec('DROP TRIGGER ' + identifier(String(trigger.name)));
    for (const table of tableNames(database)) {
      database.exec('DELETE FROM ' + identifier(table));
      const columns = database.prepare('PRAGMA table_info(' + identifier(table) + ')').all().map(({ name }) => String(name));
      const names = columns.map(identifier).join(', ');
      const placeholders = columns.map(() => '?').join(', ');
      const insert = database.prepare('INSERT INTO ' + identifier(table) + ' (rowid, ' + names + ') VALUES (?, ' + placeholders + ')');
      for (const { _id, row } of records[table]) {
        if (Object.keys(row).length !== columns.length || columns.some((column) => !Object.hasOwn(row, column))) {
          throw new Error('Unexpected row shape in table ' + table + '.');
        }
        insert.run(BigInt(_id), ...columns.map((column) => row[column]));
      }
    }
    for (const trigger of triggers) database.exec(String(trigger.sql));
    assertReferences(database);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  } finally {
    database.exec('PRAGMA foreign_keys = ON');
  }
}

export function snapshotDigest(records: Snapshot) {
  const hash = createHash('sha256');
  for (const table of Object.keys(records).sort()) {
    hash.update(BSON.serialize({ table }));
    const rows = [...records[table]].sort((a, b) => a._id.localeCompare(b._id));
    for (const row of rows) hash.update(BSON.serialize(row));
  }
  return hash.digest('hex');
}

export function snapshotCounts(records: Snapshot) {
  return Object.fromEntries(Object.entries(records).map(([table, rows]) => [table, rows.length]));
}

export type Change = { table: string; deleted: string[]; changed: Row[]; inserted: Row[] };

export function snapshotChanges(before: Snapshot, after: Snapshot): Change[] {
  const changes: Change[] = [];
  for (const [table, rows] of Object.entries(after)) {
    const previous = new Map(before[table].map((row) => [row._id, row]));
    const changed: Row[] = [];
    const inserted: Row[] = [];
    for (const row of rows) {
      const original = previous.get(row._id);
      if (!original) inserted.push(row);
      else if (!Buffer.from(BSON.serialize(original)).equals(BSON.serialize(row))) changed.push(row);
      previous.delete(row._id);
    }
    if (previous.size || changed.length || inserted.length) {
      changes.push({ table, deleted: [...previous.keys()], changed, inserted });
    }
  }
  return changes;
}
