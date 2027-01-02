import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { options, render as renderPreact } from 'preact';
import { useEffect } from 'preact/hooks';
import type { DetailSlatsMeta, DetailSlatsOptions } from '../src/canvas/detail-load-ping';
import type * as DetailSlatsModule from '../src/canvas/detail-load-ping';
import type * as NetworkSlatsModule from '../src/canvas/network-slats';
import type { NetworkAtlasMeta, NetworkAtlasOptions } from '../src/canvas/network-track';
import type * as NetworkTrackModule from '../src/canvas/network-track';
import type { LoadHistory, PingHistory, PingSeriesSample } from '../src/core/history';
import { sampleLiveNetworkWindow } from '../src/core/live-network';
import { clearPingCapabilities, pingNodeIds } from '../src/core/ping-capability';
import { createInstanceRouter } from '../src/core/route';
import type { LiveNetworkFrame, NormalizedNode } from '../src/core/types';
import { DetailModal, type DetailHistoryFetcher } from '../src/features/detail/DetailModal';
import { buildLoadReadout, buildPingReadout } from '../src/features/detail/detailReadout';

const controls = vi.hoisted(() => ({
  drawDetail: vi.fn(),
  networkDraw: vi.fn(),
}));

vi.mock('../src/canvas/detail-load-ping', async (importOriginal) => {
  const actual = await importOriginal<typeof DetailSlatsModule>();
  return {
    ...actual,
    drawDetailSlats: controls.drawDetail.mockImplementation(
      (_context: CanvasRenderingContext2D, options: DetailSlatsOptions): DetailSlatsMeta | null => {
        if (options.dormant) return null;
        let trackCount = 2;
        if (options.mode === 'ping') {
          const focused = options.focusIndex !== undefined && options.focusIndex >= 0;
          const collapsed = options.series.length > 2 && !options.expanded
            && (options.expansionProgress ?? 0) <= 0.001;
          trackCount = focused ? 1 : collapsed ? 2 : Math.max(1, options.series.length);
        }
        const trackHeight = Math.max(24, 144 / trackCount);
        return {
          mode: options.mode,
          plotColumns: 32,
          originX: 2,
          pitchX: 8,
          gridTopY: 12,
          gridBottomY: 156,
          maxY: options.mode === 'load' ? 100 : 120,
          trackBounds: Array.from({ length: trackCount }, (_, index) => ({
            topY: 12 + index * trackHeight,
            bottomY: 12 + (index + 1) * trackHeight - 4,
            alpha: 1,
          })),
        };
      },
    ),
  };
});

vi.mock('../src/canvas/network-slats', async (importOriginal) => {
  const actual = await importOriginal<typeof NetworkSlatsModule>();
  return {
    ...actual,
    resizeNetworkCanvas: vi.fn(() => ({ setTransform: vi.fn() } as unknown as CanvasRenderingContext2D)),
  };
});

vi.mock('../src/canvas/network-track', async (importOriginal) => {
  const actual = await importOriginal<typeof NetworkTrackModule>();
  return {
    ...actual,
    drawNetworkAtlas: vi.fn(),
    layoutNetworkAtlas: controls.networkDraw.mockImplementation(
      (options: NetworkAtlasOptions): NetworkAtlasMeta => {
        const series = options.frames.length ? sampleLiveNetworkWindow(options.frames, 32, 32, options.nodeId) : null;
        const startLabel = series?.startLabel ?? '10:00';
        const endLabel = series?.endLabel ?? '10:05';
        const rightInset = Math.max(0, options.width - 258);
        return {
          width: options.width,
          height: options.height,
          columns: 40,
          rows: 44,
          originX: 2,
          originY: 0,
          pitchX: 8,
          pitchY: 7,
          layout: 'stacked',
          edgeFade: Boolean(options.edgeFade),
          up: {
            direction: 'up',
            rect: { left: 0, top: 60, width: options.width, height: 74 },
            colStart: 0,
            colEnd: 40,
            plotColumns: 32,
            baseRow: 18,
            topRow: 11,
            barRows: 8,
            samples: series?.upSamples ?? Array(32).fill(4),
            times: series?.upTimes ?? Array(32).fill('10:00'),
            max: 8,
            barTopY: 74,
            barMidY: 101,
            baseLineY: 131.5,
            guideStartX: 2,
            guideEndX: 258,
            startX: 0,
            rightInset,
            tickTops: [14, 41],
            startLabel,
            endLabel,
          },
          down: {
            direction: 'down',
            rect: { left: 0, top: 176, width: options.width, height: 84 },
            colStart: 0,
            colEnd: 40,
            plotColumns: 32,
            baseRow: 40,
            topRow: 28,
            barRows: 8,
            samples: series?.downSamples ?? Array(32).fill(8),
            times: series?.downTimes ?? Array(32).fill('10:05'),
            max: 16,
            barTopY: 190,
            barMidY: 223,
            baseLineY: 256,
            guideStartX: 2,
            guideEndX: 258,
            startX: 0,
            rightInset,
            tickTops: [14, 47],
            startLabel,
            endLabel,
          },
        };
      },
    ),
  };
});

class TestResizeObserver implements ResizeObserver {
  static instances: TestResizeObserver[] = [];
  readonly disconnect = vi.fn();
  readonly observe = vi.fn();
  readonly unobserve = vi.fn();
  constructor(_callback: ResizeObserverCallback) { TestResizeObserver.instances.push(this); }
}


const raf = {
  nextId: 1,
  callbacks: new Map<number, FrameRequestCallback>(),
  cancelled: new Set<number>(),
};
const media = {
  add: vi.fn(),
  remove: vi.fn(),
};

function flushRafs(now = performance.now() + 1000): void {
  const pending = [...raf.callbacks.entries()];
  raf.callbacks.clear();
  act(() => {
    for (const [, callback] of pending) callback(now);
  });
}

function flushAllRafs(): void {
  for (let pass = 0; pass < 6 && raf.callbacks.size > 0; pass += 1) {
    flushRafs(performance.now() + 1000 + pass * 1000);
  }
}

function node(overrides: Partial<NormalizedNode> = {}): NormalizedNode {
  return {
    uuid: 'node-a', name: 'Tokyo Edge', region: 'JP', flag: '🇯🇵', group: 'Asia', city: 'Tokyo',
    lng: 139, lat: 35, os: 'Linux', kernel: '6.1', virt: 'KVM', arch: 'arm64', cpu_name: 'Ampere',
    cores: 4, physicalCores: 4, gpuName: '', public_remark: 'Primary edge', online: true,
    hasTelemetry: true, updatedAt: null, weight: 1, tags: ['edge'], price: 'PRIVATE_PRICE',
    billingAmount: 'PRIVATE_BILLING', billingCycleDays: 30, autoRenewal: true,
    expiredDate: '2030-01-01', expireDays: 9, uptimeSec: 93_600, cpu: 42.5,
    ramUsed: 2, ramTotal: 4, diskUsed: 20, diskTotal: 100,
    swapUsedGB: 0, swapTotalGB: 0, netIn: 2, netOut: 3, trafficUsedTB: 0.4,
    trafficLimitTB: 1, totalUpGB: 20, totalDownGB: 30, load: 0.8, load5: 0.7,
    load15: 0.6, temp: 48, proc: 50, tcp: 8, udp: 3,
    ...overrides,
  };
}

function buckets(count = 16) {
  return {
    starts: Array.from({ length: count }, (_, index) => index * 1000),
    ends: Array.from({ length: count }, (_, index) => (index + 1) * 1000),
    columns: null,
  };
}

function loadHistory(marker: number | null = 21): LoadHistory {
  return {
    empty: marker === null,
    startTime: 0,
    endTime: 16_000,
    sample: (count) => ({
      buckets: buckets(count), usesCurrentRamCapacity: false,
      cpu: Array(count).fill(marker), ram: Array(count).fill(marker === null ? null : 45),
      up: Array(count).fill(1), down: Array(count).fill(2),
    }),
  };
}

interface PingFixture {
  readonly name: string;
  readonly value: number | null;
  readonly loss?: number | null;
  readonly recordTimesOnly?: boolean;
  readonly missing?: boolean;
}

function pingSeries(id: number, fixture: PingFixture, count: number): PingSeriesSample {
  const loss = fixture.loss === undefined ? 0 : fixture.loss;
  return {
    id,
    name: fixture.name,
    latest: fixture.missing ? null : { time: 16_000, value: fixture.value, loss: loss ?? 0 },
    recordTimesOnly: fixture.recordTimesOnly ?? false,
    avgLoss: loss,
    maxLatency: fixture.value,
    buckets: buckets(count),
    values: Array(count).fill(fixture.value),
    losses: Array(count).fill(loss),
  };
}

function pingHistory(fixtures: readonly PingFixture[]): PingHistory {
  const summaries = fixtures.map((fixture, index) => {
    const series = pingSeries(index + 1, fixture, 16);
    return {
      id: series.id, name: series.name, latest: series.latest,
      recordTimesOnly: series.recordTimesOnly, avgLoss: series.avgLoss, maxLatency: series.maxLatency,
    };
  });
  return {
    startTime: 0,
    endTime: 16_000,
    series: summaries,
    sample: (count) => ({ series: fixtures.map((fixture, index) => pingSeries(index + 1, fixture, count)) }),
  };
}

function routes(names: readonly string[]): PingHistory {
  return pingHistory(names.map((name, index) => ({ name, value: 20 + index })));
}

function missingRoutes(names: readonly string[]): PingHistory {
  return pingHistory(names.map((name) => ({ name, value: null, loss: null, missing: true })));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function hoverHistoryCanvas(canvas: HTMLCanvasElement, clientX = 12, clientY = 48): void {
  Object.defineProperty(canvas, 'clientHeight', { configurable: true, value: 212 });
  Object.defineProperty(canvas, 'clientWidth', { configurable: true, value: 320 });
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, top: 0, right: 320, bottom: 212, left: 0, width: 320, height: 212,
    toJSON: () => ({}),
  });
  fireEvent.mouseMove(canvas, { clientX, clientY });
}

const resolvedFetcher: DetailHistoryFetcher = async (_uuid, _hours, tab) =>
  tab === 'load' ? loadHistory() : routes(['Route A', 'Route B', 'Route C']);

beforeEach(() => {
  TestResizeObserver.instances = [];
  raf.nextId = 1;
  raf.callbacks.clear();
  raf.cancelled.clear();
  media.add.mockClear();
  media.remove.mockClear();
  vi.stubGlobal('ResizeObserver', TestResizeObserver);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = raf.nextId++;
    raf.callbacks.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    raf.cancelled.add(id);
    raf.callbacks.delete(id);
  });
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: true,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: media.add,
    removeEventListener: media.remove,
    dispatchEvent: vi.fn(() => true),
  } as MediaQueryList)));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ setTransform: vi.fn() } as unknown as CanvasRenderingContext2D);
  for (const item of Object.values(controls)) item.mockClear();
});

afterEach(() => {
  cleanup();
  clearPingCapabilities();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('DetailModal', () => {
  it('preserves the two-layer native dialog contract', () => {
    const { container } = render(<DetailModal open node={node()} loggedIn={false} lang="en" onOpenChange={vi.fn()} fetchHistory={resolvedFetcher} />);
    const outer = container.querySelector<HTMLDialogElement>('#detail-modal');
    const inner = outer?.querySelector<HTMLDivElement>('#detail-dialog');
    expect(outer?.getAttribute('closedby')).toBe('any');
    expect(outer?.classList.contains('sg-native-dialog')).toBe(true);
    expect(inner?.dataset.slot).toBe('dialog-content');
    expect(inner?.classList.contains('km-page-instance')).toBe(true);
    expect(inner?.classList.contains('bg-popover')).toBe(true);
  });

  it('keeps the complete public remark and both charts independently keyboard reachable', () => {
    const public_remark = `${'long'.repeat(2000)}\nEnd`;
    const { container } = render(<DetailModal open node={node({ public_remark })} loggedIn={false} lang="en"
      onOpenChange={() => {}} fetchHistory={resolvedFetcher} />);
    const remark = container.querySelector<HTMLElement>('.sg-detail-remark')!;
    expect(remark.textContent).toBe(public_remark);
    expect(remark.tabIndex).toBe(0);
    const body = screen.getByRole('region', { name: 'Tokyo Edge' });
    expect(body.tabIndex).toBe(0);
    expect(body.querySelector('#detail-chart-card')).not.toBeNull();
    expect(body.querySelector('#detail-net-cell')).not.toBeNull();
  });

  it('places the original four KPI tiles before history and pairs Network with System Info', () => {
    const { container } = render(<DetailModal open node={node({ trafficLimitTB: 0, swapTotalGB: 1.5, gpuName: 'A100' })} loggedIn={false} lang="en" onOpenChange={vi.fn()} fetchHistory={resolvedFetcher} />);
    const header = container.querySelector('.sg-detail-sheet-head')!;
    const body = container.querySelector('.sg-detail-sheet-body')!;
    const kpis = container.querySelector('#detail-kpis')!;
    const chart = container.querySelector('#detail-chart-card')!;
    const network = screen.getByRole('heading', { name: 'Network & Traffic' }).closest('#detail-net-cell')!;
    const systemTitle = screen.getByRole('heading', { name: 'System Info' });
    const system = systemTitle.closest('.sg-spec-shell.bg-card.sg-detail-system')!;
    expect(header.nextElementSibling).toBe(body);
    expect(Array.from(body.children)).toEqual([kpis, chart, network.parentElement]);
    expect(Array.from(kpis.children, (tile) => Array.from(tile.children, (part) => part.textContent))).toEqual([
      ['Uptime', '1d 2h'], ['Total Traffic', '50.0 GB'], ['Disk', '20 / 100 GB'], ['TCP / UDP / Proc', '8 / 3 / 50'],
    ]);
    expect(Array.from(network.parentElement!.children)).toEqual([network, system]);
    expect(systemTitle.closest('.sg-detail-header')?.lastElementChild?.textContent).toBe('arm64');
    expect(Array.from(system.querySelectorAll('.sg-spec-body > .sg-spec-row'), (row) => Array.from(row.children, (part) => part.textContent))).toEqual([
      ['Processor', 'Ampere'], ['Cores', '4 Logical / 4 Physical'], ['OS', 'Linux'], ['Kernel', '6.1'],
      ['Arch / Virt', 'arm64 / KVM'], ['GPU', 'A100'], ['RAM / Swap', '4 GB / 1.5 GB'],
      ['Load 1m / 5m / 15m', '0.80 / 0.70 / 0.60'], ['Temp', '48.0°C'], ['Group / Tags', 'Asiaedge'],
    ]);
    expect(within(system as HTMLElement).getByText('Ampere').getAttribute('title')).toBe('Ampere');
  });

  it('formats the quota tile and keeps missing/offline telemetry and system fields conditional', () => {
    const initial = node({ online: false, hasTelemetry: false, trafficLimitTB: 1.25, trafficUsedTB: 1.5, physicalCores: 0, arch: '', tags: [], gpuName: 'None', tcp: undefined, udp: undefined, proc: undefined });
    const props = { open: true, loggedIn: false, lang: 'en' as const, onOpenChange: vi.fn(), fetchHistory: resolvedFetcher };
    const { container, rerender } = render(<DetailModal {...props} node={initial} />);
    const kpis = within(container.querySelector<HTMLElement>('#detail-kpis')!);
    expect(kpis.getByText('Monthly Quota').nextElementSibling?.textContent).toBe('—');
    expect(kpis.getByText('— / 1.25 TB')).not.toBeNull();
    expect(kpis.getByText('Offline')).not.toBeNull();
    expect(kpis.getByText('Disk').nextElementSibling?.textContent).toBe('—');
    expect(kpis.getByText('TCP / UDP / Proc').nextElementSibling?.textContent).toBe('— / — / —');
    const system = within(container.querySelector<HTMLElement>('.sg-detail-system')!);
    expect(system.getByText('Cores').nextElementSibling?.textContent).toBe('4 Cores');
    expect(system.getByText('Virtualization').nextElementSibling?.textContent).toBe('KVM');
    expect(system.getByText('Group').nextElementSibling?.textContent).toBe('Asia');
    expect(system.queryByText('GPU')).toBeNull();
    expect(system.getByText('Load 1m / 5m / 15m').nextElementSibling?.textContent).toBe('—');
    expect(container.querySelector('#detail-load-legend')?.textContent).toBe('CPU (%) · —RAM (%) · —');
    rerender(<DetailModal {...props} node={{ ...initial, hasTelemetry: true, quotaKnown: false, trafficUsedTB: 0 }} />);
    expect(kpis.getByText('Monthly Quota').nextElementSibling?.textContent).toBe('—');
    expect(kpis.getByText('— / 1.25 TB')).not.toBeNull();
    rerender(<DetailModal {...props} node={{ ...initial, hasTelemetry: true, trafficUsedTB: 0 }} />);
    expect(kpis.getByText('Monthly Quota').nextElementSibling?.textContent).toBe('0%');
    expect(kpis.getByText('0.00 / 1.25 TB')).not.toBeNull();
    rerender(<DetailModal {...props} node={{ ...initial, hasTelemetry: true }} />);
    expect(kpis.getByText('Monthly Quota').nextElementSibling?.textContent).toBe('100%');
    expect(kpis.getByText('1.50 / 1.25 TB')).not.toBeNull();
    rerender(<DetailModal {...props} node={{ ...initial, online: true, ramTotal: 0 }} />);
    expect(container.querySelector('#detail-load-legend')?.textContent).toBe('CPU (%) · 42.5%RAM (%) · —');
  });

  it('prefetches both chart types and fetches fresh data after changing range or reopening', async () => {
    const fetchHistory = vi.fn<DetailHistoryFetcher>(resolvedFetcher);
    const props = { node: node(), loggedIn: false, lang: 'en' as const, hasPing: true, onOpenChange: vi.fn(), fetchHistory };
    const view = render(<DetailModal {...props} open />);
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
    expect(fetchHistory.mock.calls.map((call) => call[2]).sort()).toEqual(['load', 'ping']);
    const chartType = within(screen.getByRole('group', { name: 'Chart type' }));
    expect(chartType.getByRole('button', { name: 'Load History', pressed: true })).not.toBeNull();
    fireEvent.click(chartType.getByRole('button', { name: 'Ping Latency', pressed: false }));
    expect(chartType.getByRole('button', { name: 'Ping Latency', pressed: true }).getAttribute('data-dtab')).toBe('ping');
    fireEvent.click(chartType.getByRole('button', { name: 'Load History' }));
    expect(fetchHistory).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: '24h' }));
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(4));
    fireEvent.click(chartType.getByRole('button', { name: 'Ping Latency' }));
    expect(fetchHistory).toHaveBeenCalledTimes(4);
    fireEvent.click(screen.getByRole('button', { name: '6h' }));
    await waitFor(() => expect(fetchHistory.mock.calls.slice(4).map(([, hours, tab]) => [hours, tab]))
      .toEqual([[6, 'load'], [6, 'ping']]));
    view.rerender(<DetailModal {...props} open={false} />);
    view.rerender(<DetailModal {...props} open />);
    await waitFor(() => expect(fetchHistory.mock.calls.slice(6).map(([, hours, tab]) => [hours, tab]))
      .toEqual([[6, 'load'], [6, 'ping']]));
  });

  it('hides Ping and falls back to Load only when the node has no Ping task', async () => {
    const fetchHistory = vi.fn<DetailHistoryFetcher>(async (_uuid, _hours, tab) =>
      tab === 'ping' ? routes([]) : loadHistory());
    const onTabChange = vi.fn();
    const { container } = render(<DetailModal open node={node()} loggedIn={false} lang="en" initialTab="ping" onOpenChange={vi.fn()} onTabChange={onTabChange} fetchHistory={fetchHistory} />);
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onTabChange).toHaveBeenCalledWith('load'));
    expect(screen.queryByRole('group', { name: 'Chart type' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Load History' })).not.toBeNull();
    const range = within(screen.getByRole('group', { name: 'Time range' }));
    expect(range.getAllByRole('button').map((button) => [button.textContent, button.getAttribute('aria-pressed')])).toEqual([['1h', 'false'], ['6h', 'true'], ['24h', 'false']]);
    const legend = within(container.querySelector<HTMLElement>('#detail-load-legend')!);
    expect(legend.getByText('CPU (%) ·').textContent).toBe('CPU (%) · 42.5%');
    expect(legend.getByText('RAM (%) ·').textContent).toBe('RAM (%) · 50.0% (2 / 4 GB)');
    expect(screen.queryByText(/Sampling interval/)).toBeNull();
    fireEvent.click(range.getByRole('button', { name: '1h' }));
    expect(range.getByRole('button', { name: '1h', pressed: true })).not.toBeNull();
    await waitFor(() => expect(fetchHistory.mock.calls.filter(([, hours]) => hours === 1)).toHaveLength(2));
  });

  it('keeps Ping capability and renders an empty sample as a dash when the task exists', async () => {
    const emptyRange = pingHistory([{ name: 'Configured Route', value: null, loss: null, recordTimesOnly: true }]);
    const fetchHistory = vi.fn<DetailHistoryFetcher>(async (_uuid, _hours, tab) =>
      tab === 'ping' ? emptyRange : loadHistory());
    render(<DetailModal open node={node()} loggedIn={false} lang="en" hasPing initialTab="ping" onOpenChange={vi.fn()} fetchHistory={fetchHistory} />);
    const route = (await screen.findByText(/Configured Route/)).closest('.sg-legend-chip')!;
    expect(route.textContent).toContain('—');
    expect(route.textContent).not.toContain('0ms');
    expect(screen.getByRole('button', { name: 'Ping Latency', pressed: true })).not.toBeNull();
    expect(screen.queryByRole('button', { name: /Configured Route/ })).toBeNull();
    expect(screen.getByText(/record times only/i)).not.toBeNull();
  });

  it.each([2, 4])('plots %i configured Ping routes without observations and reads missing columns', async (count) => {
    const names = ['Route A', 'Route B', 'Route C', 'Route D'].slice(0, count);
    const fetchHistory: DetailHistoryFetcher = async (_uuid, _hours, tab) => tab === 'ping' ? missingRoutes(names) : loadHistory();
    const { container } = render(<DetailModal open node={node()} loggedIn={false} lang="en" initialTab="ping" onOpenChange={vi.fn()} fetchHistory={fetchHistory} />);
    await screen.findByText(/Route B/);
    flushAllRafs();
    const labels = (selector: string) => [...container.querySelectorAll(selector)].map((item) => item.textContent);
    expect(labels('.sg-legend-chip')).toEqual(names.map((name) => `${name} · — · —`));
    expect(labels('#detail-yticks > span')).toEqual(['120ms', '0', '120ms', '0']);
    expect(labels('#detail-xticks > span').at(-1)).toBe('Now');
    expect(screen.queryByText('No history records')).toBeNull();
    const canvas = container.querySelector<HTMLCanvasElement>('#detail-slats-canvas')!;
    const tip = container.querySelector('#detail-slats-tip')!;
    hoverHistoryCanvas(canvas);
    expect(tip.textContent).toMatch(/^\d\d:\d\d:\d\d\|Route A —·Route B —$/);
    const expand = screen.queryByRole('button', { name: 'Show all 4' });
    if (count === 2) expect(expand).toBeNull();
    else {
      fireEvent.click(expand!);
      flushAllRafs();
      expect(labels('#detail-yticks > span')).toEqual(Array.from({ length: 4 }, () => ['120ms', '0']).flat());
      hoverHistoryCanvas(canvas);
      expect(tip.textContent).toContain('Route D —');
    }
  });

  it('inspects an empty successful Load plot without dropping its notice or leaking hover into exit', async () => {
    const fetchHistory: DetailHistoryFetcher = async (_uuid, _hours, tab) => tab === 'load' ? loadHistory(null) : routes([]);
    const props = { node: node(), loggedIn: false, lang: 'en' as const, onOpenChange: vi.fn(), fetchHistory };
    const view = render(<DetailModal {...props} open />);
    const notice = await screen.findByText('No history records');
    flushAllRafs();
    const canvas = view.container.querySelector<HTMLCanvasElement>('#detail-slats-canvas')!;
    const tip = view.container.querySelector('#detail-slats-tip')!;
    hoverHistoryCanvas(canvas);
    expect(tip.textContent).toMatch(/^\d\d:\d\d:\d\d\|CPU —·RAM —$/);
    expect(notice.textContent).toBe('No history records');
    expect(view.container.querySelector('#detail-load-legend')?.textContent).toContain('42.5%');
    view.rerender(<DetailModal {...props} open={false} />);
    hoverHistoryCanvas(canvas, 20);
    expect(tip.textContent).toBe('');
  });

  it('latches Ping capability across a later range with no samples', async () => {
    const fetchHistory = vi.fn<DetailHistoryFetcher>(async (_uuid, range, tab) => {
      if (tab === 'load') return loadHistory();
      return range === 24 ? routes([]) : routes(['Configured Route']);
    });
    render(<DetailModal open node={node()} loggedIn={false} lang="en" initialTab="ping" onOpenChange={vi.fn()} fetchHistory={fetchHistory} />);
    await screen.findByText(/Configured Route/);
    fireEvent.click(screen.getByRole('button', { name: '24h' }));
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(4));
    await screen.findByText('No history records');
    expect(screen.getByRole('button', { name: 'Ping Latency', pressed: true })).not.toBeNull();
  });

  it('aborts both paths when changing nodes and again when closing', async () => {
    const pending = deferred<LoadHistory | PingHistory>();
    const fetchHistory = vi.fn<DetailHistoryFetcher>(() => pending.promise);
    const props = { open: true, loggedIn: false, lang: 'en' as const, onOpenChange: vi.fn(), fetchHistory };
    const view = render(<DetailModal {...props} node={node()} />);
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
    const firstSignals = fetchHistory.mock.calls.map((call) => call[3]);
    view.rerender(<DetailModal {...props} node={node({ uuid: 'node-b', name: 'Osaka Edge' })} />);
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(4));
    expect(firstSignals.every((signal) => signal.aborted)).toBe(true);
    const secondSignals = fetchHistory.mock.calls.slice(2).map((call) => call[3]);
    view.rerender(<DetailModal {...props} open={false} node={node({ uuid: 'node-b', name: 'Osaka Edge' })} />);
    expect(secondSignals.every((signal) => signal.aborted)).toBe(true);
  });

  it.each([
    ['Back', 'success'],
    ['Back', 'empty'],
    ['Back', 'error'],
    ['node switch', 'success'],
    ['node switch', 'error'],
  ] as const)('invalidates history on %s before passive cleanup and ignores late %s', async (navigation, settle) => {
    const nodeA = node();
    const nodeB = node({ uuid: 'node-b', name: 'Osaka Edge' });
    const load = deferred<LoadHistory | PingHistory>();
    const ping = deferred<LoadHistory | PingHistory>();
    const fetchHistory = vi.fn<DetailHistoryFetcher>();
    fetchHistory.mockImplementation((_uuid, _hours, tab) => fetchHistory.mock.calls.length <= 2
      ? (tab === 'load' ? load.promise : ping.promise)
      : Promise.resolve(tab === 'load' ? loadHistory(77) : routes(['Fresh one', 'Fresh two'])));
    const onTabChange = vi.fn();
    const onOpenChange = vi.fn();
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    vi.mocked(matchMedia).mockReturnValue({ ...mediaQuery, matches: false });
    const host = document.createElement('div');
    document.body.append(host);
    const ticks: FrameRequestCallback[] = [];
    const originalSchedule = options.requestAnimationFrame;
    options.requestAnimationFrame = (callback) => { ticks.push(callback); return ticks.length; };
    const flushPassive = () => {
      for (const callback of ticks.splice(0)) callback(performance.now());
    };
    const passiveNavigation = vi.fn();
    function NavigationProbe({ id }: { id: string | null }) {
      useEffect(() => { passiveNavigation(id); }, [id]);
      return null;
    }
    const props = { loggedIn: false, lang: 'en' as const, initialTab: 'ping' as const,
      onOpenChange, onTabChange, fetchHistory };
    const originalUrl = location.href;
    const originalState: unknown = window.history.state;
    const router = createInstanceRouter({ onChange(id) {
      renderPreact(<>
        <DetailModal {...props} open={Boolean(id)} node={id === nodeA.uuid ? nodeA : id === nodeB.uuid ? nodeB : null} />
        <NavigationProbe id={id ?? null} />
      </>, host);
    } });
    try {
      window.history.replaceState(null, '', '/');
      router.open(nodeA.uuid);
      flushPassive();
      expect(fetchHistory).toHaveBeenCalledTimes(2);
      expect(passiveNavigation.mock.calls).toEqual([[nodeA.uuid]]);
      const signal = fetchHistory.mock.calls[0]![3];
      const exit = host.querySelector<HTMLDialogElement>('#detail-modal')!;
      const status = () => host.querySelector('#detail-history-status')?.textContent;
      const loading = status();
      expect(loading).toContain('Loading load history');
      expect(signal.aborted).toBe(false);

      if (navigation === 'Back') {
        const popped = deferred<void>();
        window.addEventListener('popstate', () => popped.resolve(), { once: true });
        window.history.back();
        await popped.promise;
        expect(location.pathname).toBe('/');
        expect(exit.open).toBe(true);
        expect(host.querySelector<HTMLElement>('#detail-dialog')?.inert).toBe(true);
      } else {
        router.open(nodeB.uuid);
        expect(host.querySelector('#detail-title')?.textContent).toBe(nodeB.name);
      }
      expect(passiveNavigation.mock.calls).toEqual([[nodeA.uuid]]);
      expect(fetchHistory).toHaveBeenCalledTimes(2);
      expect(signal.aborted).toBe(true);

      if (settle === 'error') {
        load.reject(new Error('old load'));
        ping.reject(new Error('old ping'));
      } else {
        load.resolve(loadHistory(null));
        ping.resolve(routes(settle === 'empty' ? [] : ['Stale route 1', 'Stale route 2']));
      }
      await Promise.resolve();
      await Promise.resolve();
      expect(passiveNavigation.mock.calls).toEqual([[nodeA.uuid]]);
      expect(pingNodeIds.peek().has(nodeA.uuid)).toBe(false);
      expect(onTabChange).not.toHaveBeenCalled();
      expect(status()).toBe(loading);
      expect(exit.open).toBe(true);

      flushPassive();
      router.open(nodeA.uuid);
      flushPassive();
      await waitFor(() => expect(host.textContent).toContain('Fresh one'));
      expect(fetchHistory.mock.calls.filter(([uuid]) => uuid === nodeA.uuid)).toHaveLength(4);
      expect(host.textContent).not.toContain('Stale route');
      expect(host.querySelector('[data-dtab="ping"]')?.getAttribute('aria-pressed')).toBe('true');
    } finally {
      router.dispose();
      renderPreact(null, host);
      flushPassive();
      options.requestAnimationFrame = originalSchedule;
      window.history.replaceState(originalState, '', originalUrl);
      host.remove();
    }
  });

  it('shows an error instead of loading forever when a Ping prefetch fails', async () => {
    const pingRequest = deferred<LoadHistory | PingHistory>();
    const fetchHistory = vi.fn<DetailHistoryFetcher>(async (_uuid, _hours, tab) =>
      tab === 'load' ? loadHistory() : pingRequest.promise);
    render(<DetailModal open node={node()} loggedIn={false} lang="en" hasPing onOpenChange={vi.fn()} fetchHistory={fetchHistory} />);
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
    await act(async () => {
      pingRequest.reject(new Error('prefetch failed'));
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ping Latency' }));
    expect(await screen.findByText('Could not load records')).not.toBeNull();
  });

  it('isolates a Ping track without dropping the other routes’ legend metrics', async () => {
    const history = pingHistory([
      { name: 'Route A', value: 12, loss: 1 },
      { name: 'Route B', value: 86, loss: 25 },
      { name: 'Route C', value: 44, loss: 0 },
    ]);
    const fetchHistory: DetailHistoryFetcher = async (_uuid, _hours, tab) =>
      tab === 'load' ? loadHistory() : history;
    render(<DetailModal open node={node()} loggedIn={false} lang="en" hasPing initialTab="ping" onOpenChange={vi.fn()} fetchHistory={fetchHistory} />);
    const routeB = await screen.findByRole('button', { name: /Route B/ });
    expect(screen.getByRole('button', { name: /Route A/ }).textContent).toContain('1.0% loss');
    fireEvent.click(routeB);
    expect(routeB.textContent).toContain('86ms');
    expect(routeB.textContent).toContain('25.0% loss');
    expect(routeB.getAttribute('data-focused')).toBe('true');
    const routeA = screen.getByRole('button', { name: /Route A/ });
    expect(routeA.getAttribute('data-muted')).toBe('true');
    expect(routeA.textContent).toContain('1.0% loss');
    expect(screen.getByRole('button', { name: /Route C/ }).textContent).toContain('44ms');
    fireEvent.click(routeB);
    expect(routeA.getAttribute('data-muted')).toBe('false');
  });

  it('reads only the Ping tracks that are actually drawn while collapsed', async () => {
    const history = pingHistory([
      { name: 'Route A', value: 12, loss: 1 },
      { name: 'Route B', value: 86, loss: 25 },
      { name: 'Hidden Route C', value: 44, loss: 88 },
    ]);
    const fetchHistory: DetailHistoryFetcher = async (_uuid, _hours, tab) =>
      tab === 'load' ? loadHistory() : history;
    render(<DetailModal open node={node()} loggedIn={false} lang="en" hasPing initialTab="ping" onOpenChange={vi.fn()} fetchHistory={fetchHistory} />);
    await screen.findByRole('button', { name: /Hidden Route C/ });
    flushAllRafs();
    const canvas = document.querySelector<HTMLCanvasElement>('#detail-slats-canvas') as HTMLCanvasElement;
    hoverHistoryCanvas(canvas);
    const readout = document.querySelector('#detail-slats-tip')?.textContent ?? '';
    expect(readout).toContain('Route A');
    expect(readout).toContain('Route B');
    expect(readout).not.toContain('Hidden Route C');
    expect(readout).not.toContain('88.0%');
  });

  it('shows seconds and preserves distinct per-track ranges within the same minute', async () => {
    const origin = new Date(2026, 0, 1, 10, 0, 0).getTime();
    const base = pingHistory([
      { name: 'Route A', value: 12 },
      { name: 'Route B', value: 86 },
      { name: 'Empty Route C', value: null, loss: null },
    ]);
    const windows = [[5, 15], [35, 45], [50, 55]] as const;
    const history: PingHistory = {
      ...base,
      sample: (count) => ({
        series: base.sample(count).series.map((series, seriesIndex) => {
          const window = windows[seriesIndex]!;
          return {
            ...series,
            buckets: {
              starts: Array<number>(count).fill(origin + window[0] * 1000),
              ends: Array<number>(count).fill(origin + window[1] * 1000),
              columns: null,
            },
            values: seriesIndex === 2 ? Array<number | null>(count).fill(null) : series.values,
            losses: seriesIndex === 2 ? Array<number | null>(count).fill(null) : series.losses,
          };
        }),
      }),
    };
    const fetchHistory: DetailHistoryFetcher = async (_uuid, _hours, tab) =>
      tab === 'load' ? loadHistory() : history;
    render(<DetailModal open node={node()} loggedIn={false} lang="en" hasPing initialTab="ping" onOpenChange={vi.fn()} fetchHistory={fetchHistory} />);
    const expand = await screen.findByRole('button', { name: /Show all/ });
    fireEvent.click(expand);
    flushAllRafs();
    const canvas = document.querySelector<HTMLCanvasElement>('#detail-slats-canvas') as HTMLCanvasElement;
    hoverHistoryCanvas(canvas);
    const clock = (timestamp: number): string => {
      const date = new Date(timestamp);
      return [date.getHours(), date.getMinutes(), date.getSeconds()]
        .map((part) => String(part).padStart(2, '0')).join(':');
    };
    const readout = document.querySelector('#detail-slats-tip')?.textContent ?? '';
    expect(readout).toContain(`${clock(origin + 5_000)}–${clock(origin + 15_000)}`);
    expect(readout).toContain(`${clock(origin + 35_000)}–${clock(origin + 45_000)}`);
    expect(readout).not.toContain(clock(origin + 50_000));
  });

  it('merges Ping ranges only when their raw bucket timestamps are equal', () => {
    const origin = new Date(2026, 0, 1, 10, 0, 0).getTime();
    const shared = {
      starts: [origin + 5_000],
      ends: [origin + 15_000],
      columns: null,
    };
    const series = [
      { ...pingSeries(1, { name: 'Route A', value: 12 }, 1), buckets: shared },
      { ...pingSeries(2, { name: 'Route B', value: 86 }, 1), buckets: shared },
    ];
    const readout = buildPingReadout({
      series,
      trackBounds: [{ alpha: 1 }, { alpha: 1 }],
      column: 0,
      plotColumns: 1,
      focus: -1,
      historyStart: origin,
      historyEnd: origin + 60_000,
      lang: 'en',
    });
    expect(readout.time).toMatch(/^\d{2}:\d{2}:\d{2}–\d{2}:\d{2}:\d{2}$/);
    expect(readout.items.every((item) => item.range === undefined)).toBe(true);
  });

  it('reads a same-minute Load interval in seconds and folds exact timestamps without adding units to missing data', () => {
    const start = new Date(2026, 0, 1, 10, 0, 5).getTime();
    const sample = {
      buckets: { starts: [start, start + 30_000], ends: [start + 10_000, start + 30_000], columns: null },
      usesCurrentRamCapacity: false, cpu: [25.25, null], ram: [null, 0], up: [], down: [],
    };
    const position = { column: 0, plotColumns: 3, historyStart: start, historyEnd: start + 60_000 };
    const cpu = buildLoadReadout(sample, position);
    expect(cpu.time).toBe('10:00:15');
    expect(cpu.items.map(({ label, value, range }) => [label, value, range])).toEqual([
      ['CPU', '25.3%', '10:00:05–10:00:15'], ['RAM', '—', undefined],
    ]);
    const ram = buildLoadReadout(sample, { ...position, column: 1, plotColumns: 6 });
    expect(ram.time).toBe('10:00:20');
    expect(ram.items.map(({ label, value, range }) => [label, value, range])).toEqual([
      ['CPU', '—', undefined], ['RAM', '0.0%', '10:00:35'],
    ]);
    const shared = buildLoadReadout({ ...sample, ram: [50, 0] }, position);
    expect(shared.time).toBe('10:00:05–10:00:15');
    expect(shared.items.map(({ range }) => range)).toEqual([undefined, undefined]);
    const sparse = { ...sample, buckets: { ...sample.buckets, columns: Int32Array.of(0, -1, 1) } };
    const missing = buildLoadReadout(sparse, { ...position, column: 1 });
    expect(missing.time).toBe('10:00:35');
    expect(missing.items.map(({ value, range }) => [value, range])).toEqual([['—', undefined], ['—', undefined]]);
  });

  it('distinguishes a Ping timeout, partial loss, valid latency and a missing sample', () => {
    const series = [
      pingSeries(1, { name: 'Timeout route', value: null, loss: 100 }, 1),
      pingSeries(2, { name: 'Partial route', value: 21.7, loss: 12.5 }, 1),
      pingSeries(3, { name: 'OK route', value: 6 }, 1),
      pingSeries(4, { name: 'Unknown route', value: null, loss: null }, 1),
    ];
    const options = { series, trackBounds: series.map(() => ({ alpha: 1 })), column: 0,
      plotColumns: 1, focus: -1, historyStart: 0, historyEnd: 1000 } as const;
    const english = buildPingReadout({ ...options, lang: 'en' }).items;
    expect(english.map(({ label, value, loss }) => [label, value, loss])).toEqual([
      ['Timeout route', 'Timeout 100%', undefined], ['Partial route', '22ms', '(loss 12.5%)'],
      ['OK route', '6ms', undefined], ['Unknown route', '—', undefined],
    ]);
    expect(english[0]?.swatch).toBe('var(--sg-danger)');
    const chinese = buildPingReadout({ ...options, lang: 'zh-CN' }).items;
    expect(chinese[0]?.value).toBe('超时 100%');
    expect(chinese[1]?.loss).toBe('(丢包 12.5%)');
  });

  it('renders complete history and live-network axes without a sampling row', async () => {
    const frames = [
      { time: '10:00', up: 4, down: 8, byNode: new Map([['node-a', { up: 4, down: 8 }]]) },
      { time: '10:05', up: 8, down: 16, byNode: new Map([['node-a', { up: 8, down: 16 }]]) },
    ];
    const { container } = render(<DetailModal open node={node()} loggedIn={false} lang="en" frames={frames} hasPing onOpenChange={vi.fn()} fetchHistory={resolvedFetcher} />);
    const chart = container.querySelector<HTMLElement>('#detail-chart-card')!;
    const network = container.querySelector<HTMLElement>('#detail-net-cell')!;
    expect(network.querySelectorAll('.sg-net-track-axis-x')).toHaveLength(2);
    const plot = container.querySelector<HTMLElement>('#detail-plot-area')!;
    Object.defineProperties(chart, { offsetWidth: { value: 358 }, offsetHeight: { value: 338 } });
    Object.defineProperties(network, { offsetWidth: { value: 358 }, offsetHeight: { value: 320 } });
    Object.defineProperty(plot, 'offsetTop', { value: 126 });
    for (const host of [chart, network]) vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, top: 0, right: 340.1, bottom: 304, left: 0, width: 340.1, height: 304, toJSON: () => ({}),
    });
    await act(async () => { await Promise.resolve(); });
    flushAllRafs();
    const canvas = chart.querySelector('canvas')!;
    expect(canvas.parentElement).toBe(chart);
    expect([canvas.style.width, canvas.style.height]).toEqual(['358px', '339px']);
    expect(controls.networkDraw.mock.lastCall?.[0]).toMatchObject({ width: 358, height: 320 });
    expect(screen.queryByText(/Sampling interval/)).toBeNull();
    const ticks = [...container.querySelectorAll('#detail-yticks > span')];
    expect(ticks.map((tick) => tick.textContent)).toEqual(['0', '50', '100%', '0', '50', '100%']);
    expect(ticks.filter((tick) => tick.querySelector('[aria-hidden]')).map((tick) => tick.textContent)).toEqual(['100%', '100%']);
    expect(container.querySelector('#detail-xticks > span:last-child')?.textContent).toBe('Now');
    expect(document.querySelector('#dnet-total-val')?.textContent).toBe('50.0 GB');
    expect(document.querySelector('#dnet-up-total')?.textContent).toBe('↑ 20.0 GB');
    expect(document.querySelector('#dnet-down-total')?.textContent).toBe('↓ 30.0 GB');
    expect(document.querySelector('#dnet-up-rate')?.textContent).toBe('8.0');
    expect(document.querySelector('#dnet-down-rate')?.textContent).toBe('16.0');
    expect(document.querySelector('#dnet-up-ymax')?.textContent).toBe('8.0M');
    expect(document.querySelector('[data-axis="upload-time"]')?.textContent).toContain('10:00');
    expect(document.querySelector('#dnet-down-ymax')?.textContent).toBe('16M');
    expect(document.querySelector('[data-axis="download-time"]')?.textContent).toContain('10:05');
  });

  it('hands off the valid Ping frame, clears hover, and keeps later empty and failed plots at 212px', async () => {
    vi.mocked(matchMedia).mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList);
    const empty = deferred<PingHistory>();
    const failed = deferred<PingHistory>();
    const fetchHistory: DetailHistoryFetcher = async (_uuid, hours, tab) =>
      tab === 'load' ? loadHistory() : hours === 24 ? empty.promise : hours === 1 ? failed.promise
        : routes(['Route A', 'Route B', 'Route C', 'Route D']);
    const { container } = render(<DetailModal open node={node()} loggedIn={false} lang="en" hasPing initialTab="ping" onOpenChange={vi.fn()} fetchHistory={fetchHistory} />);
    const plot = container.querySelector<HTMLElement>('#detail-plot-area')!;
    const canvas = container.querySelector<HTMLCanvasElement>('#detail-slats-canvas')!;
    const tip = container.querySelector<HTMLElement>('#detail-slats-tip')!;
    fireEvent.click(await screen.findByRole('button', { name: /Show all/ }));
    flushAllRafs();
    expect(plot.style.height).toBe('359px');
    hoverHistoryCanvas(canvas);
    expect(tip.textContent).toContain('Route A');

    fireEvent.click(screen.getByRole('button', { name: '24h' }));
    expect(container.querySelector('#detail-legend-slot')?.hasAttribute('inert')).toBe(true);
    hoverHistoryCanvas(canvas);
    expect(tip.textContent).toBe('');
    flushAllRafs();
    await act(async () => { empty.resolve(routes([])); });
    await waitFor(() => {
      flushAllRafs();
      expect(container.querySelector('#detail-history-status')?.textContent).toBe('No history records');
    });
    expect(plot.style.height).toBe('212px');

    fireEvent.click(screen.getByRole('button', { name: '1h' }));
    const assertFrames = () => {
      const start = performance.now();
      for (let ms = 0; ms <= 480; ms += 16) {
        flushRafs(start + ms);
        hoverHistoryCanvas(canvas);
        expect(plot.style.height).toBe('212px');
        expect(tip.textContent).toBe('');
      }
    };
    assertFrames();
    await act(async () => { failed.reject(new Error('503')); });
    await waitFor(() => {
      assertFrames();
      expect(container.querySelector('#detail-history-status')?.textContent).toBe('Could not load records');
    });
    fireEvent.click(screen.getByRole('button', { name: '24h' }));
    assertFrames();

    fireEvent.click(screen.getByRole('button', { name: '6h' }));
    hoverHistoryCanvas(canvas);
    expect(tip.textContent).toBe('');
    await waitFor(() => {
      flushAllRafs();
      expect(plot.style.height).toBe('359px');
    });
    hoverHistoryCanvas(canvas);
    expect(tip.textContent).toContain('Route A');
  });

  it('gives each rapidly selected range its own delay while the loading notice is invisible', async () => {
    const one = deferred<LoadHistory>();
    const six = deferred<LoadHistory>();
    const day = deferred<LoadHistory>();
    const requests = new Map<number, AbortSignal>();
    const fetchHistory: DetailHistoryFetcher = (_uuid, hours, tab, signal) => {
      if (tab === 'ping') return Promise.resolve(routes([]));
      requests.set(hours, signal);
      return (hours === 1 ? one : hours === 6 ? six : day).promise;
    };
    render(<>
      <style>{'.sg-detail-loading-whisper { opacity: 0 }'}</style>
      <DetailModal open node={node()} loggedIn={false} lang="en" initialHours={1} onOpenChange={() => {}} fetchHistory={fetchHistory} />
    </>);
    const whisper = () => screen.getByText('Loading load history…').parentElement!;
    const first = whisper();
    fireEvent.click(screen.getByRole('button', { name: '6h' }));
    const second = whisper();
    expect(second).not.toBe(first);
    fireEvent.click(screen.getByRole('button', { name: '24h' }));
    const latest = whisper();
    expect(latest).not.toBe(second);
    expect(latest.style.getPropertyValue('--sg-loading-delay')).toBe('120ms');
    expect([...requests].map(([hours, signal]) => [hours, signal.aborted])).toEqual([[1, true], [6, true], [24, false]]);
    await act(async () => {
      one.resolve(loadHistory());
      six.reject(new Error('503'));
      await Promise.allSettled([one.promise, six.promise]);
    });
    expect(whisper()).toBe(latest);
    await act(async () => {
      day.resolve(loadHistory(null));
      await day.promise;
    });
    expect(screen.queryByText('Loading load history…')).toBeNull();
    expect(screen.getByText('No history records')).toBeTruthy();
  });

  it.each([
    ['ready', ''], ['empty', 'No history records'], ['failed', 'Could not load records'],
  ] as const)('clears an unshown loading notice while the old chart is still fading (%s)', async (result, notice) => {
    vi.mocked(matchMedia).mockReturnValue({ matches: false, addEventListener: media.add, removeEventListener: media.remove } as unknown as MediaQueryList);
    const incoming = deferred<LoadHistory>();
    const fetchHistory: DetailHistoryFetcher = (_uuid, hours, tab) =>
      tab === 'ping' ? Promise.resolve(routes([])) : hours === 24 ? incoming.promise : Promise.resolve(loadHistory());
    const { container } = render(<>
      <style>{'.sg-detail-loading-whisper { opacity: 0 }'}</style>
      <DetailModal open node={node()} loggedIn={false} lang="en" onOpenChange={() => {}} fetchHistory={fetchHistory} />
    </>);
    await act(async () => { await Promise.resolve(); });
    flushAllRafs();
    let now = performance.now() + 10_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const status = container.querySelector('#detail-history-status[role="status"]')!;
    const legend = container.querySelector('#detail-legend-slot')!;

    fireEvent.click(screen.getByRole('button', { name: '24h' }));
    flushRafs(now += 100);
    expect(status.textContent).toBe('Loading load history…');
    expect(Number(getComputedStyle(status.firstElementChild!).opacity)).toBe(0);
    await act(async () => {
      if (result === 'failed') incoming.reject(new Error('503'));
      else incoming.resolve(loadHistory(result === 'empty' ? null : 42));
      await Promise.allSettled([incoming.promise]);
    });
    expect(legend.hasAttribute('inert')).toBe(true);
    expect(status.textContent).toBe('');
    flushRafs(now += 60);
    expect(legend.hasAttribute('inert')).toBe(true);
    expect(status.textContent).toBe('');
    flushRafs(now += 200);
    flushRafs(now += 450);
    expect(legend.hasAttribute('inert')).toBe(false);
    expect(status.textContent).toBe(notice);
  });

  it.each(['load', 'ping'] as const)('fades the visible %s notice after the outgoing chart hands off', async (tab) => {
    vi.mocked(matchMedia).mockReturnValue({ matches: false, addEventListener: media.add, removeEventListener: media.remove } as unknown as MediaQueryList);
    const incoming = deferred<LoadHistory | PingHistory>();
    const fetchHistory: DetailHistoryFetcher = (_uuid, hours, requestedTab) =>
      hours === 24 && requestedTab === tab ? incoming.promise
        : Promise.resolve(requestedTab === 'load' ? loadHistory() : routes(['Old route']));
    const { container } = render(<>
      <style>{'.sg-detail-loading-whisper { opacity: 0.6 }'}</style>
      <DetailModal open node={node()} loggedIn={false} lang="en" hasPing initialTab={tab} onOpenChange={() => {}} fetchHistory={fetchHistory} />
    </>);
    await act(async () => { await Promise.resolve(); });
    flushAllRafs();
    let now = performance.now() + 10_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const advance = (ms: number) => { now += ms; flushRafs(now); };
    const status = container.querySelector<HTMLElement>('#detail-history-status')!;

    fireEvent.click(screen.getByRole('button', { name: '24h' }));
    advance(200);
    const whisper = screen.getByText(tab === 'load' ? 'Loading load history…' : 'Loading ping records…').parentElement!;
    expect(Number(getComputedStyle(whisper).opacity)).toBe(0.6);
    await act(async () => {
      incoming.resolve(tab === 'load' ? loadHistory(42) : routes(['New route']));
      await incoming.promise;
    });
    expect(status.firstElementChild).toBe(whisper);
    expect(whisper.style.animationPlayState).toBe('paused');
    advance(145);
    expect(status.firstElementChild).toBe(whisper);
    advance(100);
    expect(status.firstElementChild).toBe(whisper);
    expect(Number(status.style.opacity)).toBeGreaterThan(0);
    expect(Number(status.style.opacity)).toBeLessThan(1);
    advance(420);
    expect(status.textContent).toBe('');
  });

  it.each([
    ['empty', true], ['failed', true], ['four tracks', true], ['four tracks', false],
  ] as const)(
    'holds only the measured Ping layout until a pending range settles to %s (expanded=%s)',
    async (result, expanded) => {
      vi.mocked(matchMedia).mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList);
      const pending = deferred<PingHistory>();
      const fetchHistory: DetailHistoryFetcher = async (_uuid, hours, tab) => tab === 'load' ? loadHistory()
        : hours === 24 ? pending.promise : missingRoutes(['Old A', 'Old B', 'Old C', 'Old D']);
      const { container } = render(<DetailModal open node={node()} loggedIn={false} lang="en" hasPing initialTab="ping" onOpenChange={vi.fn()} fetchHistory={fetchHistory} />);
      const legend = container.querySelector<HTMLElement>('#detail-legend-slot')!;
      const plot = container.querySelector<HTMLElement>('#detail-plot-area')!;
      const canvas = container.querySelector<HTMLCanvasElement>('#detail-slats-canvas')!;
      const tip = container.querySelector('#detail-slats-tip')!;
      Object.defineProperty(legend, 'offsetHeight', { get: () => parseFloat(legend.style.height) || (legend.children.length ? 51 : 0) });
      Object.defineProperty(plot, 'offsetHeight', { get: () => parseFloat(plot.style.height) || 0 });
      const expand = await screen.findByRole('button', { name: 'Show all 4' });
      flushAllRafs();
      if (expanded) fireEvent.click(expand);
      flushAllRafs();
      const heldHeight = expanded ? 359 : 212;
      expect([plot.offsetHeight, legend.offsetHeight]).toEqual([heldHeight, 51]);
      hoverHistoryCanvas(canvas);
      expect(tip.textContent).toContain('Old A');

      let now = performance.now() + 10_000;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      const advance = (ms: number) => { now += ms; flushRafs(now); };
      fireEvent.click(screen.getByRole('button', { name: '24h' }));
      for (let t = 0; t < 500; t += 10) {
        advance(10);
        expect([plot.offsetHeight, legend.offsetHeight]).toEqual([heldHeight, 51]);
      }
      expect(legend.childElementCount).toBe(0);
      expect(container.querySelector('#btn-detail-ping-expand')).toBeNull();
      expect(container.querySelector('#detail-xticks')?.childElementCount).toBe(0);
      expect(controls.drawDetail.mock.lastCall?.[1]).toMatchObject({ mode: 'ping', dormant: true, series: [] });
      hoverHistoryCanvas(canvas);
      expect(tip.textContent).toBe('');

      await act(async () => {
        if (result === 'failed') pending.reject(new Error('503'));
        else pending.resolve(routes(result === 'empty' ? [] : ['New A', 'New B', 'New C', 'New D']));
        await Promise.allSettled([pending.promise]);
      });
      const heights = [plot.offsetHeight];
      for (let t = 0; t < 480; t += 16) {
        advance(16);
        heights.push(plot.offsetHeight);
      }
      expect(heights[0]).toBe(heldHeight);
      if (result === 'four tracks') {
        expect(heights.every((height) => height === heldHeight)).toBe(true);
        expect(legend.textContent).toContain('New A');
        expect(screen.getByRole('button', { name: expanded ? 'Collapse' : 'Show all 4' }).getAttribute('aria-expanded')).toBe(String(expanded));
      } else {
        expect(heights.at(-1)).toBe(212);
        expect(heights.slice(1).every((height, i) => height <= heights[i]!)).toBe(true);
        expect(heights.filter((height) => height > 212 && height < 359).length).toBeGreaterThan(10);
        expect(legend.offsetHeight).toBe(0);
        expect(container.querySelector('#detail-history-status')?.textContent).toBe(
          result === 'failed' ? 'Could not load records' : 'No history records',
        );
      }
    },
  );

  it('settles a half-expanded Ping chart before a range transition takes over', async () => {
    vi.mocked(matchMedia).mockImplementation(() => ({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: media.add,
      removeEventListener: media.remove,
      dispatchEvent: vi.fn(() => true),
    } as MediaQueryList));
    render(<DetailModal open node={node()} loggedIn={false} lang="en" hasPing initialTab="ping" onOpenChange={vi.fn()} fetchHistory={resolvedFetcher} />);
    const expand = await screen.findByRole('button', { name: /Show all/ });
    flushAllRafs();
    const canvas = document.querySelector<HTMLCanvasElement>('#detail-slats-canvas') as HTMLCanvasElement;
    const collapsedHeight = Number.parseFloat(canvas.style.height);
    fireEvent.click(expand);
    const expansionFrames = [...raf.callbacks.keys()];
    expect(expansionFrames.length).toBeGreaterThan(0);
    flushRafs(performance.now() + 100);
    flushRafs(performance.now() + 100);
    expect(Number.parseFloat(canvas.style.height)).toBeGreaterThan(collapsedHeight);
    const partial = controls.drawDetail.mock.calls
      .map((call) => call[1] as DetailSlatsOptions)
      .filter((options) => options.mode === 'ping')
      .at(-1);
    expect(partial?.mode === 'ping' ? partial.expansionProgress : undefined).toBeGreaterThan(0);
    expect(partial?.mode === 'ping' ? partial.expansionProgress : undefined).toBeLessThan(1);
    const plot = document.querySelector<HTMLElement>('#detail-plot-area')!;
    const chevron = document.querySelector<SVGElement>('#btn-detail-ping-expand svg')!;
    expect(parseFloat(plot.style.height)).toBeGreaterThan(212);
    expect(parseFloat(plot.style.height)).toBeLessThan(359);
    expect(parseFloat(chevron.style.transform.slice(7))).toBeGreaterThan(0);
    expect(parseFloat(chevron.style.transform.slice(7))).toBeLessThan(180);
    const inFlightExpansion = [...raf.callbacks.keys()];
    expect(inFlightExpansion.length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '24h' }));
    flushAllRafs();
    const settled = controls.drawDetail.mock.calls
      .map((call) => call[1] as DetailSlatsOptions)
      .filter((options) => options.mode === 'ping')
      .at(-1);
    expect(settled?.mode === 'ping' ? settled.expansionProgress : undefined).toBe(1);
    expect(inFlightExpansion.some((id) => raf.cancelled.has(id))).toBe(true);
  });

  it('keeps DOM, scroll, focus, observers, and listeners stable during same-node telemetry refresh', async () => {
    const props = { open: true, node: node(), loggedIn: false, lang: 'en' as const, onOpenChange: vi.fn(), fetchHistory: resolvedFetcher };
    const view = render(<DetailModal {...props} />);
    await act(async () => { await Promise.resolve(); });
    flushAllRafs();
    await waitFor(() => expect(controls.drawDetail).toHaveBeenCalled());
    const panel = view.container.querySelector<HTMLDivElement>('#detail-dialog') as HTMLDivElement;
    const chart = view.container.querySelector<HTMLElement>('#detail-chart-card');
    const copy = screen.getByRole('button', { name: 'Copy link' });
    const observers = [...TestResizeObserver.instances];
    panel.scrollTop = 88;
    copy.focus();
    view.rerender(<DetailModal {...props} node={node({ cpu: 73, netIn: 7 })} />);
    expect(view.container.querySelector('#detail-chart-card')).toBe(chart);
    expect(panel.scrollTop).toBe(88);
    expect(document.activeElement).toBe(copy);
    expect(TestResizeObserver.instances).toEqual(observers);
  });

  it.each([true, false])('uses bootstrap layout only when temperature was in the first snapshot (target first=%s)', async (targetFirst) => {
    const props = { open: true, loggedIn: false, lang: 'en' as const, onOpenChange: vi.fn(), fetchHistory: resolvedFetcher };
    const unknown = node({ temp: 0, online: null, hasTelemetry: false });
    const view = render(<DetailModal {...props} node={unknown} />);
    const system = view.container.querySelector<HTMLElement>('.sg-detail-system')!;
    const chart = view.container.querySelector<HTMLElement>('#detail-net-cell')!;
    const canvas = chart.querySelector('canvas')!;
    const frame = (time: string, up: number, forTarget = true): LiveNetworkFrame => ({
      time, up, down: up, byNode: new Map(forTarget ? [['node-a', { up, down: up }]] : []),
    });
    const first = frame('10:00:01', 2, targetFirst);
    const second = frame('10:00:02', 0);
    const drawnHeight = () => (controls.networkDraw.mock.lastCall?.[0] as NetworkAtlasOptions | undefined)?.height;
    const temperatures = () => [...system.querySelectorAll('.sg-spec-row')].filter((row) => row.firstElementChild?.textContent === 'Temp');
    Object.defineProperty(chart, 'offsetHeight', { get: () => temperatures().length ? 348 : 320 });
    await act(async () => { await Promise.resolve(); });
    flushAllRafs();
    expect(drawnHeight()).toBe(320);
    view.rerender(<DetailModal {...props} node={targetFirst ? node() : { ...unknown, online: true }} frames={[first]} />);
    flushAllRafs();
    expect(chart.offsetHeight).toBe(targetFirst ? 348 : 320);
    expect(drawnHeight()).toBe(320);
    expect(chart.querySelector('#dnet-up-xend')?.textContent).toBe('10:00:01');
    view.rerender(<DetailModal {...props} node={node({ temp: 51, load: 2.45 })} frames={[first, second]} />);
    flushAllRafs();
    expect(drawnHeight()).toBe(targetFirst ? 348 : 320);
    expect(temperatures()).toHaveLength(targetFirst ? 1 : 0);
    expect(within(system).getByText('51.0°C')).not.toBeNull();
    expect(within(system).getByText('2.45 / 0.70 / 0.60')).not.toBeNull();
    expect(chart.querySelector('#dnet-up-xend')?.textContent).toBe('10:00:02');
    expect(chart.querySelector('canvas')).toBe(canvas);
    view.rerender(<DetailModal {...props} open={false} node={null} frames={[first, second]} />);
    view.rerender(<DetailModal {...props} node={node({ temp: 52 })} frames={[first, second]} />);
    expect(within(view.container.querySelector<HTMLElement>('.sg-detail-system')!).getByText('52.0°C').closest('.sg-spec-row')).not.toBeNull();
  });

  it('updates a stationary live-network hit from missing to zero and live, re-hits on scroll, and clears on exit', async () => {
    const props = { open: true, node: node(), loggedIn: false, lang: 'en' as const, onOpenChange: vi.fn(), fetchHistory: resolvedFetcher };
    const frame = (time: string, rates?: { up: number; down: number }): LiveNetworkFrame => ({
      time, up: rates?.up ?? 9, down: rates?.down ?? 10, byNode: new Map(rates ? [['node-a', rates]] : []),
    });
    const other = frame('10:00:01');
    const zero = frame('10:00:02', { up: 0, down: 0 });
    const live = frame('10:00:03', { up: 4, down: 8 });
    const view = render(<DetailModal {...props} frames={[other]} />);
    await act(async () => { await Promise.resolve(); });
    const canvas = view.container.querySelector<HTMLCanvasElement>('#detail-net-canvas')!;
    const tip = view.container.querySelector<HTMLElement>('#dnet-tip')!;
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(canvas);
    const bounds = vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 320, 320));
    Object.defineProperty(tip, 'offsetWidth', { get: () => tip.textContent!.includes('B/s') ? 98 : 54 });
    const hoverAt = (clientX: number, clientY: number) => {
      fireEvent.mouseMove(canvas, { clientX, clientY });
      flushAllRafs();
    };
    hoverAt(254, 132); // Last upload row: after the slat, before the next pitch.
    expect(tip.textContent).toBe('— · ↑ —');
    expect([tip.style.left, tip.style.top]).toEqual(['193px', '70px']);
    view.rerender(<DetailModal {...props} frames={[other, zero]} />);
    flushAllRafs();
    expect(tip.textContent).toBe('10:00:02 · ↑ 0 B/s');
    expect(tip.style.left).toBe('149px');
    view.rerender(<DetailModal {...props} frames={[other, zero, live]} />);
    flushAllRafs();
    expect(tip.textContent).toBe('10:00:03 · ↑ 4.0 MB/s');
    hoverAt(254, 230);
    expect(tip.textContent).toBe('10:00:03 · ↓ 8.0 MB/s');
    expect(tip.style.top).toBe('186px');
    bounds.mockReturnValue(new DOMRect(8, 0, 320, 320));
    fireEvent.scroll(view.container.querySelector('#detail-dialog')!);
    flushAllRafs();
    expect(tip.textContent).toBe('10:00:02 · ↓ 0 B/s');
    view.rerender(<DetailModal {...props} node={node({ online: false })} frames={[other, zero, live, frame('10:00:04')]} />);
    flushAllRafs();
    expect(tip.textContent).toBe('10:00:03 · ↓ 8.0 MB/s');
    fireEvent.mouseLeave(canvas);
    expect(tip.textContent).toBe('');
    hoverAt(254, 230);
    expect(tip.textContent).not.toBe('');
    view.rerender(<DetailModal {...props} open={false} />);
    hoverAt(254, 230);
    expect(tip.textContent).toBe('');
  });

  it('stops concrete RAF, observer, whisper, media, and canvas-listener resources on close', async () => {
    const addListener = vi.spyOn(HTMLCanvasElement.prototype, 'addEventListener');
    const removeListener = vi.spyOn(HTMLCanvasElement.prototype, 'removeEventListener');
    const dialogAddListener = vi.spyOn(HTMLDialogElement.prototype, 'addEventListener');
    const dialogRemoveListener = vi.spyOn(HTMLDialogElement.prototype, 'removeEventListener');
    const pending = deferred<LoadHistory | PingHistory>();
    const fetchHistory = vi.fn<DetailHistoryFetcher>(() => pending.promise);
    const props = { node: node(), loggedIn: false, lang: 'en' as const, hasPing: true, onOpenChange: vi.fn(), fetchHistory };
    const view = render(<DetailModal {...props} open />);
    await act(async () => { await Promise.resolve(); });
    expect(fetchHistory).toHaveBeenCalledTimes(2);
    const historyCanvas = view.container.querySelector<HTMLCanvasElement>('#detail-slats-canvas') as HTMLCanvasElement;
    const netCanvas = view.container.querySelector<HTMLCanvasElement>('#detail-net-canvas') as HTMLCanvasElement;
    const dialog = view.container.querySelector<HTMLDialogElement>('#detail-modal') as HTMLDialogElement;
    const dialogCancelRegistration = dialogAddListener.mock.calls
      .map((call, index) => ({ call, target: dialogAddListener.mock.contexts[index] }))
      .find(({ call, target }) => target === dialog && call[0] === 'cancel');
    expect(dialogCancelRegistration).toBeDefined();
    const ownedListeners = addListener.mock.calls.filter(([type]) => type === 'mousemove' || type === 'mouseleave');
    expect(ownedListeners.filter((call) => call[0] === 'mousemove')).toHaveLength(2);
    expect(TestResizeObserver.instances).toHaveLength(2);
    expect(media.add).toHaveBeenCalledWith('change', expect.any(Function));
    const whisper = view.container.querySelector<HTMLElement>('.sg-detail-loading-whisper')!;
    expect(whisper.style.getPropertyValue('--sg-loading-delay')).toBe('120ms');
    expect(whisper.style.animationPlayState).toBe('running');
    const pendingRafs = [...raf.callbacks.keys()];
    expect(pendingRafs.length).toBeGreaterThanOrEqual(3);
    const signals = fetchHistory.mock.calls.map((call) => call[3]);

    view.rerender(<DetailModal {...props} open={false} />);

    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(pendingRafs.every((id) => raf.cancelled.has(id))).toBe(true);
    expect(pendingRafs.every((id) => !raf.callbacks.has(id))).toBe(true);
    for (const observer of TestResizeObserver.instances) expect(observer.disconnect).toHaveBeenCalled();
    expect(media.remove).toHaveBeenCalledWith('change', expect.any(Function));
    expect(whisper.style.animationPlayState).toBe('paused');
    for (const canvas of [historyCanvas, netCanvas]) {
      const added = addListener.mock.calls
        .map((call, index) => ({ call, target: addListener.mock.contexts[index] }))
        .find(({ call, target }) => target === canvas && call[0] === 'mousemove');
      expect(added).toBeDefined();
      expect(removeListener.mock.calls.some(([type, listener], index) =>
        removeListener.mock.contexts[index] === canvas
        && type === added?.call[0] && listener === added.call[1])).toBe(true);
    }
    view.unmount();
    const outstandingFrames = [...raf.callbacks.keys()];
    await act(async () => { pending.resolve(loadHistory()); });
    expect(view.container.querySelector('.sg-detail-loading-whisper')).toBeNull();
    expect([...raf.callbacks.keys()]).toEqual(outstandingFrames);
    expect(dialogRemoveListener.mock.calls.some(([type, listener], index) =>
      dialogRemoveListener.mock.contexts[index] === dialog
      && type === dialogCancelRegistration?.call[0]
      && listener === dialogCancelRegistration.call[1])).toBe(true);
  });

  it('freezes loaded Ping legends and both chart axes through exit while stopping active resources', async () => {
    vi.mocked(matchMedia).mockImplementation(() => ({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: media.add,
      removeEventListener: media.remove,
      dispatchEvent: vi.fn(() => true),
    } as MediaQueryList));
    const fetchHistory = vi.fn<DetailHistoryFetcher>(resolvedFetcher);
    const props = { loggedIn: false, lang: 'en' as const, hasPing: true, initialTab: 'ping' as const, onOpenChange: vi.fn(), fetchHistory };
    const view = render(<DetailModal {...props} open node={node()} />);
    await screen.findByRole('button', { name: /Route A/ });
    flushAllRafs();
    const dialog = view.container.querySelector<HTMLDialogElement>('#detail-modal') as HTMLDialogElement;
    const panel = view.container.querySelector<HTMLDivElement>('#detail-dialog') as HTMLDivElement;
    vi.spyOn(dialog, 'getAnimations').mockReturnValue([]);
    vi.spyOn(panel, 'getAnimations').mockReturnValue([]);
    const historyAxes = [...view.container.querySelectorAll<HTMLElement>('#detail-yticks span, #detail-xticks span')].map((tick) => tick.textContent);
    const networkAxes = [...view.container.querySelectorAll<HTMLElement>('#detail-net-cell [data-axis]')].map((tick) => tick.textContent);
    expect(historyAxes.length).toBeGreaterThan(0);
    expect(networkAxes.every(Boolean)).toBe(true);
    const signals = fetchHistory.mock.calls.map((call) => call[3]);
    const pendingRafs = [...raf.callbacks.keys()];
    const observers = [...TestResizeObserver.instances];

    view.rerender(<DetailModal {...props} open={false} node={null} />);

    expect(dialog.open).toBe(true);
    expect(screen.getByRole('button', { name: 'Ping Latency', pressed: true })).not.toBeNull();
    expect(screen.getByRole('button', { name: /Route A/ })).not.toBeNull();
    expect([...view.container.querySelectorAll<HTMLElement>('#detail-yticks span, #detail-xticks span')].map((tick) => tick.textContent)).toEqual(historyAxes);
    expect([...view.container.querySelectorAll<HTMLElement>('#detail-net-cell [data-axis]')].map((tick) => tick.textContent)).toEqual(networkAxes);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(pendingRafs.every((id) => raf.cancelled.has(id) && !raf.callbacks.has(id))).toBe(true);
    for (const observer of observers) expect(observer.disconnect).toHaveBeenCalled();

    act(() => { dialog.close(); });
    expect(panel.children).toHaveLength(0);
  });

  it('makes the exiting panel inert without changing its loaded range and restores range interaction on reopen', async () => {
    vi.mocked(matchMedia).mockImplementation(() => ({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: media.add,
      removeEventListener: media.remove,
      dispatchEvent: vi.fn(() => true),
    } as MediaQueryList));
    const fetchHistory = vi.fn<DetailHistoryFetcher>(resolvedFetcher);
    const onHoursChange = vi.fn();
    const nodeA = node();
    const props = {
      loggedIn: false,
      lang: 'en' as const,
      hasPing: true,
      initialTab: 'ping' as const,
      initialHours: 6 as const,
      onOpenChange: vi.fn(),
      onHoursChange,
      fetchHistory,
    };
    const view = render(<DetailModal {...props} open node={nodeA} />);
    const routeLegend = await screen.findByRole('button', { name: /Route A/ });
    flushAllRafs();
    const panel = view.container.querySelector<HTMLDivElement>('#detail-dialog') as HTMLDivElement;
    const sixHours = screen.getByRole('button', { name: '6h' });
    const twentyFourHours = screen.getByRole('button', { name: '24h' });
    const legend = routeLegend.textContent;
    const historyAxes = [...view.container.querySelectorAll<HTMLElement>('#detail-yticks span, #detail-xticks span')]
      .map((tick) => tick.textContent);
    expect(historyAxes.length).toBeGreaterThan(0);
    expect(fetchHistory).toHaveBeenCalledTimes(2);
    expect(sixHours.getAttribute('aria-pressed')).toBe('true');
    expect(panel.inert).toBe(false);
    expect(panel.hasAttribute('inert')).toBe(false);

    view.rerender(<DetailModal {...props} open={false} node={null} />);

    expect(panel.inert).toBe(true);
    expect(panel.hasAttribute('inert')).toBe(true);
    fireEvent.click(twentyFourHours);
    expect(sixHours.getAttribute('aria-pressed')).toBe('true');
    expect(twentyFourHours.getAttribute('aria-pressed')).toBe('false');
    expect(routeLegend.isConnected).toBe(true);
    expect(routeLegend.textContent).toBe(legend);
    expect([...view.container.querySelectorAll<HTMLElement>('#detail-yticks span, #detail-xticks span')]
      .map((tick) => tick.textContent)).toEqual(historyAxes);
    expect(onHoursChange).not.toHaveBeenCalled();
    expect(fetchHistory).toHaveBeenCalledTimes(2);

    view.rerender(<DetailModal {...props} open node={nodeA} />);

    expect(panel.inert).toBe(false);
    expect(panel.hasAttribute('inert')).toBe(false);
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(4));
    fireEvent.click(twentyFourHours);
    expect(onHoursChange).toHaveBeenCalledOnce();
    expect(onHoursChange).toHaveBeenCalledWith(24);
    expect(twentyFourHours.getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(6));
  });

  it('ignores session 1 close while session 2 is exiting and clears only on session 2 completion', () => {
    vi.useFakeTimers();
    vi.mocked(matchMedia).mockImplementation(() => ({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: media.add,
      removeEventListener: media.remove,
      dispatchEvent: vi.fn(() => true),
    } as MediaQueryList));
    const props = { loggedIn: false, lang: 'en' as const, onOpenChange: vi.fn(), fetchHistory: resolvedFetcher };
    const view = render(<DetailModal {...props} open node={node()} />);
    const dialog = view.container.querySelector<HTMLDialogElement>('#detail-modal') as HTMLDialogElement;
    const panel = view.container.querySelector<HTMLDivElement>('#detail-dialog') as HTMLDivElement;
    vi.spyOn(dialog, 'getAnimations').mockReturnValue([]);
    vi.spyOn(panel, 'getAnimations').mockReturnValue([]);
    vi.spyOn(dialog, 'close').mockImplementation(() => dialog.removeAttribute('open'));

    view.rerender(<DetailModal {...props} open={false} node={null} />);
    act(() => { vi.advanceTimersByTime(170); });
    expect(panel.textContent).toContain('Tokyo Edge');
    view.rerender(<DetailModal {...props} open node={node({ uuid: 'node-b', name: 'Osaka Edge' })} />);
    view.rerender(<DetailModal {...props} open={false} node={null} />);
    act(() => { dialog.dispatchEvent(new Event('close')); });

    expect(dialog.open).toBe(true);
    expect(panel.textContent).toContain('Osaka Edge');
    act(() => { vi.advanceTimersByTime(170); });
    expect(panel.textContent).toContain('Osaka Edge');
    act(() => { dialog.dispatchEvent(new Event('close')); });
    expect(panel.children).toHaveLength(0);
  });

  it('keeps Ping interaction state frozen during exit and resets it on the next presentation', async () => {
    vi.mocked(matchMedia).mockImplementation(() => ({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: media.add,
      removeEventListener: media.remove,
      dispatchEvent: vi.fn(() => true),
    } as MediaQueryList));
    const props = { loggedIn: false, lang: 'en' as const, hasPing: true, initialTab: 'ping' as const, onOpenChange: vi.fn(), fetchHistory: resolvedFetcher };
    const view = render(<DetailModal {...props} open node={node()} />);
    const expand = await screen.findByRole('button', { name: /Show all/ });
    fireEvent.click(expand);
    expect(expand.getAttribute('aria-expanded')).toBe('true');
    const dialog = view.container.querySelector<HTMLDialogElement>('#detail-modal') as HTMLDialogElement;
    view.rerender(<DetailModal {...props} open={false} node={null} />);
    expect(expand.getAttribute('aria-expanded')).toBe('true');
    act(() => { dialog.close(); });
    view.rerender(<DetailModal {...props} open node={node()} />);
    expect((await screen.findByRole('button', { name: /Show all/ })).getAttribute('aria-expanded')).toBe('false');
  });

  it('gates billing and pin actions by login while keeping the guest pinned badge and billing position', async () => {
    const onPinnedChange = vi.fn();
    const props = { open: true, node: node(), lang: 'en' as const, pinned: true, onPinnedChange, onOpenChange: vi.fn(), fetchHistory: resolvedFetcher };
    const view = render(<DetailModal {...props} loggedIn={false} />);
    expect(screen.getByText('Pinned').closest('span.km-node-badge')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Unpin' })).toBeNull();
    expect(view.container.textContent).not.toMatch(/PRIVATE_PRICE|PRIVATE_BILLING|2030-01-01|9d left/);

    view.rerender(<DetailModal {...props} loggedIn />);
    const unpin = screen.getByRole('button', { name: 'Unpin', pressed: true });
    expect(unpin.getAttribute('data-pinned')).toBe('true');
    fireEvent.click(unpin);
    expect(onPinnedChange).toHaveBeenCalledWith('node-a', false);
    const billing = screen.getByRole('heading', { name: 'Billing & Renewal' }).closest('.sg-spec-shell.bg-card')!;
    expect(billing.previousElementSibling).toBe(view.container.querySelector('#detail-net-cell')?.parentElement);
    expect(Array.from(billing.querySelectorAll('.sg-spec-body > div'), (entry) => Array.from(entry.children, (part) => part.textContent))).toEqual([
      ['Cycle', 'Monthly · 30d'], ['Expires', '2030-01-019d left'], ['Amount', 'PRIVATE_BILLING'], ['Auto-Renewal', 'Enabled'],
    ]);

    view.rerender(<DetailModal {...props} loggedIn node={node({ price: '', billingAmount: '', expireDays: null })} />);
    expect(screen.queryByRole('heading', { name: 'Billing & Renewal' })).toBeNull();
    view.rerender(<DetailModal {...props} loggedIn={false} />);
    expect(screen.queryByRole('heading', { name: 'Billing & Renewal' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Unpin' })).toBeNull();
  });

  it('copies a direct link and returns focus to the explicit invoker after close', async () => {
    const invoker = document.createElement('button');
    const unrelated = document.createElement('button');
    document.body.append(invoker, unrelated);
    unrelated.focus();
    const copyLink = vi.fn(async () => true);
    const props = { node: node(), loggedIn: false, lang: 'en' as const, invoker, onOpenChange: vi.fn(), fetchHistory: resolvedFetcher, copyLink };
    const view = render(<DetailModal {...props} open />);
    const button = screen.getByRole('button', { name: 'Copy link' });
    fireEvent.click(button);
    await waitFor(() => expect(button.hasAttribute('data-copied')).toBe(true));
    expect(copyLink).toHaveBeenCalledWith('node-a', expect.any(HTMLElement), expect.any(Function));
    view.rerender(<DetailModal {...props} open={false} />);
    await waitFor(() => expect(document.activeElement).toBe(invoker));
  });

  it.each([false, true])('reports keyboard copy failure without vibration (reduced motion: %s)', async (reducedMotion) => {
    vi.mocked(matchMedia).mockReturnValue({ ...matchMedia('(prefers-reduced-motion: reduce)'), matches: reducedMotion });
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', { vibrate });
    const { container } = render(<DetailModal open node={node()} lang="en" loggedIn={false} onOpenChange={vi.fn()}
      fetchHistory={resolvedFetcher} copyLink={async () => false} />);
    flushAllRafs();
    const button = screen.getByRole('button', { name: 'Copy link' });
    button.focus();
    // Keyboard activation produces a click with detail 0.
    fireEvent.click(button, { detail: 0 });
    await waitFor(() => expect(button.textContent).toContain('Copy failed'));
    flushAllRafs();
    expect(container.querySelector('#detail-copy-status')?.textContent).toBe('Copy failed');
    expect(document.activeElement).toBe(button);
    expect(button.classList.contains('sg-tactile-error')).toBe(!reducedMotion);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('ignores a copy result from a closed presentation when the same node reopens', async () => {
    const pendingCopy = deferred<boolean>();
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    const copyLink = vi.fn(() => pendingCopy.promise);
    const props = { node: node(), loggedIn: false, lang: 'en' as const, onOpenChange: vi.fn(), fetchHistory: resolvedFetcher, copyLink };
    const view = render(<DetailModal {...props} open />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    view.rerender(<DetailModal {...props} open={false} />);
    view.rerender(<DetailModal {...props} open />);
    await act(async () => {
      pendingCopy.resolve(true);
      await pendingCopy.promise;
    });
    const button = screen.getByRole('button', { name: 'Copy link' });
    expect(button.textContent).toContain('Copy link');
    expect(button.hasAttribute('data-copied')).toBe(false);
    expect(timeout.mock.calls.filter((call) => call[1] === 1800)).toHaveLength(0);
  });

  it('freezes visible copy feedback during exit but cancels its timer', async () => {
    vi.mocked(matchMedia).mockReturnValue({
      ...matchMedia('(prefers-reduced-motion: reduce)'), matches: false,
    });
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    const copyLink = vi.fn(async () => true);
    const props = { node: node(), loggedIn: false, lang: 'en' as const, onOpenChange: vi.fn(), fetchHistory: resolvedFetcher, copyLink };
    const view = render(<DetailModal {...props} open />);
    const button = screen.getByRole('button', { name: 'Copy link' });
    fireEvent.click(button);
    await waitFor(() => expect(button.hasAttribute('data-copied')).toBe(true));
    const timerIndex = timeout.mock.calls.findIndex((call) => call[1] === 1800);
    const feedbackTimer = timeout.mock.results[timerIndex]?.value;
    expect(timerIndex).toBeGreaterThanOrEqual(0);
    view.rerender(<DetailModal {...props} open={false} />);
    expect(button.isConnected).toBe(true);
    expect(button.hasAttribute('data-copied')).toBe(true);
    await waitFor(() => expect(clear).toHaveBeenCalledWith(feedbackTimer));
    view.rerender(<DetailModal {...props} open />);
    expect(screen.getByRole('button', { name: 'Copy link' }).hasAttribute('data-copied')).toBe(false);
  });

  it('localizes zh-CN KPIs, load legend, history X-axis, and spec overflow tooltips without applying monospace to Chinese prose', async () => {
    const { container } = render(
      <DetailModal
        open
        node={node({ os: 'Debian GNU/Linux 12 (bookworm)', kernel: '6.1.0-28-amd64', gpuName: 'NVIDIA L40S' })}
        loggedIn={false}
        lang="zh-CN"
        onOpenChange={vi.fn()}
        fetchHistory={resolvedFetcher}
      />,
    );
    await screen.findByText(/内存 \(%\)/);
    flushAllRafs();
    const kpis = container.querySelector('#detail-kpis')!;
    expect(Array.from(kpis.children, (tile) => tile.firstElementChild?.textContent)).toEqual([
      '在线时长', '月流量配额40%', '磁盘', 'TCP / UDP / 进程',
    ]);
    expect(container.querySelector('#detail-xticks > span:last-child')?.textContent).toBe('现在');
    expect(container.querySelector('#detail-xticks > span:last-child')?.classList.contains('mono-num')).toBe(false);
    expect(container.querySelector('#detail-title')?.getAttribute('title')).toBe('Tokyo Edge');
    const system = container.querySelector<HTMLElement>('.sg-detail-system')!;
    expect(within(system).getByText('Debian GNU/Linux 12 (bookworm)').getAttribute('title')).toBe('Debian GNU/Linux 12 (bookworm)');
    expect(within(system).getByText('6.1.0-28-amd64').getAttribute('title')).toBe('6.1.0-28-amd64');
    expect(within(system).getByText('6.1.0-28-amd64').classList.contains('mono-num')).toBe(true);
    expect(within(system).getByText('NVIDIA L40S').getAttribute('title')).toBe('NVIDIA L40S');
    expect(within(system).getByText('4 逻辑 / 4 物理').classList.contains('mono-num')).toBe(false);
  });
});
