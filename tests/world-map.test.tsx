import { cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NormalizedNode } from '../src/core/types';
import {
  decodeWorldMask,
  projectNode,
  sampleWorldLand,
  WORLD_MASK_COLUMNS,
  WORLD_MASK_ROWS,
} from '../src/data/world-mask';
import { getSolarSubpoint } from '../src/canvas/world-map-field';
import {
  buildMapClusters,
  sortNodesBySeverity,
} from '../src/canvas/world-map-renderer';
import { WorldMapPanel } from '../src/features/overview/WorldMapPanel';

const context = {
  beginPath: vi.fn(),
  clearRect: vi.fn(),
  fill: vi.fn(),
  rect: vi.fn(),
  restore: vi.fn(),
  roundRect: vi.fn(),
  save: vi.fn(),
  closePath: vi.fn(),
  lineTo: vi.fn(),
  moveTo: vi.fn(),
  quadraticCurveTo: vi.fn(),
  setTransform: vi.fn(),
  stroke: vi.fn(),
  fillStyle: '',
  strokeStyle: '',
  lineWidth: 1,
} as unknown as CanvasRenderingContext2D;

class ResizeObserverStub implements ResizeObserver {
  static instances: ResizeObserverStub[] = [];
  readonly disconnect = vi.fn();
  readonly observe = vi.fn();
  readonly unobserve = vi.fn();
  constructor(_callback: ResizeObserverCallback) {
    ResizeObserverStub.instances.push(this);
  }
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
    swapUsed: 0,
    swapTotal: 0,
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

function panel(nodes: readonly NormalizedNode[], onSelectNode = vi.fn()) {
  return <WorldMapPanel nodes={nodes} overlapMode="spread" theme="dark" lang="en"
    showClock showSolarTerminator onSelectNode={onSelectNode}/>;
}

beforeEach(() => {
  ResizeObserverStub.instances = [];
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
    callback(1);
    return 1;
  }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 1024,
    bottom: 473,
    width: 1024,
    height: 473,
    toJSON: () => ({}),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('world mask', () => {
  it('decodes the full bounded RLE mask and samples land, ocean, and projection limits', () => {
    const grid = decodeWorldMask();
    expect(grid).toHaveLength(WORLD_MASK_COLUMNS * WORLD_MASK_ROWS);
    expect(grid.every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(sampleWorldLand(0.5, 0.5)).toBeGreaterThan(0.9);
    expect(sampleWorldLand(0.2, 0.4)).toBe(0);
    expect(sampleWorldLand(-0.01, 0.5)).toBe(0);
    expect(projectNode(-1_000, 1_000)).toEqual({ xPct: 98, yPct: 4 });
  });
});

describe('solar terminator', () => {
  it('tracks equinox and solstice declination with the noon subsolar longitude', () => {
    const degrees = (radians: number): number => radians * 180 / Math.PI;
    const spring = getSolarSubpoint(Date.UTC(2024, 2, 20, 12));
    const summer = getSolarSubpoint(Date.UTC(2024, 5, 21, 12));
    const winter = getSolarSubpoint(Date.UTC(2024, 11, 21, 12));
    expect(degrees(spring.declRad)).toBeCloseTo(0, 0);
    expect(degrees(summer.declRad)).toBeCloseTo(23.44, 0);
    expect(degrees(winter.declRad)).toBeCloseTo(-23.44, 0);
    expect(degrees(spring.subsolarLngRad)).toBeCloseTo(0, 5);
  });
});

describe('map clusters', () => {
  it('clusters nearby nodes, spreads identical coordinates, and orders severity', () => {
    const offline = node('offline', { online: false, cpu: 1, lng: 10, lat: 10 });
    const warning = node('warning', { cpu: 92, lng: 10.2, lat: 10.1 });
    const online = node('online', { cpu: 40, lng: 100, lat: -20 });
    const active = new Set([offline.uuid, online.uuid]);
    const clustered = buildMapClusters([online, warning, offline], active, 'cluster');
    expect(clustered).toHaveLength(2);
    expect(clustered.find((item) => item.nodes.length === 2)?.active).toBe(true);
    expect(sortNodesBySeverity([online, warning, offline]).map((item) => item.uuid))
      .toEqual(['offline', 'warning', 'online']);
    const spread = buildMapClusters([offline, warning], active, 'spread');
    expect(spread).toHaveLength(2);
    expect(spread[0]!.xPct).not.toBe(spread[1]!.xPct);
  });
});

describe('WorldMapPanel', () => {
  it('selects a marker by canvas click and by arrow-key navigation', () => {
    const onSelectNode = vi.fn();
    const first = node('first', { lng: 0, lat: 0 });
    const second = node('second', { lng: 100, lat: 0 });
    const view = render(panel([first, second], onSelectNode));
    const canvas = view.container.querySelector<HTMLCanvasElement>('#world-map-canvas')!;
    fireEvent.click(canvas, { clientX: 415, clientY: 264 });
    expect(onSelectNode).toHaveBeenCalledWith('first', canvas);

    const keyboard = view.container.querySelector<HTMLButtonElement>('#map-keyboard-target')!;
    keyboard.focus();
    fireEvent.keyDown(keyboard, { key: 'ArrowRight' });
    fireEvent.keyDown(keyboard, { key: 'Enter' });
    expect(onSelectNode).toHaveBeenLastCalledWith('second', keyboard);
  });

  it('cleans up animation, clock, hover, observer, document, and window resources', () => {
    const clearInterval = vi.spyOn(window, 'clearInterval');
    const clearTimeout = vi.spyOn(window, 'clearTimeout');
    const removeWindowListener = vi.spyOn(window, 'removeEventListener');
    const removeDocumentListener = vi.spyOn(document, 'removeEventListener');
    const view = render(panel([node('cleanup')]));
    const canvas = view.container.querySelector<HTMLCanvasElement>('#world-map-canvas')!;
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 415, clientY: 264 });
    view.unmount();

    expect(cancelAnimationFrame).toHaveBeenCalled();
    expect(clearInterval).toHaveBeenCalled();
    expect(clearTimeout).toHaveBeenCalled();
    expect(ResizeObserverStub.instances[0]?.disconnect).toHaveBeenCalled();
    expect(removeWindowListener).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(removeWindowListener).toHaveBeenCalledWith('scroll', expect.any(Function), true);
    expect(removeDocumentListener).toHaveBeenCalledWith('pointerdown', expect.any(Function), true);
  });
});
