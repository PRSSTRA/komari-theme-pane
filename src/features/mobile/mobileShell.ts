import type { MobileTab } from '../../core/types';
import { createDialogLifecycle, type DialogLifecycleController } from './dialogLifecycle';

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
  let scrollFrame: number | null = null;
  let lastScrollY = Math.max(0, target.scrollY || 0);
  let lastViewportHeight = target.innerHeight || 0;
  let lastVisualViewportHeight = target.visualViewport?.height ?? lastViewportHeight;
  let scrollAccum = 0;
  let bottomTouchId: number | null = null;
  let bottomTouchX = 0;
  let bottomTouchY = 0;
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
  const scrollBounds = (): { rawY: number; y: number; maxScrollY: number } => {
    const documentElement = target.document.documentElement;
    const rawY = target.scrollY || documentElement.scrollTop || 0;
    const maxScrollY = Math.max(0, documentElement.scrollHeight - target.innerHeight);
    return { rawY, y: Math.max(0, Math.min(rawY, maxScrollY)), maxScrollY };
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
      scrollAccum = 0;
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
  const onScroll = (): void => {
    if (!mobile || scrollFrame !== null || disposed) return;
    scrollFrame = target.requestAnimationFrame(() => {
      scrollFrame = null;
      const { rawY, y, maxScrollY } = scrollBounds();
      const viewportHeight = target.innerHeight || 0;
      const delta = y - lastScrollY;
      lastScrollY = y;
      if (Math.abs(viewportHeight - lastViewportHeight) > 10) {
        lastViewportHeight = viewportHeight;
        scrollAccum = 0;
        if (y <= 40) setDockHidden(false, { fast: true });
        return;
      }
      if (maxScrollY <= 40 || y <= 40) {
        scrollAccum = 0;
        setDockHidden(false, { fast: true });
        return;
      }
      if (rawY < 0 || rawY > maxScrollY) {
        scrollAccum = 0;
        return;
      }
      if (delta > 0 && scrollAccum < 0 || delta < 0 && scrollAccum > 0) scrollAccum = 0;
      scrollAccum += delta;
      if (scrollAccum > 18 && y > 56) {
        scrollAccum = 0;
        setDockHidden(true);
      } else if (scrollAccum < -14) {
        scrollAccum = 0;
        setDockHidden(false);
      }
    });
  };
  const atScrollableBottom = (): boolean => {
    const { y, maxScrollY } = scrollBounds();
    return maxScrollY > 40 && y >= maxScrollY - 20;
  };
  const onWheel = (event: WheelEvent): void => {
    if (mobile && dockHidden && event.deltaY > 0 && atScrollableBottom()) {
      scrollAccum = 0;
      setDockHidden(false, { fast: true });
    }
  };
  const resetBottomTouch = (): void => { bottomTouchId = null; };
  const onTouchStart = (event: TouchEvent): void => {
    resetBottomTouch();
    if (!mobile || !dockHidden || event.touches.length !== 1 || !atScrollableBottom()) return;
    const touch = event.touches[0];
    if (!touch) return;
    bottomTouchId = touch.identifier;
    bottomTouchX = touch.clientX;
    bottomTouchY = touch.clientY;
  };
  const onTouchMove = (event: TouchEvent): void => {
    if (bottomTouchId === null || !mobile || !dockHidden) return;
    const touch = Array.from(event.touches).find((candidate) => candidate.identifier === bottomTouchId);
    if (!touch) return;
    const upwardIntent = bottomTouchY - touch.clientY;
    const horizontalDrift = Math.abs(touch.clientX - bottomTouchX);
    if (upwardIntent > 28 && upwardIntent > horizontalDrift * 1.2) {
      resetBottomTouch();
      scrollAccum = 0;
      setDockHidden(false, { fast: true });
    }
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
  const syncVisualViewport = (updateVisibility = true): void => {
    if (!dock) return;
    const viewport = target.visualViewport;
    const height = viewport?.height ?? target.innerHeight;
    const offset = mobile && iOSSafari && viewport
      ? Math.max(0, Math.round(target.innerHeight - viewport.height - viewport.offsetTop))
      : 0;
    dock.style.setProperty('--sg-dock-viewport-offset', `${offset}px`);
    dock.style.transform = offset > 0
      ? `${initialDockTransform} translate3d(0, -${offset}px, 0)`.trim()
      : initialDockTransform;
    const previousHeight = lastVisualViewportHeight;
    lastVisualViewportHeight = height;
    if (!updateVisibility || !mobile || !iOSSafari || Math.abs(height - previousHeight) <= 10) return;
    scrollAccum = 0;
    const { y, maxScrollY } = scrollBounds();
    lastScrollY = y;
    if (maxScrollY <= 40 || y <= 40 || height < previousHeight) {
      setDockHidden(false, { fast: true });
    } else {
      setDockHidden(true);
    }
  };
  const onVisualViewportChange = (): void => syncVisualViewport();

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
  target.addEventListener('scroll', onScroll, { passive: true });
  target.addEventListener('wheel', onWheel, { passive: true });
  target.addEventListener('touchstart', onTouchStart, { passive: true });
  target.addEventListener('touchmove', onTouchMove, { passive: true });
  target.addEventListener('touchend', resetBottomTouch, { passive: true });
  target.addEventListener('touchcancel', resetBottomTouch, { passive: true });
  target.visualViewport?.addEventListener('resize', onVisualViewportChange, { passive: true });
  target.visualViewport?.addEventListener('scroll', onVisualViewportChange, { passive: true });
  dock?.addEventListener('animationend', onAnimationEnd);
  dock?.addEventListener('transitionend', onTransitionEnd);
  stage.dataset.mobileApp = String(mobile);
  stage.dataset.iosSafari = String(iOSSafari);
  syncStageContract();
  syncVisualViewport(false);
  options.onModeChange?.(mobile);
  if (dock && !dock.hasAttribute('data-dock-hidden')) dock.dataset.dockHidden = 'false';

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    media?.removeEventListener('change', onMediaChange);
    target.removeEventListener('resize', onResize);
    target.removeEventListener('scroll', onScroll);
    target.removeEventListener('wheel', onWheel);
    target.removeEventListener('touchstart', onTouchStart);
    target.removeEventListener('touchmove', onTouchMove);
    target.removeEventListener('touchend', resetBottomTouch);
    target.removeEventListener('touchcancel', resetBottomTouch);
    target.visualViewport?.removeEventListener('resize', onVisualViewportChange);
    target.visualViewport?.removeEventListener('scroll', onVisualViewportChange);
    dock?.removeEventListener('animationend', onAnimationEnd);
    dock?.removeEventListener('transitionend', onTransitionEnd);
    clearSettle();
    if (resizeFrame !== null) target.cancelAnimationFrame(resizeFrame);
    if (transitionFrame !== null) target.cancelAnimationFrame(transitionFrame);
    if (scrollFrame !== null) target.cancelAnimationFrame(scrollFrame);
    resizeFrame = null;
    transitionFrame = null;
    scrollFrame = null;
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
