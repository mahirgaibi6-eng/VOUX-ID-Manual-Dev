import { initializeDatabase } from './database.ts';

try {
  const database = initializeDatabase();
  database.close();
  console.log('VOUX ID database initialized; pending migrations applied.');
} catch {
  console.error('VOUX ID database initialization failed. Check local configuration and migration files.');
  process.exitCode = 1;
}
