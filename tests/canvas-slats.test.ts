import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCubicBezier, invertEasing, sgSmoothstep } from '../src/canvas/easing';
import {
  BREATH_PERIOD_MS,
  DOT_INTRO_DELAY_MS,
  DOT_INTRO_DURATION_MS,
  DOT_SIZE,
  HALO_FALLBACK_STOPS,
  LABEL_INTRO_DELAY_MS,
  LABEL_INTRO_DURATION_MS,
  MAX_HALO_RADIUS,
  REDUCED_MOTION_PULSE,
  drawLoadingBreathFrame,
  evaluateHaloProfile,
  interleavedGradientNoise,
  quantizeDitheredAlpha,
  sampleBreathPulse,
  sampleDotIntro,
  sampleLabelIntro,
} from '../src/canvas/loading-effects';
import { fadeDetailSlats } from '../src/canvas/detail-dormant';
import { drawNetworkAtlas, fadeNetworkAtlas, hitNetworkAtlas, layoutNetworkAtlas, measureNetworkTrackRects } from '../src/canvas/network-track';
import { SLAT_WIDTH } from '../src/canvas/network-slats';
import { fadeWorldMap } from '../src/canvas/world-map-renderer';
import {
  GLOBAL_MIN_DWELL_MS,
  LOADING_INDICATOR_DELAY_MS,
  createGlobalLoader,
} from '../src/canvas/loading-controller';
const fadePaths = [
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

function createMockCanvasContext() {
  const fills: string[] = [];
  const gradients: Array<{ radius: number; stops: Array<[number, string]> }> = [];
  const rects: Array<{ x: number; y: number }> = [];
  let lastPath = { x: 0, y: 0 };
  const ctx = {
    clearRect: vi.fn(),
    setTransform: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn((x: number, y: number) => { lastPath = { x, y }; }),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    createRadialGradient: vi.fn((_x0: number, _y0: number, _r0: number, _x1: number, _y1: number, radius: number) => {
      const stops: Array<[number, string]> = [];
      gradients.push({ radius, stops });
      return { addColorStop: vi.fn((offset: number, color: string) => stops.push([offset, color])) };
    }),
    set fillStyle(value: string | CanvasGradient) {
      if (typeof value === 'string') {
        fills.push(value);
        rects.push(lastPath);
      }
    },
    fill: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  return { ctx, fills, gradients, rects };
}

describe('loading breath renderer', () => {
  it('samples a smooth 2800ms breathing pulse in [0, 1] with calm trough dwell', () => {
    expect(BREATH_PERIOD_MS).toBe(2800);
    expect(sampleBreathPulse(0)).toBeCloseTo(0, 6);
    expect(sampleBreathPulse(BREATH_PERIOD_MS * 0.5)).toBeCloseTo(1, 6);
    expect(sampleBreathPulse(BREATH_PERIOD_MS)).toBeCloseTo(0, 6);
    expect(sampleBreathPulse(BREATH_PERIOD_MS * 0.125)).toBeLessThan(0.1);
    expect(sampleBreathPulse(BREATH_PERIOD_MS * 0.25)).toBeLessThan(0.5);
    expect(sampleBreathPulse(-100)).toBeCloseTo(sampleBreathPulse(BREATH_PERIOD_MS - 100), 6);
  });

  it.each([true, false] as const)('reveals slats only as pulse rises and skips center overlap (dark=%s)', (isDark) => {
    const trough = createMockCanvasContext();
    drawLoadingBreathFrame(trough.ctx, { width: 800, height: 600, dotX: 400, dotY: 286, isDark, pulse: 0 });
    expect(trough.fills).toHaveLength(1);
    expect(trough.gradients).toHaveLength(1);
    expect(trough.gradients[0]!.radius).toBe(MAX_HALO_RADIUS);
    expect(trough.gradients[0]!.stops).toHaveLength(HALO_FALLBACK_STOPS + 1);

    const peak = createMockCanvasContext();
    drawLoadingBreathFrame(peak.ctx, { width: 800, height: 600, dotX: 400, dotY: 286, isDark, pulse: 1 });
    expect(peak.fills.length).toBeGreaterThan(20);
    expect(peak.gradients).toHaveLength(1);
    expect(peak.gradients[0]!.radius).toBe(MAX_HALO_RADIUS);
    expect(peak.gradients[0]!.stops.at(-1)![1]).toContain(', 0.0000)');

    const dotFill = peak.fills.at(-1)!;
    const troughDotFill = trough.fills.at(-1)!;
    expect(dotFill).toContain(isDark ? '226, 228, 236' : '68, 70, 82');
    expect(troughDotFill).toContain(isDark ? '166, 168, 178' : '108, 110, 122');

    // No slat fill should share the exact center cell coordinate (dotX - slatSize/2).
    const slatLefts = peak.rects.slice(0, -1).map((r) => `${Math.round(r.x * 10)}:${Math.round(r.y * 10)}`);
    expect(slatLefts).not.toContain(`${Math.round((400 - 2.75) * 10)}:${Math.round((286 - 2.75) * 10)}`);
    expect(peak.rects.at(-1)!.x).toBeCloseTo(400 - DOT_SIZE * 0.5 + 1.5, 4);
  });

  it('keeps background slats symmetric around the center dot with no label cutout', () => {
    const frame = createMockCanvasContext();
    drawLoadingBreathFrame(frame.ctx, { width: 800, height: 600, dotX: 400, dotY: 286, isDark: true, pulse: 1 });
    const parseAlpha = (rgba: string) => Number(rgba.match(/([\d.]+)\)$/)?.[1] ?? '0');
    const slatRadius = Math.max(0.6, 0.25 * 5.5 * 0.5);
    const alphaAt = (dx: number, dy: number) => {
      const idx = frame.rects.slice(0, -1).findIndex(
        (r) => Math.abs(r.x - (400 + dx - 2.75 + slatRadius)) < 0.2 && Math.abs(r.y - (286 + dy - 2.75)) < 0.2,
      );
      return idx >= 0 ? parseAlpha(frame.fills[idx]!) : -1;
    };
    const left = alphaAt(-8, 0);
    const right = alphaAt(8, 0);
    const aboveNear = alphaAt(0, -7.3);
    const belowNear = alphaAt(0, 7.3);
    const aboveLabel = alphaAt(0, -29.2);
    const behindLabel = alphaAt(0, 29.2);
    expect(left).toBeGreaterThan(0);
    expect(Math.abs(left - right)).toBeLessThan(0.01);
    expect(Math.abs(aboveNear - belowNear)).toBeLessThan(0.01);
    expect(behindLabel).toBeGreaterThan(0);
    expect(Math.abs(aboveLabel - behindLabel)).toBeLessThan(0.01);
  });

  it('uses a monotonic dual-Gaussian halo profile that vanishes smoothly at MAX_HALO_RADIUS', () => {
    const center = evaluateHaloProfile(0);
    expect(center.inner).toBe(1);
    expect(center.outer).toBe(1);
    let prevInner = center.inner;
    let prevOuter = center.outer;
    for (let r = 1; r <= MAX_HALO_RADIUS; r += 1) {
      const next = evaluateHaloProfile(r);
      expect(next.inner).toBeLessThanOrEqual(prevInner);
      expect(next.outer).toBeLessThanOrEqual(prevOuter);
      prevInner = next.inner;
      prevOuter = next.outer;
    }
    expect(evaluateHaloProfile(MAX_HALO_RADIUS)).toEqual({ inner: 0, outer: 0 });
    expect(evaluateHaloProfile(MAX_HALO_RADIUS + 10)).toEqual({ inner: 0, outer: 0 });
  });

  it('produces deterministic unbiased IGN dithering with strict zero floor', () => {
    expect(quantizeDitheredAlpha(0, 0.99)).toBe(0);
    expect(quantizeDitheredAlpha(0.001 / 255, 0.99)).toBe(0);
    const target = 0.006; // ~1.53 / 255: well inside the 8-bit banding zone.
    let sum = 0;
    let lowCount = 0;
    let highCount = 0;
    const total = 4096;
    for (let y = 0; y < 64; y += 1) {
      for (let x = 0; x < 64; x += 1) {
        const n = interleavedGradientNoise(x, y);
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThan(1);
        expect(n).toBe(interleavedGradientNoise(x, y));
        const q = quantizeDitheredAlpha(target, n);
        sum += q;
        if (q === 1) lowCount += 1;
        if (q === 2) highCount += 1;
      }
    }
    expect(lowCount).toBeGreaterThan(1000);
    expect(highCount).toBeGreaterThan(1000);
    expect(sum / total).toBeCloseTo(target * 255, 1);
  });

  it('renders the dithered halo through an offscreen sprite with pixel snapping when available', () => {
    const putImageData = vi.fn();
    const createImageData = vi.fn((w: number, h: number) => ({
      width: w, height: h, data: new Uint8ClampedArray(w * h * 4),
    } as ImageData));
    const drawImage = vi.fn();
    const mockMain = createMockCanvasContext();
    (mockMain.ctx as unknown as { drawImage: typeof drawImage; imageSmoothingEnabled: boolean }).drawImage = drawImage;
    (mockMain.ctx as unknown as { imageSmoothingEnabled: boolean }).imageSmoothingEnabled = true;

    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
      createImageData,
      putImageData,
    } as unknown as CanvasRenderingContext2D));

    try {
      drawLoadingBreathFrame(mockMain.ctx, { width: 800, height: 600, dotX: 400.3, dotY: 286.2, isDark: true, pulse: 0.5, dpr: 2 });
      expect(drawImage).toHaveBeenCalledOnce();
      expect(putImageData).toHaveBeenCalledOnce();
      const imageData = putImageData.mock.calls[0]![0] as ImageData;
      // Dark halo RGB is pure white (255, 255, 255) across every pixel.
      expect([imageData.data[0], imageData.data[1], imageData.data[2]]).toEqual([255, 255, 255]);
      // Corner pixel outside MAX_HALO_RADIUS stays strictly transparent.
      expect(imageData.data[3]).toBe(0);
      // Center pixel carries non-zero quantized alpha.
      const centerIdx = (Math.floor(imageData.height / 2) * imageData.width + Math.floor(imageData.width / 2)) * 4 + 3;
      expect(imageData.data[centerIdx]!).toBeGreaterThan(10);
      // Drawing restores imageSmoothingEnabled after the 1:1 physical blit.
      expect((mockMain.ctx as unknown as { imageSmoothingEnabled: boolean }).imageSmoothingEnabled).toBe(true);
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('samples monotonic dot and label intro envelopes with label lagging behind dot', () => {
    expect(DOT_INTRO_DELAY_MS).toBe(60);
    expect(DOT_INTRO_DURATION_MS).toBe(680);
    expect(LABEL_INTRO_DELAY_MS).toBe(140);
    expect(LABEL_INTRO_DURATION_MS).toBe(620);
    expect(sampleDotIntro(0)).toBe(0);
    expect(sampleDotIntro(DOT_INTRO_DELAY_MS)).toBe(0);
    expect(sampleLabelIntro(0)).toBe(0);
    expect(sampleLabelIntro(LABEL_INTRO_DELAY_MS)).toBe(0);

    let prevDot = 0;
    let prevLabel = 0;
    for (let ms = 0; ms <= 800; ms += 20) {
      const dot = sampleDotIntro(ms);
      const label = sampleLabelIntro(ms);
      expect(dot).toBeGreaterThanOrEqual(prevDot);
      expect(label).toBeGreaterThanOrEqual(prevLabel);
      if (ms > DOT_INTRO_DELAY_MS && ms < LABEL_INTRO_DELAY_MS + LABEL_INTRO_DURATION_MS) {
        expect(label).toBeLessThanOrEqual(dot);
      }
      prevDot = dot;
      prevLabel = label;
    }
    expect(sampleDotIntro(DOT_INTRO_DELAY_MS + DOT_INTRO_DURATION_MS)).toBe(1);
    expect(sampleLabelIntro(LABEL_INTRO_DELAY_MS + LABEL_INTRO_DURATION_MS)).toBe(1);
    expect(sampleLabelIntro(GLOBAL_MIN_DWELL_MS)).toBeGreaterThan(0.38);
    expect(sampleLabelIntro(GLOBAL_MIN_DWELL_MS)).toBeLessThan(0.48);
  });

  it('clears completely at intro=0 and scales slats, halo, and dot proportionally during intro', () => {
    const parseAlpha = (rgba: string) => Number(rgba.match(/([\d.]+)\)$/)?.[1] ?? '0');
    const blank = createMockCanvasContext();
    drawLoadingBreathFrame(blank.ctx, { width: 800, height: 600, dotX: 400, dotY: 286, isDark: true, pulse: 1, intro: 0 });
    expect(blank.ctx.clearRect).toHaveBeenCalledOnce();
    expect(blank.fills).toHaveLength(0);
    expect(blank.gradients).toHaveLength(0);

    const half = createMockCanvasContext();
    const full = createMockCanvasContext();
    const omitted = createMockCanvasContext();
    drawLoadingBreathFrame(half.ctx, { width: 800, height: 600, dotX: 400, dotY: 286, isDark: true, pulse: 1, intro: 0.5 });
    drawLoadingBreathFrame(full.ctx, { width: 800, height: 600, dotX: 400, dotY: 286, isDark: true, pulse: 1, intro: 1 });
    drawLoadingBreathFrame(omitted.ctx, { width: 800, height: 600, dotX: 400, dotY: 286, isDark: true, pulse: 1 });

    expect(parseAlpha(half.fills.at(-1)!)).toBeCloseTo(parseAlpha(full.fills.at(-1)!) * 0.5, 2);
    expect(parseAlpha(half.gradients[0]!.stops[0]![1])).toBeCloseTo(parseAlpha(full.gradients[0]!.stops[0]![1]) * 0.5, 3);
    expect(omitted.fills).toEqual(full.fills);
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

  it('composites 4-edge world map and split/stacked atlas fades with destination-out and restores on throw', () => {
    const frames = Array.from({ length: 12 }, (_, index) => ({
      time: `12:00:${String(index).padStart(2, '0')}`,
      up: index + 1,
      down: (index + 1) * 2,
      byNode: new Map(),
    }));
    const splitMeta = layoutNetworkAtlas({
      width: 920,
      height: 200,
      upRect: { left: 18, top: 82, width: 426, height: 90 },
      downRect: { left: 476, top: 82, width: 426, height: 90 },
      frames,
    })!;
    const stackedMeta = layoutNetworkAtlas({
      width: 350,
      height: 310,
      upRect: { left: 15, top: 76, width: 320, height: 74 },
      downRect: { left: 15, top: 204, width: 320, height: 74 },
      frames,
    })!;
    const splitHeroMeta = layoutNetworkAtlas({
      width: 1440,
      height: 280,
      upRect: { left: 28, top: 120, width: 670, height: 106 },
      downRect: { left: 734, top: 120, width: 670, height: 106 },
      frames,
      edgeFade: true,
    })!;
    const stackedHeroMeta = layoutNetworkAtlas({
      width: 390,
      height: 390,
      upRect: { left: 20, top: 124, width: 350, height: 80 },
      downRect: { left: 20, top: 256, width: 350, height: 80 },
      frames,
      edgeFade: true,
    })!;
    const extraFades = [
      ['worldMap', 4, (ctx: CanvasRenderingContext2D) => fadeWorldMap(ctx, 1000, 420)],
      ['atlasSplit', 6, (ctx: CanvasRenderingContext2D) => fadeNetworkAtlas(ctx, splitMeta, 'dark')],
      ['atlasStacked', 5, (ctx: CanvasRenderingContext2D) => fadeNetworkAtlas(ctx, stackedMeta, 'light')],
      ['heroSplit', 6, (ctx: CanvasRenderingContext2D) => fadeNetworkAtlas(ctx, splitHeroMeta, 'dark')],
      ['heroStacked', 5, (ctx: CanvasRenderingContext2D) => fadeNetworkAtlas(ctx, stackedHeroMeta, 'light')],
    ] as const;
    for (const [, count, fade] of extraFades) {
      const calls: string[] = [];
      const context = {
        save: () => calls.push('save'),
        restore: () => calls.push('restore'),
        createLinearGradient: () => { calls.push('gradient'); return { addColorStop: vi.fn() }; },
        set fillStyle(_v: string | CanvasGradient) {},
        fillRect: vi.fn(),
        set globalCompositeOperation(v: GlobalCompositeOperation) { calls.push(v); },
      } as unknown as CanvasRenderingContext2D;
      fade(context);
      expect(calls).toEqual(['save', 'destination-out', ...Array<string>(count).fill('gradient'), 'restore']);

      const restore = vi.fn();
      const throwing = {
        save: vi.fn(),
        restore,
        createLinearGradient: () => { throw new Error('boom'); },
        set globalCompositeOperation(_v: GlobalCompositeOperation) {},
      } as unknown as CanvasRenderingContext2D;
      expect(() => fade(throwing)).toThrow('boom');
      expect(restore).toHaveBeenCalledOnce();
    }
  });

  it('aligns full-bleed atlas slats, keeps 14px headroom, supports hit testing and draws dual guides', () => {
    const frames = Array.from({ length: 12 }, (_, index) => ({
      time: `12:00:${String(index).padStart(2, '0')}`,
      up: index + 1,
      down: (index + 1) * 2,
      byNode: new Map(),
    }));
    const upRect = { left: 18, top: 82, width: 426, height: 90 };
    const downRect = { left: 476, top: 82, width: 426, height: 90 };
    const meta = layoutNetworkAtlas({ width: 920, height: 200, upRect, downRect, frames, windowFrames: 12 });
    expect(meta).not.toBeNull();
    expect(meta!.layout).toBe('split');
    expect(meta!.originX).toBeCloseTo((meta!.pitchX - SLAT_WIDTH) * 0.5, 6);
    expect(meta!.up.barTopY - upRect.top).toBeGreaterThanOrEqual(14);
    expect(meta!.down.barTopY - downRect.top).toBeGreaterThanOrEqual(14);
    expect(meta!.up.startLabel).toBe('12:00:00');
    expect(meta!.up.endLabel).toBe('12:00:11');
    expect(meta!.down.samples.slice(-12)).toEqual(frames.map((item) => item.down));

    expect(hitNetworkAtlas(upRect.left + 20, upRect.top + 40, meta!).direction).toBe('up');
    expect(hitNetworkAtlas(downRect.left + 20, downRect.top + 40, meta!).direction).toBe('down');
    expect(hitNetworkAtlas(upRect.left + upRect.width + 10, upRect.top + 40, meta!)).toEqual({ direction: null, column: -1 });

    const ctx = {
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      fill: vi.fn(),
      fillRect: vi.fn(),
      stroke: vi.fn(),
      setLineDash: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      globalCompositeOperation: 'source-over',
    } as unknown as CanvasRenderingContext2D;
    drawNetworkAtlas(ctx, meta!, 'dark', { direction: 'up', column: meta!.up.plotColumns - 1 });
    expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 920, 200);
    expect(ctx.stroke).toHaveBeenCalledTimes(6);
  });

  it('uses one vertical scale for stacked network tracks', () => {
    const frames = Array.from({ length: 12 }, (_, index) => ({
      time: `12:00:${String(index).padStart(2, '0')}`,
      up: index + 1,
      down: (index + 1) * 2,
      byNode: new Map(),
    }));
    const meta = layoutNetworkAtlas({
      width: 350,
      height: 310,
      upRect: { left: 15, top: 76, width: 320, height: 90 },
      downRect: { left: 15, top: 204, width: 320, height: 80 },
      frames,
      windowFrames: 12,
    })!;
    expect(meta.layout).toBe('stacked');
    expect(meta.up.barRows).toBe(8);
    expect(meta.down.barRows).toBe(8);
    expect(meta.up.tickTops[1] - meta.up.tickTops[0]).toBeCloseTo(meta.down.tickTops[1] - meta.down.tickTops[0], 6);
  });

  it('maps transformed track rectangles back to host layout coordinates', () => {
    const host = document.createElement('div');
    const upStage = document.createElement('div');
    const downStage = document.createElement('div');
    Object.defineProperties(host, {
      offsetWidth: { value: 400 },
      offsetHeight: { value: 400 },
    });
    Object.defineProperties(upStage, {
      offsetWidth: { value: 180 },
      offsetHeight: { value: 90 },
      offsetLeft: { value: 20 },
      offsetTop: { value: 40 },
    });
    Object.defineProperties(downStage, {
      offsetWidth: { value: 180 },
      offsetHeight: { value: 90 },
      offsetLeft: { value: 20 },
      offsetTop: { value: 160 },
    });
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 380, 380));
    vi.spyOn(upStage, 'getBoundingClientRect').mockReturnValue(new DOMRect(19, 38, 171, 85.5));
    vi.spyOn(downStage, 'getBoundingClientRect').mockReturnValue(new DOMRect(19, 152, 171, 85.5));
    expect(measureNetworkTrackRects(upStage, downStage, host, 400, 400)).toEqual({
      upRect: { left: 20, top: 40, width: 180, height: 90 },
      downRect: { left: 20, top: 160, width: 180, height: 90 },
    });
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
    vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
      query === '(forced-colors: active)' ? createMotionQuery() : motionQuery);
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

  it('renders frameless dot + label without card or elapsed counter, toggling canvas-active fallback', () => {
    const overlay = createOverlay();
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    const loader = createGlobalLoader(overlay, { label: '正在连接 Komari' });
    expect(overlay.querySelector('.sg-loading-card')).toBeNull();
    expect(overlay.querySelector('.sg-loading-elapsed')).toBeNull();
    const canvas = overlay.querySelector('.sg-loading-canvas');
    const state = overlay.querySelector<HTMLElement>('[data-slot="loading-state"].sg-loading-state');
    const dot = state?.querySelector('.sg-loading-dot');
    const label = state?.querySelector('.sg-loading-label');
    expect(canvas?.parentElement).toBe(overlay);
    expect(dot?.nextElementSibling).toBe(label);
    expect(label?.textContent).toBe('正在连接 Komari');

    loader.show({ delayMs: 0 });
    expect(state?.hasAttribute('data-canvas-active')).toBe(false);

    const mock = createMockCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mock.ctx);
    loader.show({ delayMs: 0, resetTimer: false });
    expect(state?.getAttribute('data-canvas-active')).toBe('true');
    expect(mock.ctx.clearRect).toHaveBeenCalled();

    loader.destroy();
    expect(state?.hasAttribute('data-canvas-active')).toBe(false);
  });

  it('draws a single static reduced-motion frame without starting requestAnimationFrame', () => {
    motionQuery = createMotionQuery(true);
    const mock = createMockCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mock.ctx);
    const overlay = createOverlay();
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    const loader = createGlobalLoader(overlay, { label: 'Syncing live telemetry' });
    loader.show({ delayMs: 0 });
    expect(animationFrame).not.toHaveBeenCalled();
    expect(mock.gradients).toHaveLength(1);
    expect(mock.gradients[0]!.radius).toBe(MAX_HALO_RADIUS);
    const centerStop = mock.gradients[0]!.stops[0]![1];
    expect(centerStop).toContain('rgba(76, 76, 84,');
    expect(mock.fills.length).toBeGreaterThan(10);
    // Verify reduced-motion uses static REDUCED_MOTION_PULSE rather than peak or trough.
    const expectedCenterAlpha = (0.018 + (0.11 - 0.018) * REDUCED_MOTION_PULSE) + (0.005 + (0.038 - 0.005) * REDUCED_MOTION_PULSE);
    expect(centerStop).toContain(expectedCenterAlpha.toFixed(4));
    const state = overlay.querySelector<HTMLElement>('[data-slot="loading-state"]')!;
    expect(state.style.getPropertyValue('--sg-dot-intro')).toBe('1');
    expect(state.style.getPropertyValue('--sg-label-intro')).toBe('1');
    expect(state.hasAttribute('data-intro-active')).toBe(false);
    loader.destroy();
  });

  it('starts blank and fades dot and label in via RAF, resetting on immediate replay and fallback mode', async () => {
    const frames: FrameRequestCallback[] = [];
    animationFrame.mockImplementation((cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    const tick = (ms: number) => {
      const cb = frames.pop();
      expect(cb).toBeTypeOf('function');
      cb!(ms);
    };
    const overlay = createOverlay();
    const loader = createGlobalLoader(overlay, { label: '正在连接 Komari' });
    const state = overlay.querySelector<HTMLElement>('[data-slot="loading-state"]')!;
    loader.show({ delayMs: 0 });
    expect(state.style.getPropertyValue('--sg-dot-intro')).toBe('0');
    expect(state.style.getPropertyValue('--sg-label-intro')).toBe('0');
    expect(state.dataset.introActive).toBe('true');

    // Works even with null 2D context so DOM fallback dot and label never stick at opacity 0.
    tick(420);
    expect(Number(state.style.getPropertyValue('--sg-dot-intro'))).toBeGreaterThan(0.4);
    expect(Number(state.style.getPropertyValue('--sg-label-intro'))).toBeGreaterThan(0.38);
    expect(state.dataset.introActive).toBe('true');

    const setProp = vi.spyOn(state.style, 'setProperty');
    tick(800);
    expect(state.style.getPropertyValue('--sg-dot-intro')).toBe('1');
    expect(state.style.getPropertyValue('--sg-label-intro')).toBe('1');
    expect(state.hasAttribute('data-intro-active')).toBe(false);
    setProp.mockClear();
    tick(1200);
    expect(setProp).not.toHaveBeenCalled();

    // Synchronous immediate hide + replay resets back to blank intro.
    vi.setSystemTime(1500);
    await loader.hide({ immediate: true });
    loader.show({ delayMs: 0, resetTimer: true });
    expect(state.style.getPropertyValue('--sg-dot-intro')).toBe('0');
    expect(state.style.getPropertyValue('--sg-label-intro')).toBe('0');
    expect(state.dataset.introActive).toBe('true');
    tick(2300);
    expect(state.style.getPropertyValue('--sg-dot-intro')).toBe('1');
    expect(state.style.getPropertyValue('--sg-label-intro')).toBe('1');
    expect(state.hasAttribute('data-intro-active')).toBe(false);
    loader.destroy();
  });
});
