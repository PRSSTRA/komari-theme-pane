import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activePopover,
  displayOverrides,
  events,
  loggedIn,
  privateSite,
  resetStoreForTest,
  signOut,
} from '../src/core/store';
import type {
  DisplayPreferences,
  LiveNetworkFrame,
  NormalizedNode,
  TelemetryEventItem,
} from '../src/core/types';
import { DetailLiveNetCard } from '../src/features/detail/DetailLiveNetCard';
import { EventFeedPanel } from '../src/features/overview/EventFeedPanel';
import { NetworkPanel } from '../src/features/overview/NetworkPanel';
import { OverviewSection } from '../src/features/overview/OverviewSection';
import {
  carouselDotProgress,
  createOverviewCarouselPlan,
  interpolateCarouselProgress,
  useOverviewCarousel,
} from '../src/features/overview/useOverviewCarousel';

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
const mediaListeners = new WeakMap<MediaQueryList, Set<EventListenerOrEventListenerObject>>();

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
  mediaListeners.set(query, listeners);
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

function event(
  id: number,
  type: TelemetryEventItem['type'],
  overrides: Partial<TelemetryEventItem> = {},
): TelemetryEventItem {
  return {
    id,
    nodeUuid: `node-${id}`,
    nodeName: `Node ${id}`,
    region: 'US',
    type,
    severity: type === 'online' ? 'success' : 'warn',
    isAlert: type !== 'online',
    timeStr: '12:34:56',
    ...overrides,
  };
}

function frame(time: string, up: number, down: number): LiveNetworkFrame {
  return { time, up, down, byNode: new Map() };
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
  const atlasCombinations = [
    { network: false, feed: false, alert: false, showEvents: false },
    { network: true, feed: false, alert: false, showEvents: false },
    { network: false, feed: true, alert: false, showEvents: false },
    { network: true, feed: true, alert: false, showEvents: false },
    { network: false, feed: true, alert: true, showEvents: true },
    { network: true, feed: true, alert: true, showEvents: true },
  ] as const;

  it.each(atlasCombinations)(
    'renders borderless atlas hero with map=true network=$network feed=$feed alert=$alert',
    (item) => {
      displayOverrides.value = preferences(true, item.network, item.feed);
      events.value = item.alert ? [event(1, 'offline', { severity: 'danger', isAlert: true })] : [];
      const view = render(<OverviewSection/>);
      const hero = view.container.querySelector<HTMLElement>('#overview-hero')!;
      expect(hero.dataset.overviewLayout).toBe('atlas');
      expect(view.container.querySelector('#world-map-panel')?.getAttribute('data-atlas')).toBe('true');
      expect(view.container.querySelector('#map-viewport')?.getAttribute('data-viewport-mode')).toBe('atlas');
      const summary = view.container.querySelector('#summary-bar[data-network-variant="atlas"]');
      expect(Boolean(summary)).toBe(item.network);
      if (item.network) {
        expect(summary?.className).toContain('glass-panel');
        expect(view.container.querySelector('#net-slats-canvas')).not.toBeNull();
        expect(view.container.querySelector('[data-network-track-stage="up"]')).not.toBeNull();
        expect(view.container.querySelector('[data-network-track-stage="down"]')).not.toBeNull();
      }
      expect(Boolean(view.container.querySelector('#event-feed-panel[data-event-variant="capsule"]'))).toBe(item.showEvents);
      expect(Boolean(view.container.querySelector('.sg-atlas-event-dock'))).toBe(item.showEvents);
    },
  );

  it('hides the event feed for healthy-only, guest expiring-only, and private-site states in both layouts', () => {
    for (const showMap of [true, false]) {
      displayOverrides.value = preferences(showMap, true, true);
      loggedIn.value = false;
      privateSite.value = false;
      events.value = [
        event(1, 'online', { severity: 'success', isAlert: false }),
        event(2, 'recovered', { severity: 'success', isAlert: false }),
        event(3, 'expiring', { severity: 'warn', isAlert: true, days: 3 }),
      ];
      const view = render(<OverviewSection/>);
      expect(view.container.querySelector('#event-feed-panel')).toBeNull();

      act(() => { loggedIn.value = true; });
      expect(view.container.querySelector('#event-feed-panel')).not.toBeNull();

      act(() => { privateSite.value = true; });
      expect(view.container.querySelector('#event-feed-panel')).toBeNull();
      view.unmount();
    }
  });

  it('dismisses an open events popover when alerts clear or signOut removes expiring alerts', () => {
    displayOverrides.value = preferences(true, true, true);
    loggedIn.value = true;
    events.value = [event(1, 'expiring', { severity: 'warn', isAlert: true, days: 2 })];
    const view = render(<div id="sg-stage"><OverviewSection/></div>);
    const trigger = view.container.querySelector<HTMLButtonElement>('#event-capsule-trigger')!;
    fireEvent.click(trigger);
    expect(activePopover.value).toBe('events');

    act(() => { signOut(); });
    expect(view.container.querySelector('#event-feed-panel')).toBeNull();
    expect(activePopover.value).toBeNull();

    act(() => { events.value = [event(2, 'offline', { severity: 'danger', isAlert: true })]; });
    fireEvent.click(view.container.querySelector<HTMLButtonElement>('#event-capsule-trigger')!);
    expect(activePopover.value).toBe('events');

    act(() => { events.value = [event(3, 'online', { severity: 'success', isAlert: false })]; });
    expect(view.container.querySelector('#event-feed-panel')).toBeNull();
    expect(activePopover.value).toBeNull();
  });

  const fallbackCombinations = [
    { network: true, feed: false, alert: false, layout: 'network', showEvents: false },
    { network: false, feed: true, alert: false, layout: 'cards', grid: 'hidden', showEvents: false },
    { network: false, feed: true, alert: true, layout: 'cards', grid: 'grid-cols-1', showEvents: true },
    { network: true, feed: true, alert: false, layout: 'network', showEvents: false },
    { network: true, feed: true, alert: true, layout: 'network', showEvents: true },
  ] as const;

  it.each(fallbackCombinations)(
    'renders borderless network hero or event card when map=false network=$network feed=$feed alert=$alert',
    (item) => {
      displayOverrides.value = preferences(false, item.network, item.feed);
      events.value = item.alert ? [event(1, 'high_cpu', { severity: 'warn', isAlert: true })] : [];
      const view = render(<OverviewSection/>);
      const hero = view.container.querySelector<HTMLElement>('#overview-hero')!;
      expect(hero.dataset.overviewLayout).toBe(item.layout);
      expect(view.container.querySelector('#world-map-panel')).toBeNull();
      if (item.layout === 'network') {
        const summary = view.container.querySelector('#summary-bar[data-network-variant="hero"]');
        expect(summary).not.toBeNull();
        expect(summary?.className).not.toContain('glass-panel');
        expect(view.container.querySelector('#net-slats-canvas')).not.toBeNull();
        expect(Boolean(view.container.querySelector('.sg-net-hero-event-dock'))).toBe(item.showEvents);
        expect(Boolean(view.container.querySelector('#event-feed-panel[data-event-variant="capsule"]'))).toBe(item.showEvents);
      } else {
        expect(hero.className).toContain(item.grid);
        expect(view.container.querySelector('#summary-bar')).toBeNull();
        expect(Boolean(view.container.querySelector('#event-feed-panel:not([data-event-variant="capsule"])'))).toBe(item.showEvents);
      }
    },
  );

  it('keeps atlas and borderless network hero out of mobile carousel mode', () => {
    events.value = [event(1, 'offline', { severity: 'danger', isAlert: true })];
    displayOverrides.value = { ...preferences(true, true, true), mobile_overview_inline: true };
    const atlas = render(<div id="sg-stage"><OverviewSection/></div>);
    expect(atlas.container.querySelector('#sg-stage')?.getAttribute('data-overview-carousel')).toBe('false');
    expect(atlas.container.querySelector('#map-viewport')?.getAttribute('data-viewport-mode')).toBe('atlas');
    atlas.unmount();

    displayOverrides.value = { ...preferences(false, true, true), mobile_overview_inline: true };
    const networkHero = render(<div id="sg-stage"><OverviewSection/></div>);
    expect(networkHero.container.querySelector('#sg-stage')?.getAttribute('data-overview-carousel')).toBe('false');
    expect(networkHero.container.querySelector('#overview-hero')?.getAttribute('data-overview-layout')).toBe('network');
  });
});

function networkLayout(container: Element) {
  const cell = container.querySelector<HTMLElement>('#network-traffic-cell')!;
  const top = cell.querySelector<HTMLElement>('#net-top-header')!;
  const down = cell.querySelector<HTMLElement>('#net-down-header')!;
  const canvas = cell.querySelector<HTMLCanvasElement>('#net-slats-canvas')!;
  const size = { width: 400, height: 280, topHeight: 54, downHeight: 16 };
  vi.spyOn(cell, 'offsetWidth', 'get').mockImplementation(() => size.width);
  vi.spyOn(cell, 'offsetHeight', 'get').mockImplementation(() => size.height);
  vi.spyOn(top, 'offsetTop', 'get').mockReturnValue(0);
  vi.spyOn(top, 'offsetHeight', 'get').mockImplementation(() => size.topHeight);
  vi.spyOn(down, 'offsetHeight', 'get').mockImplementation(() => size.downHeight);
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
  return { canvas, cell, top, down, size, observer, resize };
}

describe('NetworkPanel', () => {
  it('renders both axes and updates their layout after container and header resizes', () => {
    const currentNodes = [node('live', {
      netOut: 2.5,
      netIn: 4.25,
      totalUpGB: 12,
      totalDownGB: 8,
    })];
    const frames = Array.from({ length: 64 }, (_, index) => frame(
      `12:0${Math.floor(index / 60)}:${String(index % 60).padStart(2, '0')}`,
      index / 10,
      index / 5,
    ));
    const view = render(<NetworkPanel nodes={currentNodes} frames={frames}
      theme="dark" lang="en"/>);
    const { canvas, cell, top, down, size, resize } = networkLayout(view.container);
    act(() => flushAnimationFrames());
    expect(view.container.textContent).toContain('2.5 MB/s');
    expect(view.container.textContent).toContain('4.3 MB/s');
    const header = view.container.querySelector('#network-traffic-cell > #net-top-header > .sg-panel-header');
    expect(header?.querySelector('h2 > #net-title-label')?.textContent).toBe('Network & Traffic');
    const total = header?.querySelector('.sg-panel-meta');
    expect(total?.querySelector('#net-total-label')?.textContent).toBe('Total');
    expect(total?.querySelector('strong#net-total-val')?.textContent).toBe('20.0 GB');
    const axis = (id: string) => cell.querySelector<HTMLElement>(`#net-${id}`)!;
    expect(canvas.getAttribute('role')).toBe('img');
    expect(context.clearRect).toHaveBeenLastCalledWith(0, 0, 400, 280);
    for (const [direction, max, mid] of [['up', '8.0M', '4.0M'], ['down', '15M', '7.5M']]) {
      const row = axis(`${direction}-x-row`);
      expect([...row.children].map((el) => [el.id, el.textContent])).toEqual([
        [`net-${direction}-xstart`, '12:00:12'],
        [`net-${direction}-xend`, '12:01:03'],
      ]);
      expect(axis(`${direction}-ymax-row`).firstElementChild).toBe(axis(`${direction}-ymax`));
      expect(axis(`${direction}-ymid-row`).firstElementChild).toBe(axis(`${direction}-ymid`));
      expect(axis(`${direction}-ymax`).textContent).toBe(max);
      expect(axis(`${direction}-ymid`).textContent).toBe(mid);
    }
    const before = Number.parseFloat(axis('down-x-row').style.top);
    size.width = 320;
    size.height = 320;
    resize(cell);
    expect(context.clearRect).toHaveBeenLastCalledWith(0, 0, 320, 320);
    expect(axis('up-xstart').textContent).toBe('12:00:22');
    expect(axis('down-xstart').textContent).toBe('12:00:22');
    expect(Number.parseFloat(axis('down-x-row').style.top)).toBeGreaterThan(before);
    expect(Number.parseFloat(axis('down-x-row').style.top)).toBeGreaterThan(Number.parseFloat(axis('up-x-row').style.top));

    const oldUpTick = Number.parseFloat(axis('up-ymax-row').style.top);
    size.topHeight = 146;
    resize(top);
    expect(Number.parseFloat(axis('up-ymax-row').style.top)).toBeGreaterThan(oldUpTick);
    expect(Number.parseFloat(axis('up-ymax-row').style.top)).toBeGreaterThanOrEqual(size.topHeight + 4);
    const oldDownTick = Number.parseFloat(axis('down-ymax-row').style.top);
    size.downHeight = 55;
    resize(down);
    const newDownTick = Number.parseFloat(axis('down-ymax-row').style.top);
    expect(newDownTick).toBeGreaterThan(oldDownTick);
    expect(newDownTick).toBeGreaterThanOrEqual(Number.parseFloat(down.style.top) + size.downHeight + 2);

    vi.spyOn(document, 'elementFromPoint').mockImplementation((x) => x >= 0 ? canvas : null);
    fireEvent.pointerMove(canvas, { clientX: 270, clientY: 80 });
    act(() => flushAnimationFrames());
    expect(view.container.querySelector('#net-unified-tip')).not.toBeNull();
    expect(canvas.dataset.tooltip).toMatch(/12:0\d:\d{2} · ↑ /);
    fireEvent.pointerMove(canvas, { clientX: -5, clientY: 80 });
    act(() => flushAnimationFrames());
    expect(view.container.querySelector('#net-unified-tip')).toBeNull();
    expect(canvas.hasAttribute('title')).toBe(false);
  });

  it('resamples a stationary pointer and clamps the tooltip at both chart edges', () => {
    const input = { nodes: [], theme: 'dark', lang: 'en' } as const;
    const frames = Array.from({ length: 52 }, () => frame('OLD', 1, 2));
    const view = render(<NetworkPanel {...input} frames={frames}/>);
    const { canvas, cell, size, resize } = networkLayout(view.container);
    const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(canvas);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.id === 'net-unified-tip' ? 240 : 0;
    });
    const tip = () => view.container.querySelector<HTMLElement>('#net-unified-tip');
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 2, clientY: 40 });
    act(() => flushAnimationFrames());
    expect(tip()?.style.left).toBe('10px');
    expect(tip()?.textContent).toContain('OLD');
    view.rerender(<NetworkPanel {...input} frames={frames.map(() => frame('NEW', 3, 4))}/>);
    act(() => flushAnimationFrames());
    expect(tip()?.textContent).toBe('NEW · ↑ 3.0 MB/s');
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 230, clientY: 40 });
    act(() => flushAnimationFrames());
    expect(tip()?.style.left).toBe('152px');
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 245, clientY: 40 });
    act(() => flushAnimationFrames());
    expect(tip()?.style.left).toBe('8px');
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
    const view = render(<NetworkPanel nodes={[]} frames={[]} theme="light" lang="en"/>);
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
        {showOverview && <NetworkPanel frames={frames} nodes={[current]} theme="dark" lang="en"/>}
      </section></div>
      <DetailLiveNetCard active frames={frames} node={current} theme="dark" lang="en"/>
    </div>;
    const view = render(tree(true));
    const { cell, size, resize } = networkLayout(view.container);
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
        expect(watcher.observe).toHaveBeenCalledWith(cell);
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

describe('EventFeedPanel', () => {
  it('filters expiring events before rendering for signed-out visitors', () => {
    const onFilterChange = vi.fn();
    const onSelectNode = vi.fn();
    const view = render(<EventFeedPanel nodes={[]} events={[
      event(1, 'expiring', { days: 2, price: '$5' }),
      event(2, 'offline'),
      event(3, 'online'),
    ]} filter="all" loggedIn={false} privateSite={false} connection="live" lang="en"
      onFilterChange={onFilterChange} onSelectNode={onSelectNode}/>);
    expect(view.container.textContent).not.toContain('Expires in');
    expect(view.container.textContent).toContain('Node offline');
    fireEvent.click(screen.getByRole('button', { name: /Alerts/ }));
    expect(onFilterChange).toHaveBeenCalledWith('alert');
  });

  it('keeps the private event feed locked and uses last-data wording for public disconnects', () => {
    const props = { nodes: [node('stable')], events: [event(2, 'offline')], filter: 'all',
      loggedIn: false, connection: 'disconnected', lang: 'en', onFilterChange: vi.fn(), onSelectNode: vi.fn() } as const;
    const view = render(<EventFeedPanel {...props} privateSite />);
    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.getByText('Sign in to view nodes')).not.toBeNull();
    expect(view.container.querySelector('[data-event-node]')).toBeNull();
    view.rerender(<EventFeedPanel {...props} privateSite={false} />);
    expect(screen.getByRole('status').textContent).toBe('Connection lost · Showing last data');
    expect(screen.getByText(/Node offline/)).not.toBeNull();
  });

  it('renders filter empty state and opens detail from a stable mounted event row', () => {
    const onSelectNode = vi.fn();
    const item = event(4, 'online', { nodeUuid: 'stable', isAlert: false });
    const view = render(<EventFeedPanel nodes={[node('stable')]} events={[item]}
      filter="alert" loggedIn privateSite={false} connection="live" lang="en"
      onFilterChange={vi.fn()} onSelectNode={onSelectNode}/>);
    expect(view.container.textContent).toContain('No active alerts');
    view.rerender(<EventFeedPanel nodes={[node('stable')]} events={[item]}
      filter="all" loggedIn privateSite={false} connection="live" lang="en"
      onFilterChange={vi.fn()} onSelectNode={onSelectNode}/>);
    const row = view.container.querySelector<HTMLButtonElement>('[data-event-node="stable"]')!;
    fireEvent.click(row);
    expect(onSelectNode).toHaveBeenCalledWith('stable', row);
    expect(row.isConnected).toBe(true);
  });

  it('filters expiring events in capsule mode, toggles popover via click/Escape/outside, and selects nodes', () => {
    const onSelectNode = vi.fn();
    const view = render(<div id="sg-stage">
      <EventFeedPanel variant="capsule" nodes={[node('n1')]} events={[
        event(1, 'expiring', { nodeUuid: 'n1', days: 2, price: '$5', severity: 'warn', isAlert: true }),
        event(2, 'offline', { nodeUuid: 'n2', severity: 'danger', isAlert: true }),
      ]} filter="all" loggedIn={false} privateSite={false} connection="live" lang="en"
        onFilterChange={vi.fn()} onSelectNode={onSelectNode}/>
      <button type="button" id="outside-btn">Outside</button>
    </div>);
    const trigger = view.container.querySelector<HTMLButtonElement>('#event-capsule-trigger')!;
    const popover = view.container.querySelector<HTMLElement>('#event-feed-popover')!;
    expect(view.container.querySelector('#event-capsule-title')?.textContent).toBe('1 alert active');
    expect(popover.dataset.open).toBe('false');
    expect(popover.textContent).not.toContain('Expires in');

    fireEvent.click(trigger);
    expect(popover.dataset.open).toBe('true');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(popover.dataset.open).toBe('false');
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    expect(popover.dataset.open).toBe('true');
    fireEvent.pointerDown(view.container.querySelector('#outside-btn')!);
    expect(popover.dataset.open).toBe('false');

    fireEvent.click(trigger);
    const row = view.container.querySelector<HTMLButtonElement>('[data-event-node="n2"]')!;
    fireEvent.click(row);
    expect(popover.dataset.open).toBe('false');
    expect(onSelectNode).toHaveBeenCalledWith('n2', trigger);
  });
});

describe('overview carousel', () => {
  it('prioritizes a populated event feed in the center and interpolates dot shape continuously', () => {
    const labels = { map: 'Map', summary: 'Network', events: 'Events' };
    expect(createOverviewCarouselPlan({
      showMap: true,
      showSummary: true,
      showEvents: true,
      hasEvents: true,
      labels,
    })).toEqual({
      items: [
        { id: 'map', label: 'Map' },
        { id: 'events', label: 'Events' },
        { id: 'summary', label: 'Network' },
      ],
      priorityIndex: 1,
    });
    expect(interpolateCarouselProgress(150, [0, 100, 300])).toBe(1.25);
    expect(carouselDotProgress(0, 0.25)).toBe(0.75);
    expect(carouselDotProgress(1, 0.25)).toBe(0.25);
    expect(carouselDotProgress(2, 0.25)).toBe(0);
  });

  it('releases the carousel owner’s exact listeners, observer, animation, media, and timers', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const plan = createOverviewCarouselPlan({
      showMap: false,
      showSummary: true,
      showEvents: true,
      hasEvents: true,
      labels: { map: 'Map', summary: 'Network', events: 'Events' },
    });
    function CarouselHost() {
      const carousel = useOverviewCarousel({ enabled: true, mobileAppMode: false, plan });
      return (
        <section id="overview-hero" ref={carousel.trackRef}>
          <div id="summary-bar" />
          <div id="event-feed-panel" />
        </section>
      );
    }
    const addTrack = vi.spyOn(HTMLElement.prototype, 'addEventListener');
    const removeTrack = vi.spyOn(HTMLElement.prototype, 'removeEventListener');
    const addWindow = vi.spyOn(window, 'addEventListener');
    const removeWindow = vi.spyOn(window, 'removeEventListener');
    const setTimeout = vi.spyOn(window, 'setTimeout');
    const clearTimeout = vi.spyOn(window, 'clearTimeout');
    const view = render(<div id="sg-stage"><CarouselHost/></div>);
    const track = view.container.querySelector<HTMLElement>('#overview-hero')!;
    act(() => flushAnimationFrames());

    const observer = ResizeObserverStub.instances.find((instance) =>
      instance.observe.mock.calls.some(([target]) => target === track))!;
    const scrollIndex = addTrack.mock.calls.findIndex((call, index) =>
      addTrack.mock.contexts[index] === track && call[0] === 'scroll');
    const pointerIndex = addTrack.mock.calls.findIndex((call, index) =>
      addTrack.mock.contexts[index] === track && call[0] === 'pointerdown');
    const scroll = addTrack.mock.calls[scrollIndex]?.[1];
    const pointer = addTrack.mock.calls[pointerIndex]?.[1];
    let resize: EventListener | undefined;
    for (const call of addWindow.mock.calls) {
      const listener = call[1];
      if (call[0] !== 'resize' || typeof listener !== 'function') continue;
      const timerCallCount = setTimeout.mock.calls.length;
      listener(new Event('resize'));
      if (setTimeout.mock.calls.slice(timerCallCount).some((timerCall) => timerCall[1] === 90)) {
        resize = listener;
        break;
      }
    }
    expect(resize).toEqual(expect.any(Function));
    const query = vi.mocked(window.matchMedia).mock.results
      .map((result) => result.value)
      .find((candidate) => mediaListeners.get(candidate)?.size === 1)!;

    fireEvent.scroll(track);
    act(() => observer.callback([], observer));
    const [scrollRaf] = pendingAnimationFrames();
    const timerIds = setTimeout.mock.results.map((result) => result.value);
    expect(scrollRaf).toBeDefined();
    expect(timerIds.length).toBeGreaterThanOrEqual(1);
    expect(observer.disconnect).not.toHaveBeenCalled();
    expect(mediaListeners.get(query)?.size).toBe(1);
    expect(scroll).toEqual(expect.any(Function));
    expect(pointer).toEqual(expect.any(Function));

    view.unmount();

    expect(rafQueue.has(scrollRaf!)).toBe(false);
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(scrollRaf);
    expect(observer.disconnect).toHaveBeenCalledTimes(1);
    expect(removeTrack.mock.calls.some((call, index) =>
      removeTrack.mock.contexts[index] === track
      && call[0] === 'scroll' && call[1] === scroll)).toBe(true);
    expect(removeTrack.mock.calls.some((call, index) =>
      removeTrack.mock.contexts[index] === track
      && call[0] === 'pointerdown' && call[1] === pointer)).toBe(true);
    expect(removeWindow.mock.calls.some((call) => call[0] === 'resize' && call[1] === resize)).toBe(true);
    for (const timerId of timerIds) expect(clearTimeout).toHaveBeenCalledWith(timerId);
    expect(mediaListeners.get(query)?.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    const requestCount = vi.mocked(window.requestAnimationFrame).mock.calls.length;
    const carouselTimerCount = setTimeout.mock.calls.filter((call) => call[1] === 90).length;
    fireEvent.scroll(track);
    window.dispatchEvent(new Event('resize'));
    query.dispatchEvent(new Event('change'));
    act(() => { vi.runAllTimers(); });
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(requestCount);
    expect(setTimeout.mock.calls.filter((call) => call[1] === 90)).toHaveLength(carouselTimerCount);
    expect(vi.getTimerCount()).toBe(0);
  });
});
