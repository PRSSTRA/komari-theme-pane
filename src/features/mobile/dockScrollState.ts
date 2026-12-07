interface ScrollBounds {
  readonly rawY: number;
  readonly y: number;
  readonly maxScrollY: number;
}

interface IOSBarState {
  readonly collapsible: boolean;
  readonly collapsed: boolean;
}

interface IOSBarReader {
  readonly read: () => IOSBarState;
  readonly dispose: () => void;
}

interface DockVisibilityOptions {
  readonly fast?: boolean;
  readonly instant?: boolean;
}

export interface DockScrollOptions {
  readonly target: Window;
  readonly dock: HTMLElement | null;
  readonly mobile: () => boolean;
  readonly iOSSafari: boolean;
  readonly initialDockTransform: string;
  readonly dockHidden: () => boolean;
  readonly setDockHidden: (hidden: boolean, options?: DockVisibilityOptions) => void;
}

export interface DockScrollController {
  readonly onScroll: () => void;
  readonly onWheel: (event: WheelEvent) => void;
  readonly onTouchStart: (event: TouchEvent) => void;
  readonly onTouchMove: (event: TouchEvent) => void;
  readonly resetBottomTouch: () => void;
  readonly onVisualViewportChange: () => void;
  readonly syncVisualViewport: (updateVisibility?: boolean) => void;
  readonly syncIOSSafariBarDock: (instant?: boolean) => boolean;
  readonly reset: () => void;
  readonly dispose: () => void;
}

function readScrollBounds(target: Window): ScrollBounds {
  const documentElement = target.document.documentElement;
  const rawY = target.scrollY || documentElement.scrollTop || 0;
  const maxScrollY = Math.max(0, documentElement.scrollHeight - target.innerHeight);
  return { rawY, y: Math.max(0, Math.min(rawY, maxScrollY)), maxScrollY };
}

function isAtPageBottom(bounds: ScrollBounds): boolean {
  return bounds.maxScrollY > 40 && bounds.y >= bounds.maxScrollY - 20;
}

function createIOSBarReader(target: Window): IOSBarReader {
  const makeProbe = (unit: 'svh' | 'lvh' | 'dvh'): HTMLElement => {
    const probe = target.document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = `position:fixed;top:0;left:0;width:0;height:100${unit};pointer-events:none;visibility:hidden;contain:strict;`;
    target.document.body.append(probe);
    return probe;
  };
  const probes = { svh: makeProbe('svh'), lvh: makeProbe('lvh'), dvh: makeProbe('dvh') };
  const read = (): IOSBarState => {
    const svh = probes.svh.getBoundingClientRect().height;
    const lvh = probes.lvh.getBoundingClientRect().height;
    const dvh = probes.dvh.getBoundingClientRect().height;
    const span = lvh - svh;
    if (span >= 12) {
      const currentHeight = Math.max(target.innerHeight || 0, dvh);
      return { collapsible: true, collapsed: currentHeight > svh + Math.min(8, span * 0.2) };
    }
    const currentHeight = Math.max(target.innerHeight || 0, target.visualViewport?.height ?? 0);
    const screenHeight = target.screen?.height ?? currentHeight;
    const gap = screenHeight - currentHeight;
    return {
      collapsible: gap >= 12,
      collapsed: gap >= 12 && gap <= Math.min(96, screenHeight * 0.12),
    };
  };
  return {
    read,
    dispose: () => {
      probes.svh.remove();
      probes.lvh.remove();
      probes.dvh.remove();
    },
  };
}

export function createDockScrollState(options: DockScrollOptions): DockScrollController {
  const {
    target,
    dock,
    mobile,
    iOSSafari,
    initialDockTransform,
    dockHidden,
    setDockHidden,
  } = options;
  const iosBarReader = iOSSafari ? createIOSBarReader(target) : null;
  let scrollFrame: number | null = null;
  let lastScrollY = Math.max(0, target.scrollY || 0);
  let lastViewportHeight = target.innerHeight || 0;
  let lastVisualViewportHeight = target.visualViewport?.height ?? lastViewportHeight;
  let scrollAccum = 0;
  let bottomPullRevealed = false;
  let bottomTouchId: number | null = null;
  let bottomTouchX = 0;
  let bottomTouchY = 0;
  let disposed = false;

  const syncIOSSafariBarDock = (instant = false): boolean => {
    if (!mobile() || !iosBarReader) return false;
    const bar = iosBarReader.read();
    if (!bar.collapsible) return false;
    const bounds = readScrollBounds(target);
    const { y, maxScrollY } = bounds;
    const atBottom = isAtPageBottom(bounds);
    if (!atBottom && y < maxScrollY - 48) bottomPullRevealed = false;
    const hidden = maxScrollY <= 40
      ? false
      : bar.collapsed
        ? !(atBottom && bottomPullRevealed)
        : atBottom && dockHidden() && !bottomPullRevealed;
    if (dockHidden() !== hidden || instant && hidden) {
      setDockHidden(hidden, { fast: !hidden && y <= 40, instant });
    }
    return true;
  };
  const onScroll = (): void => {
    if (!mobile() || scrollFrame !== null || disposed) return;
    scrollFrame = target.requestAnimationFrame(() => {
      scrollFrame = null;
      const bounds = readScrollBounds(target);
      const { rawY, y, maxScrollY } = bounds;
      const viewportHeight = target.innerHeight || 0;
      const delta = y - lastScrollY;
      lastScrollY = y;
      if (maxScrollY <= 40) {
        bottomPullRevealed = false;
        scrollAccum = 0;
        setDockHidden(false);
        return;
      }
      const atBottom = isAtPageBottom(bounds);
      if (!atBottom && y < maxScrollY - 48) bottomPullRevealed = false;
      if (iOSSafari && iosBarReader?.read().collapsible) {
        scrollAccum = 0;
        if (atBottom && delta > 0 && !bottomPullRevealed && !dockHidden()) setDockHidden(true);
        else syncIOSSafariBarDock();
        return;
      }
      if (Math.abs(viewportHeight - lastViewportHeight) > 10) {
        lastViewportHeight = viewportHeight;
        scrollAccum = 0;
        if (y <= 40) setDockHidden(false, { fast: true });
        return;
      }
      if (atBottom) {
        scrollAccum = 0;
        if (delta > 0 && !bottomPullRevealed && !dockHidden()) setDockHidden(true);
        return;
      }
      if (y <= 40) {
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
  const onWheel = (event: WheelEvent): void => {
    if (mobile() && dockHidden() && event.deltaY > 0 && isAtPageBottom(readScrollBounds(target))) {
      bottomPullRevealed = true;
      scrollAccum = 0;
      setDockHidden(false, { fast: true });
    }
  };
  const resetBottomTouch = (): void => { bottomTouchId = null; };
  const onTouchStart = (event: TouchEvent): void => {
    resetBottomTouch();
    if (
      !mobile()
      || !dockHidden()
      || event.touches.length !== 1
      || !isAtPageBottom(readScrollBounds(target))
    ) return;
    const touch = event.touches[0];
    if (!touch) return;
    bottomTouchId = touch.identifier;
    bottomTouchX = touch.clientX;
    bottomTouchY = touch.clientY;
  };
  const onTouchMove = (event: TouchEvent): void => {
    if (bottomTouchId === null || !mobile() || !dockHidden()) return;
    const touch = Array.from(event.touches).find((candidate) => candidate.identifier === bottomTouchId);
    if (!touch) return;
    const upwardIntent = bottomTouchY - touch.clientY;
    const horizontalDrift = Math.abs(touch.clientX - bottomTouchX);
    if (upwardIntent > 28 && upwardIntent > horizontalDrift * 1.2) {
      resetBottomTouch();
      bottomPullRevealed = true;
      scrollAccum = 0;
      setDockHidden(false, { fast: true });
    }
  };
  const syncVisualViewport = (updateVisibility = true): void => {
    if (!dock) return;
    const viewport = target.visualViewport;
    const height = viewport?.height ?? target.innerHeight;
    const offset = mobile() && iOSSafari && viewport
      ? Math.max(0, Math.round(target.innerHeight - viewport.height - viewport.offsetTop))
      : 0;
    dock.style.setProperty('--sg-dock-viewport-offset', `${offset}px`);
    dock.style.transform = offset > 0
      ? `${initialDockTransform} translate3d(0, -${offset}px, 0)`.trim()
      : initialDockTransform;
    const previousHeight = lastVisualViewportHeight;
    lastVisualViewportHeight = height;
    if (!updateVisibility || !mobile() || Math.abs(height - previousHeight) <= 10) return;
    scrollAccum = 0;
    const { y, maxScrollY } = readScrollBounds(target);
    lastScrollY = y;
    if (iOSSafari && syncIOSSafariBarDock()) return;
    if (maxScrollY <= 40 || y <= 40 || height < previousHeight) {
      setDockHidden(false, { fast: true });
    } else {
      setDockHidden(true);
    }
  };
  const onVisualViewportChange = (): void => syncVisualViewport();
  const reset = (): void => {
    scrollAccum = 0;
    bottomPullRevealed = false;
    resetBottomTouch();
  };
  const dispose = (): void => {
    disposed = true;
    if (scrollFrame !== null) target.cancelAnimationFrame(scrollFrame);
    scrollFrame = null;
    iosBarReader?.dispose();
  };

  return {
    onScroll,
    onWheel,
    onTouchStart,
    onTouchMove,
    resetBottomTouch,
    onVisualViewportChange,
    syncVisualViewport,
    syncIOSSafariBarDock,
    reset,
    dispose,
  };
}
