import { chmodSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareAccountEncryption } from '../auth/account-encryption.ts';
import { DatabaseSync } from 'node:sqlite';

const defaultMigrationsDirectory = fileURLToPath(new URL('../../migrations/', import.meta.url));
const migrationFilePattern = /^\d{3}_[a-z0-9_-]+\.sql$/;
const defaultDatabasePath = './var/voux-id.sqlite';

export function getDatabasePath(): string {
  const configuredPath = process.env.DATABASE_PATH?.trim() || defaultDatabasePath;
  if (configuredPath === ':memory:') return configuredPath;
  return isAbsolute(configuredPath) ? configuredPath : resolve(process.cwd(), configuredPath);
}

export function initializeDatabase(
  databasePath = getDatabasePath(),
  migrationsDirectory = defaultMigrationsDirectory,
): DatabaseSync {
  const resolvedDatabasePath = databasePath === ':memory:'
    ? databasePath
    : isAbsolute(databasePath)
      ? databasePath
      : resolve(process.cwd(), databasePath);

  if (resolvedDatabasePath !== ':memory:') {
    mkdirSync(dirname(resolvedDatabasePath), { recursive: true, mode: 0o700 });
  }

  const database = new DatabaseSync(resolvedDatabasePath, { timeout: 5000 });
  try {
    database.exec('PRAGMA foreign_keys = ON');
    const foreignKeys = database.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number } | undefined;
    if (foreignKeys?.foreign_keys !== 1) {
      throw new Error('SQLite foreign key enforcement could not be enabled.');
    }

    applyMigrations(database, migrationsDirectory);
    prepareAccountEncryption(database);

    if (resolvedDatabasePath !== ':memory:') {
      chmodSync(resolvedDatabasePath, 0o600);
    }
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

export function applyMigrations(database: DatabaseSync, migrationsDirectory = defaultMigrationsDirectory): string[] {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);

  const migrationNames = readdirSync(migrationsDirectory)
    .filter((name) => migrationFilePattern.test(name))
    .sort();
  const applied: string[] = [];
  const findMigration = database.prepare('SELECT name FROM schema_migrations WHERE name = ?');
  const recordMigration = database.prepare('INSERT INTO schema_migrations (name) VALUES (?)');

  for (const name of migrationNames) {
    if (findMigration.get(name)) continue;
    const sql = readFileSync(resolve(migrationsDirectory, name), 'utf8');
    const rebuild = sql.startsWith('-- foreign_keys: off\n');
    if (rebuild) database.exec('PRAGMA foreign_keys = OFF');
    try {
      database.exec('BEGIN IMMEDIATE');
      if (findMigration.get(name)) {
        database.exec('COMMIT');
        continue;
      }
      database.exec(sql);
      if (rebuild && database.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('Migration left unresolved foreign keys.');
      }
      recordMigration.run(name);
      database.exec('COMMIT');
      applied.push(name);
    } catch (error) {
      try {
        database.exec('ROLLBACK');
      } catch {
        // Preserve and return the original migration error.
      }
      throw error;
    } finally {
      if (rebuild) database.exec('PRAGMA foreign_keys = ON');
    }
  }

  return applied;
}
