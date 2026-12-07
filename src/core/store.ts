import { batch, computed, effect, signal } from '@preact/signals';
import { loadDashboard as loadKomariDashboard, normalizeNodes, readFeaturedNodes, watchTelemetry as startTelemetryWatcher, type TelemetryWatcher } from './komari';
import { createTelemetryEventState, diffTelemetryEvents, formatEventTime } from './events';
import { filterAndSortNodes } from './nodes';
import { PREFERENCES_KEY, cacheLoadingEffect, createDefaultSiteSettings, mergeDisplayPreferences, normalizeLoadingEffect, normalizeRefreshInterval, pickDisplayPreferences, readSiteDisplayDefaults, readSiteMobileWordmarkDefault, readStoredAppearance, readStoredDisplayOverrides, readStoredLanguage, writePreferences, type DisplayPreferenceOverrides, type PreferenceStorage } from './preferences';
import { createInstanceRouter, type InstanceRouter } from './route';
import type { ActiveModal, ActivePopover, AppearanceMode, ConnectionStatus, DetailTab, DevPreviewBridge, DisplayPreferences, EventFilter, HistoryHours, LangCode, LiveNetworkFrame, LoadingEffect, NormalizedNode, RawNode, RawThemeSettings, ResolvedTheme, SiteManagedSettings, SortKey, TelemetryEventItem, TelemetrySnapshot } from './types';
export interface SummaryStats {
  total: number; online: number; offline: number; highCpu: number; up: number; down: number; totalTrafficGB: number;
}
export interface StoreBootstrapOptions {
  storage?: PreferenceStorage | null; target?: Window | null; basePath?: string; mobileAppMode?: boolean;
  loadDashboard?: typeof loadKomariDashboard; watchTelemetry?: typeof startTelemetryWatcher;
}
export interface DevPreviewExtensions {
  finishHomepageReveal?: DevPreviewBridge['finishHomepageReveal']; openDetailLoadingPreview?: DevPreviewBridge['openDetailLoadingPreview']; openDetailTransitionPreview?: DevPreviewBridge['openDetailTransitionPreview'];
}
type HistoryOverride = Parameters<DevPreviewBridge['setHistoryOverride']>[0];
export const appearance = signal<AppearanceMode>('dark'), lang = signal<LangCode>('zh-CN');
export const group = signal('ALL'), search = signal(''), onlyOnline = signal(false);
export const sortBy = signal<SortKey>('weight'), activePopover = signal<ActivePopover>(null);
export const activeModal = signal<ActiveModal>(null), selectedNodeId = signal<string | null>(null);
export const detailRouteMissing = signal(false);
export const eventFilter = signal<EventFilter>('all'), detailTab = signal<DetailTab>('load');
export const detailHours = signal<HistoryHours>(6), loggedIn = signal(false), privateSite = signal(false);
export const connection = signal<ConnectionStatus>('connecting'), loading = signal(true);
export const loadingStage = signal<'connecting' | 'telemetry'>('connecting'), lastSyncAt = signal(0);
export const nodes = signal<readonly NormalizedNode[]>([]);
export const liveNetworkFrames = signal<readonly LiveNetworkFrame[]>([]);
export const events = signal<readonly TelemetryEventItem[]>([]);
export const siteSettings = signal<SiteManagedSettings>(createDefaultSiteSettings(null));
export const siteDisplayDefaults = signal<DisplayPreferenceOverrides>({});
export const displayOverrides = signal<DisplayPreferenceOverrides>({});
export const mobileAppMode = signal(false), systemDark = signal(true);
export const historyOverride = signal<HistoryOverride>(null);
export const devPreviewBridge = signal<DevPreviewBridge | null>(null);
let currentRawSettings: RawThemeSettings = {};
export const effectiveSettings = computed<SiteManagedSettings & DisplayPreferences>(() => ({
  ...siteSettings.value,
  ...mergeDisplayPreferences(siteDisplayDefaults.value, displayOverrides.value, mobileAppMode.value,
    readSiteMobileWordmarkDefault(currentRawSettings)),
}));
export const resolvedTheme = computed<ResolvedTheme>(() =>
  appearance.value === 'system' ? (systemDark.value ? 'dark' : 'light') : appearance.value);
export const filteredNodes = computed(() => filterAndSortNodes(nodes.value, {
  group: group.value, search: search.value, onlyOnline: onlyOnline.value, sortBy: sortBy.value,
  featuredNodes: siteSettings.value.featured_nodes,
  showOfflineFirst: effectiveSettings.value.show_offline_first, lang: lang.value,
}));
export const summaryStats = computed<SummaryStats>(() => {
  const onlineNodes = nodes.value.filter((node) => node.online);
  return {
    total: nodes.value.length, online: onlineNodes.length,
    offline: nodes.value.filter((node) => node.online === false).length,
    highCpu: onlineNodes.filter((node) => node.cpu >= 88).length,
    up: onlineNodes.reduce((sum, node) => sum + node.netOut, 0),
    down: onlineNodes.reduce((sum, node) => sum + node.netIn, 0),
    totalTrafficGB: nodes.value.reduce((sum, node) => sum + node.totalUpGB + node.totalDownGB, 0),
  };
});
export const visibleEvents = computed(() => events.value.filter((item) =>
  (loggedIn.value || item.type !== 'expiring') && (eventFilter.value === 'all' || item.isAlert)));
let rawNodes: readonly RawNode[] = [], sourceNodes: readonly NormalizedNode[] = [];
let eventState = createTelemetryEventState(), telemetryWatcher: TelemetryWatcher | null = null;
let router: InstanceRouter | null = null, runtimeTarget: Window | null = null;
let runtimeStorage: PreferenceStorage | null = null, mediaQuery: MediaQueryList | null = null;
let mediaListener: ((event: MediaQueryListEvent) => void) | null = null;
let storageListener: ((event: StorageEvent) => void) | null = null;
let surfaceEffectDispose: (() => void) | null = null;
let telemetryFactory: typeof startTelemetryWatcher = startTelemetryWatcher;
let bootstrapOptions: StoreBootstrapOptions | null = null, bootstrapController: AbortController | null = null;
let loadVersion = 0, nodesReady = false, siteRequiresAuth = false, receivedSnapshot = false;
let devRestoreNodes: readonly NormalizedNode[] | null = null;
let devRestoreState: { loggedIn: boolean; display: DisplayPreferenceOverrides; settings: SiteManagedSettings; appearance: AppearanceMode; lang: LangCode; loading: boolean; connection: ConnectionStatus; stage: 'connecting' | 'telemetry' } | null = null;
function redactBilling(node: NormalizedNode): NormalizedNode {
  if (!node.price && !node.billingAmount && node.expireDays === null && !node.expiredDate
    && node.billingCycleDays === 0 && !node.autoRenewal) return node;
  return {
    ...node, price: '', billingAmount: '', billingCycleDays: 0, autoRenewal: false,
    expiredDate: '', expireDays: null,
  };
}
function publishNodes(): void {
  if (privateSite.value) nodes.value = [];
  else if (loggedIn.value) nodes.value = sourceNodes;
  else if (sourceNodes.some((node) => redactBilling(node) !== node)) {
    nodes.value = sourceNodes.map(redactBilling);
  } else nodes.value = sourceNodes;
}
function stopTelemetry(): void { telemetryWatcher?.stop(); telemetryWatcher = null; }
function clearPrivateData(closeRoute = selectedNodeId.value !== null || activeModal.value === 'detail'): void {
  stopTelemetry();
  rawNodes = []; sourceNodes = []; eventState = createTelemetryEventState();
  nodesReady = false; receivedSnapshot = false;
  batch(() => {
    nodes.value = []; events.value = []; liveNetworkFrames.value = []; lastSyncAt.value = 0;
    selectedNodeId.value = null; connection.value = 'disconnected'; loading.value = false;
    if (activeModal.value === 'detail') activeModal.value = null;
  });
  if (closeRoute) router?.close();
}
function pingTaskOrder(value: RawThemeSettings['featured_ping_tasks']): ReadonlyMap<number, number> {
  let parsed: unknown = value;
  if (typeof parsed === 'string') {
    try { parsed = JSON.parse(parsed) as unknown; } catch { return new Map(); }
  }
  const order = new Map<number, number>();
  if (Array.isArray(parsed)) for (const rawId of parsed) {
    const id = Number(rawId);
    if (Number.isSafeInteger(rawId) && id > 0 && !order.has(id)) order.set(id, order.size);
  }
  return order;
}
function managedSettings(settings: RawThemeSettings): SiteManagedSettings {
  const defaults = createDefaultSiteSettings(runtimeStorage);
  return {
    hero_title: typeof settings.hero_title === 'string' ? settings.hero_title : defaults.hero_title,
    featured_nodes: readFeaturedNodes(settings.featured_nodes),
    site_notice: typeof settings.site_notice === 'string' ? settings.site_notice : defaults.site_notice,
    loading_effect: normalizeLoadingEffect(settings.loading_effect),
    featured_ping_tasks: pingTaskOrder(settings.featured_ping_tasks),
  };
}
function applySurface(target: Window): void {
  const root = target.document.documentElement;
  const settings = effectiveSettings.value;
  const theme = resolvedTheme.value;
  root.lang = lang.value;
  root.dataset.appearance = appearance.value;
  root.style.colorScheme = theme;
  root.classList.toggle('dark', theme === 'dark');
  root.dataset.density = settings.card_density;
  const stage = target.document.getElementById('sg-stage');
  stage?.setAttribute('data-theme', theme);
  stage?.setAttribute('data-density', settings.card_density);
  stage?.setAttribute('data-glass', settings.reduce_transparency ? 'opaque' : 'translucent');
  stage?.setAttribute('data-private-locked', String(privateSite.value));
  telemetryWatcher?.setIntervalMs(settings.refresh_interval * 1_000);
}
function syncRoute(nodeId: string | null | undefined): void {
  detailRouteMissing.value = false;
  if (nodeId !== null && (!nodesReady || privateSite.value)) return;
  if (typeof nodeId === 'string' && nodes.value.some((node) => node.uuid === nodeId)) {
    activePopover.value = null; selectedNodeId.value = nodeId; activeModal.value = 'detail';
    return;
  }
  if (activeModal.value === 'detail') activeModal.value = null;
  selectedNodeId.value = null;
  if (nodeId !== null) { router?.replace(null); detailRouteMissing.value = true; }
}
function installRuntime(target: Window | null, basePath: string): void {
  runtimeTarget = target;
  if (!target) return;
  mediaQuery = target.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
  systemDark.value = mediaQuery?.matches ?? true;
  mediaListener = (event) => { systemDark.value = event.matches; };
  mediaQuery?.addEventListener('change', mediaListener);
  storageListener = (event) => {
    if (event.key !== null && ![PREFERENCES_KEY, 'appearance', 'language'].includes(event.key)) return;
    batch(() => {
      appearance.value = readStoredAppearance(runtimeStorage); lang.value = readStoredLanguage(runtimeStorage);
      displayOverrides.value = readStoredDisplayOverrides(runtimeStorage);
    });
  };
  target.addEventListener('storage', storageListener);
  router = createInstanceRouter({ target, basePath, onChange: syncRoute });
  surfaceEffectDispose = effect(() => { applySurface(target); });
}
function appendNetworkFrame(at: number): void {
  const frame: LiveNetworkFrame = { time: formatEventTime(at), up: 0, down: 0, byNode: new Map() };
  for (const node of nodes.value) {
    if (!node.online) continue;
    frame.up += node.netOut; frame.down += node.netIn;
    if (node.hasTelemetry) frame.byNode.set(node.uuid, { up: node.netOut, down: node.netIn });
  }
  liveNetworkFrames.value = [...liveNetworkFrames.value.slice(-159), frame];
}
function startTelemetry(): void {
  if (privateSite.value || telemetryWatcher) return;
  telemetryWatcher = telemetryFactory((snapshot: TelemetrySnapshot) => {
    const previous = receivedSnapshot ? nodes.value : [];
    sourceNodes = normalizeNodes(rawNodes, snapshot, { loggedIn: true });
    publishNodes();
    const at = Date.now();
    eventState = diffTelemetryEvents(previous, nodes.value, eventState, { loggedIn: loggedIn.value, at });
    events.value = eventState.items;
    appendNetworkFrame(at);
    receivedSnapshot = true; lastSyncAt.value = at; loading.value = false;
  }, (status) => {
    connection.value = status;
    if (status === 'disconnected' || status === 'stale') loading.value = false;
  }, { intervalMs: effectiveSettings.value.refresh_interval * 1_000, pauseWhenHidden: true });
}
export async function bootstrap(options: StoreBootstrapOptions = {}): Promise<boolean> {
  dispose(); bootstrapOptions = options;
  rawNodes = []; sourceNodes = []; eventState = createTelemetryEventState();
  nodesReady = false; receivedSnapshot = false;
  nodes.value = []; events.value = []; liveNetworkFrames.value = [];
  selectedNodeId.value = null; activeModal.value = null;
  const version = ++loadVersion, controller = new AbortController();
  bootstrapController = controller;
  runtimeStorage = options.storage === undefined ? browserStorage(options.target) : options.storage;
  telemetryFactory = options.watchTelemetry ?? startTelemetryWatcher;
  mobileAppMode.value = options.mobileAppMode ?? false;
  batch(() => {
    appearance.value = readStoredAppearance(runtimeStorage); lang.value = readStoredLanguage(runtimeStorage);
    displayOverrides.value = readStoredDisplayOverrides(runtimeStorage);
    siteSettings.value = createDefaultSiteSettings(runtimeStorage);
    loading.value = true; loadingStage.value = 'connecting'; connection.value = 'connecting';
  });
  installRuntime(options.target === undefined ? browserWindow() : options.target, options.basePath ?? '/');
  try {
    const dashboard = await (options.loadDashboard ?? loadKomariDashboard)(controller.signal);
    if (version !== loadVersion) return false;
    rawNodes = dashboard.nodes; currentRawSettings = dashboard.settings;
    siteRequiresAuth = dashboard.publicSettings.private_site === true;
    sourceNodes = normalizeNodes(rawNodes, null, { loggedIn: true });
    batch(() => {
      loggedIn.value = dashboard.loggedIn; privateSite.value = siteRequiresAuth && !dashboard.loggedIn;
      siteSettings.value = managedSettings(dashboard.settings);
      siteDisplayDefaults.value = readSiteDisplayDefaults(dashboard.settings);
      loadingStage.value = 'telemetry';
    });
    cacheLoadingEffect(siteSettings.value.loading_effect, runtimeStorage);
    if (privateSite.value) clearPrivateData();
    else { nodesReady = true; publishNodes(); router?.sync(); startTelemetry(); }
    return dashboard.loggedIn;
  } catch (error) {
    controller.abort();
    if (version === loadVersion) { loading.value = false; connection.value = 'disconnected'; }
    throw error;
  } finally {
    if (bootstrapController === controller) bootstrapController = null;
  }
}
export function setDisplayPreferences(changes: DisplayPreferenceOverrides): void {
  displayOverrides.value = { ...displayOverrides.value, ...pickDisplayPreferences(changes) };
  writePreferences({ displayOverrides: displayOverrides.value }, runtimeStorage);
}
export function setRefreshInterval(seconds: unknown): boolean {
  const value = normalizeRefreshInterval(seconds, null);
  if (value === null) return false;
  setDisplayPreferences({ refresh_interval: value });
  return true;
}
export function refreshNow(): void {
  if (telemetryWatcher) telemetryWatcher.refreshNow();
  else if (!privateSite.value && !loading.value && connection.value === 'disconnected' && bootstrapOptions) {
    void bootstrap(bootstrapOptions).catch(() => undefined);
  }
}
export function setAppearance(mode: AppearanceMode, persist = true): void {
  appearance.value = mode;
  if (persist) writePreferences({ appearance: mode }, runtimeStorage);
}
export function setLanguage(value: LangCode, persist = true): void {
  lang.value = value;
  if (persist) writePreferences({ lang: value }, runtimeStorage);
}
export function setLoggedIn(value: boolean): void {
  // Refresh authenticated node metadata and rebuild events from the first authenticated snapshot.
  if (value && !loggedIn.value && (bootstrapOptions || privateSite.value)) {
    if (bootstrapOptions) void bootstrap({ ...bootstrapOptions, mobileAppMode: mobileAppMode.value }).catch(() => undefined);
    return;
  }
  if (!value) { loadVersion++; bootstrapController?.abort(); bootstrapController = null; }
  loggedIn.value = value; privateSite.value = siteRequiresAuth && !value;
  if (privateSite.value) { clearPrivateData(); return; }
  if (!value) {
    eventState = { ...eventState, items: eventState.items.filter((item) => item.type !== 'expiring') };
    events.value = eventState.items;
  }
  publishNodes(); startTelemetry();
}
function clearDetailRoute(): void { selectedNodeId.value = null; router?.close(); }
export function togglePopover(value: Exclude<ActivePopover, null>): void {
  activePopover.value = activePopover.value === value ? null : value;
  if (activePopover.value !== null) {
    if (activeModal.value === 'detail') clearDetailRoute();
    activeModal.value = null;
  }
}
export function toggleModal(value: Exclude<ActiveModal, null>): void {
  const previous = activeModal.value;
  activeModal.value = previous === value ? null : value;
  if (activeModal.value !== null) activePopover.value = null;
  if (previous === 'detail' && activeModal.value !== 'detail') clearDetailRoute();
}
export function openDetail(nodeId: string): boolean {
  if (!nodes.value.some((node) => node.uuid === nodeId)) return false;
  detailRouteMissing.value = false; activePopover.value = null; selectedNodeId.value = nodeId; activeModal.value = 'detail';
  router?.open(nodeId);
  return true;
}
function rememberDevPreviewState(): void {
  devRestoreState ??= { loggedIn: loggedIn.value, display: displayOverrides.value, settings: siteSettings.value, appearance: appearance.value, lang: lang.value, loading: loading.value, connection: connection.value, stage: loadingStage.value };
}
function restoreDevPreviewState(): void {
  if (!devRestoreState) return;
  batch(() => {
    loggedIn.value = devRestoreState!.loggedIn; displayOverrides.value = devRestoreState!.display;
    siteSettings.value = devRestoreState!.settings; appearance.value = devRestoreState!.appearance; lang.value = devRestoreState!.lang;
    loading.value = devRestoreState!.loading; connection.value = devRestoreState!.connection; loadingStage.value = devRestoreState!.stage;
  });
  devRestoreState = null;
}
export function createDevPreviewBridge(extensions: DevPreviewExtensions = {}): DevPreviewBridge {
  return {
    getState: () => ({
      theme: resolvedTheme.value, lang: lang.value, loggedIn: loggedIn.value,
      reduceTransparency: effectiveSettings.value.reduce_transparency,
    }),
    setAppearance: (mode) => { rememberDevPreviewState(); setAppearance(mode, false); },
    toggleGlass: () => {
      rememberDevPreviewState();
      displayOverrides.value = {
        ...displayOverrides.value, reduce_transparency: !effectiveSettings.value.reduce_transparency,
      };
    },
    toggleLang: () => { rememberDevPreviewState(); setLanguage(lang.value === 'zh-CN' ? 'en' : 'zh-CN', false); },
    toggleLoggedIn: () => { rememberDevPreviewState(); loggedIn.value = !loggedIn.value; },
    setEffect: (value: LoadingEffect) => {
      rememberDevPreviewState();
      siteSettings.value = { ...siteSettings.value, loading_effect: value };
    },
    finishHomepageReveal: () => { extensions.finishHomepageReveal?.(); },
    setEmbeddedActive: (active) => {
      rememberDevPreviewState();
      loading.value = active;
      connection.value = active ? 'connecting'
        : (effectiveSettings.value.refresh_interval === 0 ? 'paused' : 'live');
    },
    openDetailLoadingPreview: () => { extensions.openDetailLoadingPreview?.(); },
    openDetailTransitionPreview: () => { extensions.openDetailTransitionPreview?.(); },
    getStageLabel: (stage) => {
      rememberDevPreviewState();
      loadingStage.value = stage;
      return lang.value === 'zh-CN'
        ? (stage === 'telemetry' ? '正在同步实时遥测' : '正在连接 Komari')
        : (stage === 'telemetry' ? 'Syncing live telemetry' : 'Connecting to Komari');
    },
    injectVirtualNodes: (injected) => {
      if (devRestoreNodes === null) devRestoreNodes = sourceNodes;
      const ids = new Set(injected.map((node) => node.uuid));
      sourceNodes = [...sourceNodes.filter((node) => !ids.has(node.uuid)), ...injected];
      publishNodes();
    },
    setHistoryOverride: (fetcher) => { historyOverride.value = fetcher; },
  };
}
export function registerDevPreviewBridge(bridge: DevPreviewBridge): () => void {
  devPreviewBridge.value = bridge;
  return () => {
    if (devPreviewBridge.value !== bridge) return;
    devPreviewBridge.value = null; historyOverride.value = null;
    restoreDevPreviewState();
    if (devRestoreNodes !== null) {
      sourceNodes = devRestoreNodes; devRestoreNodes = null; publishNodes();
    }
  };
}
export function dispose(): void {
  loadVersion++; bootstrapController?.abort();
  bootstrapController = null; bootstrapOptions = null; stopTelemetry();
  router?.dispose(); router = null; detailRouteMissing.value = false;
  if (mediaQuery && mediaListener) mediaQuery.removeEventListener('change', mediaListener);
  if (runtimeTarget && storageListener) runtimeTarget.removeEventListener('storage', storageListener);
  surfaceEffectDispose?.();
  surfaceEffectDispose = null; mediaQuery = null; mediaListener = null;
  storageListener = null; runtimeTarget = null;
  devPreviewBridge.value = null; historyOverride.value = null;
  restoreDevPreviewState();
  if (devRestoreNodes !== null) { sourceNodes = devRestoreNodes; publishNodes(); }
  devRestoreNodes = null;
}
export function resetStoreForTest(): void {
  dispose();
  currentRawSettings = {}; rawNodes = []; sourceNodes = [];
  eventState = createTelemetryEventState();
  nodesReady = false; siteRequiresAuth = false; receivedSnapshot = false;
  runtimeStorage = null; telemetryFactory = startTelemetryWatcher;
  batch(() => {
    appearance.value = 'dark'; lang.value = 'zh-CN'; group.value = 'ALL'; search.value = '';
    onlyOnline.value = false; sortBy.value = 'weight'; activePopover.value = null;
    activeModal.value = null; selectedNodeId.value = null; eventFilter.value = 'all';
    detailTab.value = 'load'; detailHours.value = 6; loggedIn.value = false;
    privateSite.value = false; connection.value = 'connecting'; loading.value = true;
    loadingStage.value = 'connecting'; lastSyncAt.value = 0; nodes.value = [];
    liveNetworkFrames.value = []; events.value = [];
    siteSettings.value = createDefaultSiteSettings(null); siteDisplayDefaults.value = {};
    displayOverrides.value = {}; mobileAppMode.value = false; systemDark.value = true;
  });
}
function browserWindow(): Window | null {
  return typeof window === 'undefined' ? null : window;
}
function browserStorage(target?: Window | null): PreferenceStorage | null {
  try { return target?.localStorage ?? browserWindow()?.localStorage ?? null; }
  catch { return null; }
}
