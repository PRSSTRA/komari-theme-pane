import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activeModal,
  activePopover,
  connection,
  displayOverrides,
  eventFilter,
  events,
  lastSyncAt,
  lang,
  nodes,
  onlyOnline,
  privateSite,
  search,
  resetStoreForTest,
  loggedIn,
  sortBy,
} from '../src/core/store';
import type { NormalizedNode, TelemetryEventItem } from '../src/core/types';
import { Navbar } from '../src/features/header/Navbar';
import { ProbeStatusPopover } from '../src/features/header/ProbeStatusPopover';
import { prepareSiteNotice, SiteNotice } from '../src/features/header/SiteNotice';
import { ToolbarControls } from '../src/features/header/ToolbarControls';
import { MobilePopoverPortal } from '../src/features/header/popoverPortal';
import { bindTactileControls } from '../src/ui/tactile';

class ResizeObserverStub implements ResizeObserver {
  static disconnect = vi.fn();
  readonly root = null;
  readonly rootMargin = '';
  readonly thresholds = [];
  observe(): void {}
  unobserve(): void {}
  disconnect(): void { ResizeObserverStub.disconnect(); }
  takeRecords(): ResizeObserverEntry[] { return []; }
}

function mediaQuery(reduced: boolean, media = '(prefers-reduced-motion: reduce)'): MediaQueryList {
  return {
    matches: reduced,
    media,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  };
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  };
}

interface TestTouch {
  readonly identifier: number;
  readonly clientX: number;
  readonly clientY: number;
}

function dispatchTouch(
  target: Element,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  touches: readonly TestTouch[],
  changedTouches: readonly TestTouch[] = touches,
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    touches: { value: touches },
    changedTouches: { value: changedTouches },
  });
  act(() => { target.dispatchEvent(event); });
  return event;
}

function touchPress(target: Element, { drag = false, compatibleClick = false } = {}) {
  for (const type of ['pointerdown', ...(drag ? ['pointermove'] : []), 'pointerup', 'click']) {
    const event = new MouseEvent(type, {
      bubbles: true, cancelable: true, clientX: type === 'pointermove' ? 28 : 10,
      clientY: 10, detail: type === 'click' ? 1 : 0,
    });
    Object.defineProperties(event, {
      isTrusted: { value: true },
      pointerId: { value: 1 },
      pointerType: { value: compatibleClick && type === 'click' ? undefined : 'touch' },
    });
    fireEvent(target, event);
  }
}

function sampleNode(uuid: string, overrides: Partial<NormalizedNode> = {}): NormalizedNode {
  return {
    uuid, name: uuid, region: 'US', flag: '🇺🇸', group: '', city: 'LA', lng: 0, lat: 0,
    os: '', kernel: '', virt: '', arch: '', cpu_name: '', cores: 1, physicalCores: 1, gpuName: '',
    public_remark: '', online: true, hasTelemetry: true, updatedAt: null, weight: 0, tags: [],
    price: '', billingAmount: '', billingCycleDays: 0, autoRenewal: false, expiredDate: '',
    expireDays: null, uptimeSec: 0, cpu: 20, ramUsed: 0, ramTotal: 0, diskUsed: 0, diskTotal: 0,
    swapUsedGB: 0, swapTotalGB: 0, netIn: 0, netOut: 0, trafficUsedTB: 0, trafficLimitTB: 0,
    totalUpGB: 0, totalDownGB: 0, load: 0, load5: 0, load15: 0, temp: 0, proc: 0, tcp: 0, udp: 0,
    ...overrides,
  };
}

beforeEach(() => {
  resetStoreForTest();
  ResizeObserverStub.disconnect.mockClear();
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  vi.stubGlobal('matchMedia', vi.fn(() => mediaQuery(false)));
});

afterEach(() => {
  cleanup();
  resetStoreForTest();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('probe refresh controls', () => {
  it('accepts integer custom intervals from 1 to 60 and rejects invalid values', () => {
    render(<ProbeStatusPopover />);
    fireEvent.click(screen.getByRole('button', { name: /探针状态/ }));
    const input = screen.getByLabelText('自定义秒数');
    const form = document.querySelector<HTMLFormElement>('#probe-custom-refresh-form');
    expect(form).not.toBeNull();
    const group = input.closest<HTMLElement>('[data-slot="input-group"]')!;
    expect(input.parentElement?.classList.contains('sg-input-scale-slot')).toBe(true);
    expect(input.parentElement?.parentElement).toBe(group);

    // The native submit event is shared by implicit Enter and the Apply button.
    fireEvent.submit(form!);
    expect(group.classList.contains('sg-tactile-error')).toBe(true);
    expect(document.activeElement).toBe(input);

    fireEvent.input(input, { target: { value: '61' } });
    fireEvent.submit(form!);
    expect(document.querySelector('#probe-custom-error')?.textContent).toContain('1–60');
    expect(group.classList.contains('sg-tactile-error')).toBe(true);
    expect(displayOverrides.value.refresh_interval).toBeUndefined();

    for (const value of ['0', '2.5', '100']) {
      fireEvent.input(input, { target: { value } });
      fireEvent.submit(form!);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(displayOverrides.value.refresh_interval).toBeUndefined();
    }

    fireEvent.input(input, { target: { value: '7' } });
    fireEvent.submit(form!);
    expect(displayOverrides.value.refresh_interval).toBe(7);
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(group.classList.contains('sg-tactile-error')).toBe(false);
    for (const [value, seconds] of [['1', 1], [' 60 ', 60]] as const) {
      fireEvent.input(input, { target: { value } });
      fireEvent.submit(form!);
      expect(displayOverrides.value.refresh_interval).toBe(seconds);
    }
  });

  it('pulses only feedback-enabled controls and waits for the custom submit result', () => {
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', { maxTouchPoints: 1, vibrate });
    const release = bindTactileControls();
    try {
      render(<><ProbeStatusPopover /><ToolbarControls /></>);
      const find = (id: string) => document.getElementById(id)!;
      touchPress(find('probe-status-trigger'));
      touchPress(document.querySelector('[data-probe-interval="5"]')!);
      expect(vibrate).not.toHaveBeenCalled();

      touchPress(find('probe-refresh-now'), { compatibleClick: true });
      expect(vibrate.mock.calls).toEqual([[6]]);
      touchPress(find('probe-refresh-now'), { drag: true });
      fireEvent.click(find('probe-refresh-now'));
      expect(vibrate.mock.calls).toEqual([[6]]);

      const apply = find('probe-custom-apply');
      const input = find('probe-custom-seconds');
      fireEvent.input(input, { target: { value: '61' } });
      touchPress(apply);
      expect(document.activeElement).toBe(input);
      expect(vibrate.mock.calls).toEqual([[6], [[30, 50, 30, 50, 40]]]);
      fireEvent.input(input, { target: { value: '7' } });
      touchPress(apply);
      expect(displayOverrides.value.refresh_interval).toBe(7);

      touchPress(find('btn-view-options'));
      touchPress(document.querySelector('[data-vo-sw="show_tags"]')!);
      touchPress(document.querySelector('[data-vo-sw="show_offline_first"]')!);
      touchPress(find('sort-select-trigger'));
      touchPress(document.querySelector('[data-sort-val="cpu"]')!);
      expect(sortBy.value).toBe('cpu');
      expect(vibrate.mock.calls).toEqual([[6], [[30, 50, 30, 50, 40]], [6], [6]]);
    } finally { release(); }
  });

  it('applies every preset including pause', () => {
    render(<ProbeStatusPopover />);
    fireEvent.click(screen.getByRole('button', { name: /探针状态/ }));
    for (const label of ['1s', '2s', '5s', '10s', '暂停']) {
      fireEvent.click(screen.getByRole('button', { name: label }));
    }
    expect(displayOverrides.value.refresh_interval).toBe(0);
  });

  it('shows refresh motion, applied confirmation, sync time, and clears feedback timers', () => {
    vi.useFakeTimers();
    lastSyncAt.value = new Date('2026-12-07T12:34:56Z').getTime();
    const view = render(<ProbeStatusPopover />);
    fireEvent.click(screen.getByRole('button', { name: /探针状态/ }));

    const sync = document.querySelector('#probe-last-sync');
    expect(sync?.textContent).not.toBe('—');
    expect(sync?.classList.contains('sr-only')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '立即刷新' }));
    expect(document.querySelector('#probe-refresh-icon')?.classList.contains('sg-probe-refresh-spin')).toBe(true);
    expect(document.querySelector('.sr-only')?.textContent).toContain('已请求刷新');

    const input = screen.getByLabelText('自定义秒数');
    fireEvent.input(input, { target: { value: '7' } });
    fireEvent.submit(document.querySelector<HTMLFormElement>('#probe-custom-refresh-form')!);
    const apply = screen.getByRole('button', { name: '应用' });
    expect(apply.hasAttribute('data-applied')).toBe(true);
    expect(apply.querySelector('.sg-action-icon-check')).not.toBeNull();
    expect(document.querySelector('.sr-only')?.textContent).toContain('刷新频率已应用');

    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('merges live events into the probe hub with alert badge, filtering, guest gating, toggle, and node navigation', () => {
    const sampleEvent = (id: number, type: TelemetryEventItem['type'], overrides: Partial<TelemetryEventItem> = {}): TelemetryEventItem => ({
      id,
      nodeUuid: `n${id}`,
      nodeName: `Node ${id}`,
      region: 'JP',
      type,
      severity: type === 'offline' ? 'danger' : type === 'online' || type === 'recovered' ? 'success' : 'warn',
      isAlert: type !== 'online' && type !== 'recovered',
      timeStr: '12:00:00',
      ...overrides,
    });

    connection.value = 'live';
    nodes.value = [sampleNode('n1'), sampleNode('n2', { online: false })];
    events.value = [];
    const view = render(<ProbeStatusPopover />);
    const trigger = view.container.querySelector<HTMLButtonElement>('#probe-status-trigger')!;

    expect(view.container.querySelector('#probe-alert-badge')?.textContent).toBe('1');
    fireEvent.click(trigger);
    expect(view.container.querySelector('#probe-events-section')).not.toBeNull();
    expect(view.container.querySelector('#probe-events-status-badge')?.textContent).toBe('当前 1 项异常');
    expect(view.container.textContent).toContain('暂无事件记录');
    expect(view.container.querySelector('#event-feed-list')).toBeNull();

    act(() => {
      events.value = [
        sampleEvent(1, 'expiring', { nodeUuid: 'n1', days: 3, price: '$5' }),
        sampleEvent(2, 'offline', { nodeUuid: 'n2' }),
        sampleEvent(3, 'online', { nodeUuid: 'n1' }),
      ];
    });
    const badge = view.container.querySelector<HTMLElement>('#probe-alert-badge');
    expect(badge?.textContent).toBe('1');
    expect(badge?.dataset.severity).toBe('danger');
    expect(trigger.dataset.alertSeverity).toBe('danger');
    expect(trigger.getAttribute('aria-label')).toContain('1 项异常');
    expect(view.container.textContent).not.toContain('距到期仅剩');
    expect(view.container.textContent).toContain('节点离线');

    fireEvent.click(view.container.querySelector<HTMLButtonElement>('[data-evfilter="alert"]')!);
    expect(eventFilter.value).toBe('alert');
    expect(view.container.querySelectorAll('[data-event-node]')).toHaveLength(1);

    act(() => {
      loggedIn.value = true;
      nodes.value = [sampleNode('n1', { expireDays: 3 }), sampleNode('n2', { online: false })];
    });
    expect(view.container.querySelector('#probe-alert-badge')?.textContent).toBe('2');
    expect(view.container.textContent).toContain('距到期仅剩 3 天');

    fireEvent.click(view.container.querySelector<HTMLButtonElement>('[data-event-node="n2"]')!);
    expect(activePopover.value).toBeNull();
    expect(activeModal.value).toBe('detail');

    act(() => { displayOverrides.value = { show_event_feed: false }; });
    expect(view.container.querySelector('#probe-alert-badge')).toBeNull();
    expect(view.container.querySelector('#probe-status-trigger')?.getAttribute('data-alert-severity')).toBeNull();
    expect(view.container.querySelector('#probe-events-section')).toBeNull();
    act(() => {
      displayOverrides.value = { show_event_feed: true };
      privateSite.value = true;
    });
    expect(view.container.querySelector('#probe-status-root')?.hasAttribute('hidden')).toBe(true);
  });

  it('keeps alert history after recovery and reports only current conditions even after history eviction', () => {
    connection.value = 'live';
    nodes.value = [sampleNode('n1')];
    events.value = [{
      id: 1, nodeUuid: 'n1', nodeName: 'n1', type: 'offline', severity: 'danger', isAlert: true, timeStr: '12:00:00',
    }];
    const { container } = render(<ProbeStatusPopover />);
    fireEvent.click(screen.getByRole('button', { name: /探针状态/ }));
    const badge = () => container.querySelector('#probe-alert-badge');
    const status = () => container.querySelector('#probe-events-status-badge')?.textContent;
    expect(badge()).toBeNull();
    expect(status()).toBe('运行平稳');
    fireEvent.click(container.querySelector('[data-evfilter="alert"]')!);
    expect(container.textContent).toContain('节点离线');
    act(() => {
      nodes.value = [sampleNode('n1', { cpu: 88, trafficLimitTB: 1, trafficUsedTB: 0.98, expireDays: 7 })];
      events.value = Array.from({ length: 32 }, (_, id) => ({
        id: id + 2, nodeUuid: 'n1', nodeName: 'n1', type: 'online', severity: 'success', isAlert: false, timeStr: '12:01:00',
      }));
    });
    expect(badge()?.textContent).toBe('2');
    expect(badge()?.getAttribute('data-severity')).toBe('danger');
    expect(container.textContent).toContain('暂无异常记录');
    act(() => { loggedIn.value = true; });
    expect(badge()?.textContent).toBe('3');
    act(() => { displayOverrides.value = { refresh_interval: 0 }; });
    expect(badge()).toBeNull();
    expect(status()).toBe('已暂停');
    act(() => {
      lastSyncAt.value = Date.now();
      connection.value = 'connecting';
      displayOverrides.value = {};
    });
    expect(badge()).toBeNull();
    expect(status()).toBe('等待更新');
    expect(screen.getByRole('button', { name: /探针状态：等待新数据.*上次同步/ })).not.toBeNull();
    expect(container.textContent).not.toContain('上次同步数据');
    expect(container.querySelector('#event-connection-status')).toBeNull();
    act(() => { connection.value = 'live'; });
    expect(badge()?.textContent).toBe('3');
    act(() => { displayOverrides.value = {}; nodes.value = [sampleNode('n1', { online: null, hasTelemetry: false })]; });
    expect(status()).toBe('数据不足');
    act(() => { nodes.value = []; });
    expect(status()).toBe('数据不足');
  });

  it('positions the portaled menu from layout dimensions before opening and retains its exit geometry', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('matchMedia', vi.fn((query: string) => mediaQuery(query.includes('max-width'), query)));
    const visualViewport = new EventTarget() as VisualViewport;
    Object.defineProperties(visualViewport, {
      width: { value: 390 },
      height: { value: 844 },
      offsetLeft: { value: 0 },
      offsetTop: { value: 0 },
    });
    const viewportAdd = vi.spyOn(visualViewport, 'addEventListener');
    const viewportRemove = vi.spyOn(visualViewport, 'removeEventListener');
    vi.stubGlobal('visualViewport', visualViewport);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const bodyClick = vi.fn();
    document.body.addEventListener('click', bodyClick);
    const stage = document.createElement('div');
    stage.id = 'sg-stage';
    stage.dataset.mobileApp = 'true';
    document.body.appendChild(stage);

    const view = render(<><ProbeStatusPopover /><ToolbarControls /></>, { container: stage });
    const trigger = screen.getByRole('button', { name: /探针状态/ });
    const root = document.getElementById('probe-status-root')!;
    let currentAnchor = rect(24, 40, 120, 36);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.id === 'probe-status-menu' ? 304 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.id === 'probe-status-menu' ? 236 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === root) return currentAnchor;
      if (this.id === 'probe-status-menu') return rect(0, 0, 304, 236);
      return rect(0, 0, 0, 0);
    });
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 390 });
    Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 844 });
    fireEvent.click(trigger);
    const opening = document.querySelector<HTMLElement>('#probe-status-menu')!;
    expect(opening.dataset.open).not.toBe('true');
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    const menu = document.querySelector<HTMLElement>('#probe-status-menu');
    expect(menu?.parentElement).toBe(stage);
    expect(menu?.style.left).toBe('24px');
    expect(menu?.style.top).toBe('84px');
    expect(menu?.dataset.open).toBe('true');

    currentAnchor = rect(240, 120, 120, 36);
    visualViewport.dispatchEvent(new Event('resize'));
    await act(async () => {
      frames.at(-1)?.(performance.now());
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(menu?.style.left).toBe('56px');
    expect(menu?.style.top).toBe('164px');

    currentAnchor = rect(210, 180, 120, 36);
    visualViewport.dispatchEvent(new Event('scroll'));
    await act(async () => {
      frames.at(-1)?.(performance.now());
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(menu?.style.left).toBe('26px');
    expect(menu?.style.top).toBe('224px');
    bodyClick.mockClear();

    const backdrop = document.querySelector<HTMLElement>('[data-header-popover-backdrop]');
    fireEvent.click(backdrop!);
    expect(bodyClick).not.toHaveBeenCalled();
    expect(activePopover.value).toBeNull();
    expect(menu?.getAttribute('data-open')).toBe('false');
    expect(menu?.hasAttribute('inert')).toBe(true);
    expect(menu?.hasAttribute('hidden')).toBe(false);
    expect(menu?.style.left).toBe('26px');
    expect(menu?.style.top).toBe('224px');
    expect(menu?.dataset.side).toBe('bottom');
    Reflect.deleteProperty(document.documentElement, 'clientWidth');
    Reflect.deleteProperty(document.documentElement, 'clientHeight');

    fireEvent.click(trigger);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    act(() => { vi.advanceTimersByTime(180); });
    expect(menu?.getAttribute('data-open')).toBe('true');
    const sortTrigger = document.querySelector<HTMLButtonElement>('#sort-select-trigger')!;
    fireEvent.click(sortTrigger);
    expect(document.querySelector('#sort-select-menu')?.parentElement).toBe(stage);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(menu?.dataset.open).toBe('false');
    expect(menu?.style.top).toBe('224px');
    act(() => { vi.advanceTimersByTime(180); });
    expect(menu?.isConnected).toBe(false);
    expect(document.querySelector('#sort-select-menu')?.getAttribute('data-open')).toBe('true');

    view.unmount();
    expect(viewportRemove.mock.calls.filter(([type]) => type === 'resize')).toHaveLength(
      viewportAdd.mock.calls.filter(([type]) => type === 'resize').length,
    );
    expect(viewportRemove.mock.calls.filter(([type]) => type === 'scroll')).toHaveLength(
      viewportAdd.mock.calls.filter(([type]) => type === 'scroll').length,
    );
    document.body.removeEventListener('click', bodyClick);
  });
});

describe('mutually exclusive header popovers', () => {
  it('opens probe, view-options, and sort one at a time and toggles them closed', () => {
    render(<><ProbeStatusPopover /><ToolbarControls /></>);
    fireEvent.click(screen.getByRole('button', { name: /探针状态/ }));
    expect(activePopover.value).toBe('probe');
    expect(document.querySelector('#probe-status-menu')?.getAttribute('data-open')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '显示项设置' }));
    expect(activePopover.value).toBe('view-options');
    expect(document.querySelector('#probe-status-menu')?.getAttribute('data-open')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: /默认/ }));
    expect(activePopover.value).toBe('sort');
    expect(document.querySelector('#view-options-menu')?.getAttribute('data-open')).toBe('false');

    fireEvent.click(document.querySelector<HTMLButtonElement>('#sort-select-trigger')!);
    expect(activePopover.value).toBeNull();
  });

  it('closes an open popover on Escape and outside pointerdown', () => {
    render(<><ProbeStatusPopover /><ToolbarControls /><button type="button">outside</button></>);
    fireEvent.click(screen.getByRole('button', { name: '显示项设置' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(activePopover.value).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /默认/ }));
    fireEvent.pointerDown(screen.getByRole('button', { name: 'outside' }));
    expect(activePopover.value).toBeNull();
  });

  it('merges view mode, online-only filter, and display switches into the display menu while keeping three toolbar controls', () => {
    const { container } = render(<ToolbarControls />);
    expect(container.querySelector('#search-input')).not.toBeNull();
    expect(container.querySelector('#btn-view-options')).not.toBeNull();
    expect(container.querySelector('#sort-select-trigger')).not.toBeNull();
    expect(container.querySelector('#btn-online-only')).toBeNull();
    expect(container.querySelector('#view-options-menu #view-tabs')).not.toBeNull();
    expect(container.querySelector('#btn-view-options')?.getAttribute('data-filter-active')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '显示项设置' }));
    const switches = () => [...container.querySelectorAll<HTMLElement>('#view-options-menu [role="switch"]')]
      .map((entry) => entry.dataset.voSw);
    const guest = ['only_online', 'show_offline_first', 'show_total_traffic', 'show_traffic_bar', 'show_tags', 'show_load_temp'];
    expect(switches()).toEqual([...guest, 'show_process_connections']);
    fireEvent.click(screen.getByRole('switch', { name: '进程与连接数' }));
    expect(displayOverrides.value.show_process_connections).toBe(true);
    expect(container.querySelector('[data-vo-sw="show_load_temp"]')?.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(container.querySelector<HTMLButtonElement>('#btn-view-table')!);
    expect(displayOverrides.value.view).toBe('table');
    expect(container.querySelector('#btn-view-table')?.getAttribute('aria-selected')).toBe('true');
    expect(switches()).toEqual(guest);

    const onlineSwitch = container.querySelector<HTMLButtonElement>('[data-vo-sw="only_online"]')!;
    fireEvent.click(onlineSwitch);
    expect(onlyOnline.value).toBe(true);
    expect(onlineSwitch.getAttribute('aria-checked')).toBe('true');
    expect(onlineSwitch.hasAttribute('data-checked')).toBe(true);
    expect(container.querySelector('#btn-view-options')?.getAttribute('data-filter-active')).toBe('true');
    expect(container.querySelector('#btn-view-options [data-vo-active-dot]')).not.toBeNull();

    act(() => { loggedIn.value = true; });
    expect(switches()).toEqual([...guest.slice(0, 3), 'show_pricing', ...guest.slice(3)]);
    fireEvent.click(container.querySelector<HTMLButtonElement>('#btn-view-card')!);
    expect(screen.getByRole('switch', { name: '进程与连接数' }).getAttribute('aria-checked')).toBe('true');
  });

  it('toggles show_tags and show_load_temp independently without coupling them', () => {
    nodes.value = [sampleNode('n1', { tags: ['edge'] })];
    displayOverrides.value = { show_tags: false, show_load_temp: false };
    const { container } = render(<ToolbarControls />);

    fireEvent.click(screen.getByRole('button', { name: '显示项设置' }));
    const tagsSwitch = container.querySelector<HTMLButtonElement>('[data-vo-sw="show_tags"]')!;
    const loadSwitch = container.querySelector<HTMLButtonElement>('[data-vo-sw="show_load_temp"]')!;

    fireEvent.click(tagsSwitch);
    expect(displayOverrides.value.show_tags).toBe(true);
    expect(displayOverrides.value.show_load_temp).toBe(false);

    fireEvent.click(tagsSwitch);
    expect(displayOverrides.value.show_tags).toBe(false);
    expect(displayOverrides.value.show_load_temp).toBe(false);

    fireEvent.click(loadSwitch);
    expect(displayOverrides.value.show_load_temp).toBe(true);
    expect(displayOverrides.value.show_tags).toBe(false);
  });

  it('uses the native text field for search and clearing', () => {
    lang.value = 'en';
    render(<ToolbarControls />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'Osaka' } });
    expect(search.value).toBe('Osaka');
    const group = input.closest<HTMLElement>('[data-slot="input-group"]')!;
    expect(input.parentElement?.classList.contains('sg-input-scale-slot')).toBe(true);
    expect([...group.children].map((entry) => entry.localName)).toEqual(['svg', 'span']);
    expect([...input.parentElement!.children].map((entry) => entry.localName)).toEqual(['input']);
    expect(group.querySelector('button')).toBeNull();
    fireEvent.input(input, { target: { value: '' } });
    expect(search.value).toBe('');
  });

  it('flips desktop toolbar menus upward when opened near the bottom of the viewport', async () => {
    const stage = document.createElement('div');
    stage.id = 'sg-stage';
    stage.dataset.mobileApp = 'false';
    document.body.appendChild(stage);
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1440 });
    Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 900 });
    const view = render(<ToolbarControls />, { container: stage });
    const trigger = view.container.querySelector<HTMLButtonElement>('#btn-view-options')!;
    const menu = view.container.querySelector<HTMLElement>('#view-options-menu')!;
    vi.spyOn(menu, 'offsetWidth', 'get').mockReturnValue(276);
    vi.spyOn(menu, 'offsetHeight', 'get').mockReturnValue(454);
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(rect(1120, 712, 86, 36));
    vi.spyOn(menu, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 276, 454));

    fireEvent.click(trigger);
    await waitFor(() => expect(menu.dataset.side).toBe('top'));
    expect(menu.style.top).toBe('250px');

    view.unmount();
    Reflect.deleteProperty(document.documentElement, 'clientWidth');
    Reflect.deleteProperty(document.documentElement, 'clientHeight');
  });
});

describe('mobile popover backdrop gestures', () => {
  it('ignores foreign touches, closes on the tracked swipe, and consumes the trailing click', () => {
    const onDismiss = vi.fn();
    const underlay = document.createElement('button');
    const underlayClick = vi.fn();
    underlay.addEventListener('click', underlayClick);
    document.body.append(underlay);
    render(<MobilePopoverPortal visible onDismiss={onDismiss}><div>menu</div></MobilePopoverPortal>);
    const backdrop = document.querySelector('[data-header-popover-backdrop="true"]') as HTMLElement;
    const tracked = { identifier: 7, clientX: 10, clientY: 20 };

    dispatchTouch(backdrop, 'touchstart', [tracked]);
    dispatchTouch(backdrop, 'touchmove', [{ identifier: 9, clientX: 80, clientY: 20 }]);
    expect(onDismiss).not.toHaveBeenCalled();

    dispatchTouch(backdrop, 'touchmove', [{ identifier: 7, clientX: 25, clientY: 20 }]);
    expect(onDismiss).toHaveBeenCalledOnce();
    const end = dispatchTouch(backdrop, 'touchend', [], [{ identifier: 7, clientX: 25, clientY: 20 }]);
    expect(end.defaultPrevented).toBe(true);

    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => { underlay.dispatchEvent(click); });
    expect(click.defaultPrevented).toBe(true);
    expect(underlayClick).not.toHaveBeenCalled();
  });
});

describe('sort listbox keyboard navigation', () => {
  it('focuses the selection, wraps arrows, jumps Home/End, and selects with Enter', () => {
    sortBy.value = 'ram';
    render(<ToolbarControls />);
    const trigger = document.querySelector<HTMLButtonElement>('#sort-select-trigger')!;
    fireEvent.click(trigger);

    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('ram');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('net');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('ram');
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('weight');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('traffic');
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('traffic');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('weight');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });

    expect(sortBy.value).toBe('cpu');
    expect(activePopover.value).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('prevents Escape but lets Tab and Shift+Tab resume the document focus order', () => {
    render(<ToolbarControls />);
    const trigger = document.querySelector<HTMLButtonElement>('#sort-select-trigger')!;

    fireEvent.click(trigger);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => { document.activeElement?.dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(true);
    expect(activePopover.value).toBeNull();
    expect(document.activeElement).toBe(trigger);

    for (const shiftKey of [false, true]) {
      fireEvent.click(trigger);
      const tab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
      act(() => { document.activeElement?.dispatchEvent(tab); });
      expect(tab.defaultPrevented).toBe(false);
      expect(activePopover.value).toBeNull();
      expect(document.activeElement).toBe(trigger);
    }
  });

  it.each([false, true])('closes the mobile sort listbox without canceling Tab (Shift: %s)', async (shiftKey) => {
    vi.useFakeTimers();
    vi.stubGlobal('innerWidth', 390);
    sortBy.value = 'ram';
    render(<ToolbarControls />);
    const trigger = document.querySelector<HTMLButtonElement>('#sort-select-trigger')!;
    fireEvent.click(trigger);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const menu = screen.getByRole('listbox');

    // Tab from the trigger intentionally enters the portaled listbox.
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Tab' });
    expect(document.activeElement).toBe(menu.querySelector('[data-sort-val="ram"]'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(menu.querySelector('[data-sort-val="net"]'));

    const tab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
    act(() => { document.activeElement!.dispatchEvent(tab); });
    expect(tab.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(menu.inert).toBe(true);
    expect(menu.isConnected).toBe(true);
    act(() => { vi.advanceTimersByTime(180); });
    expect(menu.isConnected).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });
});

describe('navbar authentication state', () => {
  it('switches between the login action and the original admin link', () => {
    const view = render(<Navbar />);
    fireEvent.click(screen.getByRole('button', { name: '登录 Komari' }));
    expect(activeModal.value).toBe('auth');
    expect(screen.queryByRole('link', { name: 'Komari 管理后台' })).toBeNull();

    loggedIn.value = true;
    view.rerender(<Navbar />);
    expect(screen.getByRole('link', { name: 'Komari 管理后台' }).getAttribute('href')).toBe('/admin');
    expect(screen.queryByRole('button', { name: /退出/ })).toBeNull();
    loggedIn.value = false;
    view.rerender(<Navbar />);
    expect(screen.getByRole('button', { name: '登录 Komari' })).toBeTruthy();
  });

  it('disconnects its ResizeObserver on unmount', () => {
    const view = render(<Navbar />);
    view.unmount();
    expect(ResizeObserverStub.disconnect).toHaveBeenCalledOnce();
  });
});

describe('site notice sanitization', () => {
  it('drops scripts, event handlers, javascript links, and illegal elements', () => {
    const source = '<script>alert(1)</script><img src=x onerror=alert(2)><a href="javascript:alert(3)" onclick="alert(4)">unsafe</a><span onmouseover="alert(5)">plain</span>';
    const notice = prepareSiteNotice(source);
    expect(notice?.html).not.toMatch(/script|img|javascript:|onclick|onmouseover/i);
    expect(notice?.html).toContain('unsafe');
    expect(notice?.html).toContain('plain');
    const { container } = render(<SiteNotice notice={notice} />);
    expect(container.querySelector('a')).toBeNull();
  });

  it('preserves allowlisted formatting and safe links with hardened rel', () => {
    const { container } = render(<SiteNotice notice={prepareSiteNotice('<strong>Status</strong><br><em>Good</em> <code>200</code> <a href="https://example.com/x">details</a> <a href="mailto:ops@example.com">mail</a>')} />);
    expect(container.querySelector('strong')?.textContent).toBe('Status');
    expect(container.querySelector('br')).not.toBeNull();
    expect(container.querySelector('em')?.textContent).toBe('Good');
    expect(container.querySelector('code')?.textContent).toBe('200');
    const links = Array.from(container.querySelectorAll('a'));
    expect(links).toHaveLength(2);
    expect(links.every((link) => link.rel === 'noopener noreferrer')).toBe(true);
    expect(links[0]?.href).toBe('https://example.com/x');
  });
});

describe('navbar brand and clock', () => {
  it('renders the brand wordmark and live clock on the left and places probe status in controls', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T08:15:30Z'));
    const { container } = render(<Navbar />);
    const brand = container.querySelector<HTMLElement>('#navbar-brand');
    const controls = container.querySelector<HTMLElement>('.km-navbar-controls');
    expect(brand?.querySelector('#hero-wordmark')?.textContent).toBe('Komari Pane');
    expect(brand?.querySelector('#map-clock-time')?.textContent).toMatch(/^\d{2}:\d{2}:30$/);
    expect(controls?.firstElementChild?.id).toBe('probe-status-root');

    act(() => { vi.advanceTimersByTime(1_000); });
    expect(brand?.querySelector('#map-clock-time')?.textContent).toMatch(/^\d{2}:\d{2}:31$/);
  });

  it.each([
    [900, '0'],
    [700, '1'],
    [600, '1 2'],
    [520, '1 2 3'],
    [390, '1 2 3 4'],
    [340, '1 2 3 4 5'],
    [200, '1 2 3 4 5 6'],
  ])('narrows the controls before the brand at %ipx', (width, expected) => {
    vi.useFakeTimers();
    const { container } = render(<Navbar />);
    const header = container.querySelector<HTMLElement>('.km-navbar')!;
    const controls = container.querySelector<HTMLElement>('.km-navbar-controls')!;
    const brand = container.querySelector<HTMLElement>('#navbar-brand')!;
    const steps = () => (header.dataset.navCompact === '0' ? 0 : header.dataset.navCompact!.split(' ').length);
    const controlsWidth = () => [500, 420, 330, 280, 270, 220, 180][steps()]!;
    const brandWidth = () => (steps() < 4 ? 200 : 100);
    Object.defineProperty(header, 'clientWidth', { value: width });
    Object.defineProperty(brand, 'offsetWidth', { get: brandWidth });
    header.getBoundingClientRect = () => rect(0, 0, width, 52);
    brand.getBoundingClientRect = () => rect(0, 0, brandWidth(), 36);
    controls.getBoundingClientRect = () => rect(width - controlsWidth(), 0, controlsWidth(), 36);

    act(() => {
      window.dispatchEvent(new Event('resize'));
      vi.advanceTimersByTime(50);
    });
    expect(header.dataset.navCompact).toBe(expected);
  });

  it('respects show_hero_wordmark and show_map_clock toggles', () => {
    displayOverrides.value = { show_hero_wordmark: false, show_map_clock: false };
    const { container } = render(<Navbar />);
    const brand = container.querySelector<HTMLElement>('#navbar-brand');
    expect(brand?.hidden).toBe(true);
    expect(container.querySelector('#hero-wordmark')).toBeNull();
    expect(container.querySelector('#map-clock')).toBeNull();
  });
});
