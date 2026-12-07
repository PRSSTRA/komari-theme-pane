import type { LoadingEffect } from '../core/types';
import { EFFECT_META, buildSlatLayout, drawLoadingEffectFrame, normalizeEffect } from './loading-effects';
import type { LayoutOptions, SlatLayout } from './loading-effects';
export const LOADING_INDICATOR_DELAY_MS = 120;
export const GLOBAL_MIN_DWELL_MS = 420;
const RETURN_EASE_POWER = 2.4;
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
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const currentEffect = effect();
    const meta = EFFECT_META[currentEffect];
    const elapsed = Math.max(0, now - origin);
    drawLoadingEffectFrame(ctx, layout, {
      effect: currentEffect, isDark: document.documentElement.classList.contains('dark'),
      phase: (elapsed % meta.periodMs) / meta.periodMs,
      simSec: motion?.matches ? (meta.midSec ?? 1.45) : elapsed / 1000,
      staticReduced: motion?.matches ?? false, textVignette: vignette?.(width) ?? null,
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
  const redraw = (): void => { layout = null; draw(); };
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(redraw) : null;
  resizeObserver?.observe(bounds);
  const themeObserver = typeof MutationObserver === 'function' ? new MutationObserver(() => draw()) : null;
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
  let dwellResolve: (() => void) | null = null;
  let elapsedTimer: ReturnType<typeof setInterval> | null = null;
  const vignette = (width: number): { startX: number; endX: number } => {
    const startX = Math.max(0, labelElement.offsetLeft || Math.min(50, width * 0.22));
    const span = Math.max(24, Math.min((labelElement.offsetWidth || 100) * 0.56, 60));
    return { startX, endX: Math.min(width, startX + span) };
  };
  const animator = createCanvasAnimator(canvas, card, () => currentEffect, {}, vignette);
  const clearReveal = (): void => {
    if (revealTimer !== null) clearTimeout(revealTimer);
    revealTimer = null;
  };
  const clearDwell = (): void => {
    if (dwellTimer !== null) clearTimeout(dwellTimer);
    dwellTimer = null;
    dwellResolve?.();
    dwellResolve = null;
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
    cardVisible = true;
    shownAt = performance.now();
    overlay.hidden = false;
    labelElement.textContent = currentLabel;
    if (options.statusElement) options.statusElement.textContent = currentLabel;
    updateElapsed();
    stopElapsed();
    elapsedTimer = setInterval(updateElapsed, 100);
    animator.start(resetAnimation);
  };
  const setLabel = (label: string): void => {
    currentLabel = String(label);
    labelElement.textContent = currentLabel;
    if (options.statusElement && cardVisible) options.statusElement.textContent = currentLabel;
    if (cardVisible) animator.redraw();
  };
  const setEffect = (effect: LoadingEffect): void => {
    currentEffect = normalizeEffect(effect);
    card.dataset.effect = currentEffect;
    if (cardVisible) animator.start(true);
  };
  overlay.hidden = true;
  setLabel(currentLabel);
  setEffect(currentEffect);
  return {
    show: (showOptions = {}) => {
      if (destroyed) return;
      sequence += 1;
      clearDwell();
      clearReveal();
      if (showOptions.effect) setEffect(showOptions.effect);
      if (showOptions.label !== undefined) setLabel(showOptions.label);
      const resetTimer = showOptions.resetTimer ?? true;
      if (resetTimer || !startedAt) startedAt = performance.now();
      visible = true;
      setStageActive(true);
      const delay = showOptions.delayMs ?? LOADING_INDICATOR_DELAY_MS;
      if (cardVisible || delay <= 0) reveal(resetTimer);
      else revealTimer = setTimeout(() => reveal(true), delay);
    },
    hide: async (hideOptions = {}) => {
      if (destroyed) return;
      const immediate = hideOptions.immediate ?? false;
      const ownSequence = immediate ? ++sequence : sequence;
      clearReveal();
      if (!immediate && cardVisible && !animator.reducedMotion()) {
        const remaining = Math.ceil(GLOBAL_MIN_DWELL_MS - (performance.now() - shownAt));
        if (remaining > 0) {
          await new Promise<void>((resolve) => {
            dwellResolve = resolve;
            dwellTimer = setTimeout(() => {
              dwellTimer = null;
              dwellResolve = null;
              resolve();
            }, remaining);
          });
          if (destroyed || ownSequence !== sequence) return;
        }
      }
      const mode: RevealMode = cardVisible ? 'standard' : 'fast';
      visible = false;
      cardVisible = false;
      stopElapsed();
      animator.stop();
      overlay.hidden = true;
      if (options.statusElement) options.statusElement.textContent = '';
      setStageActive(false, immediate ? undefined : mode);
      hideOptions.onReveal?.(immediate ? undefined : mode);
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
interface PreviewItem {
  readonly button: HTMLElement; readonly canvas: HTMLCanvasElement; readonly effect: LoadingEffect;
  enter: EventListener; leave: EventListener;
  focus: EventListener; blur: EventListener;
  layout: SlatLayout | null; mode: 'idle' | 'playing' | 'returning' | 'coasting';
  hovered: boolean; focused: boolean; phase: number; seconds: number; velocity: number;
  returnStart: number; returnDistance: number; returnElapsed: number; returnDuration: number;
  frameId: number | null; lastTimestamp: number;
}
export function mountLoadingEffectPreviews(container: HTMLElement): { redrawAll: () => void; destroy: () => void } {
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  const items: PreviewItem[] = [];
  const draw = (item: PreviewItem): void => {
    const rect = item.button.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    item.canvas.width = Math.round(rect.width * dpr);
    item.canvas.height = Math.round(rect.height * dpr);
    item.layout ??= buildSlatLayout(rect.width, rect.height, { rippleOriginRatio: 0.5 });
    const ctx = item.canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawLoadingEffectFrame(ctx, item.layout, { effect: item.effect, isDark: document.documentElement.classList.contains('dark'), phase: item.phase, simSec: item.seconds });
  };
  const stop = (item: PreviewItem): void => {
    if (item.frameId !== null) cancelAnimationFrame(item.frameId);
    item.frameId = null;
  };
  const loop = (item: PreviewItem): void => {
    if (item.frameId !== null || motion?.matches) return;
    item.lastTimestamp = performance.now();
    const step = (now: number): void => {
      const deltaMs = Math.min(64, Math.max(0, now - item.lastTimestamp)), deltaSeconds = deltaMs / 1000;
      item.lastTimestamp = now;
      const meta = EFFECT_META[item.effect];
      if (meta.isChart) {
        if (item.mode === 'playing') item.velocity = Math.min(1, item.velocity + deltaSeconds * 6.5);
        else if (item.mode === 'coasting') item.velocity *= Math.exp(-deltaSeconds * 3.8);
        else { item.frameId = null; return; }
        item.seconds += deltaSeconds * item.velocity;
        if (item.mode === 'coasting' && item.velocity <= 0.012) item.mode = 'idle';
      } else if (item.mode === 'playing') {
        item.velocity = Math.min(1, item.velocity + deltaSeconds * 5.8);
        item.phase = (item.phase + (deltaMs * item.velocity) / meta.periodMs) % 1;
      } else if (item.mode === 'returning') {
        item.returnElapsed += deltaMs;
        const progress = Math.min(1, item.returnElapsed / item.returnDuration);
        const eased = 1 - Math.pow(1 - progress, RETURN_EASE_POWER);
        item.phase = (item.returnStart + item.returnDistance * eased) % 1;
        if (progress >= 1) {
          item.phase = meta.midPhase ?? 0; item.velocity = 0; item.mode = 'idle';
        }
      } else { item.frameId = null; return; }
      draw(item);
      item.frameId = item.mode === 'idle' ? null : requestAnimationFrame(step);
    };
    item.frameId = requestAnimationFrame(step);
  };
  const update = (item: PreviewItem): void => {
    const meta = EFFECT_META[item.effect];
    if (motion?.matches) {
      stop(item); item.mode = 'idle'; item.velocity = 0;
      item.phase = meta.midPhase ?? 0; item.seconds = meta.midSec ?? 1.45; draw(item);
    } else if (item.hovered || item.focused) {
      item.mode = 'playing'; loop(item);
    } else if (item.mode === 'playing' && meta.isChart) {
      item.mode = item.velocity > 0.012 ? 'coasting' : 'idle';
    } else if (item.mode === 'playing') {
      const midpoint = meta.midPhase ?? 0;
      const remainder = (midpoint - item.phase + 1) % 1;
      item.returnStart = item.phase;
      item.returnDistance = remainder < 0.08 ? remainder + 1 : remainder;
      item.returnElapsed = 0;
      item.returnDuration = Math.max(420, Math.min(2400, (RETURN_EASE_POWER * item.returnDistance * meta.periodMs) / Math.max(0.28, item.velocity)));
      item.mode = 'returning';
    }
    if (item.mode !== 'idle') loop(item);
  };
  for (const button of container.querySelectorAll<HTMLElement>('[data-loading-effect]')) {
    const canvas = button.querySelector<HTMLCanvasElement>('canvas');
    if (!canvas) continue;
    const effect = normalizeEffect(button.dataset.loadingEffect);
    const meta = EFFECT_META[effect];
    const item = { button, canvas, effect, layout: null, mode: 'idle', hovered: false, focused: false, phase: meta.midPhase ?? 0, seconds: meta.midSec ?? 1.45, velocity: 0, returnStart: 0, returnDistance: 0, returnElapsed: 0, returnDuration: 0, frameId: null, lastTimestamp: 0 } as PreviewItem;
    item.enter = () => { item.hovered = true; update(item); }; item.leave = () => { item.hovered = false; update(item); };
    item.focus = () => { item.focused = true; update(item); }; item.blur = () => { item.focused = false; update(item); };
    button.addEventListener('pointerenter', item.enter); button.addEventListener('pointerleave', item.leave);
    button.addEventListener('focus', item.focus); button.addEventListener('blur', item.blur);
    items.push(item);
  }
  const redrawAll = (): void => items.forEach(draw);
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { items.forEach((item) => { item.layout = null; draw(item); }); }) : null;
  items.forEach((item) => resize?.observe(item.button));
  const theme = typeof MutationObserver === 'function' ? new MutationObserver(redrawAll) : null;
  theme?.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  const syncMotion = (): void => items.forEach(update);
  motion?.addEventListener('change', syncMotion);
  redrawAll();
  return { redrawAll, destroy: () => {
    resize?.disconnect(); theme?.disconnect(); motion?.removeEventListener('change', syncMotion);
    for (const item of items) {
      stop(item);
      item.button.removeEventListener('pointerenter', item.enter); item.button.removeEventListener('pointerleave', item.leave);
      item.button.removeEventListener('focus', item.focus); item.button.removeEventListener('blur', item.blur);
    }
  } };
}
