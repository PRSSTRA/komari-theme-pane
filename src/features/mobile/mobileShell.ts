import type { MobileTab } from '../../core/types';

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

type SheetRecord = { invoker: HTMLElement | null; onClose: () => void };

function restoreAttribute(element: Element, name: string, value: string | null): void {
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}

export function createMobileShell(options: MobileShellOptions): MobileShellController {
  const target = options.target ?? window;
  const media = options.mediaQuery ?? target.matchMedia?.(MOBILE_APP_QUERY) ?? null;
  const { stage, dock = null } = options;
  const dockSurface = dock?.querySelector<HTMLElement>('.sg-mobile-dock-surface') ?? dock;
  const initialMobile = stage.getAttribute('data-mobile-app');
  const initialTab = stage.getAttribute('data-mobile-tab');
  const initialOverview = stage.getAttribute('data-mobile-overview');
  const initialDockHidden = dock?.getAttribute('data-dock-hidden') ?? null;
  const initialDockSettled = dock?.getAttribute('data-dock-settled-hidden') ?? null;
  const initialDockRevealed = dock?.getAttribute('data-dock-revealed') ?? null;
  const initialDockEdge = dock?.getAttribute('data-dock-edge') ?? null;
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
  const setMode = (next: boolean): void => {
    const changed = next !== mobile || stage.dataset.mobileApp !== String(next);
    mobile = next;
    stage.dataset.mobileApp = String(next);
    syncStageContract();
    if (changed) options.onModeChange?.(next);
  };
  const setTab = (next: MobileTab): void => {
    tab = next === 'overview' && overviewMode === 'tab' && hasHero ? 'overview' : 'nodes';
    syncStageContract();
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

  const restoreSheetFocus = (sheet: HTMLDialogElement): void => {
    const record = sheets.get(sheet);
    if (!record) return;
    sheet.removeEventListener('close', record.onClose);
    sheets.delete(sheet);
    const invoker = record.invoker;
    if (invoker?.isConnected && !invoker.matches(':disabled')) {
      invoker.focus({ preventScroll: true });
    }
  };
  const trackSheet = (sheet: HTMLDialogElement, invoker?: HTMLElement | null): void => {
    const previous = sheets.get(sheet);
    if (previous) sheet.removeEventListener('close', previous.onClose);
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onClose = (): void => restoreSheetFocus(sheet);
    sheets.set(sheet, { invoker: invoker === undefined ? active : invoker, onClose });
    sheet.addEventListener('close', onClose);
  };
  const openSheet = (sheet: HTMLDialogElement, invoker?: HTMLElement | null): void => {
    trackSheet(sheet, invoker);
    if (sheet.open) return;
    if (typeof sheet.showModal === 'function') sheet.showModal();
    else sheet.setAttribute('open', '');
  };
  const closeSheet = (sheet: HTMLDialogElement): void => {
    if (sheet.open && typeof sheet.close === 'function') sheet.close();
    else sheet.removeAttribute('open');
    restoreSheetFocus(sheet);
  };

  media?.addEventListener('change', onMediaChange);
  target.addEventListener('resize', onResize, { passive: true });
  dock?.addEventListener('animationend', onAnimationEnd);
  dock?.addEventListener('transitionend', onTransitionEnd);
  stage.dataset.mobileApp = String(mobile);
  syncStageContract();
  options.onModeChange?.(mobile);
  if (dock && !dock.hasAttribute('data-dock-hidden')) dock.dataset.dockHidden = 'false';

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    media?.removeEventListener('change', onMediaChange);
    target.removeEventListener('resize', onResize);
    dock?.removeEventListener('animationend', onAnimationEnd);
    dock?.removeEventListener('transitionend', onTransitionEnd);
    clearSettle();
    if (resizeFrame !== null) target.cancelAnimationFrame(resizeFrame);
    if (transitionFrame !== null) target.cancelAnimationFrame(transitionFrame);
    resizeFrame = null;
    transitionFrame = null;
    for (const [sheet, record] of sheets) sheet.removeEventListener('close', record.onClose);
    sheets.clear();
    restoreAttribute(stage, 'data-mobile-app', initialMobile);
    restoreAttribute(stage, 'data-mobile-tab', initialTab);
    restoreAttribute(stage, 'data-mobile-overview', initialOverview);
    if (dock) {
      restoreAttribute(dock, 'data-dock-hidden', initialDockHidden);
      restoreAttribute(dock, 'data-dock-settled-hidden', initialDockSettled);
      restoreAttribute(dock, 'data-dock-revealed', initialDockRevealed);
      restoreAttribute(dock, 'data-dock-edge', initialDockEdge);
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
