import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCubicBezier, invertEasing, sgSmoothstep } from '../src/canvas/easing';
import { EFFECT_META } from '../src/canvas/loading-effects';
import { LOADING_EFFECTS, normalizeLoadingEffect } from '../src/core/preference-values';
import { fadeDetailSlats } from '../src/canvas/detail-dormant';
import { fadeNetworkSlats } from '../src/canvas/network-slats';
import {
  GLOBAL_MIN_DWELL_MS,
  LOADING_INDICATOR_DELAY_MS,
  createGlobalLoader,
  mountLoadingEffectPreviews,
} from '../src/canvas/loading-controller';
const fadePaths = [
  ['network', 5, (context: CanvasRenderingContext2D) => fadeNetworkSlats(context, {
    width: 160, height: 200, upBarTopY: 45, upBaseLineY: 85,
    downHeaderY: 108, downBarTopY: 125, downBaseLineY: 175,
  }, 'dark')],
  ['detail', 4, (context: CanvasRenderingContext2D) => fadeDetailSlats(context, 160, 200, 60, 170, 'dark')],
] as const;

class ResizeObserverStub implements ResizeObserver {
  static instances: ResizeObserverStub[] = [];
  readonly disconnect = vi.fn();
  readonly observe = vi.fn();
  readonly unobserve = vi.fn();
  constructor(_callback: ResizeObserverCallback) {
    ResizeObserverStub.instances.push(this);
  }
}

function createMotionQuery(matches = false): MediaQueryList {
  return {
    matches,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  };
}

function createOverlay(): HTMLElement {
  const overlay = document.createElement('div');
  document.body.append(overlay);
  return overlay;
}

describe('Canvas easing', () => {
  it('keeps cubic-bezier endpoints exact and remains monotonic', () => {
    const easing = createCubicBezier(0.38, 0, 0.22, 1);
    expect(easing(0)).toBe(0);
    expect(easing(1)).toBe(1);
    let previous = easing(0);
    for (let step = 1; step <= 100; step += 1) {
      const value = easing(step / 100);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  it('inverts cubic-bezier values within numerical tolerance', () => {
    const easing = createCubicBezier(0.34, 0, 0.2, 1);
    for (const target of [0, 0.1, 0.24, 0.48, 0.9, 1]) {
      expect(easing(invertEasing(easing, target))).toBeCloseTo(target, 5);
    }
  });

  it('evaluates smoothstep boundaries and midpoint', () => {
    expect(sgSmoothstep(2, 6, 1)).toBe(0);
    expect(sgSmoothstep(2, 6, 4)).toBe(0.5);
    expect(sgSmoothstep(2, 6, 7)).toBe(1);
    expect(sgSmoothstep(3, 3, 2.9)).toBe(0);
    expect(sgSmoothstep(3, 3, 3)).toBe(1);
  });
});

describe('loading effects', () => {
  it('normalizes every supported effect and falls back to drive', () => {
    expect(LOADING_EFFECTS).toEqual(['drive', 'blade', 'radar', 'ripple', 'chart', 'telemetry']);
    for (const effect of LOADING_EFFECTS) {
      expect(normalizeLoadingEffect(effect.toUpperCase())).toBe(effect);
      expect(EFFECT_META[effect].periodMs).toBeGreaterThan(0);
    }
    expect(normalizeLoadingEffect('unknown')).toBe('drive');
    expect(normalizeLoadingEffect(null)).toBe('drive');
  });
});

describe('destination-out vignettes', () => {
  it.each(fadePaths)('composites all %s fades before restoring the context', (_name, count, fade) => {
    const calls: string[] = [];
    const addColorStop = vi.fn();
    const context = {
      save: () => calls.push('save'),
      restore: () => calls.push('restore'),
      createLinearGradient: () => {
        calls.push('gradient');
        return { addColorStop };
      },
      set fillStyle(_value: string | CanvasGradient) {},
      fillRect: vi.fn(),
      set globalCompositeOperation(value: GlobalCompositeOperation) {
        calls.push(value);
      },
    } as unknown as CanvasRenderingContext2D;
    fade(context);
    expect(calls).toEqual(['save', 'destination-out', ...Array<string>(count).fill('gradient'), 'restore']);
    expect(addColorStop.mock.calls.slice(0, 6)).toEqual([
      [0, 'rgba(0, 0, 0, 0.380)'], [0.22, 'rgba(0, 0, 0, 0.296)'],
      [0.48, 'rgba(0, 0, 0, 0.167)'], [0.72, 'rgba(0, 0, 0, 0.061)'],
      [0.88, 'rgba(0, 0, 0, 0.013)'], [1, 'rgba(0, 0, 0, 0.000)'],
    ]);
  });

  it.each(fadePaths)('restores the %s context when vignette drawing throws', (_name, _count, fade) => {
    const restore = vi.fn();
    const context = {
      save: vi.fn(),
      restore,
      createLinearGradient: () => { throw new Error('gradient failed'); },
      set globalCompositeOperation(_value: GlobalCompositeOperation) {},
    } as unknown as CanvasRenderingContext2D;
    expect(() => fade(context)).toThrow('gradient failed');
    expect(restore).toHaveBeenCalledOnce();
  });
});

describe('loading controllers', () => {
  let animationFrame: ReturnType<typeof vi.fn>;
  let cancelAnimationFrame: ReturnType<typeof vi.fn>;
  let motionQuery: MediaQueryList;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    document.body.replaceChildren();
    ResizeObserverStub.instances = [];
    motionQuery = createMotionQuery();
    animationFrame = vi.fn(() => 17);
    cancelAnimationFrame = vi.fn();
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    vi.stubGlobal('requestAnimationFrame', animationFrame);
    vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrame);
    vi.spyOn(window, 'matchMedia').mockReturnValue(motionQuery);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const installOpacityExit = (overlay: HTMLElement) => {
    let finish: () => void = () => {};
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    const cancel = vi.fn();
    const animation = { transitionProperty: 'opacity', finished, cancel } as unknown as Animation;
    Object.defineProperty(overlay, 'getAnimations', { configurable: true, value: () => [animation] });
    return { cancel, finish };
  };

  it('delays the global indicator by 120ms', () => {
    const overlay = createOverlay();
    const loader = createGlobalLoader(overlay);
    loader.show();
    expect(LOADING_INDICATOR_DELAY_MS).toBe(120);
    expect(overlay.hidden).toBe(true);
    vi.advanceTimersByTime(119);
    expect(overlay.hidden).toBe(true);
    vi.advanceTimersByTime(1);
    expect(overlay.hidden).toBe(false);
    loader.destroy();
  });

  it.each([
    ['default', undefined],
    ['reset', true],
    ['preserved', false],
  ] as const)('does not restart minimum dwell when a visible loader is shown with %s timing', async (_name, resetTimer) => {
    const overlay = createOverlay();
    const loader = createGlobalLoader(overlay);
    loader.show({ delayMs: 0 });
    vi.advanceTimersByTime(300);
    loader.show(resetTimer === undefined ? { delayMs: 0 } : { delayMs: 0, resetTimer });
    const hidden = loader.hide();
    vi.advanceTimersByTime(119);
    expect(overlay.hidden).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await hidden;
    expect(overlay.hidden).toBe(true);
  });

  it('shares one dwell wait across concurrent hides and settles both callers', async () => {
    const overlay = createOverlay();
    const loader = createGlobalLoader(overlay);
    loader.show({ delayMs: 0 });
    vi.advanceTimersByTime(300);
    const first = loader.hide();
    const timerCount = vi.getTimerCount();
    const second = loader.hide();
    expect(vi.getTimerCount()).toBe(timerCount);
    let firstSettled = false, secondSettled = false;
    void first.then(() => { firstSettled = true; });
    void second.then(() => { secondSettled = true; });
    await vi.advanceTimersByTimeAsync(120);
    await Promise.resolve();
    expect(firstSettled).toBe(true);
    expect(secondSettled).toBe(true);
    await Promise.all([first, second]);
    expect(overlay.hidden).toBe(true);
  });

  it.each(['destroy', 'immediate hide'] as const)('settles a pending dwell when interrupted by %s', async (action) => {
    const overlay = createOverlay();
    const loader = createGlobalLoader(overlay);
    loader.show({ delayMs: 0 });
    vi.advanceTimersByTime(100);
    const pending = loader.hide();
    let settled = false;
    void pending.then(() => { settled = true; });
    if (action === 'destroy') loader.destroy();
    else await loader.hide({ immediate: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(true);
    await pending;
    expect(vi.getTimerCount()).toBe(0);
    expect(overlay.hidden).toBe(true);
  });

  it('hides only after the standard opacity exit finishes', async () => {
    const overlay = createOverlay();
    const exit = installOpacityExit(overlay);
    const loader = createGlobalLoader(overlay);
    loader.show({ delayMs: 0 });
    vi.advanceTimersByTime(GLOBAL_MIN_DWELL_MS);
    await loader.hide();
    expect(overlay.hidden).toBe(false);
    expect(overlay.hasAttribute('data-closing')).toBe(true);
    exit.finish();
    await Promise.resolve();
    expect(overlay.hidden).toBe(true);
  });

  it('cancels an opacity exit when shown again', async () => {
    const overlay = createOverlay();
    const exit = installOpacityExit(overlay);
    const loader = createGlobalLoader(overlay);
    loader.show({ delayMs: 0 });
    vi.advanceTimersByTime(GLOBAL_MIN_DWELL_MS);
    await loader.hide();
    loader.show({ delayMs: 0, resetTimer: false });
    expect(exit.cancel).toHaveBeenCalledOnce();
    expect(overlay.hidden).toBe(false);
    expect(overlay.hasAttribute('data-closing')).toBe(false);
    exit.finish();
    await Promise.resolve();
    expect(overlay.hidden).toBe(false);
  });

  it('cancels global RAF, timers, observers, and motion listeners on destroy', () => {
    const overlay = createOverlay();
    const loader = createGlobalLoader(overlay);
    loader.show({ delayMs: 0 });
    expect(animationFrame).toHaveBeenCalled();
    loader.destroy();
    expect(cancelAnimationFrame).toHaveBeenCalledWith(17);
    expect(ResizeObserverStub.instances[0]?.disconnect).toHaveBeenCalledOnce();
    expect(motionQuery.removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(animationFrame).toHaveBeenCalledTimes(1);
  });

  it('keeps click focus idle but lets focus-visible drive the preview', () => {
    const container = document.createElement('div');
    container.innerHTML = '<button data-loading-effect="drive"><canvas></canvas></button>';
    const button = container.querySelector('button');
    if (!button) throw new Error('preview button missing');
    const focusVisible = vi.spyOn(button, 'matches').mockReturnValue(false);
    mountLoadingEffectPreviews(container);
    button.dispatchEvent(new Event('focus'));
    expect(animationFrame).not.toHaveBeenCalled();
    focusVisible.mockReturnValue(true);
    button.dispatchEvent(new Event('focus'));
    expect(animationFrame).toHaveBeenCalledOnce();
  });

  it('cancels a pending preview frame when pointer leaves before progress starts', () => {
    const container = document.createElement('div');
    container.innerHTML = '<button data-loading-effect="drive"><canvas></canvas></button>';
    const button = container.querySelector('button');
    if (!button) throw new Error('preview button missing');
    vi.spyOn(button, 'matches').mockReturnValue(false);
    mountLoadingEffectPreviews(container);
    button.dispatchEvent(new Event('focus'));
    button.dispatchEvent(new Event('pointerenter'));
    expect(animationFrame).toHaveBeenCalledOnce();
    button.dispatchEvent(new Event('pointerleave'));
    expect(cancelAnimationFrame).toHaveBeenCalledWith(17);
    expect(animationFrame).toHaveBeenCalledOnce();
  });

  it('removes preview listeners and cancels its RAF on destroy', () => {
    const container = document.createElement('div');
    container.innerHTML = '<button data-loading-effect="drive"><canvas></canvas></button>';
    document.body.append(container);
    const button = container.querySelector('button');
    if (!button) throw new Error('preview button missing');
    const previews = mountLoadingEffectPreviews(container);
    button.dispatchEvent(new Event('pointerenter'));
    expect(animationFrame).toHaveBeenCalledOnce();
    previews.destroy();
    expect(cancelAnimationFrame).toHaveBeenCalledWith(17);
    button.dispatchEvent(new Event('pointerenter'));
    expect(animationFrame).toHaveBeenCalledOnce();
    expect(motionQuery.removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
  });
});
