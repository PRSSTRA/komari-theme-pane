import { describe, expect, it, vi } from 'vitest';
import type { LiveNetworkFrame, ResolvedTheme } from '../src/core/types';
import {
  drawNetworkSlats,
  fadeNetworkSlats,
  formatNetworkRateTick,
  hitNetworkSlats,
  networkColumnAtX,
  networkTimeAxis,
  networkValueTickTops,
  type NetworkSlatsMeta,
} from '../src/canvas/network-slats';
import {
  drawDetailSlats,
  detailPlotHeight,
  fadeDetailSlats,
  layoutPingTracks,
  loadColumnTops,
  pingCellKind,
} from '../src/canvas/detail-load-ping';
import {
  DetailTransitionController,
  type DetailTransitionClock,
  type DetailTransitionFrame,
} from '../src/canvas/detail-transitions';
import type { HistoryBuckets, PingSeriesSample } from '../src/core/history';

function recordingContext(calls: string[] = []): CanvasRenderingContext2D {
  const gradient = { addColorStop: vi.fn() } as unknown as CanvasGradient;
  return {
    save: () => { calls.push('save'); },
    restore: () => { calls.push('restore'); },
    createLinearGradient: (...points: number[]) => {
      calls.push('fillEasedVignette', `gradient:${points.map((point) => Number(point.toFixed(3))).join(',')}`);
      return gradient;
    },
    clearRect: vi.fn(),
    fillRect: () => { calls.push('fillRect'); },
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: () => { calls.push('stroke'); },
    setLineDash: vi.fn(),
    set fillStyle(value: string | CanvasGradient | CanvasPattern) {
      if (typeof value === 'string') calls.push(`fillStyle:${value}`);
    },
    set strokeStyle(_value: string | CanvasGradient | CanvasPattern) {},
    set lineWidth(_value: number) {},
    set globalAlpha(value: number) { calls.push(`globalAlpha:${value}`); },
    set globalCompositeOperation(value: GlobalCompositeOperation) { calls.push(value); },
  } as unknown as CanvasRenderingContext2D;
}

function networkMeta(detail = true): NetworkSlatsMeta {
  const frames: LiveNetworkFrame[] = Array.from({ length: 24 }, (_, index) => ({
    time: `12:00:${String(index).padStart(2, '0')}`,
    up: index + 1,
    down: index + 2,
    byNode: new Map([['node-1', { up: index + 1, down: index + 2 }]]),
  }));
  const meta = drawNetworkSlats(recordingContext(), {
    width: 320,
    height: 260,
    topClearY: 38,
    frames,
    theme: 'dark',
    detail,
    nodeId: 'node-1',
  });
  if (!meta) throw new Error('expected network layout');
  return meta;
}

function buckets(count: number): HistoryBuckets {
  return {
    starts: Array.from({ length: count }, (_, index) => index),
    ends: Array.from({ length: count }, (_, index) => index + 1),
    columns: null,
  };
}

function pingSeries(id: number, values: Array<number | null>, losses: Array<number | null>): PingSeriesSample {
  return {
    id,
    name: `route-${id}`,
    latest: null,
    recordTimesOnly: false,
    avgLoss: 0,
    maxLatency: Math.max(0, ...values.map((value) => value ?? 0)),
    buckets: buckets(values.length),
    values,
    losses,
  };
}

describe('Micro Slats destination-out fades', () => {
  for (const theme of ['dark', 'light'] satisfies ResolvedTheme[]) {
    it(`fades network slats in strict order for ${theme}`, () => {
      const calls: string[] = [];
      const meta = networkMeta();
      fadeNetworkSlats(recordingContext(calls), meta, theme);
      expect(calls[0]).toBe('save');
      expect(calls[1]).toBe('destination-out');
      expect(calls.slice(2, -1)).toContain('fillEasedVignette');
      expect(calls.slice(2, -1)).toContain('fillRect');
      expect(calls.at(-1)).toBe('restore');
    });

    it(`fades detail slats in strict order for ${theme}`, () => {
      const calls: string[] = [];
      fadeDetailSlats(recordingContext(calls), 320, 240, 24, 210, theme, {
        start: 100,
        end: 116,
      });
      expect(calls[0]).toBe('save');
      expect(calls[1]).toBe('destination-out');
      expect(calls.slice(2, -1)).toContain('fillEasedVignette');
      expect(calls.slice(2, -1)).toContain('fillRect');
      expect(calls.at(-1)).toBe('restore');
    });
  }
});

describe('network and detail chart geometry', () => {
  const miss = { direction: null, column: -1 } as const;

  it('keeps missing load samples as unlit gaps', () => {
    expect(loadColumnTops([50, null, 0, 100], 2, 11)).toEqual([7, 12, 12, 2]);
  });

  it('computes expandable N-track height and stable tracks', () => {
    const series = Array.from({ length: 5 }, (_, index) => pingSeries(index + 1, [40], [0]));
    expect(detailPlotHeight('ping', 5, false)).toBe(212);
    expect(detailPlotHeight('ping', 5, true)).toBe(432);
    expect(detailPlotHeight('ping', 5, true, true)).toBe(212);
    const collapsed = layoutPingTracks(series, 2, 45, 2, false, 0);
    const expanded = layoutPingTracks(series, 2, 45, 2, true, 1);
    expect(collapsed.tracks).toHaveLength(2);
    expect(expanded.tracks).toHaveLength(5);
    expect(expanded.tracks[0]?.rowStart).toBe(collapsed.tracks[0]?.rowStart);
    expect(expanded.gridBottomY).toBeGreaterThan(collapsed.gridBottomY);
  });

  it('isolates one ping line and classifies full and partial packet loss', () => {
    const series = [
      pingSeries(1, [null, 50], [100, 25]),
      pingSeries(2, [70, 80], [0, 0]),
      pingSeries(3, [90, 100], [0, 0]),
    ];
    const layout = layoutPingTracks(series, 2, 20, 2, true, 1, 1);
    expect(layout.tracks.map((track) => track.series.id)).toEqual([2]);
    const track = layoutPingTracks(series.slice(0, 1), 2, 10, 2, false).tracks[0]!;
    expect(pingCellKind(null, 100, track.rowStart, track, -1)).toBe('full-loss');
    const crest = track.tops[1]!;
    expect(pingCellKind(50, 25, crest, track, crest)).toBe('partial-loss');
    expect(pingCellKind(50, 25, crest + 1, track, crest)).toBe('latency');
  });

  it.each([
    ['homepage', false],
    ['detail', true],
  ] as const)('rejects %s network hits outside its plot and maps valid samples', (_name, detail) => {
    const meta = networkMeta(detail);
    const validX = meta.hitOriginX + meta.pitchX * 3.5;
    expect(networkColumnAtX(meta.hitOriginX - 0.01, meta)).toBe(-1);
    expect(networkColumnAtX(meta.hitOriginX + meta.plotColumns * meta.pitchX, meta)).toBe(-1);
    expect(hitNetworkSlats(meta.hitOriginX - 0.01, meta.upBarTopY, meta)).toEqual(miss);
    expect(hitNetworkSlats(meta.hitOriginX + meta.plotColumns * meta.pitchX, meta.upBarTopY, meta)).toEqual(miss);
    expect(hitNetworkSlats(validX, meta.originY - 0.01, meta)).toEqual(miss);
    expect(hitNetworkSlats(validX, meta.upBaseLineY + 0.01, meta)).toEqual({ direction: 'up', column: 3 });
    expect(hitNetworkSlats(validX, meta.downBaseLineY + 0.01, meta)).toEqual({ direction: 'down', column: 3 });
    expect(hitNetworkSlats(validX, meta.downBaseLineY + meta.pitchY - meta.slatWidth + 0.01, meta)).toEqual(miss);
    expect(hitNetworkSlats(validX, meta.upBarTopY, meta)).toEqual({ direction: 'up', column: 3 });
    expect(hitNetworkSlats(validX, meta.downBarTopY, meta)).toEqual({ direction: 'down', column: 3 });
  });

  it('uses the current network layout to highlight the column being painted', () => {
    const options = { width: 320, height: 320, topClearY: 50, theme: 'dark', frames: [], detail: true } as const;
    const rest: string[] = [], stationary: string[] = [], fixed: string[] = [];
    drawNetworkSlats(recordingContext(rest), options);
    drawNetworkSlats(recordingContext(stationary), {
      ...options, hover: (meta) => hitNetworkSlats(8.5, meta.upBarTopY, meta),
    });
    drawNetworkSlats(recordingContext(fixed), { ...options, hover: { direction: 'up', column: 1 } });
    expect(stationary).toEqual(fixed);
    expect(stationary).not.toEqual(rest);
  });

  it.each([false, true])('keeps both live time rows outside the lit bands (detail=%s)', (detail) => {
    const meta = networkMeta(detail);
    const up = networkTimeAxis(meta, 'up');
    const down = networkTimeAxis(meta, 'down');
    expect([up.startLabel, up.endLabel]).toEqual(['12:00:00', '12:00:23']);
    expect([down.startLabel, down.endLabel]).toEqual(['12:00:00', '12:00:23']);
    expect(Math.round(up.baselineY + 7) + 9).toBeLessThan(meta.downHeaderY);
    expect(Math.round(down.baselineY + 7) + 9).toBeLessThan(meta.height);
    expect(320 - up.rightInset).toBe(282.75);
    expect(down.rightInset).toBe(up.rightInset);
    const [maxTop, midTop] = networkValueTickTops(meta.upBarTopY, meta.upBarMidY, 38);
    expect(maxTop).toBeCloseTo(43.25);
    expect(midTop).toBeCloseTo(72.45);
    expect([20 / 1024, 10 / 1024, 350, 175].map(formatNetworkRateTick))
      .toEqual(['20K', '10K', '350M', '175M']);
  });

  it.each(['load', 'ping'] as const)('renders explicitly dormant %s slats without guides or hit metadata', (mode) => {
    const calls: string[] = [];
    const common = {
      width: 320, height: 260, plotTop: 24, plotHeight: 212, theme: 'dark' as const, dormant: true as const,
    };
    const meta = mode === 'load'
      ? drawDetailSlats(recordingContext(calls), { ...common, mode })
      : drawDetailSlats(recordingContext(calls), { ...common, mode, series: [], expanded: false });
    expect(meta).toBeNull();
    expect(calls).toContain('destination-out');
    expect(calls).toContain('fillEasedVignette');
    expect(calls).not.toContain('stroke');
    expect(calls).toContain('gradient:0,0,0,38.5');
    expect(calls).toContain('gradient:0,260,0,204.6');
  });

  it('keeps guides and hit metadata for ready load history whose readings are all null', () => {
    const calls: string[] = [];
    const meta = drawDetailSlats(recordingContext(calls), {
      mode: 'load', width: 320, height: 260, plotTop: 24, plotHeight: 212, theme: 'dark', dormant: false,
      sample: {
        buckets: buckets(2), usesCurrentRamCapacity: false,
        cpu: [null, null], ram: [null, null], up: [null, null], down: [null, null],
      },
    });
    expect(meta).toMatchObject({ mode: 'load', maxY: 100 });
    expect(meta?.plotColumns).toBeGreaterThan(0);
    expect(meta?.trackBounds).toHaveLength(2);
    expect(calls).toContain('stroke');
  });

  it('attenuates data caps, packet-loss rims, and guides with reveal', () => {
    const hiddenPing: string[] = [];
    drawDetailSlats(recordingContext(hiddenPing), {
      mode: 'ping', width: 320, height: 260, plotTop: 24, plotHeight: 212, theme: 'dark',
      reveal: 0, series: [pingSeries(1, [null, 50], [100, 25])], expanded: false,
    });
    expect(hiddenPing.some((call) => call.startsWith('fillStyle:rgba(218, 114, 105,'))).toBe(false);
    expect(hiddenPing).toContain('globalAlpha:0');

    const lowPing: string[] = [];
    drawDetailSlats(recordingContext(lowPing), {
      mode: 'ping', width: 320, height: 260, plotTop: 24, plotHeight: 212, theme: 'dark',
      reveal: 0.15, series: [pingSeries(1, [null, 50], [100, 25])], expanded: false,
    });
    expect(lowPing).not.toContain('fillStyle:rgba(255, 198, 192, 0.62)');
    expect(lowPing).toContain('globalAlpha:0.15');

    const lowLoad: string[] = [];
    drawDetailSlats(recordingContext(lowLoad), {
      mode: 'load', width: 320, height: 260, plotTop: 24, plotHeight: 212, theme: 'dark',
      reveal: 0.15, sample: {
        buckets: buckets(1), usesCurrentRamCapacity: false, cpu: [100], ram: [100], up: [null], down: [null],
      },
    });
    expect(lowLoad).not.toContain('fillStyle:rgba(218, 240, 255, 0.56)');

    const full: string[] = [];
    drawDetailSlats(recordingContext(full), {
      mode: 'ping', width: 320, height: 260, plotTop: 24, plotHeight: 212, theme: 'dark',
      reveal: 1, series: [pingSeries(1, [null, 50], [100, 25])], expanded: false,
    });
    expect(full.some((call) => call.startsWith('fillStyle:rgba(218, 114, 105,'))).toBe(true);
    expect(full).toContain('fillStyle:rgba(255, 198, 192, 0.62)');
  });

  it('reveals the separator row only for a fully revealed dual-track ping chart', () => {
    const width = 320;
    const series = [
      pingSeries(1, [null], [null]),
      pingSeries(2, [null], [null]),
    ];
    const hiddenContext = recordingContext();
    drawDetailSlats(hiddenContext, {
      mode: 'ping', width, height: 260, plotTop: 24, plotHeight: 212, theme: 'dark',
      reveal: 0, series, expanded: false,
    });
    const revealedContext = recordingContext();
    drawDetailSlats(revealedContext, {
      mode: 'ping', width, height: 260, plotTop: 24, plotHeight: 212, theme: 'dark',
      reveal: 1, series, expanded: false,
    });
    const hiddenFills = vi.mocked(hiddenContext.fill).mock.calls.length;
    const revealedFills = vi.mocked(revealedContext.fill).mock.calls.length;
    expect(hiddenFills - revealedFills).toBe(Math.max(24, Math.round(width / 8)));
  });

  it('emits the legacy network, load, and packet-loss fill palettes', () => {
    const networkStyles: string[] = [];
    const frame: LiveNetworkFrame = {
      time: '12:00:00', up: 20, down: 30, byNode: new Map([['node-1', { up: 20, down: 30 }]]),
    };
    drawNetworkSlats(recordingContext(networkStyles), {
      width: 320, height: 260, topClearY: 38, frames: [frame], windowFrames: 1,
      theme: 'dark', nodeId: 'node-1',
    });
    expect(networkStyles).toContain('fillStyle:rgba(255, 255, 255, 0.22)');

    const loadStyles: string[] = [];
    drawDetailSlats(recordingContext(loadStyles), {
      mode: 'load', width: 320, height: 260, plotTop: 24, plotHeight: 212, theme: 'dark', reveal: 0.5,
      sample: {
        buckets: buckets(2), usesCurrentRamCapacity: false, cpu: [50, null], ram: [40, 60],
        up: [null, null], down: [null, null],
      },
    });
    expect(loadStyles.some((style) => /^fillStyle:rgba\(1(?:5\d|6\d|7[0-6]),/.test(style))).toBe(true);
    expect(loadStyles.some((style) => style.startsWith('fillStyle:rgba(134, 134, 144,'))).toBe(true);
    expect(loadStyles).toContain('stroke');

    const pingStyles: string[] = [];
    drawDetailSlats(recordingContext(pingStyles), {
      mode: 'ping', width: 320, height: 260, plotTop: 24, plotHeight: 212, theme: 'dark',
      series: [pingSeries(1, [null, 50], [100, 25])], expanded: false,
    });
    expect(pingStyles.some((style) => style.startsWith('fillStyle:rgba(218, 114, 105,'))).toBe(true);
  });
});

describe('detail transition controller', () => {
  function harness() {
    let now = 0;
    let nextHandle = 1;
    const callbacks = new Map<number, FrameRequestCallback>();
    const cancelled: number[] = [];
    const clock: DetailTransitionClock = {
      now: () => now,
      requestFrame: (callback) => {
        const handle = nextHandle++;
        callbacks.set(handle, callback);
        return handle;
      },
      cancelFrame: (handle) => {
        cancelled.push(handle);
        callbacks.delete(handle);
      },
    };
    const advance = (time: number) => {
      now = time;
      const pending = [...callbacks.values()];
      callbacks.clear();
      for (const callback of pending) callback(time);
    };
    return { clock, callbacks, cancelled, advance };
  }

  it('starts RAF frames and completes tab and range transitions', () => {
    const test = harness();
    const frames: DetailTransitionFrame[] = [];
    const complete = vi.fn();
    const controller = new DetailTransitionController(test.clock);
    controller.switchTab('ping', {
      durationMs: 100,
      fromReveal: 0,
      channels: { legendHeight: { from: 24, to: 48 }, layoutPlotTop: { from: 80, to: 96 } },
      override: { tab: 'load', pingFocus: 2, history: { id: 'outgoing' } },
      status: { from: 'Loading', to: 'Ready' },
      onFrame: (frame) => frames.push(frame),
      onComplete: complete,
    });
    expect(test.callbacks.size).toBe(1);
    test.advance(50);
    expect(frames[0]!.reveal).toBeGreaterThan(0);
    expect(frames[0]!.channels.legendHeight).toBeGreaterThan(24);
    expect(frames[0]!.channels.legendHeight).toBeLessThan(48);
    expect(frames[0]!.override).toMatchObject({ tab: 'load', pingFocus: 2 });
    expect(frames[0]!.statusText).toBe('Ready');
    expect(frames[0]!.statusOpacity).toBeGreaterThan(0);
    expect(controller.running).toBe(true);
    test.advance(100);
    expect(complete).toHaveBeenCalledOnce();
    expect(controller.running).toBe(false);
    controller.switchRange(168, { durationMs: 10, onFrame: vi.fn() });
    expect(test.callbacks.size).toBe(1);
  });

  it('does not schedule another frame when onFrame cancels the transition', () => {
    const test = harness();
    const controller = new DetailTransitionController(test.clock);
    controller.switchTab('ping', {
      durationMs: 100,
      onFrame: () => controller.cancel(),
    });
    test.advance(20);
    expect(controller.running).toBe(false);
    expect(test.callbacks.size).toBe(0);
  });

  it('keeps a new range transition started from the outgoing final frame', () => {
    const test = harness();
    const controller = new DetailTransitionController(test.clock);
    controller.switchTab('ping', {
      durationMs: 100,
      onFrame: (frame) => {
        if (frame.progress === 1) {
          controller.switchRange(6, { durationMs: 50, onFrame: vi.fn() });
        }
      },
    });
    test.advance(100);
    expect(controller.running).toBe(true);
    expect(test.callbacks.size).toBe(1);
  });

  it('preserves a transition started by a cancellation callback', () => {
    const test = harness();
    const nestedFrame = vi.fn();
    const controller = new DetailTransitionController(test.clock);
    controller.fadeState('loading', {
      onFrame: vi.fn(),
      onCancel: () => controller.switchTab('ping', { onFrame: nestedFrame }),
    });
    controller.switchRange(24, { onFrame: vi.fn() });
    test.advance(20);
    expect(nestedFrame).toHaveBeenCalledOnce();
    expect(controller.running).toBe(true);
  });

  it('marks disposed and cancels RAF before invoking cancellation callbacks', () => {
    const test = harness();
    const controller = new DetailTransitionController(test.clock);
    const onCancel = vi.fn(() => {
      expect(test.cancelled).toHaveLength(1);
      controller.switchTab('load', { onFrame: vi.fn() });
    });
    controller.fadeState('loading', { onFrame: vi.fn(), onCancel });
    controller.dispose();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(test.callbacks.size).toBe(0);
    expect(controller.running).toBe(false);
  });

  it('cancels superseded and disposed transitions without leaking callbacks', () => {
    const test = harness();
    const firstCancel = vi.fn();
    const secondCancel = vi.fn();
    const controller = new DetailTransitionController(test.clock);
    controller.fadeState('loading', { onFrame: vi.fn(), onCancel: firstCancel });
    controller.setPingExpanded(true, {
      fromPingExpand: 0,
      onFrame: vi.fn(),
      onCancel: secondCancel,
    });
    expect(firstCancel).toHaveBeenCalledOnce();
    expect(test.cancelled).toHaveLength(1);
    controller.dispose();
    expect(secondCancel).toHaveBeenCalledOnce();
    expect(test.cancelled).toHaveLength(2);
    expect(test.callbacks.size).toBe(0);
    controller.switchTab('load', { onFrame: vi.fn() });
    expect(test.callbacks.size).toBe(0);
  });

  it('settles a cancelled Ping expansion target before a range transition takes over', () => {
    const test = harness();
    const controller = new DetailTransitionController(test.clock);
    let expansion = 0;
    controller.setPingExpanded(true, {
      durationMs: 400,
      fromPingExpand: 0,
      onFrame: (frame) => { expansion = frame.pingExpandProgress; },
      onCancel: () => { expansion = 1; },
    });
    test.advance(100);
    expect(expansion).toBeGreaterThan(0);
    expect(expansion).toBeLessThan(1);
    controller.switchRange(24, { durationMs: 100, onFrame: vi.fn() });
    expect(expansion).toBe(1);
    expect(test.callbacks.size).toBe(1);
  });
});
