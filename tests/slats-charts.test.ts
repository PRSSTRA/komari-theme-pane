import { describe, expect, it, vi } from 'vitest';
import type { LiveNetworkFrame, ResolvedTheme } from '../src/core/types';
import {
  drawNetworkSlats,
  fadeNetworkSlats,
  hitNetworkSlats,
  networkColumnAtX,
  type NetworkSlatsMeta,
} from '../src/canvas/network-slats';
import {
  drawDetailSlats,
  detailColumnAtX,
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
    createLinearGradient: () => { calls.push('fillEasedVignette'); return gradient; },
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
    set globalCompositeOperation(value: GlobalCompositeOperation) { calls.push(value); },
  } as unknown as CanvasRenderingContext2D;
}

function networkMeta(): NetworkSlatsMeta {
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
    detail: true,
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

  it('clamps columns and excludes the right tick gutter from pointer hits', () => {
    const meta = networkMeta();
    expect(networkColumnAtX(-100, meta)).toBe(0);
    expect(networkColumnAtX(10_000, meta)).toBe(meta.plotColumns - 1);
    expect(detailColumnAtX(-10, meta.pitchX, 34)).toBe(-1);
    expect(detailColumnAtX(10_000, meta.pitchX, 34)).toBe(-1);
    expect(hitNetworkSlats(meta.guideEndX + 1, meta.upBarTopY, meta)).toEqual({
      direction: null,
      column: -1,
    });
    expect(hitNetworkSlats(0, meta.upBarTopY, meta).column).toBe(0);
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
});
