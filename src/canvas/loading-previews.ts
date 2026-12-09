import type { LoadingEffect } from '../core/types';
import { normalizeLoadingEffect } from '../core/preference-values';
import { EFFECT_META, buildSlatLayout, drawLoadingEffectFrame } from './loading-effects';
import type { SlatLayout } from './loading-effects';

const RETURN_EASE_POWER = 2.4;

interface PreviewItem {
  readonly button: HTMLElement; readonly canvas: HTMLCanvasElement; readonly effect: LoadingEffect;
  enter: EventListener; leave: EventListener;
  focus: EventListener; blur: EventListener;
  layout: SlatLayout | null; mode: 'idle' | 'playing' | 'returning' | 'coasting';
  hovered: boolean; focused: boolean; phase: number; seconds: number; velocity: number;
  returnStart: number; returnDistance: number; returnElapsed: number; returnDuration: number;
  frameId: number | null; lastTimestamp: number;
}

function isFocusVisible(element: HTMLElement): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return false;
  }
}

export function mountLoadingEffectPreviews(container: HTMLElement): { destroy: () => void } {
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  const items: PreviewItem[] = [];
  const draw = (item: PreviewItem): void => {
    const rect = item.button.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(rect.width * dpr), height = Math.round(rect.height * dpr);
    if (!item.layout || item.canvas.width !== width || item.canvas.height !== height ||
      Math.abs(item.layout.width - rect.width) > 0.5 || Math.abs(item.layout.height - rect.height) > 0.5) {
      item.canvas.width = width;
      item.canvas.height = height;
      item.layout = buildSlatLayout(rect.width, rect.height, { rippleOriginRatio: 0.5 });
    }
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
        if (item.mode === 'coasting' && item.velocity <= 0.012) { item.velocity = 0; item.mode = 'idle'; }
      } else if (item.mode === 'playing') {
        item.velocity = Math.min(1, item.velocity + deltaSeconds * 5.8);
        item.phase = (item.phase + (deltaMs * item.velocity) / meta.periodMs) % 1;
      } else if (item.mode === 'returning') {
        item.returnElapsed += deltaMs;
        const progress = Math.min(1, item.returnElapsed / item.returnDuration);
        const eased = 1 - Math.pow(1 - progress, RETURN_EASE_POWER);
        item.phase = (item.returnStart + item.returnDistance * eased) % 1;
        item.velocity = Math.min(1, (RETURN_EASE_POWER * item.returnDistance / item.returnDuration)
          * (1 - progress) ** (RETURN_EASE_POWER - 1) * meta.periodMs);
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
      if (remainder < 0.004 && item.velocity < 0.15) {
        item.phase = midpoint; item.velocity = 0; item.mode = 'idle';
        stop(item); draw(item); return;
      }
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
    const effect = normalizeLoadingEffect(button.dataset.loadingEffect);
    const meta = EFFECT_META[effect];
    const item = { button, canvas, effect, layout: null, mode: 'idle', hovered: false, focused: false, phase: meta.midPhase ?? 0, seconds: meta.midSec ?? 1.45, velocity: 0, returnStart: 0, returnDistance: 0, returnElapsed: 0, returnDuration: 0, frameId: null, lastTimestamp: 0 } as PreviewItem;
    item.enter = () => { item.hovered = true; update(item); }; item.leave = () => { item.hovered = false; update(item); };
    item.focus = () => { item.focused = isFocusVisible(button); update(item); };
    item.blur = () => { item.focused = false; update(item); };
    button.addEventListener('pointerenter', item.enter); button.addEventListener('pointerleave', item.leave);
    button.addEventListener('focus', item.focus); button.addEventListener('blur', item.blur);
    items.push(item);
  }
  const redrawAll = (): void => items.forEach(draw);
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => {
    for (const entry of entries) {
      const item = items.find(({ button }) => entry.target === button);
      if (item) { item.layout = null; draw(item); }
    }
  }) : null;
  items.forEach((item) => resize?.observe(item.button));
  const theme = typeof MutationObserver === 'function' ? new MutationObserver(redrawAll) : null;
  theme?.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  const syncMotion = (): void => items.forEach(update);
  motion?.addEventListener('change', syncMotion);
  redrawAll();
  return { destroy: () => {
    resize?.disconnect(); theme?.disconnect(); motion?.removeEventListener('change', syncMotion);
    for (const item of items) {
      stop(item);
      item.button.removeEventListener('pointerenter', item.enter); item.button.removeEventListener('pointerleave', item.leave);
      item.button.removeEventListener('focus', item.focus); item.button.removeEventListener('blur', item.blur);
    }
  } };
}
