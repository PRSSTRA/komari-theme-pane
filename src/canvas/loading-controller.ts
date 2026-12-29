import {
  LOADING_HALF_WIDTH,
  LOADING_HALF_HEIGHT,
  REDUCED_MOTION_PULSE,
  drawLoadingBreathFrame,
  sampleBreathPulse,
} from './loading-effects';

export const LOADING_INDICATOR_DELAY_MS = 120;
export const GLOBAL_MIN_DWELL_MS = 420;
const STAGE_LABEL_QUIET_MS = 160;

type Timer = ReturnType<typeof setTimeout>;
type RevealMode = 'standard' | 'fast';

interface Animator {
  readonly start: (reset?: boolean) => void;
  readonly stop: () => void;
  readonly redraw: () => void;
  readonly reducedMotion: () => boolean;
  readonly dispose: () => void;
}

function createCanvasAnimator(
  canvas: HTMLCanvasElement,
  overlay: HTMLElement,
  state: HTMLElement,
  dot: HTMLElement,
): Animator {
  let frameId: number | null = null;
  let active = false;
  let origin = performance.now();
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  const forced = window.matchMedia?.('(forced-colors: active)') ?? null;
  let left = NaN, top = NaN, scale = 0;

  const draw = (now = performance.now()): void => {
    if (forced?.matches) {
      state.removeAttribute('data-canvas-active');
      return;
    }
    const overlayRect = overlay.getBoundingClientRect();
    const { width, height } = overlayRect;
    if (width < 10 || height < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const dotRect = dot.getBoundingClientRect();
    const dotX = dotRect.width > 0 ? dotRect.left - overlayRect.left + dotRect.width * 0.5 : width * 0.5;
    const dotY = dotRect.height > 0 ? dotRect.top - overlayRect.top + dotRect.height * 0.5 : height * 0.5 - 14;
    const x = Math.max(0, Math.floor((dotX - LOADING_HALF_WIDTH) * dpr));
    const y = Math.max(0, Math.floor((dotY - LOADING_HALF_HEIGHT) * dpr));
    const pixelWidth = Math.min(Math.round(width * dpr), Math.ceil((dotX + LOADING_HALF_WIDTH) * dpr)) - x;
    const pixelHeight = Math.min(Math.round(height * dpr), Math.ceil((dotY + LOADING_HALF_HEIGHT) * dpr)) - y;
    if (pixelWidth <= 0 || pixelHeight <= 0) return;
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight || scale !== dpr) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      canvas.style.width = `${pixelWidth / dpr}px`;
      canvas.style.height = `${pixelHeight / dpr}px`;
    }
    if (left !== x || top !== y || scale !== dpr) {
      canvas.style.left = `${x / dpr}px`;
      canvas.style.top = `${y / dpr}px`;
      left = x;
      top = y;
      scale = dpr;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      state.removeAttribute('data-canvas-active');
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, -x, -y);
    const pulse = motion?.matches ? REDUCED_MOTION_PULSE : sampleBreathPulse(Math.max(0, now - origin));
    drawLoadingBreathFrame(ctx, {
      width,
      height,
      dotX,
      dotY,
      isDark: document.documentElement.classList.contains('dark'),
      pulse,
      dpr,
    });
    state.dataset.canvasActive = 'true';
  };

  const tick = (now: number): void => {
    if (!active || motion?.matches || forced?.matches) {
      frameId = null;
      return;
    }
    if (!document.hidden) draw(now);
    frameId = requestAnimationFrame(tick);
  };

  const stop = (): void => {
    active = false;
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null;
  };

  const start = (reset = true): void => {
    stop();
    active = true;
    if (reset) origin = performance.now();
    draw();
    if (!motion?.matches && !forced?.matches) frameId = requestAnimationFrame(tick);
  };

  const redraw = (): void => {
    if (active) draw();
  };

  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(redraw) : null;
  resizeObserver?.observe(overlay);
  const themeObserver = typeof MutationObserver === 'function' ? new MutationObserver(redraw) : null;
  themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  const syncMotion = (): void => {
    if (active) start(false);
  };
  motion?.addEventListener('change', syncMotion);
  forced?.addEventListener('change', syncMotion);

  return {
    start,
    stop,
    redraw,
    reducedMotion: () => motion?.matches ?? false,
    dispose: () => {
      stop();
      state.removeAttribute('data-canvas-active');
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
      motion?.removeEventListener('change', syncMotion);
      forced?.removeEventListener('change', syncMotion);
    },
  };
}

function ensureElement<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  selector: string,
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const existing = parent.querySelector<HTMLElementTagNameMap[K]>(selector);
  if (existing) return existing;
  const element = document.createElement(tag);
  element.className = className;
  parent.append(element);
  return element;
}

export interface GlobalLoaderOptions {
  readonly label?: string;
  readonly statusElement?: HTMLElement | null;
  readonly onStageLoaderChange?: () => void;
}

interface ShowOptions {
  readonly label?: string;
  readonly resetTimer?: boolean;
  readonly delayMs?: number;
}

interface HideOptions {
  readonly immediate?: boolean;
  readonly onReveal?: (mode?: RevealMode) => void;
}

export interface GlobalLoader {
  readonly show: (options?: ShowOptions) => void;
  readonly hide: (options?: HideOptions) => Promise<void>;
  readonly setLabel: (label: string) => void;
  readonly isVisible: () => boolean;
  readonly destroy: () => void;
}

export function createGlobalLoader(overlay: HTMLElement, options: GlobalLoaderOptions = {}): GlobalLoader {
  const canvas = ensureElement(overlay, '.sg-loading-canvas', 'canvas', 'sg-loading-canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const state = ensureElement(overlay, '[data-slot="loading-state"]', 'div', 'sg-loading-state');
  state.dataset.slot = 'loading-state';
  const dot = ensureElement(state, '.sg-loading-dot', 'span', 'sg-loading-dot');
  dot.setAttribute('aria-hidden', 'true');
  const labelElement = ensureElement(state, '.sg-loading-label', 'span', 'sg-loading-label');

  let currentLabel = options.label ?? '';
  let visible = false;
  let stateVisible = false;
  let destroyed = false;
  let shownAt = 0;
  let sequence = 0;
  let revealTimer: Timer | null = null;
  let dwellTimer: Timer | null = null;
  let dwellPromise: Promise<void> | null = null;
  let dwellResolve: (() => void) | null = null;
  let curtainExit: Animation | null = null;
  let lastLabelChangedAt = 0;
  let swapTimer: Timer | undefined;
  let swapFrame = 0;

  const animator = createCanvasAnimator(canvas, overlay, state, dot);

  const clearSwap = (): void => {
    clearTimeout(swapTimer);
    swapTimer = undefined;
    if (swapFrame) cancelAnimationFrame(swapFrame);
    swapFrame = 0;
    labelElement.removeAttribute('data-swapping');
  };

  const clearReveal = (): void => {
    if (revealTimer !== null) clearTimeout(revealTimer);
    revealTimer = null;
  };

  const clearDwell = (): void => {
    clearTimeout(dwellTimer ?? undefined);
    dwellTimer = null;
    const resolve = dwellResolve;
    dwellPromise = null;
    dwellResolve = null;
    resolve?.();
  };

  const waitForDwell = (remaining: number): Promise<void> => {
    if (dwellPromise) return dwellPromise;
    dwellPromise = new Promise<void>((resolve) => {
      dwellResolve = resolve;
      dwellTimer = setTimeout(clearDwell, remaining);
    });
    return dwellPromise;
  };

  const cancelExit = (): boolean => {
    const exit = curtainExit;
    curtainExit = null;
    exit?.cancel();
    overlay.removeAttribute('data-closing');
    return exit !== null;
  };

  const setStageActive = (active: boolean, revealMode?: RevealMode): void => {
    const stage = document.getElementById('sg-stage');
    if (stage) {
      if (revealMode) stage.dataset.revealMode = revealMode;
      else delete stage.dataset.revealMode;
      if (active) stage.dataset.loaderActive = 'true';
      else delete stage.dataset.loaderActive;
    }
    options.onStageLoaderChange?.();
  };

  const reveal = (resetAnimation: boolean): void => {
    if (destroyed || !visible) return;
    clearReveal();
    const wasVisible = stateVisible;
    stateVisible = true;
    if (!wasVisible) shownAt = lastLabelChangedAt = performance.now();
    overlay.hidden = false;
    clearSwap();
    labelElement.textContent = currentLabel;
    if (options.statusElement) options.statusElement.textContent = currentLabel;
    animator.start(resetAnimation);
  };

  const setLabel = (label: string): void => {
    if (label === currentLabel) return;
    currentLabel = label;
    if (options.statusElement && stateVisible) options.statusElement.textContent = label;
    const now = performance.now();
    const quiet = !stateVisible || animator.reducedMotion() ||
      now - shownAt < STAGE_LABEL_QUIET_MS || now - lastLabelChangedAt < STAGE_LABEL_QUIET_MS;
    lastLabelChangedAt = now;
    clearSwap();
    if (quiet) {
      labelElement.textContent = label;
      animator.redraw();
      return;
    }
    labelElement.dataset.swapping = 'out';
    swapTimer = setTimeout(() => {
      swapTimer = undefined;
      labelElement.textContent = currentLabel;
      animator.redraw();
      labelElement.dataset.swapping = 'in';
      swapFrame = requestAnimationFrame(() => {
        swapFrame = 0;
        labelElement.removeAttribute('data-swapping');
      });
    }, 110);
  };

  overlay.hidden = true;
  labelElement.textContent = currentLabel;

  return {
    show: (showOptions = {}) => {
      if (destroyed) return;
      sequence += 1;
      clearDwell();
      clearReveal();
      const wasClosing = cancelExit();
      if (showOptions.label !== undefined) setLabel(showOptions.label);
      const resetTimer = showOptions.resetTimer ?? true;
      visible = true;
      setStageActive(true);
      const delay = showOptions.delayMs ?? LOADING_INDICATOR_DELAY_MS;
      if (stateVisible || wasClosing || delay <= 0) reveal(resetTimer);
      else revealTimer = setTimeout(() => reveal(true), delay);
    },
    hide: async (hideOptions = {}) => {
      if (destroyed) return;
      const immediate = hideOptions.immediate ?? false;
      if (!visible && !immediate) {
        hideOptions.onReveal?.();
        return;
      }
      if (immediate) {
        sequence += 1;
        clearDwell();
        cancelExit();
      }
      const ownSequence = sequence;
      clearReveal();
      if (!immediate && stateVisible && !animator.reducedMotion()) {
        const remaining = Math.ceil(GLOBAL_MIN_DWELL_MS - (performance.now() - shownAt));
        if (remaining > 0) {
          await waitForDwell(remaining);
          if (destroyed || ownSequence !== sequence) return;
          if (!visible) {
            hideOptions.onReveal?.();
            return;
          }
        }
      }
      const mode: RevealMode = stateVisible ? 'standard' : 'fast';
      visible = false;
      stateVisible = false;
      clearSwap();
      animator.stop();
      if (options.statusElement) options.statusElement.textContent = '';
      setStageActive(false, immediate ? undefined : mode);
      hideOptions.onReveal?.(immediate ? undefined : mode);
      if (!immediate && mode === 'standard') {
        overlay.setAttribute('data-closing', '');
        const exit = overlay.getAnimations?.().find((animation) =>
          'transitionProperty' in animation && animation.transitionProperty === 'opacity');
        if (exit) {
          curtainExit = exit;
          const finish = (): void => {
            if (curtainExit !== exit) return;
            curtainExit = null;
            overlay.hidden = true;
            overlay.removeAttribute('data-closing');
          };
          void exit.finished.then(finish, finish);
          return;
        }
      }
      overlay.hidden = true;
      overlay.removeAttribute('data-closing');
    },
    setLabel,
    isVisible: () => visible,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      sequence += 1;
      clearReveal();
      clearDwell();
      cancelExit();
      clearSwap();
      animator.dispose();
      visible = false;
      stateVisible = false;
      overlay.hidden = true;
      setStageActive(false);
    },
  };
}
