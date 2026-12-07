import type { LoadingEffect } from '../core/types';
import { EFFECT_META, buildSlatLayout, drawLoadingEffectFrame, normalizeEffect } from './loading-effects';
import type { LayoutOptions, SlatLayout } from './loading-effects';
export { mountLoadingEffectPreviews } from './loading-previews';
export const LOADING_INDICATOR_DELAY_MS = 120;
export const GLOBAL_MIN_DWELL_MS = 420;
const STAGE_LABEL_QUIET_MS = 160;
type Timer = ReturnType<typeof setTimeout>;
type RevealMode = 'standard' | 'fast';
function formatElapsed(deciseconds: number): string {
  const seconds = Math.max(0, deciseconds) / 10;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  return `${Math.floor(seconds / 60)}m ${(seconds % 60).toFixed(1)}s`;
}
interface Animator {
  readonly start: (reset?: boolean) => void; readonly stop: () => void;
  readonly redraw: () => void; readonly reducedMotion: () => boolean; readonly dispose: () => void;
}
function createCanvasAnimator(
  canvas: HTMLCanvasElement, bounds: HTMLElement, effect: () => LoadingEffect,
  layoutOptions: LayoutOptions = {},
  vignette?: (width: number) => { readonly startX: number; readonly endX: number } | null,
): Animator {
  let layout: SlatLayout | null = null, frameId: number | null = null;
  let active = false, origin = performance.now();
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  let gradientSpan: { readonly startX: number; readonly endX: number } | null = null;
  const draw = (now = performance.now()): void => {
    const { width, height } = bounds.getBoundingClientRect();
    if (width < 10 || height < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(width * dpr), pixelHeight = Math.round(height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight ||
      !layout || Math.abs(layout.width - width) > 0.5 || Math.abs(layout.height - height) > 0.5) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      layout = buildSlatLayout(width, height, layoutOptions);
      gradientSpan = null;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const currentEffect = effect();
    gradientSpan ??= vignette?.(width) ?? null;
    const meta = EFFECT_META[currentEffect];
    const elapsed = Math.max(0, now - origin);
    drawLoadingEffectFrame(ctx, layout, {
      effect: currentEffect, isDark: document.documentElement.classList.contains('dark'),
      phase: (elapsed % meta.periodMs) / meta.periodMs,
      simSec: motion?.matches ? (meta.midSec ?? 1.45) : elapsed / 1000,
      staticReduced: motion?.matches ?? false, textVignette: gradientSpan,
    });
  };
  const tick = (now: number): void => {
    if (!active || motion?.matches) { frameId = null; return; }
    if (!document.hidden) draw(now);
    frameId = requestAnimationFrame(tick);
  };
  const stop = (): void => {
    active = false;
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null;
  };
  const start = (reset = true): void => {
    stop(); active = true;
    if (reset) origin = performance.now();
    draw();
    if (!motion?.matches) frameId = requestAnimationFrame(tick);
  };
  const redraw = (): void => { gradientSpan = null; if (active) draw(); };
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(redraw) : null;
  resizeObserver?.observe(bounds);
  const themeObserver = typeof MutationObserver === 'function' ? new MutationObserver(() => { if (active) draw(); }) : null;
  themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  const syncMotion = (): void => { if (active) start(false); };
  motion?.addEventListener('change', syncMotion);
  return {
    start, stop, redraw, reducedMotion: () => motion?.matches ?? false,
    dispose: () => {
      stop(); resizeObserver?.disconnect(); themeObserver?.disconnect();
      motion?.removeEventListener('change', syncMotion);
    },
  };
}
function ensureElement<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement, selector: string, tag: K, className: string,
): HTMLElementTagNameMap[K] {
  const existing = parent.querySelector<HTMLElementTagNameMap[K]>(selector);
  if (existing) return existing;
  const element = document.createElement(tag);
  element.className = className;
  parent.append(element);
  return element;
}
export interface GlobalLoaderOptions {
  readonly effect?: LoadingEffect; readonly label?: string;
  readonly statusElement?: HTMLElement | null; readonly onStageLoaderChange?: () => void;
}
interface ShowOptions {
  readonly label?: string; readonly effect?: LoadingEffect;
  readonly resetTimer?: boolean; readonly delayMs?: number;
}
interface HideOptions {
  readonly immediate?: boolean; readonly onReveal?: (mode?: RevealMode) => void;
}
export interface GlobalLoader {
  readonly show: (options?: ShowOptions) => void; readonly hide: (options?: HideOptions) => Promise<void>;
  readonly setLabel: (label: string) => void; readonly setEffect: (effect: LoadingEffect) => void;
  readonly getEffect: () => LoadingEffect; readonly isVisible: () => boolean; readonly destroy: () => void;
}
export function createGlobalLoader(overlay: HTMLElement, options: GlobalLoaderOptions = {}): GlobalLoader {
  const card = ensureElement(overlay, '[data-slot="loading-state"]', 'div', 'sg-loading-card bg-popover rounded-lg');
  card.dataset.slot = 'loading-state';
  const canvas = ensureElement(card, '.sg-loading-canvas', 'canvas', 'sg-loading-canvas');
  const labelElement = ensureElement(card, '.sg-loading-label', 'span', 'sg-loading-label');
  const elapsedElement = ensureElement(card, '.sg-loading-elapsed', 'span', 'sg-loading-elapsed mono-num');
  let currentEffect = normalizeEffect(options.effect);
  let currentLabel = options.label ?? '';
  let visible = false, cardVisible = false, destroyed = false;
  let startedAt = 0, shownAt = 0, sequence = 0;
  let revealTimer: Timer | null = null, dwellTimer: Timer | null = null;
  let dwellPromise: Promise<void> | null = null, dwellResolve: (() => void) | null = null;
  let elapsedTimer: ReturnType<typeof setInterval> | null = null;
  let curtainExit: Animation | null = null;
  let lastLabelChangedAt = 0;
  let swapTimer: Timer | undefined;
  let swapFrame = 0;
  const vignette = (width: number): { startX: number; endX: number } => {
    const startX = Math.max(0, labelElement.offsetLeft);
    const text = labelElement.firstChild;
    const k = labelElement.textContent.search(/komari/i);
    if (k > 0 && text instanceof Text) {
      const range = document.createRange();
      range.setStart(text, k);
      range.setEnd(text, k + 1);
      const rect = range.getBoundingClientRect?.();
      if (rect?.width) return { startX, endX: Math.max(startX + 20, Math.min(width, rect.left - card.getBoundingClientRect().left)) };
    }
    const span = Math.max(24, Math.min(labelElement.offsetWidth * 0.56, 60));
    return { startX, endX: Math.min(width, startX + span) };
  };
  const animator = createCanvasAnimator(canvas, card, () => currentEffect, {}, vignette);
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
  const stopElapsed = (): void => {
    if (elapsedTimer !== null) clearInterval(elapsedTimer);
    elapsedTimer = null;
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
  const updateElapsed = (): void => {
    elapsedElement.textContent = formatElapsed(Math.floor((performance.now() - startedAt) / 100));
  };
  const reveal = (resetAnimation: boolean): void => {
    if (destroyed || !visible) return;
    clearReveal();
    const wasCardVisible = cardVisible;
    cardVisible = true;
    if (!wasCardVisible) shownAt = lastLabelChangedAt = performance.now();
    overlay.hidden = false;
    clearSwap();
    labelElement.textContent = currentLabel;
    if (options.statusElement) options.statusElement.textContent = currentLabel;
    updateElapsed();
    stopElapsed();
    elapsedTimer = setInterval(updateElapsed, 100);
    animator.start(resetAnimation);
  };
  const setLabel = (label: string): void => {
    if (label === currentLabel) return;
    currentLabel = label;
    if (options.statusElement && cardVisible) options.statusElement.textContent = label;
    const now = performance.now();
    const quiet = !cardVisible || animator.reducedMotion() ||
      now - shownAt < STAGE_LABEL_QUIET_MS || now - lastLabelChangedAt < STAGE_LABEL_QUIET_MS;
    lastLabelChangedAt = now;
    clearSwap();
    if (quiet) {
      labelElement.textContent = label;
      animator.redraw();
    } else {
      labelElement.dataset.swapping = 'out';
      swapTimer = setTimeout(() => {
        swapTimer = undefined;
        labelElement.textContent = currentLabel;
        animator.redraw();
        labelElement.dataset.swapping = 'in';
        swapFrame = requestAnimationFrame(() => { swapFrame = 0; labelElement.removeAttribute('data-swapping'); });
      }, 110);
    }
  };
  const setEffect = (effect: LoadingEffect): void => {
    if (currentEffect === effect && card.dataset.effect === effect) return;
    currentEffect = normalizeEffect(effect);
    card.dataset.effect = currentEffect;
    if (cardVisible) animator.start(true);
  };
  overlay.hidden = true;
  labelElement.textContent = currentLabel;
  setEffect(currentEffect);
  return {
    show: (showOptions = {}) => {
      if (destroyed) return;
      sequence += 1;
      clearDwell();
      clearReveal();
      const wasClosing = cancelExit();
      if (showOptions.effect) setEffect(showOptions.effect);
      if (showOptions.label !== undefined) setLabel(showOptions.label);
      const resetTimer = showOptions.resetTimer ?? true;
      if (resetTimer || !startedAt) startedAt = performance.now();
      visible = true;
      setStageActive(true);
      const delay = showOptions.delayMs ?? LOADING_INDICATOR_DELAY_MS;
      if (cardVisible || wasClosing || delay <= 0) reveal(resetTimer);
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
      if (!immediate && cardVisible && !animator.reducedMotion()) {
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
      const mode: RevealMode = cardVisible ? 'standard' : 'fast';
      visible = false;
      cardVisible = false;
      stopElapsed();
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
    setEffect,
    getEffect: () => currentEffect,
    isVisible: () => visible,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      sequence += 1;
      clearReveal();
      clearDwell();
      cancelExit();
      clearSwap();
      stopElapsed();
      animator.dispose();
      visible = false;
      cardVisible = false;
      overlay.hidden = true;
      setStageActive(false);
    },
  };
}
export interface EmbeddedLoader {
  readonly start: (effect?: LoadingEffect) => void; readonly stop: () => void;
  readonly setEffect: (effect: LoadingEffect) => void; readonly isVisible: () => boolean;
  readonly destroy: () => void;
}
export function createEmbeddedLoader(
  host: HTMLElement,
  options: { readonly effect?: LoadingEffect; readonly delayMs?: number } = {},
): EmbeddedLoader {
  const canvas = ensureElement(host, 'canvas', 'canvas', 'sg-loading-canvas');
  let effect = normalizeEffect(options.effect);
  let visible = false;
  let destroyed = false;
  let timer: Timer | null = null;
  const animator = createCanvasAnimator(canvas, host, () => effect, { compact: true });
  const stop = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    visible = false;
    host.hidden = true;
    animator.stop();
  };
  host.hidden = true;
  return {
    start: (nextEffect) => {
      if (destroyed) return;
      stop();
      if (nextEffect) effect = normalizeEffect(nextEffect);
      timer = setTimeout(() => {
        timer = null;
        if (destroyed) return;
        visible = true;
        host.hidden = false;
        animator.start(true);
      }, options.delayMs ?? LOADING_INDICATOR_DELAY_MS);
    },
    stop,
    setEffect: (nextEffect) => {
      effect = normalizeEffect(nextEffect);
      if (visible) animator.start(true);
    },
    isVisible: () => visible,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      stop();
      animator.dispose();
    },
  };
}
