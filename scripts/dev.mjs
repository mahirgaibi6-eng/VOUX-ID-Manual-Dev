import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const backendEnvFiles = ['.env', '.env.local']
  .filter((file) => existsSync(file))
  .map((file) => '--env-file=' + file);

const children = [
  spawn(process.execPath, [...backendEnvFiles, 'server/src/index.ts'], { stdio: 'inherit', env: process.env }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit', env: process.env }),
];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  }
}
for (const child of children) {
  child.once('error', (error) => {
    console.error(`Could not start a VOUX ID development service: ${error.message}`);
    stop(1);
  });
  child.once('exit', (code, signal) => {
    if (!stopping) {
      console.error(`A VOUX ID development service stopped${signal ? ` (${signal})` : ` with exit code ${code}`}.`);
      stop(code || 1);
    }
  });
}
process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
