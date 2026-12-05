import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Plugin } from 'vite';
import { createLogger, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { frontendSecurityHeaders } from './shared/frontend-security.ts';
import { directoryAndroidPackages, directoryLaunchId } from './shared/directory-android-apps.ts';
import { androidApps } from './shared/android-apps.ts';
import { toFDroidApps } from './shared/fdroid-apps.ts';
import fdroidCatalog from './public/fdroid-catalog.json' with { type: 'json' };

const run = promisify(execFile);
const launcherArgs = ['-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER'];

const packages = new Map([...androidApps, ...toFDroidApps(fdroidCatalog)].map(({ id, packageName, alternatePackageName }) => [
  id, alternatePackageName ? [packageName, alternatePackageName] : [packageName],
]));

for (const [slug, packageName] of Object.entries(directoryAndroidPackages)) {
  packages.set(directoryLaunchId(slug), [packageName]);
}

async function installedPackages() {
  const { stdout } = await run('/system/bin/cmd', ['package', 'list', 'packages', '--user', '0'], { timeout: 5000 });
  return new Set(stdout.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('package:'))
    .map((line) => line.slice('package:'.length)));
}

async function resolveLauncher(packageName: string) {
  const { stdout } = await run('/system/bin/cmd', [
    'package', 'resolve-activity', '--user', '0', '--brief',
    ...launcherArgs, packageName,
  ], { timeout: 5000 });
  const component = stdout.trim().split('\n').at(-1);
  return component?.startsWith(packageName + '/') ? component : undefined;
}

function androidLauncher(): Plugin {
  return {
    name: 'local-android-launcher',
    configureServer(server) {
      server.middlewares.use('/__voux/android-launch', async (request, response) => {
        const send = (status: number, message: string) => {
          response.statusCode = status;
          response.setHeader('Content-Type', 'application/json');
          response.end(JSON.stringify({ message }));
        };
        const host = request.headers.host ?? '';
        if (request.method !== 'POST' ||
            !['127.0.0.1:5173', 'localhost:5173'].includes(host) ||
            request.headers.origin !== `http://${host}` ||
            request.headers['x-voux-launch'] !== '1') {
          return send(403, 'Open VOUX ID from localhost to launch apps.');
        }
        const query = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams;
        if (query.get('action') === 'status') {
          const installed = await installedPackages().catch(() => null);
          response.setHeader('Cache-Control', 'no-store');
          const compact = query.get('format') === 'installed';
          if (compact && !installed) {
            return send(503, 'Android installation status is unavailable.');
          }
          const entries = [...packages].map(([id, names]) => [id, installed ? names.some((name) => installed.has(name)) : null] as const);
          const body = compact
            ? { installedIds: entries.filter(([, present]) => present).map(([id]) => id) }
            : { installed: Object.fromEntries(entries) };
          response.setHeader('Content-Type', 'application/json');
          response.end(JSON.stringify(body));
          return;
        }

        const names = packages.get(query.get('app') ?? '');
        if (!names) return send(404, 'Unknown Android app.');

        let component: string | undefined;
        try {
          const installed = await installedPackages();
          const candidates = names.filter((name) => installed.has(name));
          if (candidates.length === 0) {
            return send(404, 'Install this app on Android before using Open.');
          }
          const launchers = await Promise.allSettled(candidates.map(resolveLauncher));
          for (const launcher of launchers) {
            if (launcher.status === 'fulfilled' && launcher.value) {
              component = launcher.value;
              break;
            }
          }
          if (!component && launchers.every((launcher) => launcher.status === 'rejected')) {
            return send(503, 'Android could not look up this app.');
          }
        } catch {
          return send(503, 'Android could not look up this app.');
        }
        if (!component) {
          return send(409, 'Android found this installed app but could not find a launcher activity.');
        }

        try {
          const { stdout, stderr } = await run('am', [
            'start', '--user', '0', ...launcherArgs, '-n', component,
          ], { timeout: 8000 });
          if (/^Error:|Exception|Permission Denial/im.test(stdout + '\n' + stderr)) {
            return send(503, 'Android could not launch this app from the workspace. Open it from the Android app drawer.');
          }
          return send(200, 'Launch requested. If the app stays closed, open it from the Android app drawer.');
        } catch {
          return send(503, 'Android could not launch this app from the workspace. Open it from the Android app drawer.');
        }
      });
    },
  };
}

const logger = createLogger();
const logError = logger.error.bind(logger);
logger.error = (message, options) => {
  if (message.includes('http proxy error: /api/auth/social/')) {
    logError('Could not proxy the VOUX ID provider request.');
    return;
  }
  logError(message, options);
};

export default defineConfig({
  customLogger: logger,
  plugins: [react(), androidLauncher()],
  server: {
    // Keep the development server on this device. Do not make this configurable.
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    headers: frontendSecurityHeaders(true, Boolean(process.env.TURNSTILE_SITE_KEY?.trim())),
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${Number(process.env.PORT?.trim() || '3000')}`,
        changeOrigin: false,
      },
    },
  },
});
