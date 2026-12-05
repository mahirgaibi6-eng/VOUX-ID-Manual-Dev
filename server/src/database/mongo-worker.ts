import { workerData } from 'node:worker_threads';
import type { MessagePort } from 'node:worker_threads';
import { connectStore, mongoSettings, openWriter } from './mongo-store.ts';
import type { Change } from './mongo-snapshot.ts';

export type WorkerRequest = {
  operation: 'open' | 'persist' | 'close';
  changes?: Change[];
  digest?: string;
  signal: SharedArrayBuffer;
};

const { port, tables } = workerData as { port: MessagePort; tables: string[] };
let connection: Awaited<ReturnType<typeof connectStore>> | undefined;
let writer: Awaited<ReturnType<typeof openWriter>> | undefined;

port.on('message', async ({ operation, changes, digest, signal }: WorkerRequest) => {
  let response: { records?: unknown; error?: string } = {};
  try {
    if (operation === 'open') {
      connection = await connectStore(mongoSettings());
      writer = await openWriter(connection.client, connection.db, tables);
      response.records = writer.records;
    } else if (operation === 'persist' && writer && changes && digest) {
      await writer.persist(changes, digest);
    } else if (operation === 'close') {
      try {
        await writer?.close();
      } finally {
        await connection?.client.close();
      }
    } else {
      throw new Error('Invalid database worker operation.');
    }
  } catch (error) {
    if (operation === 'open') await connection?.client.close().catch(() => {});
    response = {
      error: operation === 'open' && error instanceof Error &&
        /^(Could not connect to MongoDB\.|MongoDB destination has no verified import|MongoDB stored rows failed integrity verification)/.test(error.message)
        ? error.message : 'MongoDB ' + operation + ' failed. Check database permissions, connectivity and writer ownership.',
    };
  }
  port.postMessage(response);
  const status = new Int32Array(signal);
  Atomics.store(status, 0, 1);
  Atomics.notify(status, 0);
});
