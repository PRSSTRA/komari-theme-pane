import type {
  AppearanceMode,
  DisplayPreferences,
  LangCode,
  LoadingEffect,
  MapOverlapMode,
  RawThemeSettings,
  SiteManagedSettings,
} from './types';

export const PREFERENCES_KEY = 'komari-pane-preferences';
export const CACHED_LOADING_EFFECT_KEY = 'komari-pane-cached-loading-effect';
export const DEFAULT_REFRESH_SECONDS = 2;
export const REFRESH_PRESET_SECONDS = [1, 2, 5, 10, 0] as const;

export const DEFAULT_PREFERENCES: Readonly<DisplayPreferences> = {
  view: 'card',
  card_density: 'comfortable',
  refresh_interval: DEFAULT_REFRESH_SECONDS,
  show_summary_bar: true,
  show_event_feed: true,
  show_world_map: true,
  show_map_clock: true,
  show_solar_terminator: true,
  show_offline_first: true,
  show_total_traffic: true,
  show_tags: true,
  show_pricing: false,
  show_traffic_bar: false,
  show_load_temp: false,
  reduce_transparency: false,
  show_hero_wordmark: true,
  mobile_overview_inline: true,
};

export const LEGACY_SNAPSHOT_KEYS = [
  'card_density',
  'show_summary_bar',
  'show_event_feed',
  'show_world_map',
  'show_map_clock',
  'show_solar_terminator',
  'show_offline_first',
  'show_total_traffic',
  'show_tags',
  'show_pricing',
  'show_traffic_bar',
  'show_load_temp',
  'reduce_transparency',
] as const satisfies readonly (keyof DisplayPreferences)[];

const BOOLEAN_PREFERENCE_KEYS = [
  'show_summary_bar',
  'show_event_feed',
  'show_world_map',
  'show_map_clock',
  'show_solar_terminator',
  'show_offline_first',
  'show_total_traffic',
  'show_tags',
  'show_pricing',
  'show_traffic_bar',
  'show_load_temp',
  'reduce_transparency',
  'show_hero_wordmark',
  'mobile_overview_inline',
] as const satisfies readonly (keyof DisplayPreferences)[];

const LOADING_EFFECTS = ['drive', 'blade', 'radar', 'ripple', 'chart', 'telemetry'] as const;

type StoredPreferences = Record<string, unknown>;
export type DisplayPreferenceOverrides = Partial<DisplayPreferences>;

export interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface PreferenceChanges {
  displayOverrides?: DisplayPreferenceOverrides;
  mapOverlapMode?: MapOverlapMode;
  appearance?: AppearanceMode;
  lang?: LangCode;
}

export function normalizeRefreshInterval(value: unknown, fallback: number | null = DEFAULT_REFRESH_SECONDS): number | null {
  const parsed = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed)) return fallback;
  if (parsed === 0 || (typeof parsed === 'number' && parsed >= 1 && parsed <= 60)) return parsed;
  return fallback;
}

export function normalizeLoadingEffect(effect: unknown): LoadingEffect {
  const key = typeof effect === 'string' ? effect.toLowerCase() : 'drive';
  return (LOADING_EFFECTS as readonly string[]).includes(key) ? key as LoadingEffect : 'drive';
}

export function readPreferences(storage: PreferenceStorage | null = browserStorage()): StoredPreferences {
  const stored = safeGet(storage, PREFERENCES_KEY);
  if (stored === null) return {};
  try {
    const parsed: unknown = JSON.parse(stored);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as StoredPreferences;
  } catch {
    return {};
  }
}

export function pickDisplayPreferences(settings: unknown): DisplayPreferenceOverrides {
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) return {};
  const values = settings as StoredPreferences;
  const result: DisplayPreferenceOverrides = {};
  if (values.view === 'card' || values.view === 'table') result.view = values.view;
  if (values.card_density === 'compact' || values.card_density === 'comfortable' || values.card_density === 'roomy') {
    result.card_density = values.card_density;
  }
  const refreshInterval = normalizeRefreshInterval(values.refresh_interval, null);
  if (refreshInterval !== null) result.refresh_interval = refreshInterval;
  for (const key of BOOLEAN_PREFERENCE_KEYS) {
    const value = values[key];
    if (typeof value === 'boolean') Object.assign(result, { [key]: value });
  }
  return result;
}

export function readDisplayOverrides(preferences: unknown): DisplayPreferenceOverrides {
  if (preferences === null || typeof preferences !== 'object' || Array.isArray(preferences)) return {};
  const values = preferences as StoredPreferences;
  if (values.displayOverrides !== undefined) return pickDisplayPreferences(values.displayOverrides);
  const legacy = pickDisplayPreferences(values.settings);
  if (LEGACY_SNAPSHOT_KEYS.every((key) => Object.hasOwn(legacy, key))) {
    for (const key of LEGACY_SNAPSHOT_KEYS) {
      if (legacy[key] === DEFAULT_PREFERENCES[key]) delete legacy[key];
    }
  }
  return legacy;
}

export function readStoredDisplayOverrides(storage: PreferenceStorage | null = browserStorage()): DisplayPreferenceOverrides {
  return readDisplayOverrides(readPreferences(storage));
}

export function readSiteDisplayDefaults(settings: RawThemeSettings): DisplayPreferenceOverrides {
  return pickDisplayPreferences({
    view: settings.default_view === 'cards' ? 'card' : settings.default_view,
    card_density: settings.default_density === 'standard' ? 'comfortable' : settings.default_density,
    refresh_interval: settings.default_refresh_interval,
    show_world_map: settings.default_show_map,
    show_summary_bar: settings.default_show_network,
    show_event_feed: settings.default_show_events,
    show_solar_terminator: settings.default_show_terminator,
    show_hero_wordmark: settings.default_show_wordmark,
    mobile_overview_inline: settings.default_mobile_overview_inline,
  });
}

export function writeSiteDisplayDefaults(defaults: DisplayPreferenceOverrides): Partial<RawThemeSettings> {
  const valid = pickDisplayPreferences(defaults);
  const result: Partial<RawThemeSettings> = {};
  if (valid.view !== undefined) result.default_view = valid.view === 'card' ? 'cards' : 'table';
  if (valid.card_density !== undefined) {
    result.default_density = valid.card_density === 'comfortable' ? 'standard' : valid.card_density;
  }
  if (valid.refresh_interval !== undefined) result.default_refresh_interval = valid.refresh_interval;
  if (valid.show_world_map !== undefined) result.default_show_map = valid.show_world_map;
  if (valid.show_summary_bar !== undefined) result.default_show_network = valid.show_summary_bar;
  if (valid.show_event_feed !== undefined) result.default_show_events = valid.show_event_feed;
  if (valid.show_solar_terminator !== undefined) result.default_show_terminator = valid.show_solar_terminator;
  if (valid.show_hero_wordmark !== undefined) result.default_show_wordmark = valid.show_hero_wordmark;
  if (valid.mobile_overview_inline !== undefined) {
    result.default_mobile_overview_inline = valid.mobile_overview_inline;
  }
  return result;
}

export function readSiteMobileWordmarkDefault(settings: RawThemeSettings): boolean {
  return typeof settings.default_mobile_show_wordmark === 'boolean'
    ? settings.default_mobile_show_wordmark
    : false;
}

export function mergeDisplayPreferences(
  siteDefaults: DisplayPreferenceOverrides,
  visitorOverrides: DisplayPreferenceOverrides,
  mobileAppMode = false,
  siteMobileWordmarkDefault = false,
): DisplayPreferences {
  const merged = { ...DEFAULT_PREFERENCES, ...siteDefaults, ...visitorOverrides };
  if (!Object.hasOwn(visitorOverrides, 'show_hero_wordmark')) {
    merged.show_hero_wordmark = mobileAppMode
      ? siteMobileWordmarkDefault
      : (Object.hasOwn(siteDefaults, 'show_hero_wordmark')
          ? Boolean(siteDefaults.show_hero_wordmark)
          : DEFAULT_PREFERENCES.show_hero_wordmark);
  }
  return merged;
}

export function restoreSiteDisplayDefaults(
  siteDefaults: DisplayPreferenceOverrides,
  mobileAppMode = false,
  siteMobileWordmarkDefault = false,
  storage: PreferenceStorage | null = browserStorage(),
): DisplayPreferences {
  writePreferences({ displayOverrides: {} }, storage);
  return mergeDisplayPreferences(siteDefaults, {}, mobileAppMode, siteMobileWordmarkDefault);
}

export function readCachedLoadingEffect(storage: PreferenceStorage | null = browserStorage()): LoadingEffect {
  return normalizeLoadingEffect(safeGet(storage, CACHED_LOADING_EFFECT_KEY));
}

export function cacheLoadingEffect(
  effect: unknown,
  storage: PreferenceStorage | null = browserStorage(),
): boolean {
  return safeSet(storage, CACHED_LOADING_EFFECT_KEY, normalizeLoadingEffect(effect));
}

export function createDefaultSiteSettings(
  storage: PreferenceStorage | null = browserStorage(),
): SiteManagedSettings {
  return {
    hero_title: 'Komari Pane',
    featured_nodes: [],
    site_notice: '',
    loading_effect: readCachedLoadingEffect(storage),
    featured_ping_tasks: new Map(),
  };
}

export function readStoredAppearance(storage: PreferenceStorage | null = browserStorage()): AppearanceMode {
  const direct = decodeStoredString(safeGet(storage, 'appearance'));
  const fallback = readPreferences(storage).appearance;
  const appearance = direct ?? fallback;
  return appearance === 'light' || appearance === 'system' ? appearance : 'dark';
}

export function readStoredLanguage(storage: PreferenceStorage | null = browserStorage()): LangCode {
  const direct = decodeStoredString(safeGet(storage, 'language'));
  const fallback = readPreferences(storage).lang;
  const language = direct ?? fallback;
  return typeof language === 'string' && /^en(?:[-_]|$)/i.test(language) ? 'en' : 'zh-CN';
}

export function writePreferences(
  changes: PreferenceChanges,
  storage: PreferenceStorage | null = browserStorage(),
): boolean {
  if (!storage) return false;
  let success = true;
  if (Object.hasOwn(changes, 'appearance') && changes.appearance !== undefined) {
    success = safeSet(storage, 'appearance', changes.appearance) && success;
  }
  if (Object.hasOwn(changes, 'lang') && changes.lang !== undefined) {
    success = safeSet(storage, 'language', changes.lang) && success;
  }
  let serialized: string;
  try {
    serialized = JSON.stringify({ ...readPreferences(storage), ...changes });
  } catch {
    return false;
  }
  return safeSet(storage, PREFERENCES_KEY, serialized) && success;
}

function browserStorage(): PreferenceStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function safeGet(storage: PreferenceStorage | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeSet(storage: PreferenceStorage | null, key: string, value: string): boolean {
  try {
    storage?.setItem(key, value);
    return storage !== null;
  } catch {
    return false;
  }
}

function decodeStoredString(value: string | null): unknown {
  if (value?.startsWith('"')) {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return value;
    }
  }
  return value;
}

