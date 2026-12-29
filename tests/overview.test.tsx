import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  displayOverrides,
  resetStoreForTest,
} from '../src/core/store';
import type {
  DisplayPreferences,
  NormalizedNode,
} from '../src/core/types';
import { DetailLiveNetCard } from '../src/features/detail/DetailLiveNetCard';
import { NetworkPanel } from '../src/features/overview/NetworkPanel';
import { OverviewSection } from '../src/features/overview/OverviewSection';

const gradient = { addColorStop: vi.fn() } as unknown as CanvasGradient;
const context = {
  beginPath: vi.fn(),
  clearRect: vi.fn(),
  closePath: vi.fn(),
  createLinearGradient: vi.fn(() => gradient),
  fill: vi.fn(),
  fillRect: vi.fn(),
  lineTo: vi.fn(),
  moveTo: vi.fn(),
  quadraticCurveTo: vi.fn(),
  restore: vi.fn(),
  save: vi.fn(),
  setLineDash: vi.fn(),
  setTransform: vi.fn(),
  stroke: vi.fn(),
  fillStyle: '',
  strokeStyle: '',
  lineWidth: 1,
  globalCompositeOperation: 'source-over',
} as unknown as CanvasRenderingContext2D;

let nextRafId = 1;
let rafQueue = new Map<number, FrameRequestCallback>();

function flushAnimationFrames(): void {
  let passes = 0;
  while (rafQueue.size > 0) {
    if (++passes > 20) throw new Error('Animation frame queue did not settle');
    const queued = [...rafQueue];
    rafQueue.clear();
    for (const [id, callback] of queued) callback(id);
  }
}

function pendingAnimationFrames(): number[] {
  return [...rafQueue.keys()];
}

class ResizeObserverStub implements ResizeObserver {
  static instances: ResizeObserverStub[] = [];
  readonly disconnect = vi.fn();
  readonly observe = vi.fn();
  readonly unobserve = vi.fn();
  readonly callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    ResizeObserverStub.instances.push(this);
  }
}

function mediaQuery(matches: boolean): MediaQueryList {
  const listeners = new Set<EventListenerOrEventListenerObject>();
  const query = {
    matches,
    media: '(max-width: 1023px)',
    onchange: null,
    addEventListener: vi.fn((_type: string, listener: EventListenerOrEventListenerObject) => {
      listeners.add(listener);
    }),
    removeEventListener: vi.fn((_type: string, listener: EventListenerOrEventListenerObject) => {
      listeners.delete(listener);
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn((event: Event) => {
      for (const listener of listeners) {
        if (typeof listener === 'function') listener.call(query, event);
        else listener.handleEvent(event);
      }
      return !event.defaultPrevented;
    }),
  } as unknown as MediaQueryList;
  return query;
}

function node(uuid: string, overrides: Partial<NormalizedNode> = {}): NormalizedNode {
  return {
    uuid,
    name: uuid,
    region: 'US',
    flag: '🇺🇸',
    group: '',
    city: 'New York',
    lng: 0,
    lat: 0,
    os: '',
    kernel: '',
    virt: '',
    arch: '',
    cpu_name: '',
    cores: 1,
    physicalCores: 1,
    gpuName: '',
    public_remark: '',
    online: true,
    hasTelemetry: true,
    updatedAt: null,
    weight: 0,
    tags: [],
    price: '',
    billingAmount: '',
    billingCycleDays: 0,
    autoRenewal: false,
    expiredDate: '',
    expireDays: null,
    uptimeSec: 0,
    cpu: 20,
    ramUsed: 0,
    ramTotal: 0,
    diskUsed: 0,
    diskTotal: 0,
    swapUsedGB: 0,
    swapTotalGB: 0,
    netIn: 0,
    netOut: 0,
    trafficUsedTB: 0,
    trafficLimitTB: 0,
    totalUpGB: 0,
    totalDownGB: 0,
    load: 0,
    load5: 0,
    load15: 0,
    temp: 0,
    proc: 0,
    tcp: 0,
    udp: 0,
    ...overrides,
  };
}

function preferences(
  showMap: boolean,
  showSummary: boolean,
  showEvents: boolean,
): Partial<DisplayPreferences> {
  return {
    show_world_map: showMap,
    show_summary_bar: showSummary,
    show_event_feed: showEvents,
    mobile_overview_inline: false,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  nextRafId = 1;
  rafQueue = new Map();
  resetStoreForTest();
  ResizeObserverStub.instances = [];
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  vi.stubGlobal('matchMedia', vi.fn(() => mediaQuery(true)));
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
    const id = nextRafId++;
    rafQueue.set(id, callback);
    return id;
  }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => {
    rafQueue.delete(id);
  }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    x: 0, y: 0, top: 0, left: 0, right: 400, bottom: 280, width: 400, height: 280,
    toJSON: () => ({}),
  }));
});

afterEach(() => {
  cleanup();
  resetStoreForTest();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('OverviewSection layouts', () => {
  it.each([false, true] as const)(
    'renders borderless atlas hero with map=true network=%s without standalone event docks',
    (network) => {
      displayOverrides.value = preferences(true, network, true);
      const view = render(<OverviewSection/>);
      const hero = view.container.querySelector<HTMLElement>('#overview-hero')!;
      expect(hero.dataset.overviewLayout).toBe('atlas');
      expect(view.container.querySelector('#world-map-panel')?.getAttribute('data-atlas')).toBe('true');
      expect(view.container.querySelector('#map-viewport')?.getAttribute('data-viewport-mode')).toBe('atlas');
      const summary = view.container.querySelector('#summary-bar[data-network-variant="atlas"]');
      expect(Boolean(summary)).toBe(network);
      if (network) {
        expect(summary?.className).toContain('glass-panel');
        expect(view.container.querySelector('#net-slats-canvas')).not.toBeNull();
        expect(view.container.querySelector('[data-network-track-stage="up"]')).not.toBeNull();
        expect(view.container.querySelector('[data-network-track-stage="down"]')).not.toBeNull();
      }
      expect(view.container.querySelector('#event-feed-panel')).toBeNull();
      expect(view.container.querySelector('.sg-atlas-event-dock')).toBeNull();
    },
  );

  it.each([
    { network: true, layout: 'network' },
    { network: false, layout: 'cards' },
  ] as const)(
    'renders borderless network hero or hidden overview when map=false network=$network',
    (item) => {
      displayOverrides.value = preferences(false, item.network, true);
      const view = render(<OverviewSection/>);
      const hero = view.container.querySelector<HTMLElement>('#overview-hero')!;
      expect(hero.dataset.overviewLayout).toBe(item.layout);
      expect(view.container.querySelector('#world-map-panel')).toBeNull();
      expect(view.container.querySelector('#event-feed-panel')).toBeNull();
      if (item.network) {
        const summary = view.container.querySelector('#summary-bar[data-network-variant="hero"]');
        expect(summary).not.toBeNull();
        expect(summary?.className).not.toContain('glass-panel');
        expect(view.container.querySelector('#net-slats-canvas')).not.toBeNull();
      } else {
        expect(hero.className).toContain('hidden');
        expect(view.container.querySelector('#summary-bar')).toBeNull();
      }
    },
  );

  it('keeps the atlas and borderless network hero in the merged mobile home', () => {
    displayOverrides.value = { ...preferences(true, true, true), mobile_overview_inline: true };
    const atlas = render(<div id="sg-stage"><OverviewSection/></div>);
    expect(atlas.container.querySelector('#map-viewport')?.getAttribute('data-viewport-mode')).toBe('atlas');
    atlas.unmount();

    displayOverrides.value = { ...preferences(false, true, true), mobile_overview_inline: true };
    const networkHero = render(<div id="sg-stage"><OverviewSection/></div>);
    expect(networkHero.container.querySelector('#overview-hero')?.getAttribute('data-overview-layout')).toBe('network');
  });
});

function networkLayout(container: Element) {
  const cell = container.querySelector<HTMLElement>('#summary-bar')!;
  const track = cell.querySelector<HTMLElement>('[data-network-track-stage="up"]')!;
  const canvas = cell.querySelector<HTMLCanvasElement>('#net-slats-canvas')!;
  const size = { width: 400, height: 280 };
  vi.spyOn(cell, 'offsetWidth', 'get').mockImplementation(() => size.width);
  vi.spyOn(cell, 'offsetHeight', 'get').mockImplementation(() => size.height);
  vi.spyOn(track, 'offsetWidth', 'get').mockImplementation(() => size.width);
  vi.spyOn(canvas, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, size.width, size.height));
  const observer = ResizeObserverStub.instances.find((instance) =>
    instance.observe.mock.calls.some(([target]) => target === cell))!;
  const resize = (target: HTMLElement) => {
    expect(observer.observe).toHaveBeenCalledWith(target);
    act(() => {
      observer.callback([{
        target, contentRect: target.getBoundingClientRect(),
        borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [],
      }], observer);
      flushAnimationFrames();
    });
  };
  return { canvas, cell, track, size, observer, resize };
}

describe('NetworkPanel', () => {
  it('updates both axes after resizing the network hero', () => {
    const frames = Array.from({ length: 64 }, (_, index) => ({
      time: String(index), up: index / 10, down: index / 5, byNode: new Map(),
    }));
    const view = render(<NetworkPanel variant="hero" nodes={[]} frames={frames} theme="dark" lang="en"/>);
    const { cell, size, resize } = networkLayout(view.container);
    act(flushAnimationFrames);
    const axis = (id: string) => cell.querySelector(`#net-${id}`)?.textContent;
    expect(axis('up-ymax')).toBe('8.0M');
    expect(axis('down-ymax')).toBe('15M');
    expect(axis('up-xend')).toBe('63');
    expect(axis('down-xend')).toBe('63');
    size.width = 320;
    size.height = 320;
    resize(cell);
    expect(context.clearRect).toHaveBeenLastCalledWith(0, 0, 320, 320);
    expect(axis('up-xstart')).toBe('22');
    expect(axis('down-xstart')).toBe('22');
  });

  it('resamples a stationary pointer and clamps the tooltip at both chart edges', () => {
    const input = { nodes: [], theme: 'dark', lang: 'en', variant: 'hero' } as const;
    const frames = Array.from({ length: 52 }, () => ({ time: 'OLD', up: 1, down: 2, byNode: new Map() }));
    const view = render(<NetworkPanel {...input} frames={frames}/>);
    const { canvas, cell, size, resize } = networkLayout(view.container);
    const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(canvas);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.id === 'net-unified-tip' ? 240 : 0;
    });
    const tip = () => view.container.querySelector<HTMLElement>('#net-unified-tip');
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 20, clientY: 100 });
    act(() => flushAnimationFrames());
    expect(tip()?.style.left).toBe('10px');
    expect(tip()?.textContent).toContain('OLD');
    view.rerender(<NetworkPanel {...input} frames={frames.map(() => ({ time: 'NEW', up: 3, down: 4, byNode: new Map() }))}/>);
    act(() => flushAnimationFrames());
    expect(tip()?.textContent).toBe('NEW · ↑ 3.0 MB/s');
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 228, clientY: 100 });
    act(flushAnimationFrames);
    expect(tip()?.style.left).toBe('124px');
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 244, clientY: 100 });
    act(flushAnimationFrames);
    expect(tip()?.style.left).toBe('4px');
    hit.mockReturnValue(null);
    size.width = 360;
    resize(cell);
    expect(tip()).toBeNull();
  });

  it('releases its exact animation, observer, pointer, and resize resources', () => {
    const addCanvas = vi.spyOn(HTMLCanvasElement.prototype, 'addEventListener');
    const removeCanvas = vi.spyOn(HTMLCanvasElement.prototype, 'removeEventListener');
    const addWindow = vi.spyOn(window, 'addEventListener');
    const removeWindow = vi.spyOn(window, 'removeEventListener');
    const view = render(<NetworkPanel variant="atlas" nodes={[]} frames={[]} theme="light" lang="en"/>);
    const { canvas, observer } = networkLayout(view.container);
    const pointerMoveIndex = addCanvas.mock.calls.findIndex((call, index) =>
      addCanvas.mock.contexts[index] === canvas && call[0] === 'pointermove');
    const pointerMove = addCanvas.mock.calls[pointerMoveIndex]?.[1];
    const resizeIndex = addWindow.mock.calls.findIndex((call) => call[0] === 'resize');
    const resize = addWindow.mock.calls[resizeIndex]?.[1];
    const [networkRaf] = pendingAnimationFrames();

    expect(view.container.querySelector('#net-top-header .sg-panel-meta #net-total-val')?.textContent).toBe('—');
    expect(networkRaf).toBeDefined();
    expect(observer.disconnect).not.toHaveBeenCalled();
    expect(pointerMove).toEqual(expect.any(Function));
    expect(resize).toEqual(expect.any(Function));

    view.unmount();

    expect(rafQueue.has(networkRaf!)).toBe(false);
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(networkRaf);
    expect(observer.disconnect).toHaveBeenCalledTimes(1);
    expect(removeCanvas.mock.calls.some((call, index) =>
      removeCanvas.mock.contexts[index] === canvas
      && call[0] === 'pointermove' && call[1] === pointerMove)).toBe(true);
    expect(removeWindow).toHaveBeenCalledWith('resize', resize);
    const requestCount = vi.mocked(window.requestAnimationFrame).mock.calls.length;
    canvas.dispatchEvent(new PointerEvent('pointermove'));
    window.dispatchEvent(new Event('resize'));
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(requestCount);
  });

  it('shares 52 frames and early peaks across different chart widths, following the current layout', async () => {
    const current = node('live');
    const frames = Array.from({ length: 52 }, (_, i) => {
      const up = i < 8 ? 80 : 2, down = i < 8 ? 160 : 4;
      return { time: `12:00:${String(i).padStart(2, '0')}`, up, down,
        byNode: new Map([[current.uuid, { up, down }]]) };
    });
    const tree = (showOverview: boolean) => <div id="sg-stage" data-mobile-app="true" data-mobile-overview="inline">
      <div id="hero-stage"><section id="overview-hero">
        {showOverview && <NetworkPanel variant="hero" frames={frames} nodes={[current]} theme="dark" lang="en"/>}
      </section></div>
      <DetailLiveNetCard active frames={frames} node={current} theme="dark" lang="en"/>
    </div>;
    const view = render(tree(true));
    const { cell, track, size, resize } = networkLayout(view.container);
    const stage = view.container.querySelector<HTMLElement>('#sg-stage')!;
    const detail = view.container.querySelector<HTMLElement>('#detail-net-cell')!;
    const hero = view.container.querySelector<HTMLElement>('#hero-stage')!;
    vi.spyOn(hero, 'clientWidth', 'get').mockReturnValue(400);
    vi.spyOn(detail, 'offsetWidth', 'get').mockReturnValue(312);
    vi.spyOn(detail, 'offsetHeight', 'get').mockReturnValue(320);
    const axis = (id: string) => view.container.querySelector(`#${id}`)?.textContent;
    const checkRange = (prefix: string, start: string, maxima: string[]) => {
      for (const [i, direction] of ['up', 'down'].entries()) {
        expect(axis(`${prefix}-${direction}-xstart`)).toBe(start);
        expect(axis(`${prefix}-${direction}-xend`)).toBe('12:00:51');
        expect(axis(`${prefix}-${direction}-ymax`)).toBe(maxima[i]);
      }
    };
    const waitDraw = async () => { await new Promise((resolve) => setTimeout(resolve, 0)); act(flushAnimationFrames); };
    act(flushAnimationFrames);
    checkRange('net', '12:00:00', ['100M', '200M']);
    checkRange('dnet', '12:00:00', ['100M', '200M']);
    expect(detail.querySelector('canvas')?.width).toBe(312);

    size.width = 312;
    resize(cell);
    for (const watcher of ResizeObserverStub.instances) {
      if (watcher.observe.mock.calls.some(([target]) => target === detail)) {
        expect(watcher.observe).toHaveBeenCalledWith(track);
        watcher.callback([], watcher);
      }
    }
    act(flushAnimationFrames);
    checkRange('net', '12:00:11', ['4.0M', '6.0M']);
    checkRange('dnet', '12:00:11', ['4.0M', '6.0M']);

    stage.dataset.mobileOverview = 'tab';
    await waitDraw();
    checkRange('net', '12:00:00', ['100M', '200M']);
    checkRange('dnet', '12:00:00', ['100M', '200M']);

    stage.dataset.mobileOverview = 'inline';
    view.rerender(tree(false));
    await waitDraw();
    checkRange('dnet', '12:00:11', ['4.0M', '6.0M']);
  });

  it('renders full-bleed atlas panel with single canvas, dual hit zones, touch scrubbing, and detail window sync', () => {
    const current = node('live', {
      netOut: 3.5,
      netIn: 8.25,
      totalUpGB: 120,
      totalDownGB: 340,
    });
    const frames = Array.from({ length: 48 }, (_, index) => ({
      time: `12:00:${String(index).padStart(2, '0')}`,
      up: index < 6 ? 40 : 3.5,
      down: index < 6 ? 90 : 8.25,
      byNode: new Map([[current.uuid, { up: index < 6 ? 40 : 3.5, down: index < 6 ? 90 : 8.25 }]]),
    }));
    const view = render(
      <div id="sg-stage" data-mobile-app="false" data-mobile-overview="inline">
        <div id="hero-stage">
          <section id="overview-hero" data-overview-layout="atlas">
            <NetworkPanel variant="atlas" nodes={[current]} frames={frames} theme="dark" lang="en" />
          </section>
        </div>
        <DetailLiveNetCard active frames={frames} node={current} theme="dark" lang="en" />
        <button type="button" id="outside-touch">Outside</button>
      </div>,
    );
    const summary = view.container.querySelector<HTMLElement>('#summary-bar')!;
    const cell = view.container.querySelector<HTMLElement>('#network-traffic-cell')!;
    const upStage = view.container.querySelector<HTMLElement>('[data-network-track-stage="up"]')!;
    const downStage = view.container.querySelector<HTMLElement>('[data-network-track-stage="down"]')!;
    const canvas = view.container.querySelector<HTMLCanvasElement>('#net-slats-canvas')!;
    const detail = view.container.querySelector<HTMLElement>('#detail-net-cell')!;
    vi.spyOn(summary, 'offsetWidth', 'get').mockReturnValue(920);
    vi.spyOn(summary, 'offsetHeight', 'get').mockReturnValue(200);
    vi.spyOn(cell, 'offsetWidth', 'get').mockReturnValue(884);
    vi.spyOn(upStage, 'offsetWidth', 'get').mockReturnValue(360);
    vi.spyOn(upStage, 'offsetHeight', 'get').mockReturnValue(90);
    vi.spyOn(downStage, 'offsetWidth', 'get').mockReturnValue(360);
    vi.spyOn(downStage, 'offsetHeight', 'get').mockReturnValue(90);
    vi.spyOn(detail, 'offsetWidth', 'get').mockReturnValue(312);
    vi.spyOn(detail, 'offsetHeight', 'get').mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === summary || this === canvas) return new DOMRect(0, 0, 920, 200);
      if (this === upStage) return new DOMRect(18, 82, 360, 90);
      if (this === downStage) return new DOMRect(410, 82, 360, 90);
      return new DOMRect(0, 0, 400, 280);
    });

    act(() => flushAnimationFrames());

    expect(context.clearRect).toHaveBeenCalledWith(0, 0, 920, 200);
    expect(view.container.querySelector('#net-title-label')?.textContent).toBe('Network & Traffic');
    expect(view.container.querySelector('#net-total-label')?.textContent).toBe('Total');
    expect(view.container.querySelector('#net-total-val')?.textContent).toBe('460 GB');
    expect(view.container.querySelector('#net-up-label')?.textContent).toBe('↑ Upload');
    expect(view.container.querySelector('#net-down-label')?.textContent).toBe('↓ Download');
    expect(view.container.querySelector('#net-up-rate')?.textContent).toBe('3.5');
    expect(view.container.querySelector('#net-down-rate')?.textContent).toBe('8.3');
    expect(view.container.querySelector('#net-up-total')?.textContent).toBe('↑ 120 GB');
    expect(view.container.querySelector('#net-down-total')?.textContent).toBe('↓ 340 GB');
    expect(view.container.querySelector('#net-up-ymax')?.textContent).toBe('50M');
    expect(view.container.querySelector('#net-down-ymax')?.textContent).toBe('120M');
    expect(view.container.querySelector('#net-up-xstart')?.textContent).toBe('12:00:01');
    expect(view.container.querySelector('#net-up-xend')?.textContent).toBe('12:00:47');
    expect(view.container.querySelector('#dnet-up-xstart')?.textContent).toBe('12:00:01');
    expect(view.container.querySelector('#dnet-down-ymax')?.textContent).toBe('120M');

    vi.spyOn(document, 'elementFromPoint').mockReturnValue(canvas);
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 140, clientY: 120 });
    act(() => flushAnimationFrames());
    expect(view.container.querySelectorAll('#net-unified-tip')).toHaveLength(1);
    expect(view.container.querySelector('#net-unified-tip')?.textContent).toContain('↑');

    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 520, clientY: 120 });
    act(() => flushAnimationFrames());
    expect(view.container.querySelectorAll('#net-unified-tip')).toHaveLength(1);
    expect(view.container.querySelector('#net-unified-tip')?.textContent).toContain('↓');
    fireEvent.pointerLeave(canvas);
    act(() => flushAnimationFrames());
    expect(view.container.querySelector('#net-unified-tip')).toBeNull();

    fireEvent.pointerDown(canvas, { pointerType: 'touch', clientX: 120, clientY: 125 });
    act(() => flushAnimationFrames());
    expect(view.container.querySelector('#net-unified-tip')?.textContent).toContain('↑');
    fireEvent.pointerMove(canvas, { pointerType: 'touch', clientX: 500, clientY: 125 });
    act(() => flushAnimationFrames());
    expect(view.container.querySelector('#net-unified-tip')?.textContent).toContain('↓');
    fireEvent.pointerCancel(canvas, { pointerType: 'touch' });
    act(flushAnimationFrames);
    expect(view.container.querySelector('#net-unified-tip')).toBeNull();
    fireEvent.pointerDown(canvas, { pointerType: 'touch', clientX: 500, clientY: 125 });
    act(flushAnimationFrames);
    fireEvent.pointerUp(canvas, { pointerType: 'touch', clientX: 500, clientY: 125 });
    act(() => flushAnimationFrames());
    expect(view.container.querySelector('#net-unified-tip')).toBeNull();

    fireEvent.pointerDown(canvas, { pointerType: 'touch', clientX: 500, clientY: 125 });
    act(() => flushAnimationFrames());
    expect(view.container.querySelector('#net-unified-tip')?.textContent).toContain('↓');
    fireEvent.pointerDown(view.container.querySelector('#outside-touch')!);
    act(() => flushAnimationFrames());
    expect(view.container.querySelector('#net-unified-tip')).toBeNull();
  });
});
