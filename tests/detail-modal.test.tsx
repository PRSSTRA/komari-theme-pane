import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DetailTransitionRequest } from '../src/canvas/detail-transitions';
import type * as DetailSlatsModule from '../src/canvas/detail-load-ping';
import type * as NetworkSlatsModule from '../src/canvas/network-slats';
import type { LoadHistory, PingHistory, PingSeriesSample } from '../src/core/history';
import type { NormalizedNode } from '../src/core/types';
import { DetailModal, type DetailHistoryFetcher } from '../src/features/detail/DetailModal';

const controls = vi.hoisted(() => ({
  drawDetail: vi.fn(),
  loaderDestroy: vi.fn(),
  loaderStart: vi.fn(),
  loaderStop: vi.fn(),
  transitionDispose: vi.fn(),
  networkDraw: vi.fn(),
}));

vi.mock('../src/canvas/loading-controller', () => ({
  createEmbeddedLoader: vi.fn(() => ({
    start: controls.loaderStart,
    stop: controls.loaderStop,
    setEffect: vi.fn(),
    isVisible: vi.fn(() => false),
    destroy: controls.loaderDestroy,
  })),
}));

vi.mock('../src/canvas/detail-load-ping', async (importOriginal) => {
  const actual = await importOriginal<typeof DetailSlatsModule>();
  return {
    ...actual,
    drawDetailSlats: controls.drawDetail.mockImplementation(() => ({
      mode: 'load', plotColumns: 16, originX: 0, pitchX: 10, gridTopY: 8,
      gridBottomY: 180, maxY: 100, trackBounds: [],
    })),
  };
});

vi.mock('../src/canvas/network-slats', async (importOriginal) => {
  const actual = await importOriginal<typeof NetworkSlatsModule>();
  return {
    ...actual,
    resizeNetworkCanvas: vi.fn(() => ({ setTransform: vi.fn() } as unknown as CanvasRenderingContext2D)),
    drawNetworkSlats: controls.networkDraw.mockReturnValue(null),
  };
});

vi.mock('../src/canvas/detail-transitions', () => ({
  DetailTransitionController: class {
    switchTab(_tab: string, request: DetailTransitionRequest): void { request.onFrame(frame('tab')); request.onComplete?.(); }
    switchRange(_hours: number, request: DetailTransitionRequest): void { request.onFrame(frame('range')); request.onComplete?.(); }
    setPingExpanded(expanded: boolean, request: DetailTransitionRequest): void { request.onFrame(frame('ping-expand', expanded ? 1 : 0)); request.onComplete?.(); }
    fadeState(_state: string, request: DetailTransitionRequest): void { request.onFrame(frame('state')); request.onComplete?.(); }
    dispose(): void { controls.transitionDispose(); }
  },
}));

function frame(kind: 'tab' | 'range' | 'ping-expand' | 'state', expansion = 0) {
  return {
    kind, progress: 1, easedProgress: 1, reveal: 1, pingExpandProgress: expansion,
    channels: {},
  } as const;
}

class TestResizeObserver implements ResizeObserver {
  static instances: TestResizeObserver[] = [];
  readonly disconnect = vi.fn();
  readonly observe = vi.fn();
  readonly unobserve = vi.fn();
  constructor(_callback: ResizeObserverCallback) { TestResizeObserver.instances.push(this); }
}

function node(overrides: Partial<NormalizedNode> = {}): NormalizedNode {
  return {
    uuid: 'node-a', name: 'Tokyo Edge', region: 'JP', flag: '🇯🇵', group: 'Asia', city: 'Tokyo',
    lng: 139, lat: 35, os: 'Linux', kernel: '6.1', virt: 'KVM', arch: 'arm64', cpu_name: 'Ampere',
    cores: 4, physicalCores: 4, gpuName: '', public_remark: 'Primary edge', online: true,
    hasTelemetry: true, updatedAt: null, weight: 1, tags: ['edge'], price: 'PRIVATE_PRICE',
    billingAmount: 'PRIVATE_BILLING', billingCycleDays: 30, autoRenewal: true,
    expiredDate: '2030-01-01', expireDays: 9, uptimeSec: 93_600, cpu: 42.5,
    ramUsed: 2, ramTotal: 4, diskUsed: 20, diskTotal: 100, swapUsed: 0, swapTotal: 0,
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

function loadHistory(marker = 21): LoadHistory {
  return {
    empty: false,
    startTime: 0,
    endTime: 16_000,
    sample: (count) => ({
      buckets: buckets(count), usesCurrentRamCapacity: false,
      cpu: Array(count).fill(marker), ram: Array(count).fill(45),
      up: Array(count).fill(1), down: Array(count).fill(2),
    }),
  };
}

function pingSeries(id: number, name: string, count: number): PingSeriesSample {
  return {
    id, name, latest: { time: 16_000, value: 20 + id, loss: 0 }, recordTimesOnly: false,
    avgLoss: 0, maxLatency: 60, buckets: buckets(count), values: Array(count).fill(20 + id),
    losses: Array(count).fill(0),
  };
}

function pingHistory(names: readonly string[]): PingHistory {
  const summaries = names.map((name, index) => {
    const series = pingSeries(index + 1, name, 16);
    return {
      id: series.id, name: series.name, latest: series.latest,
      recordTimesOnly: series.recordTimesOnly, avgLoss: series.avgLoss, maxLatency: series.maxLatency,
    };
  });
  return {
    startTime: 0,
    endTime: 16_000,
    series: summaries,
    sample: (count) => ({ series: names.map((name, index) => pingSeries(index + 1, name, count)) }),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const resolvedFetcher: DetailHistoryFetcher = async (_uuid, _hours, tab) =>
  tab === 'load' ? loadHistory() : pingHistory(['Route A', 'Route B', 'Route C']);

beforeEach(() => {
  TestResizeObserver.instances = [];
  vi.stubGlobal('ResizeObserver', TestResizeObserver);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(performance.now()); return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ setTransform: vi.fn() } as unknown as CanvasRenderingContext2D);
  for (const item of Object.values(controls)) item.mockClear();
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.restoreAllMocks();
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

  it('switches Load/Ping and falls back to Load when Ping has no routes', async () => {
    const fetchHistory = vi.fn<DetailHistoryFetcher>(async (_uuid, _hours, tab) =>
      tab === 'ping' ? pingHistory([]) : loadHistory());
    const onTabChange = vi.fn();
    render(<DetailModal open node={node()} loggedIn={false} lang="en" initialTab="ping" onOpenChange={vi.fn()} onTabChange={onTabChange} fetchHistory={fetchHistory} />);
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
    expect(fetchHistory.mock.calls[0]?.[2]).toBe('ping');
    expect(fetchHistory.mock.calls[1]?.[2]).toBe('load');
    expect(onTabChange).toHaveBeenCalledWith('load');
    expect(screen.queryByRole('tab', { name: 'Ping Latency' })).toBeNull();
    expect(screen.getByText('Load History')).not.toBeNull();
  });

  it('aborts superseded requests and ignores their late results', async () => {
    const first = deferred<LoadHistory | PingHistory>();
    const second = deferred<LoadHistory | PingHistory>();
    const fetchHistory = vi.fn<DetailHistoryFetcher>()
      .mockImplementationOnce((_uuid, _hours, _tab, signal) => {
        expect(signal.aborted).toBe(false);
        return first.promise;
      })
      .mockImplementationOnce(() => second.promise);
    render(<DetailModal open node={node()} loggedIn={false} lang="en" onOpenChange={vi.fn()} fetchHistory={fetchHistory} />);
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1));
    const firstSignal = fetchHistory.mock.calls[0]?.[3];
    fireEvent.click(screen.getByRole('tab', { name: 'Ping Latency' }));
    expect(firstSignal?.aborted).toBe(true);
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
    await act(async () => { second.resolve(pingHistory(['Current Route', 'Backup Route', 'Third Route'])); });
    await waitFor(() => expect(screen.getByText(/Current Route/)).not.toBeNull());
    await act(async () => { first.resolve(loadHistory(99)); });
    expect(screen.getByText(/Current Route/)).not.toBeNull();
    expect(controls.drawDetail.mock.calls.some(([options]) => options.mode === 'load' && options.sample?.cpu?.[0] === 99)).toBe(false);
  });

  it('isolates a Ping route and expands or collapses all tracks', async () => {
    render(<DetailModal open node={node()} loggedIn={false} lang="en" initialTab="ping" onOpenChange={vi.fn()} fetchHistory={resolvedFetcher} />);
    const route = await screen.findByRole('button', { name: /Route B/ });
    fireEvent.click(route);
    expect(route.dataset.focused).toBe('true');
    expect(screen.getByRole('button', { name: /Route A/ }).dataset.muted).toBe('true');
    const expand = screen.getByRole('button', { name: /Show all/ });
    fireEvent.click(expand);
    expect(expand.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /Collapse/ }));
    expect(screen.getByRole('button', { name: /Show all/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('never renders billing fields while logged out and reveals all four fields after login', async () => {
    const view = render(<DetailModal open node={node()} loggedIn={false} lang="en" onOpenChange={vi.fn()} fetchHistory={resolvedFetcher} />);
    expect(view.container.textContent).not.toContain('PRIVATE_PRICE');
    expect(view.container.textContent).not.toContain('PRIVATE_BILLING');
    expect(view.container.textContent).not.toContain('9d left');
    view.rerender(<DetailModal open node={node()} loggedIn lang="en" onOpenChange={vi.fn()} fetchHistory={resolvedFetcher} />);
    await waitFor(() => expect(view.container.textContent).toContain('PRIVATE_BILLING'));
    expect(view.container.textContent).toContain('9d left');
    expect(screen.getByText('Cycle')).not.toBeNull();
    expect(screen.getByText('Expires')).not.toBeNull();
    expect(screen.getByText('Amount')).not.toBeNull();
    expect(screen.getByText('Auto-Renewal')).not.toBeNull();
  });

  it('copies a direct link and reports copied state', async () => {
    const copyLink = vi.fn(async () => true);
    render(<DetailModal open node={node()} loggedIn={false} lang="en" onOpenChange={vi.fn()} fetchHistory={resolvedFetcher} copyLink={copyLink} />);
    const button = screen.getByRole('button', { name: 'Copy link' });
    fireEvent.click(button);
    await waitFor(() => expect(button.textContent).toContain('Copied'));
    expect(copyLink).toHaveBeenCalledWith('node-a', expect.any(HTMLElement));
    expect(button.hasAttribute('data-copied')).toBe(true);
  });

  it('preserves scroll and focus during live telemetry refresh, then returns focus on close', async () => {
    const invoker = document.createElement('button');
    document.body.append(invoker);
    invoker.focus();
    const props = { open: true, node: node(), loggedIn: false, lang: 'en' as const, onOpenChange: vi.fn(), fetchHistory: resolvedFetcher };
    const view = render(<DetailModal {...props} />);
    const panel = view.container.querySelector<HTMLDivElement>('#detail-dialog') as HTMLDivElement;
    const copy = screen.getByRole('button', { name: 'Copy link' });
    panel.scrollTop = 88;
    copy.focus();
    view.rerender(<DetailModal {...props} node={node({ cpu: 73, netIn: 7 })} />);
    expect(panel.scrollTop).toBe(88);
    expect(document.activeElement).toBe(copy);
    view.rerender(<DetailModal {...props} open={false} />);
    await waitFor(() => expect(document.activeElement).toBe(invoker));
  });

  it('aborts requests and releases loaders, transitions, observers, RAFs, and listeners on unmount', async () => {
    const pending = deferred<LoadHistory | PingHistory>();
    const fetchHistory = vi.fn<DetailHistoryFetcher>(() => pending.promise);
    const view = render(<DetailModal open node={node()} loggedIn={false} lang="en" onOpenChange={vi.fn()} fetchHistory={fetchHistory} />);
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1));
    const signal = fetchHistory.mock.calls[0]?.[3];
    view.unmount();
    expect(signal?.aborted).toBe(true);
    expect(controls.loaderDestroy).toHaveBeenCalled();
    expect(controls.transitionDispose).toHaveBeenCalled();
    expect(TestResizeObserver.instances.length).toBeGreaterThanOrEqual(2);
    for (const observer of TestResizeObserver.instances) expect(observer.disconnect).toHaveBeenCalled();
    expect(cancelAnimationFrame).toHaveBeenCalled();
  });
});
