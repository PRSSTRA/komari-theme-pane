import type { MobileTab } from '../../core/types';
import { createDialogLifecycle, type DialogLifecycleController } from './dialogLifecycle';
import { createDockScrollState } from './dockScrollState';

export const MOBILE_APP_QUERY = '(pointer: coarse) and (max-width: 767px)';

export interface DockVisibilityOptions {
  fast?: boolean;
  instant?: boolean;
}

export type MobileOverviewMode = 'inline' | 'tab';

export interface MobileShellOptions {
  stage: HTMLElement;
  dock?: HTMLElement | null;
  target?: Window;
  mediaQuery?: MediaQueryList;
  tab?: MobileTab;
  overviewMode?: MobileOverviewMode;
  hasHero?: boolean;
  onModeChange?: (mobile: boolean) => void;
  isIOSSafari?: boolean;
}

export interface MobileShellController {
  readonly mobile: boolean;
  readonly tab: MobileTab;
  readonly overviewMode: MobileOverviewMode;
  readonly setTab: (tab: MobileTab) => void;
  readonly setOverviewMode: (mode: MobileOverviewMode) => void;
  readonly setHasHero: (hasHero: boolean) => void;
  readonly setDockHidden: (hidden: boolean, options?: DockVisibilityOptions) => void;
  readonly trackSheet: (sheet: HTMLDialogElement, invoker?: HTMLElement | null) => void;
  readonly openSheet: (sheet: HTMLDialogElement, invoker?: HTMLElement | null) => void;
  readonly closeSheet: (sheet: HTMLDialogElement) => void;
  readonly dispose: () => void;
}

type SheetRecord = {
  controller: DialogLifecycleController;
  invoker: HTMLElement | null;
};

function restoreAttribute(element: Element, name: string, value: string | null): void {
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}

function detectIOSSafari(target: Window): boolean {
  const ua = target.navigator.userAgent || '';
  const ios = /iP(hone|od|ad)/.test(ua)
    || (target.navigator.platform === 'MacIntel' && target.navigator.maxTouchPoints > 1);
  return ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/.test(ua);
}

export function createMobileShell(options: MobileShellOptions): MobileShellController {
  const target = options.target ?? window;
  const media = options.mediaQuery ?? target.matchMedia?.(MOBILE_APP_QUERY) ?? null;
  const { stage, dock = null } = options;
  const iOSSafari = options.isIOSSafari ?? detectIOSSafari(target);
  const dockSurface = dock?.querySelector<HTMLElement>('.sg-mobile-dock-surface') ?? dock;
  const initialMobile = stage.getAttribute('data-mobile-app');
  const initialTab = stage.getAttribute('data-mobile-tab');
  const initialOverview = stage.getAttribute('data-mobile-overview');
  const initialDockHidden = dock?.getAttribute('data-dock-hidden') ?? null;
  const initialDockSettled = dock?.getAttribute('data-dock-settled-hidden') ?? null;
  const initialDockRevealed = dock?.getAttribute('data-dock-revealed') ?? null;
  const initialDockEdge = dock?.getAttribute('data-dock-edge') ?? null;
  const initialIOSSafari = stage.getAttribute('data-ios-safari');
  const initialDockTransform = dock?.style.transform ?? '';
  const initialDockViewportOffset = dock?.style.getPropertyValue('--sg-dock-viewport-offset') ?? '';
  const sheets = new Map<HTMLDialogElement, SheetRecord>();
  let mobile = media?.matches ?? target.innerWidth <= 767;
  let tab: MobileTab = options.tab ?? 'nodes';
  let overviewMode: MobileOverviewMode = options.overviewMode ?? 'tab';
  let hasHero = options.hasHero ?? true;
  let dockHidden = dock?.dataset.dockHidden === 'true';
  let settleTimer: number | null = null;
  let resizeFrame: number | null = null;
  let transitionFrame: number | null = null;
  let disposed = false;

  const clearSettle = (): void => {
    if (settleTimer !== null) target.clearTimeout(settleTimer);
    settleTimer = null;
  };
  const settleHidden = (): void => {
    if (dockHidden && dock?.dataset.dockHidden === 'true') {
      dock.dataset.dockSettledHidden = 'true';
    }
  };
  const syncStageContract = (): void => {
    if (overviewMode === 'inline' || !hasHero) tab = 'nodes';
    stage.dataset.mobileTab = tab;
    stage.dataset.mobileOverview = overviewMode;
  };
  const scrollToTop = (): void => {
    const reducedMotion = target.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    target.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
  };
  const setMode = (next: boolean): void => {
    const changed = next !== mobile || stage.dataset.mobileApp !== String(next);
    mobile = next;
    stage.dataset.mobileApp = String(next);
    syncStageContract();
    if (!mobile) {
      dockScroll.reset();
      setDockHidden(false, { fast: true });
    }
    if (changed) options.onModeChange?.(next);
  };
  const setTab = (next: MobileTab): void => {
    const resolved = next === 'overview' && overviewMode === 'tab' && hasHero ? 'overview' : 'nodes';
    const changed = resolved !== tab;
    tab = resolved;
    syncStageContract();
    setDockHidden(false, { fast: true });
    if (changed) scrollToTop();
  };
  const setOverviewMode = (next: MobileOverviewMode): void => {
    overviewMode = next;
    syncStageContract();
  };
  const setHasHero = (next: boolean): void => {
    hasHero = next;
    syncStageContract();
  };
  const syncMode = (): void => setMode(media?.matches ?? target.innerWidth <= 767);
  const onMediaChange = (): void => syncMode();
  const onResize = (): void => {
    if (resizeFrame !== null) return;
    resizeFrame = target.requestAnimationFrame(() => {
      resizeFrame = null;
      syncMode();
    });
  };

  const setDockHidden = (hidden: boolean, visibility: DockVisibilityOptions = {}): void => {
    if (!dock || !dockSurface || disposed) return;
    clearSettle();
    const changed = dockHidden !== hidden || dock.dataset.dockHidden !== String(hidden);
    dockHidden = hidden;
    if (visibility.instant && hidden) {
      dock.dataset.dockRevealed = 'true';
      dock.dataset.dockEdge = 'false';
      dock.dataset.dockHidden = 'true';
      dock.dataset.dockSettledHidden = 'true';
      return;
    }
    if (!hidden && dock.hasAttribute('data-dock-settled-hidden')) {
      delete dock.dataset.dockSettledHidden;
      void dockSurface.offsetWidth;
    }
    if (changed && dock.dataset.dockRevealed !== 'true') {
      dock.dataset.dockRevealed = 'true';
      void dockSurface.offsetWidth;
    }
    dock.dataset.dockEdge = String(Boolean(visibility.fast && !hidden));
    dock.dataset.dockHidden = String(hidden);
    if (hidden) settleTimer = target.setTimeout(settleHidden, 650);
  };
  const dockScroll = createDockScrollState({
    target,
    dock,
    mobile: () => mobile,
    iOSSafari,
    initialDockTransform,
    dockHidden: () => dockHidden,
    setDockHidden,
  });

  const onAnimationEnd = (event: AnimationEvent): void => {
    if (event.animationName === 'sg-dock-reveal-in' && dock) dock.dataset.dockRevealed = 'true';
  };
  const onTransitionEnd = (event: TransitionEvent): void => {
    if (!dock || event.target !== dockSurface) return;
    if (event.propertyName === 'transform' && dock.dataset.dockEdge === 'true') {
      dock.dataset.dockEdge = 'false';
    }
    if (event.propertyName === 'opacity' && dockHidden && dock.dataset.dockHidden === 'true') {
      clearSettle();
      if (transitionFrame !== null) target.cancelAnimationFrame(transitionFrame);
      transitionFrame = target.requestAnimationFrame(() => {
        transitionFrame = null;
        settleHidden();
      });
    }
  };


  const ensureSheet = (sheet: HTMLDialogElement, invoker?: HTMLElement | null): SheetRecord => {
    const tracked = sheets.get(sheet);
    if (tracked) {
      if (invoker !== undefined) tracked.invoker = invoker;
      return tracked;
    }
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const record: SheetRecord = {
      invoker: invoker === undefined ? active : invoker,
      controller: createDialogLifecycle({
        dialog: sheet,
        panel: sheet.firstElementChild instanceof HTMLElement ? sheet.firstElementChild : sheet,
        stage,
      }),
    };
    sheets.set(sheet, record);
    return record;
  };
  const trackSheet = (sheet: HTMLDialogElement, invoker?: HTMLElement | null): void => {
    ensureSheet(sheet, invoker);
  };
  const openSheet = (sheet: HTMLDialogElement, invoker?: HTMLElement | null): void => {
    const record = ensureSheet(sheet, invoker);
    record.controller.present(invoker === undefined ? record.invoker : invoker);
  };
  const closeSheet = (sheet: HTMLDialogElement): void => {
    sheets.get(sheet)?.controller.dismiss();
  };

  media?.addEventListener('change', onMediaChange);
  target.addEventListener('resize', onResize, { passive: true });
  target.addEventListener('scroll', dockScroll.onScroll, { passive: true });
  target.addEventListener('wheel', dockScroll.onWheel, { passive: true });
  target.addEventListener('touchstart', dockScroll.onTouchStart, { passive: true });
  target.addEventListener('touchmove', dockScroll.onTouchMove, { passive: true });
  target.addEventListener('touchend', dockScroll.resetBottomTouch, { passive: true });
  target.addEventListener('touchcancel', dockScroll.resetBottomTouch, { passive: true });
  target.visualViewport?.addEventListener('resize', dockScroll.onVisualViewportChange, { passive: true });
  target.visualViewport?.addEventListener('scroll', dockScroll.onVisualViewportChange, { passive: true });
  dock?.addEventListener('animationend', onAnimationEnd);
  dock?.addEventListener('transitionend', onTransitionEnd);
  stage.dataset.mobileApp = String(mobile);
  stage.dataset.iosSafari = String(iOSSafari);
  syncStageContract();
  if (dock && !dock.hasAttribute('data-dock-hidden')) dock.dataset.dockHidden = 'false';
  dockScroll.syncVisualViewport(false);
  if (iOSSafari) dockScroll.syncIOSSafariBarDock(true);
  options.onModeChange?.(mobile);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    media?.removeEventListener('change', onMediaChange);
    target.removeEventListener('resize', onResize);
    target.removeEventListener('scroll', dockScroll.onScroll);
    target.removeEventListener('wheel', dockScroll.onWheel);
    target.removeEventListener('touchstart', dockScroll.onTouchStart);
    target.removeEventListener('touchmove', dockScroll.onTouchMove);
    target.removeEventListener('touchend', dockScroll.resetBottomTouch);
    target.removeEventListener('touchcancel', dockScroll.resetBottomTouch);
    target.visualViewport?.removeEventListener('resize', dockScroll.onVisualViewportChange);
    target.visualViewport?.removeEventListener('scroll', dockScroll.onVisualViewportChange);
    dock?.removeEventListener('animationend', onAnimationEnd);
    dock?.removeEventListener('transitionend', onTransitionEnd);
    dockScroll.dispose();
    clearSettle();
    if (resizeFrame !== null) target.cancelAnimationFrame(resizeFrame);
    if (transitionFrame !== null) target.cancelAnimationFrame(transitionFrame);
    resizeFrame = null;
    transitionFrame = null;
    for (const record of sheets.values()) record.controller.dispose();
    sheets.clear();
    restoreAttribute(stage, 'data-mobile-app', initialMobile);
    restoreAttribute(stage, 'data-mobile-tab', initialTab);
    restoreAttribute(stage, 'data-mobile-overview', initialOverview);
    restoreAttribute(stage, 'data-ios-safari', initialIOSSafari);
    if (dock) {
      restoreAttribute(dock, 'data-dock-hidden', initialDockHidden);
      restoreAttribute(dock, 'data-dock-settled-hidden', initialDockSettled);
      restoreAttribute(dock, 'data-dock-revealed', initialDockRevealed);
      restoreAttribute(dock, 'data-dock-edge', initialDockEdge);
      dock.style.transform = initialDockTransform;
      if (initialDockViewportOffset) {
        dock.style.setProperty('--sg-dock-viewport-offset', initialDockViewportOffset);
      } else {
        dock.style.removeProperty('--sg-dock-viewport-offset');
      }
    }
  };

  return {
    get mobile() { return mobile; },
    get tab() { return tab; },
    get overviewMode() { return overviewMode; },
    setTab,
    setOverviewMode,
    setHasHero,
    setDockHidden,
    trackSheet,
    openSheet,
    closeSheet,
    dispose,
  };
}
