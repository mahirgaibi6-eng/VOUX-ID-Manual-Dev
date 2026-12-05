export const startPages = {
  overview: 'Overview',
  'android-workspace': 'Android Workspace',
  apps: 'Apps & websites',
  settings: 'Settings',
} as const;

export const androidCatalogs = {
  catalog: 'F-Droid catalog',
  tools: 'Workspace tools',
  browser: 'Browser apps',
} as const;

export type Preferences = {
  startPage: keyof typeof startPages;
  androidCatalog: keyof typeof androidCatalogs;
  androidLinksInNewTab: boolean;
  reduceMotion: boolean;
  showPreviewControls: boolean;
  hideSidebarEmail: boolean;
};

export const defaultPreferences: Preferences = {
  startPage: 'overview',
  androidCatalog: 'catalog',
  androidLinksInNewTab: false,
  reduceMotion: false,
  showPreviewControls: true,
  hideSidebarEmail: false,
};

const storageKey = 'voux-workspace-preferences';

export function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}') as Partial<Preferences> | null;
    if (!saved) return defaultPreferences;
    return {
      startPage: saved.startPage && Object.hasOwn(startPages, saved.startPage) ? saved.startPage : defaultPreferences.startPage,
      androidCatalog: saved.androidCatalog && Object.hasOwn(androidCatalogs, saved.androidCatalog) ? saved.androidCatalog : defaultPreferences.androidCatalog,
      androidLinksInNewTab: saved.androidLinksInNewTab === true,
      reduceMotion: saved.reduceMotion === true,
      showPreviewControls: saved.showPreviewControls !== false,
      hideSidebarEmail: saved.hideSidebarEmail === true,
    };
  } catch {
    return defaultPreferences;
  }
}

export function writePreferences(preferences: Preferences | null) {
  if (preferences) localStorage.setItem(storageKey, JSON.stringify(preferences));
  else localStorage.removeItem(storageKey);
}
