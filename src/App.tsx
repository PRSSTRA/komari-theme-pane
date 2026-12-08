import { lazy, Suspense } from 'preact/compat';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createGlobalLoader, type GlobalLoader } from './canvas/loading-controller';
import type { LoadHistory, PingHistory } from './core/history';
import { bilingual } from './core/i18n';
import { saveThemeSettings } from './core/komari';
import { pingNodeIds } from './core/ping-capability';
import { readPreferences, writePreferences } from './core/preferences';
import {
  activeModal,
  bootstrap,
  createDevPreviewBridge,
  devPreviewBridge,
  detailHours,
  detailTab,
  detailRouteMissing,
  displayOverrides,
  dispose,
  group,
  effectiveSettings,
  historyOverride,
  lang,
  liveNetworkFrames,
  loading,
  loadingStage,
  loggedIn,
  mobileAppMode,
  nodes,
  connection,
  openDetail,
  privateSite,
  resolvedTheme,
  selectedNodeId,
  setDisplayPreferences,
  setLoggedIn,
  siteDisplayDefaults,
  siteSettings,
  toggleModal,
} from './core/store';
import type { DevPreviewBridge, MapOverlapMode, RawThemeSettings } from './core/types';
import { AuthModal } from './features/auth/AuthModal';
import { HeroWordmark } from './features/header/HeroWordmark';
import { Navbar } from './features/header/Navbar';
import { prepareSiteNotice, SiteNotice } from './features/header/SiteNotice';
import { ToolbarControls } from './features/header/ToolbarControls';
import { MobileDock } from './features/mobile/MobileDock';
import { createMobileShell, type MobileShellController } from './features/mobile/mobileShell';
import { GroupTabs } from './features/nodes/GroupTabs';
import { NodesSection } from './features/nodes/NodesSection';
import { OverviewSection } from './features/overview/OverviewSection';
import { bindTooltips } from './ui/floating';
import { bindTactileControls } from './ui/tactile';
import type { PreviewHistorySource } from './dev/loader-preview';

const LazyDetailModal = lazy(() => import('./features/detail/DetailModal'));
const LazyThemeDrawer = lazy(() => import('./features/drawer/ThemeDrawer'));

type BootstrapApp = () => Promise<boolean>;

export interface AppRuntime {
  readonly bridge: DevPreviewBridge;
  readonly globalLoader: GlobalLoader;
  readonly stage: HTMLElement;
}

export interface AppProps {
  readonly bootstrapApp?: BootstrapApp;
  readonly onRuntimeReady?: (runtime: AppRuntime) => void | (() => void);
}

function initialOverlapMode(): MapOverlapMode {
  return readPreferences().mapOverlapMode === 'spread' ? 'spread' : 'cluster';
}

function loaderLabel(): string {
  if (lang.value === 'en') {
    return loadingStage.value === 'telemetry' ? 'Syncing live telemetry' : 'Connecting to Komari';
  }
  return loadingStage.value === 'telemetry' ? '正在同步实时遥测' : '正在连接 Komari';
}

export function App({ bootstrapApp = bootstrap, onRuntimeReady }: AppProps) {
  const shellRef = useRef<MobileShellController | null>(null);
  const finishRevealRef = useRef<(animate: boolean) => void>();
  const [globalLoader, setGlobalLoader] = useState<GlobalLoader | null>(null);
  const [startupError, setStartupError] = useState<Error | null>(null);
  const [authPresentation, setAuthPresentation] = useState<{ invoker: HTMLElement | null }>();
  const [drawerInvoker, setDrawerInvoker] = useState<HTMLElement | null>(null);
  const [detailInvoker, setDetailInvoker] = useState<HTMLElement | null>(null);
  const [mobileTab, setMobileTab] = useState<'nodes' | 'overview'>('nodes');
  const [overlapMode, setOverlapMode] = useState<MapOverlapMode>(initialOverlapMode);
  const [mobileWordmarkDefault, setMobileWordmarkDefault] = useState(false);
  const [wordmarkReveal, setWordmarkReveal] = useState<{ leadMs: number }>();
  const settings = effectiveSettings.value;
  const modal = activeModal.value;
  const selectedNode = nodes.value.find((node) => node.uuid === selectedNodeId.value) ?? null;
  const overviewMode = settings.mobile_overview_inline ? 'inline' : 'tab';
  const hasOverview = settings.show_world_map || settings.show_summary_bar || settings.show_event_feed;
  const privateLocked = privateSite.value && !loggedIn.value;
  const noticeText = siteSettings.value.site_notice;
  const notice = useMemo(() => prepareSiteNotice(noticeText), [noticeText]);
  const detailOpen = modal === 'detail' && selectedNode !== null;
  const drawerOpen = modal === 'drawer';
  const detailMounted = useRef(false);
  const drawerMounted = useRef(false);
  if (detailOpen) detailMounted.current = true;
  if (drawerOpen) drawerMounted.current = true;

  const closeModal = useCallback((name: 'auth' | 'drawer' | 'detail') => {
    if (activeModal.value === name) toggleModal(name);
  }, []);
  const openAuth = useCallback((invoker?: HTMLElement | null) => {
    setAuthPresentation({ invoker: invoker ?? null });
    if (activeModal.value !== 'auth') toggleModal('auth');
  }, []);
  const openDrawer = useCallback((invoker?: HTMLElement | null) => {
    setDrawerInvoker(invoker ?? null);
    if (activeModal.value !== 'drawer') toggleModal('drawer');
  }, []);
  const openNode = useCallback((nodeId: string, invoker?: HTMLElement | null) => {
    setDetailInvoker(invoker ?? null);
    openDetail(nodeId);
  }, []);
  const openPreviewDetail = import.meta.env.DEV ? () => {
    const previewNode = nodes.value.at(-1);
    if (previewNode) openNode(previewNode.uuid, null);
  } : undefined;

  useEffect(() => {
    let active = true;
    void bootstrapApp().catch((error: unknown) => {
      if (active) setStartupError(error instanceof Error ? error : new Error(String(error)));
    });
    return () => {
      active = false;
      dispose();
    };
  }, [bootstrapApp]);

  useEffect(() => {
    const stage = document.getElementById('sg-stage');
    const overlay = document.getElementById('global-loader');
    const status = document.getElementById('global-loader-status');
    const dock = document.getElementById('mobile-dock');
    const tip = document.getElementById('sg-tooltip');
    if (!stage || !overlay || !tip) return;
    let revealed = false;
    const finishHomepageReveal = (animate: boolean): void => {
      void loader.hide({ onReveal: (mode) => {
        if (!animate || !mode && revealed) return;
        revealed = true;
        setWordmarkReveal({ leadMs: mode === 'fast' ? 60 : mode === 'standard' ? 130 : 0 });
      } });
    };
    finishRevealRef.current = finishHomepageReveal;
    const loader = createGlobalLoader(overlay, {
      effect: siteSettings.value.loading_effect,
      label: loaderLabel(),
      statusElement: status,
    });
    const shell = createMobileShell({
      stage,
      dock,
      tab: mobileTab,
      overviewMode,
      hasHero: hasOverview,
      onModeChange: (mobile) => { mobileAppMode.value = mobile; },
    });
    const releaseTooltips = bindTooltips(tip);
    const releaseTactile = bindTactileControls();
    const releaseRuntime = import.meta.env.DEV && onRuntimeReady
      ? onRuntimeReady({ stage, globalLoader: loader, bridge: createDevPreviewBridge({
        finishHomepageReveal: () => finishHomepageReveal(true),
        openDetailLoadingPreview: openPreviewDetail,
        openDetailTransitionPreview: openPreviewDetail,
      }) })
      : undefined;
    shellRef.current = shell;
    setGlobalLoader(loader);
    return () => {
      releaseRuntime?.();
      releaseTactile();
      releaseTooltips();
      shell.dispose();
      loader.destroy();
      shellRef.current = null;
      setGlobalLoader(null);
    };
  }, [onRuntimeReady, openNode]);

  useEffect(() => {
    if (!globalLoader || import.meta.env.DEV && devPreviewBridge.value) return;
    globalLoader.setEffect(siteSettings.value.loading_effect);
    if (loading.value) {
      if (globalLoader.isVisible()) globalLoader.setLabel(loaderLabel());
      else globalLoader.show({ label: loaderLabel(), resetTimer: true });
    } else {
      finishRevealRef.current?.(!privateLocked && (connection.value === 'live' || connection.value === 'paused'));
    }
  }, [globalLoader, lang.value, loading.value, loadingStage.value, connection.value, siteSettings.value.loading_effect]);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    shell.setOverviewMode(overviewMode);
    shell.setHasHero(hasOverview);
    if (overviewMode === 'inline' || !hasOverview) {
      shell.setTab('nodes');
      setMobileTab('nodes');
    }
  }, [overviewMode, hasOverview]);

  const selectMobileTab = (tab: 'nodes' | 'overview'): void => {
    shellRef.current?.setTab(tab);
    setMobileTab(shellRef.current?.tab ?? tab);
  };
  const applyManagedSettings = (changes: RawThemeSettings): void => {
    siteSettings.value = {
      ...siteSettings.value,
      hero_title: typeof changes.hero_title === 'string' ? changes.hero_title : siteSettings.value.hero_title,
      featured_nodes: Array.isArray(changes.featured_nodes)
        ? changes.featured_nodes.filter((uuid): uuid is string => typeof uuid === 'string')
        : siteSettings.value.featured_nodes,
      site_notice: typeof changes.site_notice === 'string' ? changes.site_notice : siteSettings.value.site_notice,
      loading_effect: changes.loading_effect ?? siteSettings.value.loading_effect,
    };
    if (typeof changes.default_mobile_show_wordmark === 'boolean') {
      setMobileWordmarkDefault(changes.default_mobile_show_wordmark);
    }
  };
  const restoreDisplayDefaults = (): void => {
    displayOverrides.value = {};
    writePreferences({ displayOverrides: {} });
  };
  const updatePinned = (nodeId: string, pinned: boolean): void => {
    if (!loggedIn.value) return;
    const previous = siteSettings.value.featured_nodes;
    const next = pinned
      ? [...new Set([...previous, nodeId])]
      : previous.filter((uuid) => uuid !== nodeId);
    siteSettings.value = { ...siteSettings.value, featured_nodes: next };
    void saveThemeSettings({ featured_nodes: next }).catch(() => {
      if (siteSettings.value.featured_nodes === next) {
        siteSettings.value = { ...siteSettings.value, featured_nodes: previous };
      }
    });
  };
  const overriddenHistory: PreviewHistorySource | null = import.meta.env.DEV ? historyOverride.value : null;
  const previewActive = import.meta.env.DEV && devPreviewBridge.value !== null;
  const previewHistoryFetcher = useMemo(() => overriddenHistory
    ? async (uuid: string, hours: typeof detailHours.value, tab: typeof detailTab.value, signal: AbortSignal) => {
        signal.throwIfAborted();
        const result = await overriddenHistory(uuid, tab, hours, signal);
        signal.throwIfAborted();
        if (!result || typeof result !== 'object') throw new Error('Preview history is unavailable');
        return result as LoadHistory | PingHistory;
      }
    : undefined, [overriddenHistory]);

  if (startupError) throw startupError;
  const closedDrawer = <dialog id="managed-drawer" data-open="false" aria-labelledby="drawer-title" class="sg-native-dialog">
    <aside id="managed-drawer-panel" data-slot="drawer-content" class="bg-popover flex w-full max-w-sm flex-col overflow-hidden">
      <h1 id="drawer-title" class="sr-only">{bilingual(lang.value, '主题配置', 'Theme settings')}</h1>
    </aside>
  </dialog>;
  const closedDetail = <dialog id="detail-modal" closedby="any" aria-labelledby="detail-title" class="sg-native-dialog overscroll-contain backdrop:overflow-hidden backdrop:overscroll-contain">
    <div id="detail-dialog" data-slot="dialog-content" class="km-page-instance bg-popover sg-scroll-thin max-h-[88dvh] w-full max-w-3xl overflow-y-auto overscroll-contain rounded-lg p-5" />
  </dialog>;

  return (
    <div
      id="sg-stage"
      data-theme={resolvedTheme.value}
      data-glass={settings.reduce_transparency ? 'opaque' : 'translucent'}
      data-private-locked={String(privateLocked)}
      data-mobile-app={String(mobileAppMode.value)}
      data-mobile-tab={mobileTab}
      data-mobile-overview={overviewMode}
      data-overview-carousel="false"
      data-hero-wordmark={String(settings.show_hero_wordmark)}
      class="km-layout flex flex-col"
    >
      <Navbar onOpenManaged={openDrawer} onOpenAuth={openAuth} />
      <main class="km-main flex w-full flex-1 flex-col gap-4 px-5 pb-5 pt-1 sm:px-7">
        <div id="hero-stage" class="relative isolate w-full">
          <HeroWordmark overlap={mobileAppMode.value || hasOverview} deferEntrance reveal={wordmarkReveal} />
          <SiteNotice notice={notice} />
          <OverviewSection overlapMode={overlapMode} onOpenDetail={openNode} />
        </div>
        <section id="nodes-panel" data-slot="panel" class="glass-panel relative isolate z-20 flex w-full flex-col rounded-lg">
          <div id="toolbar-section" class="relative z-20 flex flex-col gap-2.5 px-4 pb-3 pt-3.5 md:flex-row md:flex-wrap md:items-center">
            <div class="w-full min-w-0 sm:w-auto sm:max-w-full sm:self-start md:grow md:self-auto">
              <GroupTabs nodes={privateLocked ? [] : nodes.value} selected={group.value} lang={lang.value}
                onSelect={(value) => { group.value = value; }} />
            </div>
            <ToolbarControls />
          </div>
          <p id="detail-route-status" role="status" class="px-4 pb-3 text-xs text-muted-foreground empty:sr-only">
            {detailRouteMissing.value ? bilingual(lang.value, '找不到该节点。', 'Node not found.') : ''}
          </p>
          <NodesSection onOpenDetail={openNode} />
        </section>
      </main>
      <footer class="km-footer mt-auto px-5 py-5 sm:px-7">
        <div class="flex w-full flex-wrap items-center justify-between gap-2 text-xs text-(--sg-subtle-fg)">
          <div>Powered by Komari Monitor.</div>
        </div>
      </footer>
      <div id="mobile-sheet-backdrop" class="sg-mobile-sheet-backdrop" data-open="false" aria-hidden="true" />
      <div id="mobile-sheet-host" class="sg-mobile-sheet-host" />
      <MobileDock
        tab={mobileTab}
        overviewMode={overviewMode}
        hasHero={hasOverview}
        loggedIn={loggedIn.value}
        labels={lang.value === 'en' ? { home: 'Home', nodes: 'Nodes', overview: 'Overview', managed: 'Theme', auth: 'Sign in', admin: 'Admin' } : undefined}
        onTabChange={selectMobileTab}
        onOpenManaged={openDrawer}
        onOpenAuth={openAuth}
      />
      <Suspense fallback={closedDrawer}>
        {drawerMounted.current && (
          <LazyThemeDrawer
            open={drawerOpen}
            invoker={drawerInvoker}
            loggedIn={loggedIn.value}
            nodes={nodes.value}
            settings={siteSettings.value}
            displayPreferences={settings}
            siteDefaults={siteDisplayDefaults.value}
            lang={lang.value}
            mobileAppMode={mobileAppMode.value}
            mobileWordmarkDefault={mobileWordmarkDefault}
            mapOverlapMode={overlapMode}
            onOpenChange={(open) => { if (!open) closeModal('drawer'); }}
            onDisplayChange={setDisplayPreferences}
            onLoadingEffectChange={(effect) => {
              siteSettings.value = { ...siteSettings.value, loading_effect: effect };
            }}
            onMapOverlapModeChange={setOverlapMode}
            onRestoreDefaults={restoreDisplayDefaults}
            onSettingsSaved={applyManagedSettings}
          />
        ) || closedDrawer}
      </Suspense>
      <Suspense fallback={closedDetail}>
        {detailMounted.current && (
          <LazyDetailModal
            open={detailOpen}
            node={selectedNode}
            loggedIn={loggedIn.value}
            lang={lang.value}
            theme={resolvedTheme.value}
            frames={liveNetworkFrames.value}
            hasPing={previewActive || selectedNode !== null && pingNodeIds.value.has(selectedNode.uuid)}
            pinned={Boolean(selectedNode && siteSettings.value.featured_nodes.includes(selectedNode.uuid))}
            initialTab={detailTab.value}
            initialHours={detailHours.value}
            featuredPingTasks={siteSettings.value.featured_ping_tasks}
            invoker={detailInvoker}
            onOpenChange={(open) => { if (!open) closeModal('detail'); }}
            onPinnedChange={updatePinned}
            onTabChange={(tab) => { detailTab.value = tab; }}
            onHoursChange={(hours) => { detailHours.value = hours; }}
            fetchHistory={previewHistoryFetcher}
          />
        ) || closedDetail}
      </Suspense>
      <AuthModal
        open={modal === 'auth'}
        presentation={authPresentation}
        lang={lang.value}
        onOpenChange={(open) => { if (!open) closeModal('auth'); }}
        onAuthenticated={() => { setLoggedIn(true); }}
      />
      <div id="sg-tooltip" popover="manual" role="tooltip" data-slot="tooltip-content" data-side="top" data-open="false" class="pointer-events-none fixed m-0 max-w-xs rounded-sm border-0 px-2.5 py-1.5 text-[11px] font-medium leading-snug" />
      <p id="global-loader-status" class="sr-only" role="status" />
      <div id="global-loader" hidden aria-hidden="true" />
    </div>
  );
}

export default App;
