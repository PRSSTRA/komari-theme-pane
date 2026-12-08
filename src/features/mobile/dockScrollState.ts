interface ScrollBounds {
  readonly rawY: number;
  readonly y: number;
  readonly maxScrollY: number;
}

interface IOSBarState {
  readonly collapsed: boolean | null;
  readonly offset: number;
}

interface IOSBarReader {
  readonly read: (viewport: VisualViewport | null) => IOSBarState;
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
  readonly dockHidden: () => boolean;
  readonly setDockHidden: (hidden: boolean, options?: DockVisibilityOptions) => void;
}

export interface DockScrollController {
  readonly onScroll: () => void;
  readonly onWheel: (event: WheelEvent) => void;
  readonly onTouchStart: (event: TouchEvent) => void;
  readonly onTouchMove: (event: TouchEvent) => void;
  readonly resetBottomTouch: () => void;
  readonly onViewportChange: () => void;
  readonly syncViewport: () => void;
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

function createIOSBarReader(target: Window, onChange: () => void): IOSBarReader {
  const makeProbe = (geometry: string): HTMLElement => {
    const probe = target.document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = `position:fixed;left:0;width:0;pointer-events:none;visibility:hidden;contain:strict;${geometry}`;
    target.document.body.append(probe);
    return probe;
  };
  const small = makeProbe('top:0;height:100svh');
  const large = makeProbe('top:0;height:100lvh');
  const dynamic = makeProbe('top:0;height:100dvh');
  const fixedBottom = makeProbe('bottom:0;height:0');
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(onChange) : null;
  observer?.observe(dynamic);
  let lastVisualHeight: number | null = null;
  let lastDynamicHeight = 0;
  let toolbarHeight = 0;
  return {
    read(viewport) {
      const svh = small.getBoundingClientRect().height;
      const lvh = large.getBoundingClientRect().height;
      const span = lvh - svh;
      const height = viewport?.height ?? 0;
      const dvh = dynamic.getBoundingClientRect().height;
      const visualHeight = height > 0 && height >= svh - 1 && height <= lvh + 1 ? height : null;
      // Either signal can lead. Keep the last moving height when neither changes;
      // when both change in one frame, prefer the in-range visual height.
      if (visualHeight === null) toolbarHeight = dvh;
      else if (visualHeight !== lastVisualHeight) toolbarHeight = visualHeight;
      else if (dvh !== lastDynamicHeight) toolbarHeight = dvh;
      lastVisualHeight = visualHeight;
      lastDynamicHeight = dvh;
      // Safari can already move fixed elements with its bars. Correct only the gap it hasn't applied.
      const offset = height > 0 && viewport
        ? Math.max(0, Math.round(fixedBottom.getBoundingClientRect().bottom - (viewport.offsetTop + height)))
        : 0;
      return { collapsed: span >= 12 ? toolbarHeight > svh + Math.min(8, span * 0.2) : null, offset };
    },
    dispose() {
      observer?.disconnect();
      small.remove();
      large.remove();
      dynamic.remove();
      fixedBottom.remove();
    },
  };
}

export function createDockScrollState(options: DockScrollOptions): DockScrollController {
  const {
    target,
    dock,
    mobile,
    iOSSafari,
    dockHidden,
    setDockHidden,
  } = options;
  const initialMargin = dock?.style.marginBottom ?? '';
  let frame: number | null = null;
  let scrolled = false;
  let viewportChanged = false;
  let lastScrollY = Math.max(0, target.scrollY || 0);
  let lastViewportHeight = target.innerHeight || 0;
  let lastVisualViewportHeight = target.visualViewport?.height ?? lastViewportHeight;
  let scrollAccum = 0;
  let bottomPullRevealed = false;
  let bottomTouchId: number | null = null;
  let bottomTouchX = 0;
  let bottomTouchY = 0;
  let disposed = false;

  const reconcile = (didScroll: boolean, didResize: boolean, instant = false): void => {
    if (!dock) return;
    const viewport = target.visualViewport;
    const zoomed = viewport && viewport.scale !== 1;
    const bar = mobile() && !zoomed ? iosBarReader?.read(viewport) : undefined;
    // The outer fixed anchor moves; the inner surface keeps its own CSS transform/opacity animation.
    const margin = bar?.offset ? `${bar.offset}px` : initialMargin;
    if (dock.style.marginBottom !== margin) dock.style.marginBottom = margin;
    if (!mobile() || (iOSSafari && zoomed)) return;

    const bounds = readScrollBounds(target);
    const { rawY, y, maxScrollY } = bounds;
    const delta = didScroll ? y - lastScrollY : 0;
    if (didScroll || instant) lastScrollY = y;
    if (maxScrollY <= 40) {
      bottomPullRevealed = false;
      scrollAccum = 0;
      setDockHidden(false);
      return;
    }

    const atBottom = isAtPageBottom(bounds);
    if (y < maxScrollY - 48) bottomPullRevealed = false;
    if (bar && bar.collapsed !== null) {
      scrollAccum = 0;
      const hidden = !(atBottom && bottomPullRevealed)
        && (bar.collapsed || atBottom && (delta > 0 || dockHidden()));
      setDockHidden(hidden, { fast: !hidden && y <= 40, instant });
      return;
    }

    const viewportHeight = target.innerHeight || 0;
    if (!iOSSafari && didResize) {
      const height = viewport?.height ?? viewportHeight;
      const previousHeight = lastVisualViewportHeight;
      lastVisualViewportHeight = height;
      if (Math.abs(height - previousHeight) > 10) {
        scrollAccum = 0;
        lastScrollY = y;
        const hidden = atBottom ? !bottomPullRevealed && (delta > 0 || dockHidden())
          : y > 40 && height > previousHeight;
        setDockHidden(hidden, { fast: !hidden });
        return;
      }
    }
    if (!didScroll) return;
    if (Math.abs(viewportHeight - lastViewportHeight) > 10) {
      lastViewportHeight = viewportHeight;
      scrollAccum = 0;
      if (y <= 40 && !atBottom) setDockHidden(false, { fast: true });
      if (!atBottom) return;
    }
    if (atBottom) {
      scrollAccum = 0;
      if (delta > 0 && !bottomPullRevealed) setDockHidden(true);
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
  };
  const queue = (): void => {
    if (frame !== null || disposed) return;
    frame = target.requestAnimationFrame(() => {
      frame = null;
      const didScroll = scrolled;
      const didResize = viewportChanged;
      scrolled = viewportChanged = false;
      reconcile(didScroll, didResize);
    });
  };
  const onScroll = (): void => {
    if (!mobile()) return;
    scrolled = true;
    queue();
  };
  const onViewportChange = (): void => {
    viewportChanged = true;
    queue();
  };
  const syncViewport = (): void => {
    lastViewportHeight = target.innerHeight;
    lastVisualViewportHeight = target.visualViewport?.height ?? lastViewportHeight;
    reconcile(false, false, true);
  };
  const iosBarReader = iOSSafari && dock ? createIOSBarReader(target, onViewportChange) : null;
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
  const reset = (): void => {
    scrollAccum = 0;
    bottomPullRevealed = false;
    resetBottomTouch();
  };
  const dispose = (): void => {
    disposed = true;
    if (frame !== null) target.cancelAnimationFrame(frame);
    if (dock) dock.style.marginBottom = initialMargin;
    iosBarReader?.dispose();
  };

  return {
    onScroll,
    onWheel,
    onTouchStart,
    onTouchMove,
    resetBottomTouch,
    onViewportChange,
    syncViewport,
    reset,
    dispose,
  };
}
