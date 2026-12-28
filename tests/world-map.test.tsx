import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activePopover } from '../src/core/store';
import type { MapOverlapMode, NormalizedNode } from '../src/core/types';
import {
  decodeWorldMask,
  projectNode,
  sampleWorldLand,
  WORLD_MASK_COLUMNS,
  WORLD_MASK_ROWS,
} from '../src/data/world-mask';
import {
  ensurePatternWavesField,
  getSolarSubpoint,
  getWorldMapPalette,
  PATTERN_WAVES,
  resolveFieldCellStyle,
} from '../src/canvas/world-map-field';
import {
  buildMapClusters,
  renderWorldMap,
  sortNodesBySeverity,
} from '../src/canvas/world-map-renderer';
import { createDialogLifecycle } from '../src/features/mobile/dialogLifecycle';
import {
  WorldMapPanel, type WorldMapViewportMode,
} from '../src/features/overview/WorldMapPanel';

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

const originalSwitchDescriptor = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype, 'switch',
);

function domRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left, y: top, top, left, right: left + width, bottom: top + height, width, height,
    toJSON: () => ({}),
  };
}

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

function panel(
  nodes: readonly NormalizedNode[],
  onSelectNode = vi.fn(),
  overlapMode: MapOverlapMode = 'spread',
  viewportMode: WorldMapViewportMode = 'grid',
) {
  return <WorldMapPanel nodes={nodes} overlapMode={overlapMode} theme="dark" lang="en"
    showClock showSolarTerminator viewportMode={viewportMode} onSelectNode={onSelectNode}/>;
}

function trustedPointer(
  type: string, clientX: number, clientY: number, pointerId = 1, pointerType = 'touch',
): PointerEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    detail: type === 'click' ? 1 : 0,
  });
  Object.defineProperties(event, {
    isTrusted: { value: true },
    pointerId: { value: pointerId },
    pointerType: { value: pointerType },
  });
  return event as PointerEvent;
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
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-map-tip-list')) return domRect(0, 0, 200, 60);
    if (this.hasAttribute('data-pick-node')) {
      const list = this.parentElement;
      const rows = list ? [...list.querySelectorAll('[data-pick-node]')] : [];
      const index = rows.indexOf(this);
      const top = index * 20 - (list?.scrollTop ?? 0);
      return domRect(0, top, 200, 20);
    }
    return domRect(0, 0, 1024, 473);
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalSwitchDescriptor) {
    Object.defineProperty(HTMLInputElement.prototype, 'switch', originalSwitchDescriptor);
  } else {
    Reflect.deleteProperty(HTMLInputElement.prototype, 'switch');
  }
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

  it('draws a 4.75px node on the lifted grid and a one-pixel focus outline after the field', () => {
    const marker = node('marker');
    const nowMs = Date.UTC(2024, 2, 20, 12);
    const roundRect = vi.fn();
    const fillColors: string[] = [];
    const ctx = {
      ...context, roundRect,
      fill(this: CanvasRenderingContext2D) { fillColors.push(String(this.fillStyle)); },
    } as unknown as CanvasRenderingContext2D;
    const [{ cx, cy } = { cx: NaN, cy: NaN }] = renderWorldMap(ctx, {
      width: 1024, height: 473, clusters: buildMapClusters([marker], new Set(), 'cluster'),
      overlapMode: 'cluster', isLight: false, showTerminator: true, nowMs,
      keyboardKey: 'c-marker',
    });
    const field = ensurePatternWavesField(1024, 473, false, true, nowMs);
    const column = Math.round((cx - field.originX) / 5 - 0.5);
    const row = Math.round((cy - field.originY) / 5 - 0.5);
    expect(cx).toBe(414.5);
    expect(field.dayFactor[row * field.cols + column]).toBeCloseTo(1, 5);
    expect(cy).toBeCloseTo(263.1675, 4);
    expect(roundRect).toHaveBeenCalledWith(cx - 4.75 * 0.5 * 1.05, cy - 4.75 * 0.5 * 1.05,
      4.75 * 1.05, 4.75 * 1.05, 4.75 * 0.5 * 1.05 * 0.3);
    expect(fillColors).toContain('rgba(133,201,163,0.240)');
    expect(roundRect.mock.lastCall?.[0]).toBeCloseTo(cx - 4.575, 5);
    expect(roundRect.mock.lastCall?.[1]).toBeCloseTo(cy - 4.575, 5);
    expect(roundRect.mock.lastCall?.[2]).toBeCloseTo(9.15, 5);
    expect(roundRect.mock.lastCall?.[4]).toBe(2.5);
    expect(ctx.lineWidth).toBe(1);
  });

  it('uses compact edge fade bounds and enlarged marker scale on narrow atlas viewports', () => {
    const marker = node('mobile-marker', { lng: 139, lat: 35 });
    const nowMs = Date.UTC(2024, 2, 20, 12);
    const gradientCoords: number[][] = [];
    const roundRect = vi.fn();
    const ctx = {
      ...context,
      roundRect,
      createLinearGradient: vi.fn((x0: number, y0: number, x1: number, y1: number) => {
        gradientCoords.push([x0, y0, x1, y1]);
        return { addColorStop: vi.fn() };
      }),
      fillRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    const [{ cx, cy } = { cx: NaN, cy: NaN }] = renderWorldMap(ctx, {
      width: 390,
      height: 265,
      clusters: buildMapClusters([marker], new Set([marker.uuid]), 'cluster'),
      overlapMode: 'cluster',
      isLight: false,
      showTerminator: false,
      nowMs,
      edgeFade: true,
      atlasInset: { top: 48, bottom: 8, x: 2, pitch: 4.5 },
    });

    expect(gradientCoords[0]).toEqual([0, 0, 0, 53]);
    expect(gradientCoords[1]).toEqual([0, 265, 0, 225.25]);
    expect(gradientCoords[2]?.[2]).toBeCloseTo(27.3, 6);
    expect(gradientCoords[3]?.[2]).toBeCloseTo(362.7, 6);
    const expectedSize = 4.5 * 0.95 * 1.18;
    expect(roundRect).toHaveBeenCalledWith(
      cx - expectedSize * 0.5,
      cy - expectedSize * 0.5,
      expectedSize,
      expectedSize,
      expectedSize * 0.5 * 0.3,
    );
  });

  it('masks terminator bands to zero outside ultrawide map bounds with smooth edge falloff', () => {
    const nowMs = Date.UTC(2024, 2, 20, 12);
    const field = ensurePatternWavesField(1800, 436, false, true, nowMs, {
      top: 52, bottom: 50, x: 40,
    });
    let outsideCount = 0;
    let boundaryMidCount = 0;
    for (let row = 0; row < field.rows; row += 1) {
      const y = field.originY + (row + 0.5) * field.pitch;
      const v = (y - field.mapY) / field.mapH;
      for (let column = 0; column < field.cols; column += 1) {
        const x = field.originX + (column + 0.5) * field.pitch;
        const u = (x - field.mapX) / field.mapW;
        const index = row * field.cols + column;
        if (u <= 0 || u >= 1) {
          outsideCount += 1;
          expect(field.termGlow[index]).toBe(0);
          expect(field.emphasis[index]).toBe(0);
          expect(field.dayFactor[index]).toBe(0.5);
          expect(field.sunDome[index]).toBe(0);
          expect(field.lift[index]).toBe(0);
        } else if (u < 0.03 && v > 0.25 && v < 0.75 && field.dayFactor[index] !== 0.5) {
          const deviation = Math.abs(field.dayFactor[index]! - 0.5);
          if (deviation > 0.01 && deviation < 0.45) boundaryMidCount += 1;
        }
      }
    }
    expect(outsideCount).toBeGreaterThan(200);
    expect(boundaryMidCount).toBeGreaterThan(0);
  });

  it('narrows the terminator glow band on compact viewports compared to wide viewports', () => {
    const nowMs = Date.UTC(2024, 2, 20, 12);
    const narrow = ensurePatternWavesField(390, 265, true, true, nowMs, {
      top: 48, bottom: 8, x: 2, pitch: 4.5,
    });
    const wide = ensurePatternWavesField(1440, 436, true, true, nowMs, {
      top: 52, bottom: 50, x: 40,
    });
    const avgBandColumns = (field: typeof narrow): number => {
      const midRow = Math.floor(field.rows * 0.5);
      let bright = 0;
      for (let col = 0; col < field.cols; col += 1) {
        if (field.termGlow[midRow * field.cols + col]! > 0.25) bright += 1;
      }
      return bright;
    };
    expect(avgBandColumns(narrow)).toBeGreaterThan(0);
    expect(avgBandColumns(wide)).toBeGreaterThan(avgBandColumns(narrow));
  });

  it('keeps light-mode daytime land legible and balanced against nighttime land', () => {
    const nowMs = Date.UTC(2024, 2, 20, 12);
    const field = ensurePatternWavesField(1024, 473, true, true, nowMs);
    const palette = getWorldMapPalette(true);
    const span = field.pitch * PATTERN_WAVES.markSize;
    let dayIndex = -1;
    let nightIndex = -1;
    for (let index = 0; index < field.land.length; index += 1) {
      if (field.land[index]! < 0.9 || field.fade[index]! < 0.9 || field.termGlow[index]! > 0.05) continue;
      if (dayIndex < 0 && field.dayFactor[index]! > 0.95) dayIndex = index;
      if (nightIndex < 0 && field.dayFactor[index]! < 0.05) nightIndex = index;
      if (dayIndex >= 0 && nightIndex >= 0) break;
    }
    expect(dayIndex).toBeGreaterThanOrEqual(0);
    expect(nightIndex).toBeGreaterThanOrEqual(0);
    const dayStyle = resolveFieldCellStyle(field, dayIndex, span, true, true, palette);
    const nightStyle = resolveFieldCellStyle(field, nightIndex, span, true, true, palette);
    expect(dayStyle.alpha).toBeGreaterThanOrEqual(0.45);
    expect(dayStyle.extent / nightStyle.extent).toBeGreaterThan(0.8);
    expect(nightStyle.alpha).toBeGreaterThan(dayStyle.alpha);
    expect(nightStyle.alpha - dayStyle.alpha).toBeLessThan(0.2);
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
  it.each([
    {
      mode: 'grid', aspectRatio: '1024 / 473', maxHeight: '400px',
      classes: ['relative', 'w-full'], absent: ['flex-1', 'h-[340px]'],
    },
    {
      mode: 'carousel', aspectRatio: '', maxHeight: '',
      classes: ['min-h-0', 'flex-1'], absent: ['h-[340px]'],
    },
    {
      mode: 'standalone', aspectRatio: '', maxHeight: '',
      classes: ['h-[340px]', 'sm:h-[400px]'], absent: ['flex-1'],
    },
  ] as const)('renders the $mode viewport without cross-mode sizing', (item) => {
    const view = render(panel([node(item.mode)], vi.fn(), 'spread', item.mode));
    const viewport = view.container.querySelector<HTMLElement>('#map-viewport')!;
    expect(viewport.dataset.viewportMode).toBe(item.mode);
    expect(viewport.style.aspectRatio).toBe(item.aspectRatio);
    expect(viewport.style.maxHeight).toBe(item.maxHeight);
    for (const className of item.classes) expect(viewport.classList.contains(className)).toBe(true);
    for (const className of item.absent) expect(viewport.classList.contains(className)).toBe(false);
  });

  it('opens a keyboard tooltip before detail and returns a mounted keyboard invoker', () => {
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
    const row = view.container.querySelector<HTMLButtonElement>('[data-pick-node="second"]')!;
    expect(onSelectNode).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(row);

    fireEvent.click(row);
    expect(onSelectNode).toHaveBeenLastCalledWith('second', keyboard);
    expect(keyboard.isConnected).toBe(true);
    expect(view.container.querySelector('#map-tooltip')).toBeNull();
  });

  it('dismisses only the top layer and returns focus to the map keyboard control', () => {
    const view = render(<div id="sg-stage">{panel([node('one')])}<dialog/></div>);
    const dialog = view.container.querySelector('dialog')!;
    const keyboard = view.container.querySelector<HTMLButtonElement>('#map-keyboard-target')!;
    keyboard.focus();
    fireEvent.keyDown(keyboard, { key: 'Enter' });
    const row = view.container.querySelector<HTMLButtonElement>('[data-pick-node]')!;
    expect(document.activeElement).toBe(row);
    dialog.setAttribute('open', '');
    fireEvent.keyDown(row, { key: 'Escape' });
    expect(row.isConnected).toBe(true);
    dialog.removeAttribute('open');
    activePopover.value = 'sort';
    try {
      fireEvent.keyDown(row, { key: 'Escape' });
      expect(row.isConnected).toBe(true);
    } finally {
      activePopover.value = null;
    }
    fireEvent.keyDown(row, { key: 'Escape' });
    expect(row.isConnected).toBe(false);
    expect(document.activeElement).toBe(keyboard);
    expect(keyboard.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps passive hover out of the Tab order and recovers focus after live removal', () => {
    const view = render(panel([node('one'), node('other', { lng: 100 })]));
    const canvas = view.container.querySelector<HTMLCanvasElement>('#world-map-canvas')!;
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 415, clientY: 264 });
    expect(view.container.querySelector('[role="tooltip"]')?.querySelector('button, [tabindex]')).toBeNull();
    const keyboard = view.container.querySelector<HTMLButtonElement>('#map-keyboard-target')!;
    keyboard.focus();
    fireEvent.keyDown(keyboard, { key: 'Enter' });
    expect(document.activeElement).toBe(view.container.querySelector('[data-pick-node="one"]'));
    view.rerender(panel([node('other', { lng: 100 })]));
    expect(view.container.querySelector('#map-tooltip')).toBeNull();
    expect(document.activeElement).toBe(keyboard);
  });

  it('moves focus to the canvas when the focused keyboard proxy loses its last marker', () => {
    const view = render(panel([node('one')]));
    const keyboard = view.container.querySelector<HTMLButtonElement>('#map-keyboard-target')!;
    const canvas = view.getByRole('img', { name: 'Global Topology' });
    keyboard.focus();
    expect(document.activeElement).toBe(keyboard);
    view.rerender(panel([]));
    expect(keyboard.hidden).toBe(true);
    expect(document.activeElement).toBe(canvas);
  });

  it('vibrates only for trusted released touch hits, not drags or blank releases', () => {
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', { maxTouchPoints: 1, vibrate });
    const view = render(panel([node('touch')]));
    const canvas = view.container.querySelector<HTMLCanvasElement>('#world-map-canvas')!;

    fireEvent(canvas, trustedPointer('pointerdown', 415, 264));
    fireEvent(canvas, trustedPointer('pointerup', 415, 264));
    fireEvent(canvas, trustedPointer('click', 415, 264));
    expect(vibrate).toHaveBeenCalledWith(10);

    fireEvent(canvas, trustedPointer('pointerdown', 415, 264, 2));
    fireEvent(canvas, trustedPointer('pointermove', 435, 264, 2));
    fireEvent(canvas, trustedPointer('pointerup', 435, 264, 2));
    fireEvent(canvas, trustedPointer('click', 435, 264, 2));
    fireEvent(canvas, trustedPointer('pointerdown', 10, 10, 3));
    fireEvent(canvas, trustedPointer('pointerup', 10, 10, 3));
    fireEvent(canvas, trustedPointer('click', 10, 10, 3));
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it('returns focus to the exposed canvas after the simulated Safari touch sheet closes', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    Object.defineProperty(HTMLInputElement.prototype, 'switch', {
      configurable: true,
      get(this: HTMLInputElement) {
        return this.hasAttribute('switch');
      },
      set(this: HTMLInputElement, enabled: boolean) {
        if (enabled) this.setAttribute('switch', '');
        else this.removeAttribute('switch');
      },
    });
    vi.stubGlobal('navigator', { maxTouchPoints: 1, vibrate: undefined });
    const onSelect = vi.fn();
    const view = render(<div id="sg-stage" data-ios-safari="true" data-mobile-app="true">
      <header><input id="search-input" /></header>
      <main>{panel([node('native-touch')], onSelect)}</main>
      <dialog id="detail-modal"><div><button autofocus>Detail</button></div></dialog>
    </div>);
    const stage = view.container.querySelector<HTMLElement>('#sg-stage')!;
    const canvas = view.getByRole('img', { name: 'Global Topology' });
    const rect = canvas.getBoundingClientRect();
    const rects = Object.assign([rect], { item: (index: number) => index === 0 ? rect : null });
    vi.spyOn(canvas, 'getClientRects').mockReturnValue(rects);
    expect(rect.width).toBeGreaterThan(0);
    const input = stage.querySelector<HTMLInputElement>('.sg-tactile-switch')!;
    const dialog = stage.querySelector('dialog')!;
    const field = dialog.querySelector('button')!;
    const lifecycle = createDialogLifecycle({ dialog, panel: field.parentElement!, initialFocus: () => field });
    onSelect.mockImplementation((_uuid: string, invoker: HTMLElement) => lifecycle.present(invoker));
    try {
      expect(input.getAttribute('aria-hidden')).toBe('true');
      expect(input.tabIndex).toBe(-1);
      expect(input.hasAttribute('switch')).toBe(true);
      fireEvent(canvas, trustedPointer('pointerdown', 415, 264));
      fireEvent(canvas, trustedPointer('pointerup', 415, 264));
      const click = trustedPointer('click', 415, 264);
      fireEvent(canvas, click);
      expect(click.defaultPrevented).toBe(false);
      const row = stage.querySelector<HTMLButtonElement>('[data-pick-node="native-touch"]')!;
      fireEvent.click(row);
      expect(onSelect).toHaveBeenCalledWith('native-touch', canvas);
      expect(document.activeElement).toBe(field);
      expect(stage.querySelector('main')!.inert).toBe(true);
      lifecycle.dismiss();
      act(() => { vi.advanceTimersByTime(420); });
      expect(dialog.open).toBe(false);
      expect(stage.querySelector('main')!.inert).toBe(false);
      expect(document.activeElement).toBe(canvas);
    } finally {
      lifecycle.dispose();
    }
  });

  it('opens the cluster on first hover and keeps pinned state distinct from hover state', () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    const nodes = [node('near-a'), node('near-b', { cpu: 30 })];
    const view = render(panel(nodes, vi.fn(), 'cluster'));
    const canvas = view.container.querySelector<HTMLCanvasElement>('#world-map-canvas')!;

    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 415, clientY: 264 });
    fireEvent(canvas, trustedPointer('pointerdown', 415, 264));
    fireEvent(canvas, trustedPointer('pointerup', 415, 264));
    fireEvent(canvas, trustedPointer('click', 415, 264));
    act(() => { vi.advanceTimersByTime(100); });
    let tooltip = view.container.querySelector<HTMLElement>('#map-tooltip')!;
    expect(tooltip.dataset.pinned).toBe('true');
    fireEvent.pointerLeave(canvas, { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(300); });
    expect(view.container.querySelector('#map-tooltip')).toBe(tooltip);

    fireEvent(canvas, trustedPointer('click', 415, 264));
    expect(view.container.querySelector('#map-tooltip')).toBeNull();
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 415, clientY: 264 });
    tooltip = view.container.querySelector<HTMLElement>('#map-tooltip')!;
    expect(tooltip.dataset.pinned).toBe('false');

    vi.spyOn(tooltip, 'getBoundingClientRect').mockReturnValue(domRect(430, 204, 180, 120));
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 428, clientY: 264 });
    act(() => { vi.advanceTimersByTime(250); });
    expect(view.container.querySelector('#map-tooltip')).toBe(tooltip);

    fireEvent.pointerEnter(tooltip, { pointerType: 'mouse' });
    tooltip.querySelector<HTMLButtonElement>('[data-pick-node]')!.focus();
    fireEvent.pointerLeave(tooltip, { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(200); });
    expect(view.container.querySelector('#map-tooltip')).toBe(tooltip);
  });

  it('opens and switches single-node hovers immediately, then clears on empty canvas', () => {
    const view = render(panel([node('west'), node('east', { lng: 100 })], vi.fn(), 'cluster'));
    const canvas = view.container.querySelector<HTMLCanvasElement>('#world-map-canvas')!;
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 415, clientY: 264 });
    expect(view.container.querySelector('#map-tooltip')?.textContent).toContain('west');
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 723, clientY: 264 });
    expect(view.container.querySelector('#map-tooltip')?.textContent).toContain('east');
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 415, clientY: 215 });
    expect(view.container.querySelector('#map-tooltip')).toBeNull();
  });

  it.each([true, false])('rechecks the actual canvas target after crossing the 300ms safe corridor (%s)', (stillOnCanvas) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const view = render(panel([node('near-a'), node('near-b'), node('east', { lng: 100 })], vi.fn(), 'cluster'));
    const canvas = view.container.querySelector<HTMLCanvasElement>('#world-map-canvas')!;
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 415, clientY: 264 });
    const tooltip = view.container.querySelector<HTMLElement>('#map-tooltip')!;
    Object.defineProperty(tooltip, 'getBoundingClientRect', { value: () => domRect(420, 190, 420, 130) });
    const target = vi.spyOn(document, 'elementFromPoint').mockReturnValue(stillOnCanvas ? canvas : tooltip);
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 723, clientY: 264 });
    expect(canvas.style.cursor).toBe('pointer');
    act(() => { vi.advanceTimersByTime(299); });
    expect(view.container.querySelector('#map-tooltip')?.textContent).toContain('near-a');
    expect(target).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(target).toHaveBeenCalledWith(723, 264);
    const next = view.container.querySelector('#map-tooltip');
    if (stillOnCanvas) expect(next?.textContent).toContain('east');
    else expect(next).toBeNull();
  });

  it('closes a pinned cluster and focuses the canvas before opening another single node', () => {
    const onSelectNode = vi.fn();
    const view = render(panel([
      node('a-1'),
      node('a-2'),
      node('b', { lng: 100 }),
    ], onSelectNode, 'cluster'));
    const canvas = view.container.querySelector<HTMLCanvasElement>('#world-map-canvas')!;

    fireEvent.click(canvas, { clientX: 415, clientY: 264 });
    expect(view.container.querySelector<HTMLElement>('#map-tooltip')?.dataset.pinned).toBe('true');
    fireEvent.click(canvas, { clientX: 723, clientY: 264 });

    expect(view.container.querySelector('#map-tooltip')).toBeNull();
    expect(document.activeElement).toBe(canvas);
    expect(onSelectNode).toHaveBeenCalledWith('b', canvas);
    expect(canvas.isConnected).toBe(true);
  });

  it('tracks one split successor instead of adding a distant former member', () => {
    const view = render(panel([node('a'), node('b'), node('c')], vi.fn(), 'cluster'));
    fireEvent.click(view.container.querySelector<HTMLButtonElement>('#map-keyboard-target')!);

    view.rerender(panel([
      node('b'),
      node('c', { lng: 100 }),
    ], vi.fn(), 'cluster'));

    const tooltip = view.container.querySelector<HTMLElement>('#map-tooltip')!;
    expect(tooltip.querySelectorAll('[data-pick-node]')).toHaveLength(1);
    expect(tooltip.querySelector('[data-pick-node="b"]')).not.toBeNull();
    expect(tooltip.querySelector('[data-pick-node="c"]')).toBeNull();
  });

  it('deduplicates merged touch successors before considering a distant former member', () => {
    const view = render(panel([
      node('a1'),
      node('b1', { lng: 8 }),
      node('b2', { lng: 8 }),
    ], vi.fn(), 'cluster'));
    const canvas = view.container.querySelector<HTMLCanvasElement>('#world-map-canvas')!;
    fireEvent(canvas, trustedPointer('pointerdown', 424, 264));
    fireEvent(canvas, trustedPointer('pointerup', 424, 264));
    fireEvent(canvas, trustedPointer('click', 424, 264));
    expect(view.container.querySelectorAll('[data-pick-node]')).toHaveLength(3);

    view.rerender(panel([
      node('a1'),
      node('b1', { lng: 0.2 }),
      node('b2', { lng: 100 }),
    ], vi.fn(), 'cluster'));

    const tooltip = view.container.querySelector<HTMLElement>('#map-tooltip')!;
    expect(tooltip.querySelectorAll('[data-pick-node]')).toHaveLength(2);
    expect(tooltip.querySelector('[data-pick-node="a1"]')).not.toBeNull();
    expect(tooltip.querySelector('[data-pick-node="b1"]')).not.toBeNull();
    expect(tooltip.querySelector('[data-pick-node="b2"]')).toBeNull();
  });

  it('rolls the tracked cluster snapshot across consecutive member replacements', () => {
    const view = render(panel([node('a'), node('b')], vi.fn(), 'cluster'));
    fireEvent.click(view.container.querySelector<HTMLButtonElement>('#map-keyboard-target')!);

    view.rerender(panel([node('b'), node('c')], vi.fn(), 'cluster'));
    expect(view.container.querySelectorAll('[data-pick-node]')).toHaveLength(2);
    view.rerender(panel([node('c'), node('d')], vi.fn(), 'cluster'));

    expect(view.container.querySelector('[data-pick-node="c"]')).not.toBeNull();
    expect(view.container.querySelector('[data-pick-node="d"]')).not.toBeNull();
    expect(view.container.querySelector('[data-pick-node="b"]')).toBeNull();
  });

  it('keeps a hovered multi-node cluster interactive after it shrinks to one node', () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    const onSelectNode = vi.fn();
    const view = render(panel([node('a'), node('b')], onSelectNode, 'cluster'));
    const canvas = view.container.querySelector<HTMLCanvasElement>('#world-map-canvas')!;
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 415, clientY: 264 });

    view.rerender(panel([node('a')], onSelectNode, 'cluster'));
    const tooltip = view.container.querySelector<HTMLElement>('#map-tooltip')!;
    expect(tooltip.dataset.pinned).toBe('false');
    expect(tooltip.getAttribute('role')).toBe('dialog');
    fireEvent.click(tooltip.querySelector<HTMLButtonElement>('[data-pick-node="a"]')!);

    expect(onSelectNode).toHaveBeenCalledWith('a', canvas);
    expect(document.activeElement).toBe(canvas);
    expect(view.container.querySelector('#map-tooltip')).toBeNull();
  });

  it('tracks keyboard selection and focused rows by UUID and restores inner-list position', () => {
    const initial = Array.from({ length: 6 }, (_, index) =>
      node(`n${index}`, { cpu: 10 + index * 10 }));
    const view = render(panel(initial, vi.fn(), 'cluster'));
    const keyboard = view.container.querySelector<HTMLButtonElement>('#map-keyboard-target')!;
    keyboard.focus();
    fireEvent.keyDown(keyboard, { key: 'Enter' });
    const list = view.container.querySelector<HTMLDivElement>('[data-map-tip-list]')!;
    const focused = view.container.querySelector<HTMLButtonElement>('[data-pick-node="n3"]')!;
    list.scrollTop = 20;
    focused.focus();

    const updated = [
      node('inserted', { cpu: 99 }),
      node('n5', { cpu: 60 }),
      node('n4', { cpu: 50 }),
      node('n3', { cpu: 40 }),
      node('n2', { cpu: 30 }),
      node('n1', { cpu: 20 }),
      node('n0', { cpu: 10 }),
    ];
    view.rerender(panel(updated, vi.fn(), 'cluster'));

    const currentFocused = view.container.querySelector<HTMLButtonElement>('[data-pick-node="n3"]')!;
    expect(currentFocused).toBe(focused);
    expect(document.activeElement).toBe(focused);
    expect(list.scrollTop).toBe(40);
    expect(list.querySelectorAll('[data-pick-node]')).toHaveLength(7);
    expect(view.container.querySelector('#map-keyboard-label')?.textContent).toContain('inserted');
  });

  it.each(['none', 'menu', 'sheet'])('keeps focus on the moved map row unless the %s overlay takes it', (overlay) => {
    const nodes = [node('a', { cpu: 40 }), node('b', { cpu: 30 }), node('c', { cpu: 20 })];
    const page = (fleet: NormalizedNode[]) => <div id="sg-stage">
      <button id="menu-item">Menu item</button>
      {panel(fleet, vi.fn(), 'cluster')}
      <dialog open={overlay === 'sheet'}><button id="sheet-item">Sheet item</button></dialog>
    </div>;
    const view = render(page(nodes));
    const keyboard = view.container.querySelector<HTMLButtonElement>('#map-keyboard-target')!;
    keyboard.focus();
    fireEvent.keyDown(keyboard, { key: 'Enter' });
    const list = view.container.querySelector<HTMLElement>('[data-map-tip-list]')!;
    const row = list.querySelector<HTMLButtonElement>('[data-pick-node="c"]')!;
    const overlayItem = view.container.querySelector<HTMLButtonElement>(`#${overlay}-item`);
    row.focus();
    expect(Array.from(list.children, (child) => child.getAttribute('data-pick-node'))).toEqual(['a', 'b', 'c']);
    const insertBefore = list.insertBefore.bind(list);
    let movedFocusedRow = false;
    vi.spyOn(list, 'insertBefore').mockImplementation((child, before) => {
      if (child === row && document.activeElement === row) {
        // happy-dom does not model the focus loss on a browser's move.
        row.blur();
        expect(document.activeElement).toBe(document.body);
        overlayItem?.focus();
        movedFocusedRow = true;
      }
      return insertBefore(child, before);
    });
    if (overlay === 'menu') activePopover.value = 'sort';
    try {
      view.rerender(page([nodes[0]!, nodes[1]!, { ...nodes[2]!, cpu: 60 }]));
      expect(movedFocusedRow).toBe(true);
      expect(list.firstElementChild).toBe(row);
      expect(Array.from(list.children, (child) => child.getAttribute('data-pick-node'))).toEqual(['c', 'a', 'b']);
      expect(document.activeElement).toBe(overlayItem ?? row);
    } finally {
      activePopover.value = null;
    }
  });

  it('renders complete online and offline snapshots and a globe for mixed-region clusters', () => {
    const online = node('snapshot', { cpu: 21.25, netOut: 1 });
    const view = render(panel([online]));
    const keyboard = view.container.querySelector<HTMLButtonElement>('#map-keyboard-target')!;
    fireEvent.click(keyboard);
    let tooltip = view.container.querySelector<HTMLElement>('#map-tooltip')!;
    const flag = tooltip.querySelector<HTMLElement>('.sg-flag[data-tooltip="US"]');
    expect(flag?.hasAttribute('title')).toBe(false);
    expect(tooltip.querySelector('[data-map-status]')).not.toBeNull();
    expect(tooltip.textContent).toContain('CPU 21.3%');
    expect(tooltip.textContent).toContain('↑ 1.0 MB/s');

    view.rerender(panel([node('snapshot', { online: false, cpu: 0, netOut: 0 })]));
    tooltip = view.container.querySelector<HTMLElement>('#map-tooltip')!;
    expect(tooltip.textContent).toContain('CPU —');
    expect(tooltip.textContent).toContain('↑ 0 B/s');

    view.unmount();
    const mixed = render(panel([
      node('us', { region: 'US' }),
      node('jp', { region: 'JP', city: 'Tokyo' }),
    ], vi.fn(), 'cluster'));
    const mixedKeyboard = mixed.container.querySelector<HTMLButtonElement>('#map-keyboard-target')!;
    fireEvent.click(mixedKeyboard);
    const mixedTooltip = mixed.container.querySelector<HTMLElement>('#map-tooltip')!;
    expect(mixedTooltip.querySelector('[data-map-cluster-globe]')).not.toBeNull();
    expect(mixedTooltip.querySelectorAll('.sg-flag')).toHaveLength(2);
  });

  it('cleans up animation, clock, hover, observer, document, and window resources', () => {
    const clearInterval = vi.spyOn(window, 'clearInterval');
    const clearTimeout = vi.spyOn(window, 'clearTimeout');
    const removeWindowListener = vi.spyOn(window, 'removeEventListener');
    const removeDocumentListener = vi.spyOn(document, 'removeEventListener');
    const view = render(panel([node('cleanup'), node('cleanup-2')], vi.fn(), 'cluster'));
    const canvas = view.container.querySelector<HTMLCanvasElement>('#world-map-canvas')!;
    fireEvent.pointerMove(canvas, { pointerType: 'mouse', clientX: 415, clientY: 264 });
    fireEvent.pointerLeave(canvas, { pointerType: 'mouse' });
    view.unmount();

    expect(window.cancelAnimationFrame).toHaveBeenCalled();
    expect(clearInterval).toHaveBeenCalled();
    expect(clearTimeout).toHaveBeenCalled();
    expect(ResizeObserverStub.instances[0]?.disconnect).toHaveBeenCalled();
    expect(removeWindowListener).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(removeWindowListener).toHaveBeenCalledWith('scroll', expect.any(Function), true);
    expect(removeDocumentListener).toHaveBeenCalledWith('click', expect.any(Function), true);
    expect(removeDocumentListener).toHaveBeenCalledWith('keydown', expect.any(Function));
  });

  it('clamps atlas tooltips below the navbar and inside compact mobile viewports', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('km-navbar')) return domRect(0, 0, 390, 52);
      if (this.id === 'world-map-canvas' || this.id === 'map-viewport') return domRect(0, 0, 390, 265);
      return domRect(0, 0, 200, 60);
    });
    const highLat = node('iceland', { lng: -21, lat: 64 });
    const view = render(
      <div id="sg-stage">
        <header class="km-navbar" />
        <WorldMapPanel
          nodes={[highLat]}
          overlapMode="cluster"
          theme="dark"
          lang="en"
          showClock
          showSolarTerminator={false}
          viewportMode="atlas"
          underNavbar
          hasBottomOverlay
          onSelectNode={vi.fn()}
        />
      </div>,
    );
    const viewport = view.container.querySelector<HTMLElement>('#map-viewport')!;
    Object.defineProperties(viewport, {
      clientWidth: { configurable: true, value: 390 },
      clientHeight: { configurable: true, value: 265 },
    });
    const keyboard = view.container.querySelector<HTMLButtonElement>('#map-keyboard-target')!;
    fireEvent.click(keyboard);
    const tooltip = view.container.querySelector<HTMLElement>('#map-tooltip')!;
    Object.defineProperties(tooltip, {
      offsetWidth: { configurable: true, value: 224 },
      offsetHeight: { configurable: true, value: 96 },
    });
    fireEvent(window, new Event('scroll'));
    const top = Number.parseFloat(tooltip.style.top);
    const left = Number.parseFloat(tooltip.style.left);
    expect(top).toBeGreaterThanOrEqual(60);
    expect(top + 96).toBeLessThanOrEqual(253);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + 224).toBeLessThanOrEqual(382);
  });
});
