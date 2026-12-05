import { createHash } from 'node:crypto';
import { readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';

const repo = 'https://f-droid.org/repo';
const output = new URL('../public/fdroid-catalog.json', import.meta.url);
const temporary = new URL(output.href + '.' + process.pid + '.tmp');
const [entryPath, indexPath] = process.argv.slice(2);
if (Boolean(entryPath) !== Boolean(indexPath)) {
  throw new Error('Pass both entry.json and index-v2.json, or omit both to fetch them.');
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`F-Droid returned ${response.status} for ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

function localized(values) {
  return values?.['en-US'] ?? values?.['en-GB'] ?? Object.values(values ?? {})[0];
}

const entry = JSON.parse(entryPath ? await readFile(entryPath, 'utf8') : await download(repo + '/entry.json'));
const index = indexPath ? await readFile(indexPath) : await download(repo + '/index-v2.json');
const digest = createHash('sha256').update(index).digest('hex');
if (index.length !== entry.index.size || digest !== entry.index.sha256) {
  throw new Error('The F-Droid index does not match entry.json. Fetch both files from the same catalog update.');
}

const { packages } = JSON.parse(index);
const iconFiles = await readdir(new URL('../public/fdroid-icons/', import.meta.url)).catch((error) => {
  if (error.code === 'ENOENT') return [];
  throw error;
});
const localIcons = new Map(iconFiles.filter((file) => /\.(?:png|webp|jpg)$/.test(file))
  .map((file) => [file.slice(0, file.lastIndexOf('.')), '/fdroid-icons/' + file]));
const apps = Object.entries(packages).map(([packageName, { metadata }]) => {
  if (!/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$/.test(packageName)) {
    throw new Error(`Unexpected Android package name ${packageName}`);
  }
  const icon = localized(metadata.icon)?.name ?? null;
  if (icon && (icon.includes('..') || !icon.startsWith('/' + packageName + '/') && !/^\/icons(?:-\d+)?\//.test(icon))) {
    throw new Error(`Unexpected F-Droid icon path ${icon}`);
  }
  return {
    packageName,
    name: localized(metadata.name) ?? packageName,
    summary: localized(metadata.summary) ?? '',
    categories: metadata.categories ?? [],
    icon,
    localIcon: icon ? undefined : localIcons.get(packageName),
  };
});

if (apps.length !== entry.index.numPackages) {
  throw new Error(`Expected ${entry.index.numPackages} F-Droid packages and received ${apps.length}.`);
}

const sort = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
apps.sort((a, b) => sort.compare(a.name, b.name) || a.packageName.localeCompare(b.packageName));

try {
  await writeFile(temporary, JSON.stringify({ timestamp: entry.timestamp, apps }) + '\n');
  await rename(temporary, output);
} finally {
  await rm(temporary, { force: true });
}

console.info(`Imported ${apps.length} F-Droid packages with ${apps.filter(app => app.icon).length} repository icons and ${apps.filter(app => app.localIcon).length} recovered app icons.`);
