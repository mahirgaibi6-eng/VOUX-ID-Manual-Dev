import { MessageChannel, receiveMessageOnPort, Worker } from 'node:worker_threads';
import { durableDatabase } from './runtime-database.ts';
import type { RuntimeDatabase } from './runtime-database.ts';
import { memorySchema, restore, snapshot, snapshotChanges, snapshotDigest, tableNames } from './mongo-snapshot.ts';
import type { Change, Snapshot } from './mongo-snapshot.ts';
import { mongoSettings } from './mongo-store.ts';
import type { WorkerRequest } from './mongo-worker.ts';

export function initializeMongoDatabase(): RuntimeDatabase {
  mongoSettings();
  const memory = memorySchema();
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(new URL('./mongo-worker.ts', import.meta.url), {
    workerData: { port: port2, tables: tableNames(memory) },
    transferList: [port2],
  });
  let unhealthy = false;
  worker.on('error', () => { unhealthy = true; });
  worker.on('exit', () => { unhealthy = true; });

  function exchange(operation: WorkerRequest['operation'], changes?: Change[], digest?: string) {
    if (unhealthy) throw new Error('MongoDB worker unavailable. Restart the application.');
    const signal = new Int32Array(new SharedArrayBuffer(4));
    port1.postMessage({ operation, changes, digest, signal: signal.buffer } satisfies WorkerRequest);
    if (Atomics.wait(signal, 0, 0, operation === 'open' ? 45_000 : 20_000) === 'timed-out') {
      unhealthy = true;
      throw new Error('MongoDB ' + operation + ' timed out. Check connectivity and writer ownership.');
    }
    const reply = receiveMessageOnPort(port1)?.message as { error?: string; records?: Snapshot } | undefined;
    if (!reply) {
      unhealthy = true;
      throw new Error('MongoDB worker returned no result.');
    }
    if (reply.error) throw new Error(reply.error);
    return reply.records;
  }

  function closeWorker() {
    try {
      if (!unhealthy) exchange('close');
    } finally {
      port1.close();
      void worker.terminate();
    }
  }

  try {
    const records = exchange('open');
    if (!records) throw new Error('MongoDB destination has no snapshot.');
    // These migrations only relax column constraints, so existing MongoDB rows
    // can be restored as-is and the migration markers committed by the active writer.
    const schema = snapshot(memory).schema_migrations;
    const missing = schema.filter(({ row }) => !records.schema_migrations?.some((saved) => saved.row.name === row.name));
    const compatible = ['020_passwordless_accounts.sql', '021_social_providers.sql'];
    if (missing.length && missing.every(({ row }) => compatible.some((name) => name === row.name)) && records.schema_migrations) {
      const nextId = records.schema_migrations.reduce((max, row) => {
        const id = BigInt(row._id);
        return id > max ? id : max;
      }, 0n) + 1n;
      const upgraded = {
        ...records,
        schema_migrations: [...records.schema_migrations, ...missing.map((record, offset) => ({ ...record, _id: String(nextId + BigInt(offset)) }))],
      };
      restore(memory, upgraded);
      exchange('persist', snapshotChanges(records, upgraded), snapshotDigest(upgraded));
    } else {
      restore(memory, records);
    }
    const adapter = durableDatabase(memory, (changes, digest) => {
      exchange('persist', changes, digest);
    });
    return {
      prepare(sql) {
        if (unhealthy) throw new Error('MongoDB worker unavailable. Restart the application.');
        const statement = adapter.prepare(sql);
        return {
          get: (...args) => {
            if (unhealthy) throw new Error('MongoDB worker unavailable. Restart the application.');
            return statement.get(...args);
          },
          all: (...args) => {
            if (unhealthy) throw new Error('MongoDB worker unavailable. Restart the application.');
            return statement.all(...args);
          },
          run: (...args) => {
            if (unhealthy) throw new Error('MongoDB worker unavailable. Restart the application.');
            return statement.run(...args);
          },
        };
      },
      exec: adapter.exec,
      close() {
        try { closeWorker(); }
        finally { adapter.close(); }
      },
    };
  } catch (error) {
    try { closeWorker(); }
    catch { /* Preserve the startup error. */ }
    memory.close();
    throw error;
  }
}
