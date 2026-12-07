import { beforeEach, describe, expect, it } from 'vitest';
import type { NormalizedNode } from '../src/core/types';
import {
  CACHED_LOADING_EFFECT_KEY,
  DEFAULT_PREFERENCES,
  LEGACY_SNAPSHOT_KEYS,
  PREFERENCES_KEY,
  cacheLoadingEffect,
  mergeDisplayPreferences,
  pickDisplayPreferences,
  readCachedLoadingEffect,
  readDisplayOverrides,
  readPreferences,
  readSiteDisplayDefaults,
  readSiteMobileWordmarkDefault,
  readStoredAppearance,
  readStoredLanguage,
  restoreSiteDisplayDefaults,
  writePreferences,
  writeSiteDisplayDefaults,
  type PreferenceStorage,
} from '../src/core/preferences';
import { I18N, bilingual, t } from '../src/core/i18n';
import {
  formatCapacity,
  formatCityName,
  formatPriceLabel,
  formatRateParts,
  formatRefreshBadge,
  formatTrafficPartsGB,
  formatTrafficQuota,
  formatUptime,
  nodeStatusColor,
  toneColor,
} from '../src/core/format';
import {
  UNGROUPED_KEY,
  filterAndSortNodes,
  formatGroupLabel,
  getNodeGroupKeys,
  groupKey,
  isNodeFeatured,
  type NodeQuery,
} from '../src/core/nodes';
import { continentForRegion } from '../src/data/country-continents';

describe('preferences', () => {
  let storage: MemoryPreferenceStorage;
  beforeEach(() => {
    storage = new MemoryPreferenceStorage();
  });

  it('migrates a legacy full snapshot by keeping only deviations', () => {
    const settings: Record<string, unknown> = {};
    for (const key of LEGACY_SNAPSHOT_KEYS) settings[key] = DEFAULT_PREFERENCES[key];
    settings.show_tags = false;
    settings.view = 'table';
    settings.refresh_interval = 5;

    expect(readDisplayOverrides({ settings })).toEqual({
      view: 'table',
      refresh_interval: 5,
      show_tags: false,
    });
  });

  it('keeps default-valued fields in partial legacy snapshots', () => {
    expect(readDisplayOverrides({ settings: { show_tags: true } })).toEqual({ show_tags: true });
  });

  it('prefers the explicit visitor override object over a legacy snapshot', () => {
    expect(readDisplayOverrides({
      displayOverrides: { view: 'table', show_world_map: false },
      settings: { view: 'card', show_world_map: true },
    })).toEqual({ view: 'table', show_world_map: false });
    expect(readDisplayOverrides({ displayOverrides: null, settings: { view: 'table' } })).toEqual({});
  });

  it('rejects invalid display fields and refresh intervals', () => {
    expect(pickDisplayPreferences({
      view: 'cards',
      card_density: 'standard',
      refresh_interval: 61,
      show_tags: 'yes',
      show_pricing: true,
    })).toEqual({ show_pricing: true });
    expect(pickDisplayPreferences({ refresh_interval: '0' })).toEqual({ refresh_interval: 0 });
  });

  it('maps managed card and density values in both directions', () => {
    const defaults = readSiteDisplayDefaults({
      default_view: 'cards',
      default_density: 'standard',
      default_refresh_interval: '10',
      default_show_map: false,
      default_show_network: false,
      default_show_events: true,
      default_show_terminator: false,
      default_show_wordmark: false,
      default_mobile_overview_inline: false,
    });
    expect(defaults).toEqual({
      view: 'card',
      card_density: 'comfortable',
      refresh_interval: 10,
      show_world_map: false,
      show_summary_bar: false,
      show_event_feed: true,
      show_solar_terminator: false,
      show_hero_wordmark: false,
      mobile_overview_inline: false,
    });
    expect(writeSiteDisplayDefaults(defaults)).toEqual({
      default_view: 'cards',
      default_density: 'standard',
      default_refresh_interval: 10,
      default_show_map: false,
      default_show_network: false,
      default_show_events: true,
      default_show_terminator: false,
      default_show_wordmark: false,
      default_mobile_overview_inline: false,
    });
  });

  it('merges built-ins, site defaults, and visitor overrides in priority order', () => {
    const merged = mergeDisplayPreferences(
      { view: 'table', show_world_map: false, show_tags: false },
      { view: 'card', show_tags: true },
    );
    expect(merged.view).toBe('card');
    expect(merged.show_world_map).toBe(false);
    expect(merged.show_tags).toBe(true);
    expect(merged.show_event_feed).toBe(DEFAULT_PREFERENCES.show_event_feed);
  });

  it('separates desktop and mobile wordmark defaults while preserving visitor overrides', () => {
    const site = { show_hero_wordmark: true };
    expect(mergeDisplayPreferences(site, {}, false, false).show_hero_wordmark).toBe(true);
    expect(mergeDisplayPreferences(site, {}, true, false).show_hero_wordmark).toBe(false);
    expect(mergeDisplayPreferences(site, {}, true, true).show_hero_wordmark).toBe(true);
    expect(mergeDisplayPreferences(site, { show_hero_wordmark: false }, true, true).show_hero_wordmark).toBe(false);
    expect(readSiteMobileWordmarkDefault({})).toBe(false);
    expect(readSiteMobileWordmarkDefault({ default_mobile_show_wordmark: true })).toBe(true);
  });

  it('restores site defaults by clearing visitor overrides', () => {
    writePreferences({ displayOverrides: { view: 'card', show_world_map: true } }, storage);
    const restored = restoreSiteDisplayDefaults(
      { view: 'table', show_world_map: false },
      false,
      false,
      storage,
    );
    expect(restored.view).toBe('table');
    expect(restored.show_world_map).toBe(false);
    expect(readPreferences(storage).displayOverrides).toEqual({});
  });

  it('synchronizes appearance and language with legacy storage keys', () => {
    expect(writePreferences(
      { appearance: 'system', lang: 'en', displayOverrides: { view: 'table' } },
      storage,
    )).toBe(true);
    expect(storage.getItem('appearance')).toBe('system');
    expect(storage.getItem('language')).toBe('en');
    expect(readStoredAppearance(storage)).toBe('system');
    expect(readStoredLanguage(storage)).toBe('en');
    expect(readPreferences(storage).displayOverrides).toEqual({ view: 'table' });

    storage.setItem('appearance', '"light"');
    storage.setItem('language', '"en-US"');
    expect(readStoredAppearance(storage)).toBe('light');
    expect(readStoredLanguage(storage)).toBe('en');
  });

  it('falls back to appearance and language stored in the Pane preferences object', () => {
    storage.setItem(PREFERENCES_KEY, JSON.stringify({ appearance: 'light', lang: 'en' }));
    expect(readStoredAppearance(storage)).toBe('light');
    expect(readStoredLanguage(storage)).toBe('en');
  });

  it('normalizes and caches loading effects', () => {
    expect(readCachedLoadingEffect(storage)).toBe('drive');
    expect(cacheLoadingEffect('RADAR', storage)).toBe(true);
    expect(storage.getItem(CACHED_LOADING_EFFECT_KEY)).toBe('radar');
    expect(readCachedLoadingEffect(storage)).toBe('radar');
    storage.setItem(CACHED_LOADING_EFFECT_KEY, 'unknown');
    expect(readCachedLoadingEffect(storage)).toBe('drive');
  });

  it('contains storage read, parse, privacy, and quota failures', () => {
    const broken: PreferenceStorage = {
      getItem: () => { throw new Error('privacy'); },
      setItem: () => { throw new Error('quota'); },
    };
    expect(() => readPreferences(broken)).not.toThrow();
    expect(readPreferences(broken)).toEqual({});
    expect(writePreferences({ appearance: 'light', lang: 'en' }, broken)).toBe(false);
    expect(cacheLoadingEffect('blade', broken)).toBe(false);
  });
});

describe('internationalization and formatting', () => {
  it('exposes every legacy dictionary key in both languages', () => {
    expect(Object.keys(I18N['zh-CN'])).toEqual(Object.keys(I18N.en));
    expect(t('zh-CN', 'eventsHealthy')).toBe('全部节点运行平稳 · 实时监听中');
    expect(t('en', 'eventsHealthy')).toBe('All nodes healthy · Listening');
    expect(t('en', 'sortTraffic')).toBe('Total Traffic');
    expect(bilingual('zh-CN', '中文', 'English')).toBe('中文');
    expect(bilingual('en', '中文', 'English')).toBe('English');
  });

  it('formats uptime and capacities with the legacy thresholds', () => {
    expect(formatUptime(0)).toBe('—');
    expect(formatUptime(3_599)).toBe('0h');
    expect(formatUptime(3_600)).toBe('1h');
    expect(formatUptime(90_000)).toBe('1d 1h');
    expect(formatCapacity(12.36)).toBe('12.4');
  });

  it.each([
    [0, '0', 'B/s'],
    [1 / (1024 * 1024), '1', 'B/s'],
    [1 / 1024, '1.0', 'KB/s'],
    [1, '1.0', 'MB/s'],
    [1024, '1.00', 'GB/s'],
  ] as const)('formats rate %s MiB/s as %s %s', (input, value, unit) => {
    expect(formatRateParts(input)).toEqual({ value, unit, text: `${value} ${unit}` });
  });

  it.each([
    [1 / (1024 ** 3), '1', 'B'],
    [1 / (1024 ** 2), '1.0', 'KB'],
    [1 / 1024, '1.0', 'MB'],
    [1, '1.0', 'GB'],
    [1024, '1.00', 'TB'],
    [1024 ** 2, '1.00', 'PB'],
  ] as const)('formats %s GB as %s %s', (input, value, unit) => {
    expect(formatTrafficPartsGB(input)).toEqual({ value, unit, text: `${value} ${unit}` });
  });

  it('formats quota and unlimited traffic without showing an unlimited label for quotas', () => {
    expect(formatTrafficQuota(0.5, 2, 'en')).toEqual({
      hasQuota: true,
      value: '0.50/2T',
      unlimitedLabel: '',
      percent: 25,
    });
    expect(formatTrafficQuota(0.5, 0, 'zh-CN')).toEqual({
      hasQuota: false,
      value: '512 GB',
      unlimitedLabel: '不限',
      percent: 0,
    });
    expect(formatTrafficQuota(0.5, 0, 'en').unlimitedLabel).toBe('Unlimited');
  });

  it('localizes cities, prices, and refresh badges', () => {
    expect(formatCityName('东京', 'en')).toBe('Tokyo');
    expect(formatCityName('北京', 'en')).toBe('北京');
    expect(formatPriceLabel('免费', 'en')).toBe('Free');
    expect(formatPriceLabel('¥9/月', 'en')).toBe('¥9/mo');
    expect(formatPriceLabel('¥9/月', 'zh-CN')).toBe('¥9/月');
    expect(formatRefreshBadge(0, 'zh-CN')).toBe('已暂停');
    expect(formatRefreshBadge(0, 'en')).toBe('Paused');
    expect(formatRefreshBadge(5, 'en')).toBe('5s');
  });

  it('uses exact meter and node status color thresholds', () => {
    expect(toneColor(69.99)).toBe('var(--sg-ink-fill)');
    expect(toneColor(70)).toBe('var(--sg-warn)');
    expect(toneColor(88)).toBe('var(--sg-danger)');
    expect(nodeStatusColor({ online: false, cpu: 0 })).toBe('var(--sg-danger)');
    expect(nodeStatusColor({ online: null, cpu: 99 })).toBe('var(--sg-danger)');
    expect(nodeStatusColor({ online: true, cpu: 88 })).toBe('var(--sg-warn)');
    expect(nodeStatusColor({ online: true, cpu: 87.99 })).toBe('var(--sg-success)');
  });
});

describe('continent grouping, filtering, and sorting', () => {
  const nodes = [
    makeNode({ uuid: 'a', name: 'Alpha', region: 'US', group: '', weight: 3, cpu: 10, ramUsed: 2, ramTotal: 10, netIn: 1, netOut: 2, totalUpGB: 1, totalDownGB: 1 }),
    makeNode({ uuid: 'b', name: 'Bravo', region: 'DE', group: 'Core', weight: 2, cpu: 80, ramUsed: 8, ramTotal: 10, netIn: 5, netOut: 6, totalUpGB: 4, totalDownGB: 6, tags: ['Premium'] }),
    makeNode({ uuid: 'c', name: 'Charlie', region: 'JP', group: '亚太', weight: 1, cpu: 40, ramUsed: 5, ramTotal: 10, netIn: 20, netOut: 1, totalUpGB: 2, totalDownGB: 2 }),
  ];

  it('maps ISO regions and aliases to canonical groups', () => {
    expect(continentForRegion(' us ')).toBe('北美洲');
    expect(continentForRegion('ZZ')).toBe('');
    expect(groupKey('North America')).toBe('北美洲');
    expect(groupKey('大洋洲')).toBe('澳洲');
    expect(groupKey('Core')).toBe('custom:Core');
    expect(getNodeGroupKeys(nodes[2]!)).toEqual(['亚洲']);
    expect(getNodeGroupKeys(makeNode({ region: '', group: '' }))).toEqual([UNGROUPED_KEY]);
    expect(formatGroupLabel('北美洲', 'en')).toBe('North America');
    expect(formatGroupLabel('custom:Core', 'en')).toBe('Core');
  });

  it.each(['toString', 'constructor', 'valueOf'])(
    'treats Object.prototype name %s as a custom group in labels, search, and filters',
    (name) => {
      const node = makeNode({ uuid: name, region: '', group: name });
      const key = `custom:${name}`;
      expect(groupKey(name)).toBe(key);
      expect(getNodeGroupKeys(node)).toEqual([key]);
      expect(formatGroupLabel(key, 'en')).toBe(name);
      expect(ids(filterAndSortNodes([node], query({ group: key })))).toEqual([name]);
      expect(ids(filterAndSortNodes([node], query({ search: name })))).toEqual([name]);
    },
  );

  it('filters by canonical group, localized group search, keywords, and online state', () => {
    expect(ids(filterAndSortNodes(nodes, query({ group: '欧洲' })))).toEqual(['b']);
    expect(ids(filterAndSortNodes(nodes, query({ search: 'north america' })))).toEqual(['a']);
    expect(ids(filterAndSortNodes(nodes, query({ search: 'premium' })))).toEqual(['b']);
    expect(ids(filterAndSortNodes([
      ...nodes,
      makeNode({ uuid: 'offline', name: 'Offline', online: false }),
      makeNode({ uuid: 'unknown', name: 'Unknown', online: null }),
    ], query({ onlyOnline: true })))).toEqual(['c', 'b', 'a']);
  });

  it.each([
    ['weight', ['c', 'b', 'a']],
    ['cpu', ['b', 'c', 'a']],
    ['ram', ['b', 'c', 'a']],
    ['net', ['c', 'b', 'a']],
    ['traffic', ['b', 'c', 'a']],
  ] as const)('sorts all nodes by %s', (sortBy, expected) => {
    expect(ids(filterAndSortNodes(nodes, query({ sortBy })))).toEqual(expected);
  });

  it('applies pinned-before-offline-before-weight ordering for default sort', () => {
    const list = [
      makeNode({ uuid: 'regular', weight: 0, online: true }),
      makeNode({ uuid: 'offline', weight: 1, online: false }),
      makeNode({ uuid: 'pinned', weight: 10, online: true }),
    ];
    const result = filterAndSortNodes(list, query({
      featuredNodes: ['pinned'],
      showOfflineFirst: true,
    }));
    expect(ids(result)).toEqual(['pinned', 'offline', 'regular']);
    expect(isNodeFeatured(result[0]!, ['pinned'])).toBe(true);
  });

  it('puts offline nodes first for metric sorts without promoting pinned nodes', () => {
    const list = [
      makeNode({ uuid: 'pinned', cpu: 10, online: true }),
      makeNode({ uuid: 'offline', cpu: 1, online: false }),
      makeNode({ uuid: 'fast', cpu: 90, online: true }),
    ];
    expect(ids(filterAndSortNodes(list, query({
      sortBy: 'cpu',
      featuredNodes: ['pinned'],
      showOfflineFirst: true,
    })))).toEqual(['offline', 'fast', 'pinned']);
  });
});

function query(overrides: Partial<NodeQuery> = {}): NodeQuery {
  return {
    group: 'ALL',
    search: '',
    onlyOnline: false,
    sortBy: 'weight',
    featuredNodes: [],
    showOfflineFirst: false,
    lang: 'en',
    ...overrides,
  };
}

function ids(nodes: readonly NormalizedNode[]): string[] {
  return nodes.map((node) => node.uuid);
}

function makeNode(overrides: Partial<NormalizedNode> = {}): NormalizedNode {
  return {
    uuid: 'node',
    name: 'Node',
    region: '',
    flag: '',
    group: '',
    city: '',
    lng: null,
    lat: null,
    os: 'Linux',
    kernel: '',
    virt: '',
    arch: '',
    cpu_name: 'CPU',
    cores: 1,
    physicalCores: 1,
    gpuName: '',
    public_remark: '',
    online: true,
    hasTelemetry: true,
    updatedAt: null,
    weight: 0,
    tags: [],
    price: '',
    billingAmount: '',
    billingCycleDays: 0,
    autoRenewal: false,
    expiredDate: '',
    expireDays: null,
    uptimeSec: 0,
    cpu: 0,
    ramUsed: 0,
    ramTotal: 1,
    diskUsed: 0,
    diskTotal: 0,
    swapUsed: 0,
    swapTotal: 0,
    swapUsedGB: 0,
    swapTotalGB: 0,
    netIn: 0,
    netOut: 0,
    trafficUsedTB: 0,
    trafficLimitTB: 0,
    totalUpGB: 0,
    totalDownGB: 0,
    load: 0,
    load5: 0,
    load15: 0,
    temp: 0,
    proc: 0,
    tcp: 0,
    udp: 0,
    ...overrides,
  };
}

class MemoryPreferenceStorage implements PreferenceStorage {
  readonly #values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.#values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.#values.set(key, value);
  }
}
