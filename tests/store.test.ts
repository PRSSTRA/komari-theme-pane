import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NormalizedNode, RawNode, RawPublicSettings, RawThemeSettings, TelemetryEventItem, TelemetrySnapshot } from '../src/core/types';
import { createTelemetryEventState, diffTelemetryEvents, summarizeTelemetry } from '../src/core/events';
import { normalizeNodes } from '../src/core/komari';
import { buildInstancePath, copyInstanceLink, createInstanceRouter, parseInstancePath } from '../src/core/route';
import {
  activeModal,
  activePopover,
  appearance,
  bootstrap,
  createDevPreviewBridge,
  detailRouteMissing,
  devPreviewBridge,
  dispose,
  displayOverrides,
  effectiveSettings,
  events,
  historyOverride,
  lastSyncAt,
  liveNetworkFrames,
  loading,
  loadingStage,
  loggedIn,
  mobileAppMode,
  nodes,
  connection,
  openDetail,
  privateSite,
  registerDevPreviewBridge,
  refreshNow,
  resetStoreForTest,
  resolvedTheme,
  selectedNodeId,
  confirmAuthorization,
  signOut,
  setRefreshInterval,
  toggleModal,
  togglePopover,
  type StoreBootstrapOptions,
} from '../src/core/store';

class MemoryStorage {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

const RAW_NODE: RawNode = {
  uuid: 'node-1', name: 'Tokyo', region: 'JP', group: 'Asia', price: 12,
  currency: 'USD', billing_cycle: 30, expired_at: '2030-01-01T00:00:00Z',
  auto_renewal: true, traffic_limit: 2 * 1024 ** 4,
};

function makeNode(overrides: Partial<NormalizedNode> = {}): NormalizedNode {
  return {
    uuid: 'node-1', name: 'Tokyo', region: 'JP', flag: '🇯🇵', group: 'Asia', city: 'Tokyo',
    lng: 139, lat: 35, os: 'Linux', kernel: '6.1', virt: 'KVM', arch: 'arm64', cpu_name: 'CPU',
    cores: 4, physicalCores: 4, gpuName: '', public_remark: '', online: true, hasTelemetry: true,
    updatedAt: null, weight: 1, tags: [], price: 'USD 12', billingAmount: 'USD 12',
    billingCycleDays: 30, autoRenewal: true, expiredDate: '2030-01-01', expireDays: 5,
    uptimeSec: 1_000, cpu: 20, ramUsed: 1, ramTotal: 2, diskUsed: 1, diskTotal: 4,
    swapUsedGB: 0, swapTotalGB: 0, netIn: 2, netOut: 3,
    trafficUsedTB: 0.2, trafficLimitTB: 1, totalUpGB: 4, totalDownGB: 5,
    load: 0.2, load5: 0.1, load15: 0.1, temp: 40, proc: 10, tcp: 2, udp: 1,
    ...overrides,
  };
}

function snapshot(overrides: Partial<TelemetrySnapshot['data'][string]> = {}): TelemetrySnapshot {
  return {
    online: ['node-1'],
    data: {
      'node-1': {
        cpu: { usage: 20 }, load: { load1: 0.2 }, uptime: 1_000,
        network: { up: 2 * 1024 ** 2, down: 3 * 1024 ** 2, totalUp: 4, totalDown: 5 },
        ...overrides,
      },
    },
  };
}

function dashboard(
  settings: RawThemeSettings = {},
  loggedIn = false,
  privateSiteValue = false,
  rawNodes: RawNode[] = [RAW_NODE],
) {
  return async () => ({
    nodes: rawNodes, settings, loggedIn,
    publicSettings: { private_site: privateSiteValue, theme_settings: settings },
  });
}

function watcherHarness(withTimer = false) {
  let emitSnapshot: ((value: TelemetrySnapshot) => void) | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const intervals: number[] = [];
  let starts = 0, refreshes = 0, stops = 0;
  const watch: NonNullable<StoreBootstrapOptions['watchTelemetry']> = (onSnapshot, onStatus, options = {}) => {
    starts++;
    emitSnapshot = onSnapshot;
    onStatus?.(options.intervalMs === 0 ? 'paused' : 'connecting');
    if (withTimer) timer = setInterval(() => undefined, 60_000);
    return {
      setIntervalMs: (value) => { intervals.push(value); },
      refreshNow: () => { refreshes++; },
      stop: () => {
        stops++;
        clearInterval(timer ?? undefined);
        timer = null;
      },
    };
  };
  return {
    watch,
    intervals,
    emit(value: TelemetrySnapshot) { emitSnapshot?.(value); },
    starts: () => starts,
    refreshes: () => refreshes,
    stops: () => stops,
  };
}

beforeEach(() => {
  resetStoreForTest();
  window.history.replaceState({}, '', '/');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url !== '/api/task/ping') throw new Error(`Unexpected request: ${url}`);
    return Response.json({ status: 'success', data: [] });
  }));
});

afterEach(() => {
  resetStoreForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('telemetry event diff', () => {
  it('emits all seven event types with legacy thresholds, severity, and alert flags', () => {
    const offline = makeNode({ uuid: 'off', name: 'Offline', online: false });
    const stressed = makeNode({ cpu: 90, load: 3, trafficUsedTB: 0.99, expireDays: 7 });
    let state = diffTelemetryEvents([], [offline, stressed], createTelemetryEventState(), {
      loggedIn: true, at: 1,
    });
    expect(state.items.map((item) => item.type)).toEqual(['offline', 'high_cpu', 'quota', 'expiring']);
    expect(state.items.map(({ severity, isAlert }) => [severity, isAlert])).toEqual([
      ['danger', true], ['warn', true], ['danger', true], ['warn', true],
    ]);

    const reconnected = makeNode({ uuid: 'off', name: 'Offline', online: true });
    const recovered = makeNode({ cpu: 70, uptimeSec: 100, trafficUsedTB: 0.99, expireDays: 7 });
    state = diffTelemetryEvents([offline, stressed], [reconnected, recovered], state, {
      loggedIn: true, at: 2,
    });
    expect(state.items.slice(0, 3).map((item) => item.type)).toEqual(['online', 'recovered', 'reboot']);
    expect(state.items[0]).toMatchObject({ severity: 'success', isAlert: false });
    expect(state.items[1]).toMatchObject({ severity: 'success', isAlert: false });
  });

  it('debounces high CPU and quota crossings and filters every expiring item while logged out', () => {
    const high = makeNode({ cpu: 90, trafficUsedTB: 0.9, expireDays: 3 });
    let state = diffTelemetryEvents([], [high], createTelemetryEventState(), { loggedIn: true });
    state = diffTelemetryEvents([high], [{ ...high, cpu: 87, trafficUsedTB: 0.95 }], state, { loggedIn: true });
    expect(state.items.filter((item) => item.type === 'high_cpu')).toHaveLength(1);
    expect(state.items.filter((item) => item.type === 'quota')).toHaveLength(1);
    state = diffTelemetryEvents([high], [high], state, { loggedIn: false });
    expect(state.items.some((item) => item.type === 'expiring')).toBe(false);
  });

  it('keeps a CPU alert through the hysteresis band after the original alert leaves the event log', () => {
    const high = makeNode({ cpu: 88 });
    const initial = diffTelemetryEvents([], [high], createTelemetryEventState(), { loggedIn: false });
    const current = { ...high, cpu: 78 };
    const recovered = Array.from({ length: 32 }, (_, i) => makeNode({ uuid: `recovered-${i}` }));
    const next = diffTelemetryEvents([high, ...recovered.map((node) => ({ ...node, online: false }))],
      [current, ...recovered], initial, { loggedIn: false });
    expect(next.items).toHaveLength(32);
    expect(next.items.every((item) => item.type === 'online')).toBe(true);
    expect(summarizeTelemetry([current, ...recovered], false, next.highCpuNodeIds)).toMatchObject({ alerts: 1, highLoad: 1 });
    const settled = { ...current, cpu: 77.99 };
    const last = diffTelemetryEvents([current], [settled], next, { loggedIn: false });
    expect(summarizeTelemetry([settled], false, last.highCpuNodeIds)).toMatchObject({ alerts: 0, highLoad: 0 });
  });

  it('preserves each alert baseline across missing reports and partial counters until a real recovery', () => {
    const raw = { ...RAW_NODE, traffic_limit: 100, traffic_limit_type: 'sum' };
    let previous: NormalizedNode[] = [];
    let state = createTelemetryEventState();
    const emit = (report?: TelemetrySnapshot['data'][string]) => {
      const current = normalizeNodes([raw], { online: [raw.uuid], data: report ? { [raw.uuid]: report } : {} });
      state = diffTelemetryEvents(previous, current, state, { loggedIn: false });
      previous = current;
      return summarizeTelemetry(current, false, state.highCpuNodeIds);
    };
    expect(emit({ cpu: { usage: 88 }, network: { totalUp: 85, totalDown: 0 } }))
      .toMatchObject({ alerts: 2, incomplete: false });
    expect(emit()).toMatchObject({ alerts: 0, incomplete: true });
    expect(emit({ cpu: { usage: 80 }, network: { totalUp: 0 } }))
      .toMatchObject({ alerts: 1, highLoad: 1, incomplete: true });
    expect(emit({ network: { totalUp: 98, totalDown: 0 } }))
      .toMatchObject({ alerts: 1, danger: true, incomplete: true });
    expect(emit({ cpu: { usage: 88 }, network: { totalUp: 85, totalDown: 0 } }))
      .toMatchObject({ alerts: 2, incomplete: false });
    expect(state.items.map((item) => item.type)).toEqual(['high_cpu', 'quota']);
    expect(emit({ cpu: { usage: 0 }, network: { totalUp: 0, totalDown: 0 } }))
      .toMatchObject({ alerts: 0, incomplete: false });
    expect(state.items.map((item) => item.type)).toEqual(['recovered', 'high_cpu', 'quota']);
    expect(emit({ cpu: { usage: 88 }, network: { totalUp: 0, totalDown: 85 } }).alerts).toBe(2);
    expect(state.items.slice(0, 2).map((item) => item.type)).toEqual(['high_cpu', 'quota']);
  });

  it.each(['up', 'down'] as const)('only requires the selected %s counter for a directional quota', (mode) => {
    const raw = { ...RAW_NODE, traffic_limit: 100, traffic_limit_type: mode };
    const current = normalizeNodes([raw], snapshot({ cpu: {}, network: { [mode === 'up' ? 'totalUp' : 'totalDown']: 90 } }));
    expect(summarizeTelemetry(current, false, new Set())).toMatchObject({ alerts: 1, incomplete: true });
    const state = diffTelemetryEvents([], current, createTelemetryEventState(), { loggedIn: false });
    expect(state.items.map((item) => item.type)).toEqual(['quota']);
  });

  it.each([42, false, {}])('uses the larger counter for a non-string quota mode: %j', (mode) => {
    const raw = { ...RAW_NODE, traffic_limit: 100, traffic_limit_type: mode as unknown as string };
    const current = normalizeNodes([raw], snapshot({ network: { totalUp: 70, totalDown: 20 } }));
    expect(current[0]?.trafficUsedTB).toBe(70 / 1024 ** 4);
    expect(summarizeTelemetry(current, false, new Set())).toMatchObject({ alerts: 0, incomplete: false });
  });

  it.each(['sum', 'max'] as const)('tracks known offline %s readings without emitting offline quota alerts', (mode) => {
    const raw = { ...RAW_NODE, traffic_limit: 100, traffic_limit_type: mode };
    let state = createTelemetryEventState();
    let previous: NormalizedNode[] = [];
    const emit = (online: boolean, totalUp: number, totalDown: number | undefined) => {
      const current = normalizeNodes([raw], {
        online: online ? [raw.uuid] : [],
        data: { [raw.uuid]: { cpu: { usage: 1 }, network: { totalUp, totalDown } } },
      });
      state = diffTelemetryEvents(previous, current, state, { loggedIn: false });
      previous = current;
      return current[0]!;
    };
    emit(true, 70, 0);
    emit(false, 90, 0);
    const restored = emit(true, 90, 0);
    expect(state.items.map((item) => item.type)).toEqual(['online', 'offline']);
    expect(summarizeTelemetry([restored], false, state.highCpuNodeIds)).toMatchObject({ alerts: 1 });
    emit(true, 70, 0);
    expect(emit(true, 90, 0).quotaKnown).toBe(true);
    expect(emit(false, 0, undefined).quotaKnown).toBe(false);
    emit(true, 90, 0);
    expect(state.items.filter((item) => item.type === 'quota')).toHaveLength(1);
    expect(emit(false, 0, 0).quotaKnown).toBe(true);
    expect(state.items.filter((item) => item.type === 'quota')).toHaveLength(1);
    emit(true, 90, 0);
    expect(state.items.filter((item) => item.type === 'quota')).toHaveLength(2);
  });
});

describe('instance routes', () => {
  it('parses and builds encoded routes at the root and below a base path', () => {
    expect(parseInstancePath('/instance/a%2Fb')).toBe('a/b');
    expect(parseInstancePath('/pane/instance/a%20b/', '/pane')).toBe('a b');
    expect(parseInstancePath('/pane/instance/%E0%A4%A', '/pane')).toBeNull();
    expect(buildInstancePath('a/b', { search: '?view=1', hash: '#net' }, '/pane'))
      .toBe('/pane/instance/a%2Fb?view=1#net');
  });

  it('synchronizes push, replace, popstate, and removes its listener', () => {
    const seen: Array<string | null | undefined> = [];
    const router = createInstanceRouter({ target: window, onChange: (value) => seen.push(value) });
    router.open('node-1');
    expect(window.location.pathname).toBe('/instance/node-1');
    router.open('node-2');
    expect(window.location.pathname).toBe('/instance/node-2');
    window.history.replaceState({}, '', '/');
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    expect(seen.at(-1)).toBeNull();
    router.dispose();
    window.history.replaceState({}, '', '/instance/node-3');
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    expect(seen.at(-1)).toBeNull();
  });

  it('copies a direct instance URL through the clipboard API', async () => {
    const writeText = vi.fn(async () => undefined);
    const clipboard = Object.getOwnPropertyDescriptor(window.navigator, 'clipboard');
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText } });
    window.history.replaceState({}, '', '/pane/?view=1#net');
    await expect(copyInstanceLink('a/b', { target: window, basePath: '/pane' })).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/pane/instance/a%2Fb?view=1#net`);
    if (clipboard) Object.defineProperty(window.navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(window.navigator, 'clipboard');
  });
});

describe('signals store', () => {
  it('merges cards/standard site defaults with visitor overrides and updates polling', async () => {
    const storage = new MemoryStorage();
    storage.setItem('komari-pane-preferences', JSON.stringify({
      displayOverrides: { refresh_interval: 5, show_world_map: false },
    }));
    const harness = watcherHarness();
    await bootstrap({
      target: window, storage, watchTelemetry: harness.watch,
      loadDashboard: dashboard({ default_view: 'cards', default_density: 'standard', default_refresh_interval: 2 }),
    });
    expect(effectiveSettings.value).toMatchObject({
      view: 'card', card_density: 'comfortable', refresh_interval: 5, show_world_map: false,
    });
    expect(displayOverrides.value.refresh_interval).toBe(5);
    expect(setRefreshInterval(10)).toBe(true);
    expect(harness.intervals.at(-1)).toBe(10_000);
    refreshNow();
    expect(harness.refreshes()).toBe(1);
    expect(setRefreshInterval(99)).toBe(false);
  });

  it('keeps a 160-frame live network window', async () => {
    const harness = watcherHarness();
    await bootstrap({ target: null, watchTelemetry: harness.watch, loadDashboard: dashboard() });
    for (let index = 0; index < 161; index++) harness.emit(snapshot({ uptime: 1_000 + index }));
    expect(liveNetworkFrames.value).toHaveLength(160);
    expect(liveNetworkFrames.value.at(-1)).toMatchObject({ up: 2, down: 3 });
  });

  it('retries a failed bootstrap from manual refresh when no watcher exists', async () => {
    let attempts = 0;
    const loadDashboard = async () => {
      attempts++;
      if (attempts === 1) throw new Error('offline');
      return dashboard()();
    };
    await expect(bootstrap({ target: null, loadDashboard, watchTelemetry: watcherHarness().watch }))
      .rejects.toThrow('offline');
    refreshNow();
    await vi.waitFor(() => {
      expect(attempts).toBe(2);
      expect(nodes.value).toHaveLength(1);
    });
  });

  it.each([
    ['rejects', async () => { throw new Error('reauth failed'); }],
    ['still reports a guest', dashboard({}, false, true)],
  ])('keeps a private site locked when reauthentication %s', async (_case, reauthenticate) => {
    const harness = watcherHarness();
    const loadDashboard = vi.fn()
      .mockImplementationOnce(dashboard({}, false, true))
      .mockImplementationOnce(reauthenticate);
    await bootstrap({ target: null, watchTelemetry: harness.watch, loadDashboard });
    const confirming = confirmAuthorization();
    await vi.waitFor(() => expect(loadDashboard).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => {
      expect(loggedIn.value).toBe(false);
      expect(privateSite.value).toBe(true);
      expect(loading.value).toBe(false);
    });
    expect(await confirming).toBe(_case === 'rejects' ? 'server_error' : 'protocol_error');
    expect(nodes.value).toEqual([]);
    expect(harness.starts()).toBe(0);
  });

  it('invalidates a pending private-site reauthentication when logout wins', async () => {
    const harness = watcherHarness();
    let resolveReauthentication!: (value: {
      nodes: RawNode[]; settings: RawThemeSettings; loggedIn: boolean; publicSettings: RawPublicSettings;
    }) => void;
    const reauthentication = new Promise<Parameters<typeof resolveReauthentication>[0]>((resolve) => {
      resolveReauthentication = resolve;
    });
    let requestSignal: AbortSignal | undefined;
    const loadDashboard = vi.fn()
      .mockImplementationOnce(dashboard({}, false, true))
      .mockImplementationOnce(async (signal?: AbortSignal) => {
        requestSignal = signal;
        return reauthentication;
      });
    await bootstrap({ target: null, watchTelemetry: harness.watch, loadDashboard });
    const confirming = confirmAuthorization();
    await vi.waitFor(() => expect(requestSignal).toBeDefined());
    signOut();
    expect(requestSignal?.aborted).toBe(true);
    resolveReauthentication(await dashboard({}, true, true)());
    expect(await confirming).toBeNull();
    await vi.waitFor(() => expect(loading.value).toBe(false));
    expect(loggedIn.value).toBe(false);
    expect(privateSite.value).toBe(true);
    expect(nodes.value).toEqual([]);
    expect(harness.starts()).toBe(0);
  });

  it('aborts the rest of a failed startup batch and retries it from manual refresh', async () => {
    const harness = watcherHarness();
    let retry = false;
    let pendingSignal: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!retry && url === '/api/public') return Promise.reject(new Error('offline'));
      if (!retry && url === '/api/me') {
        pendingSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          pendingSignal?.addEventListener('abort', () => reject(pendingSignal?.reason), { once: true });
        });
      }
      if (url === '/api/public') return Promise.resolve(Response.json({
        status: 'success', data: { private_site: false, theme_settings: {} },
      }));
      if (url === '/api/me') return Promise.resolve(Response.json({ logged_in: false }));
      if (url === '/api/nodes') return Promise.resolve(Response.json({ status: 'success', data: [RAW_NODE] }));
      if (url === '/api/task/ping') return Promise.resolve(Response.json({ status: 'success', data: [] }));
      throw new Error(`Unexpected request: ${url}`);
    }));
    await expect(bootstrap({ target: null, watchTelemetry: harness.watch })).rejects.toThrow('offline');
    expect(pendingSignal?.aborted).toBe(true);
    retry = true;
    refreshNow();
    await vi.waitFor(() => expect(nodes.value).toHaveLength(1));
    expect(harness.starts()).toBe(1);
  });

  it('aborts every in-flight bootstrap request on dispose before a nodes request can start', async () => {
    const urls: string[] = [];
    const signals: AbortSignal[] = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      urls.push(url);
      if (url !== '/api/public' && url !== '/api/me') throw new Error(`Unexpected request: ${url}`);
      const signal = init?.signal;
      if (!signal) throw new Error('Missing bootstrap abort signal');
      signals.push(signal);
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }));
    const pending = bootstrap({ target: null, watchTelemetry: watcherHarness().watch });
    await vi.waitFor(() => expect(signals).toHaveLength(2));
    dispose();
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(urls).not.toContain('/api/nodes');
  });

  it('keeps popovers and modals mutually exclusive and round-trips detail state through the URL', async () => {
    const harness = watcherHarness();
    await bootstrap({ target: window, watchTelemetry: harness.watch, loadDashboard: dashboard() });
    togglePopover('probe');
    togglePopover('sort');
    expect(activePopover.value).toBe('sort');
    toggleModal('auth');
    expect(activePopover.value).toBeNull();
    expect(activeModal.value).toBe('auth');
    expect(openDetail('node-1')).toBe(true);
    expect(window.location.pathname).toBe('/instance/node-1');
    window.history.replaceState({}, '', '/');
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    expect(activeModal.value).toBeNull();
  });

  it.each(['missing', '%E0%A4%A'])('announces a missing deep link only after the authorized list resolves: %s', async (id) => {
    const path = `/instance/${id}`;
    window.history.replaceState({}, '', path);
    let finishLoading!: () => void;
    const pending = new Promise<void>((resolve) => { finishLoading = resolve; });
    const boot = bootstrap({
      target: window, watchTelemetry: watcherHarness().watch,
      loadDashboard: async () => { await pending; return dashboard()(); },
    });
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    expect(detailRouteMissing.value).toBe(false);
    expect(window.location.pathname).toBe(path);
    finishLoading();
    await boot;
    expect(window.location.pathname).toBe('/');
    expect(detailRouteMissing.value).toBe(true);
    expect(selectedNodeId.value).toBeNull();

    window.history.replaceState({}, '', '/instance/node-1');
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    expect(selectedNodeId.value).toBe('node-1');
    expect(detailRouteMissing.value).toBe(false);
    window.history.replaceState({}, '', '/');
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    expect(activeModal.value).toBeNull();
    expect(detailRouteMissing.value).toBe(false);
  });

  it('does not announce missing when node bootstrapping fails or the site is still private', async () => {
    const path = '/instance/missing';
    window.history.replaceState({}, '', path);
    await expect(bootstrap({ target: window, loadDashboard: async () => { throw new Error('offline'); } }))
      .rejects.toThrow('offline');
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    expect(detailRouteMissing.value).toBe(false);
    expect(window.location.pathname).toBe(path);
    const loadDashboard = vi.fn()
      .mockImplementationOnce(dashboard({}, false, true, []))
      .mockImplementationOnce(dashboard({}, true, true, []));
    await bootstrap({ target: window, watchTelemetry: watcherHarness().watch, loadDashboard });
    expect(detailRouteMissing.value).toBe(false);
    expect(window.location.pathname).toBe(path);
    await confirmAuthorization();
    await vi.waitFor(() => expect(detailRouteMissing.value).toBe(true));
    expect(window.location.pathname).toBe('/');
  });

  it('preserves an internal detail push across node switches so closing can go back', async () => {
    const second = { ...RAW_NODE, uuid: 'node-2', name: 'Osaka' };
    await bootstrap({
      target: window, watchTelemetry: watcherHarness().watch,
      loadDashboard: dashboard({}, false, false, [RAW_NODE, second]),
    });
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);
    expect(openDetail('node-1')).toBe(true);
    expect(openDetail('node-2')).toBe(true);
    expect(window.history.state).toMatchObject({ paneDetail: true });
    toggleModal('detail');
    expect(back).toHaveBeenCalledOnce();
  });

  it('keeps a switched direct link direct so closing replaces it with home', async () => {
    const second = { ...RAW_NODE, uuid: 'node-2', name: 'Osaka' };
    window.history.replaceState({}, '', '/instance/node-1');
    await bootstrap({
      target: window, watchTelemetry: watcherHarness().watch,
      loadDashboard: dashboard({}, false, false, [RAW_NODE, second]),
    });
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);
    expect(openDetail('node-2')).toBe(true);
    expect(window.history.state).not.toHaveProperty('paneDetail');
    toggleModal('detail');
    expect(back).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/');
  });

  it('preserves a private direct link while locked and opens it after reauthentication', async () => {
    const harness = watcherHarness();
    const loadDashboard = vi.fn()
      .mockImplementationOnce(dashboard({}, false, true))
      .mockImplementationOnce(dashboard({}, true, true));
    window.history.replaceState({}, '', '/instance/node-1');
    await bootstrap({ target: window, watchTelemetry: harness.watch, loadDashboard });
    expect(window.location.pathname).toBe('/instance/node-1');
    expect(nodes.value).toEqual([]);
    expect(selectedNodeId.value).toBeNull();
    await confirmAuthorization();
    await vi.waitFor(() => expect(selectedNodeId.value).toBe('node-1'));
    expect(window.location.pathname).toBe('/instance/node-1');
    expect(activeModal.value).toBe('detail');
  });

  it('clears private telemetry on logout and reloads authenticated data on login', async () => {
    const harness = watcherHarness();
    const loadDashboard = vi.fn(dashboard({}, true, true));
    await bootstrap({ target: null, watchTelemetry: harness.watch, loadDashboard });
    harness.emit(snapshot({ cpu: { usage: 90 } }));
    expect(openDetail('node-1')).toBe(true);
    expect(events.value.length).toBeGreaterThan(0);
    expect(liveNetworkFrames.value).toHaveLength(1);
    expect(selectedNodeId.value).toBe('node-1');

    signOut();
    expect(privateSite.value).toBe(true);
    expect(nodes.value).toEqual([]);
    expect(events.value).toEqual([]);
    expect(liveNetworkFrames.value).toEqual([]);
    expect(selectedNodeId.value).toBeNull();
    expect(lastSyncAt.value).toBe(0);
    expect(harness.stops()).toBe(1);

    await confirmAuthorization();
    await vi.waitFor(() => {
      expect(loadDashboard).toHaveBeenCalledTimes(2);
      expect(nodes.value[0]).toMatchObject({ price: 'USD 12', billingAmount: 'USD 12' });
    });
  });

  it('shows an authenticated public-site expiry once after signing in and removes it on sign-out', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2029-12-27T00:00:00Z'));
    const harness = watcherHarness();
    const { price: _price, expired_at: _expiry, ...publicNode } = RAW_NODE;
    const loadDashboard = vi.fn()
      .mockImplementationOnce(dashboard({}, false, false, [publicNode]))
      .mockImplementationOnce(dashboard({}, true, false, [{ ...RAW_NODE, price: '12.00' }]));
    const expiries = () => events.value.filter((item) => item.type === 'expiring');

    await bootstrap({ target: null, watchTelemetry: harness.watch, loadDashboard });
    harness.emit(snapshot());
    expect(nodes.value[0]).toMatchObject({ price: '', billingAmount: '', expireDays: null });
    expect(expiries()).toEqual([]);

    mobileAppMode.value = true;
    await confirmAuthorization();
    await vi.waitFor(() => expect(nodes.value[0]).toMatchObject({
      price: 'USD 12.00', billingAmount: 'USD 12.00', expireDays: 5,
    }));
    expect(mobileAppMode.value).toBe(true);
    harness.emit(snapshot());
    expect(expiries()).toEqual([expect.objectContaining({ nodeUuid: 'node-1', days: 5, price: 'USD 12.00' })]);
    harness.emit(snapshot());
    harness.emit(snapshot());
    expect(expiries()).toHaveLength(1);

    signOut();
    harness.emit(snapshot());
    expect(nodes.value[0]).toMatchObject({ price: '', billingAmount: '', expireDays: null });
    expect(expiries()).toEqual([]);
  });

  it('never exposes expiring events after logout', () => {
    events.value = [{
      id: 1, nodeUuid: 'node-1', nodeName: 'Tokyo', type: 'expiring', severity: 'warn',
      isAlert: true, timeStr: '00:00:00', days: 3,
    } satisfies TelemetryEventItem];
    signOut();
    expect(events.value).toEqual([]);
  });

  it('provides all bridge hooks and restores injected nodes and history overrides on cleanup', async () => {
    const harness = watcherHarness();
    await bootstrap({ target: null, watchTelemetry: harness.watch, loadDashboard: dashboard() });
    const bridge = createDevPreviewBridge();
    const cleanup = registerDevPreviewBridge(bridge);
    expect(Object.keys(bridge)).toHaveLength(12);
    bridge.injectVirtualNodes([makeNode({ uuid: 'virtual', name: 'Virtual' })]);
    const fetcher = async () => ({ ok: true });
    bridge.setHistoryOverride(fetcher);
    expect(nodes.value.map((node) => node.uuid)).toContain('virtual');
    expect(historyOverride.value).toBe(fetcher);
    cleanup();
    expect(nodes.value.map((node) => node.uuid)).toEqual(['node-1']);
    expect(historyOverride.value).toBeNull();
    expect(devPreviewBridge.value).toBeNull();
  });

  it('keeps developer preview login and glass changes in memory and restores them', async () => {
    const storage = new MemoryStorage();
    const writes = vi.spyOn(storage, 'setItem');
    const harness = watcherHarness();
    await bootstrap({ target: null, storage, watchTelemetry: harness.watch, loadDashboard: dashboard() });
    writes.mockClear();
    const bridge = createDevPreviewBridge();
    const cleanup = registerDevPreviewBridge(bridge);
    bridge.toggleLoggedIn();
    bridge.toggleGlass();
    expect(loggedIn.value).toBe(true);
    expect(effectiveSettings.value.reduce_transparency).toBe(true);
    expect(harness.starts()).toBe(1);
    expect(harness.stops()).toBe(0);
    expect(writes).not.toHaveBeenCalled();
    cleanup();
    expect(loggedIn.value).toBe(false);
    expect(effectiveSettings.value.reduce_transparency).toBe(false);
  });

  it('restores preview loading state on cleanup and dispose after bootstrap', async () => {
    await bootstrap({ target: null, watchTelemetry: watcherHarness().watch, loadDashboard: dashboard() });
    loading.value = false; connection.value = 'stale'; loadingStage.value = 'telemetry';
    const first = createDevPreviewBridge();
    const cleanup = registerDevPreviewBridge(first);
    first.setEmbeddedActive(true);
    first.getStageLabel('connecting');
    cleanup();
    expect([loading.value, connection.value, loadingStage.value]).toEqual([false, 'stale', 'telemetry']);
    const second = createDevPreviewBridge();
    registerDevPreviewBridge(second);
    second.setEmbeddedActive(true);
    second.getStageLabel('connecting');
    dispose();
    expect([loading.value, connection.value, loadingStage.value]).toEqual([false, 'stale', 'telemetry']);
  });

  it('restores cold preview state without fetch, WebSocket, or storage side effects', () => {
    const fetch = vi.fn(), WebSocket = vi.fn();
    const storage = new MemoryStorage(), write = vi.spyOn(storage, 'setItem');
    const localStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
    const state = () => ({
      loggedIn: loggedIn.value, privateLocked: privateSite.value,
      loading: loading.value, connection: connection.value, loadingStage: loadingStage.value,
      glass: effectiveSettings.value.reduce_transparency,
    });
    const initial = state();
    Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('WebSocket', WebSocket);
    try {
      const first = createDevPreviewBridge();
      const cleanup = registerDevPreviewBridge(first);
      first.toggleLoggedIn();
      first.toggleGlass();
      first.setEmbeddedActive(false);
      first.getStageLabel('telemetry');
      expect(state()).toMatchObject({
        loggedIn: true, privateLocked: false, loading: false,
        connection: 'live', loadingStage: 'telemetry', glass: true,
      });
      cleanup();
      expect(state()).toEqual(initial);
      const second = createDevPreviewBridge();
      registerDevPreviewBridge(second);
      second.toggleLoggedIn();
      second.toggleGlass();
      second.setEmbeddedActive(false);
      second.getStageLabel('telemetry');
      dispose();
      expect(state()).toEqual(initial);
      expect(fetch).not.toHaveBeenCalled();
      expect(WebSocket).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    } finally {
      if (localStorage) Object.defineProperty(window, 'localStorage', localStorage);
      else Reflect.deleteProperty(window, 'localStorage');
    }
  });

  it('applies appearance and dispose clears telemetry timers and global listeners', async () => {
    vi.useFakeTimers();
    const mediaListeners = new Set<(event: MediaQueryListEvent) => void>();
    const media = {
      matches: false, media: '(prefers-color-scheme: dark)', onchange: null,
      addEventListener: vi.fn((_type: string, listener: EventListenerOrEventListenerObject) => {
        if (typeof listener === 'function') mediaListeners.add(listener as (event: MediaQueryListEvent) => void);
      }),
      removeEventListener: vi.fn((_type: string, listener: EventListenerOrEventListenerObject) => {
        if (typeof listener === 'function') mediaListeners.delete(listener as (event: MediaQueryListEvent) => void);
      }),
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(() => true),
    } as unknown as MediaQueryList;
    vi.spyOn(window, 'matchMedia').mockReturnValue(media);
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const harness = watcherHarness(true);
    let taskRequest: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => {
      taskRequest = init.signal ?? undefined;
      return new Promise<Response>((_, reject) => {
        taskRequest?.addEventListener('abort', () => reject(taskRequest?.reason), { once: true });
      });
    }));
    await bootstrap({ target: window, watchTelemetry: harness.watch, loadDashboard: dashboard() });
    appearance.value = 'system';
    expect(resolvedTheme.value).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(vi.getTimerCount()).toBe(2);
    const popListener = add.mock.calls.find(([type]) => type === 'popstate')?.[1];
    const storageListener = add.mock.calls.find(([type]) => type === 'storage')?.[1];
    dispose();
    await vi.waitFor(() => expect(taskRequest?.aborted).toBe(true));
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(0));
    expect(harness.stops()).toBe(1);
    expect(mediaListeners.size).toBe(0);
    expect(remove).toHaveBeenCalledWith('popstate', popListener);
    expect(remove).toHaveBeenCalledWith('storage', storageListener);
  });
});
