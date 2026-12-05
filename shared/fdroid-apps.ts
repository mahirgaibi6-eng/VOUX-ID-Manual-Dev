import type { NativeApp } from './android-apps.ts';

export type FDroidCatalog = {
  timestamp: number;
  apps: {
    packageName: string;
    name: string;
    summary: string;
    categories: string[];
    icon: string | null;
    localIcon?: string;
  }[];
};

export type FDroidApp = NativeApp & { categories: string[] };

export function toFDroidApps(catalog: FDroidCatalog): FDroidApp[] {
  return catalog.apps.map((app) => ({
    id: 'fdroid:' + app.packageName,
    packageName: app.packageName,
    name: app.name,
    subtitle: app.summary || app.packageName,
    categories: app.categories,
    icon: app.icon ? 'https://f-droid.org/repo' + app.icon : app.localIcon ?? '/fdroid-icons/default.png',
    downloadUrl: 'https://f-droid.org/en/packages/' + app.packageName + '/',
  }));
}
