import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { AppErrorBoundary } from '../src/app/AppErrorBoundary';
import { DEFAULT_PREFERENCES } from '../src/core/preferences';
import { buildPreviewDetailHistory } from '../src/dev/loader-preview';
import {
  detailRouteMissing,
  displayOverrides,
  historyOverride,
  lang,
  loading,
  nodes,
  resetStoreForTest,
  siteSettings,
} from '../src/core/store';
import type { NormalizedNode } from '../src/core/types';

const disconnectObserver = vi.fn();

class ResizeObserverStub implements ResizeObserver {
  readonly disconnect = disconnectObserver;
  readonly observe = vi.fn();
  readonly unobserve = vi.fn();
  constructor(_callback: ResizeObserverCallback) {}
}

function mediaQuery(query: string): MediaQueryList {
  return {
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  };
}

function node(): NormalizedNode {
  return {
    uuid: 'node-a', name: 'Tokyo Edge', region: 'JP', flag: '🇯🇵', group: 'Asia', city: 'Tokyo',
    lng: 139, lat: 35, os: 'Linux', kernel: '6.1', virt: 'KVM', arch: 'arm64', cpu_name: 'CPU',
    cores: 4, physicalCores: 4, gpuName: '', public_remark: '', online: true, hasTelemetry: true,
    updatedAt: null, weight: 1, tags: [], price: '', billingAmount: '', billingCycleDays: 0,
    autoRenewal: false, expiredDate: '', expireDays: null, uptimeSec: 1_000, cpu: 20,
    ramUsed: 1, ramTotal: 2, diskUsed: 1, diskTotal: 4, swapUsed: 0, swapTotal: 0,
    swapUsedGB: 0, swapTotalGB: 0, netIn: 2, netOut: 3, trafficUsedTB: 0.2,
    trafficLimitTB: 1, totalUpGB: 4, totalDownGB: 5, load: 0.2, load5: 0.1,
    load15: 0.1, temp: 40, proc: 10, tcp: 2, udp: 1,
  };
}

beforeEach(() => {
  resetStoreForTest();
  disconnectObserver.mockClear();
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  vi.stubGlobal('matchMedia', vi.fn(mediaQuery));
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    if (!this.isConnected || this.closest('[hidden]')) return [] as unknown as DOMRectList;
    return [new DOMRect(0, 0, 1, 1)] as unknown as DOMRectList;
  });
  nodes.value = [node()];
  loading.value = false;
  displayOverrides.value = {
    ...DEFAULT_PREFERENCES,
    show_world_map: false,
    show_summary_bar: false,
    show_event_feed: false,
  };
  siteSettings.value = { ...siteSettings.value, site_notice: 'Fleet ready' };
  historyOverride.value = async (_uuid, tab, hours) => buildPreviewDetailHistory(hours)[tab];
});

afterEach(() => {
  cleanup();
  resetStoreForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('App integration', () => {
  it('renders the complete Komari shell and restores each real modal invoker', async () => {
    const runtimeCleanup = vi.fn();
    const view = render(
      <App bootstrapApp={async () => false} onRuntimeReady={() => runtimeCleanup} />,
    );
    expect(view.container.querySelector('#sg-stage.km-layout')).not.toBeNull();
    expect(view.container.querySelector('.km-navbar')).not.toBeNull();
    expect(view.container.querySelector('.km-main')).not.toBeNull();
    expect(view.container.querySelector('.km-footer')?.textContent).toContain('Powered by Komari Monitor.');
    const panel = view.container.querySelector('#nodes-panel')!;
    expect(panel.querySelector('#toolbar-section > div:first-child > #group-tabs')?.textContent).toContain('1');
    expect(panel.querySelector('#toolbar-section + p#detail-route-status[role="status"] + #nodes-container')).not.toBeNull();
    expect(panel.querySelector(':scope > #nodes-container.km-node-display .km-node-card')).not.toBeNull();
    expect(view.container.querySelector('#hero-stage > #hero-wordmark-wrap + #notice-bar + #overview-hero')).not.toBeNull();
    expect(view.container.querySelector('#hero-wordmark-wrap')?.getAttribute('data-overlap')).toBe('false');
    expect(screen.getByText('Fleet ready')).not.toBeNull();

    const authTrigger = screen.getByRole('button', { name: '登录 Komari' });
    fireEvent.click(authTrigger);
    const auth = view.container.querySelector<HTMLDialogElement>('#auth-modal')!;
    expect(auth.querySelector('#auth-dialog')?.parentElement).toBe(auth);
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(document.activeElement).toBe(authTrigger));

    const drawerTrigger = screen.getByRole('button', { name: '主题配置' });
    fireEvent.click(drawerTrigger);
    await waitFor(() => {
      expect(view.container.querySelector<HTMLDialogElement>('#managed-drawer')?.open).toBe(true);
    });
    const drawer = view.container.querySelector<HTMLDialogElement>('#managed-drawer')!;
    expect(drawer.querySelector('#managed-drawer-panel')?.parentElement).toBe(drawer);
    expect(within(drawer).getByRole('switch', { name: '显示网络与流量' })).not.toBeNull();
    expect(within(drawer).getByRole('switch', { name: '显示实时事件' })).not.toBeNull();
    expect(drawer.querySelector('#drawer-density')).not.toBeNull();
    fireEvent.click(within(drawer).getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(document.activeElement).toBe(drawerTrigger));

    const detailTrigger = view.container.querySelector<HTMLElement>('.km-node-card')!;
    fireEvent.click(detailTrigger);
    await waitFor(() => {
      expect(view.container.querySelector<HTMLDialogElement>('#detail-modal')?.open).toBe(true);
    });
    const detail = view.container.querySelector<HTMLDialogElement>('#detail-modal')!;
    expect(detail.querySelector('#detail-dialog')?.parentElement).toBe(detail);
    fireEvent.click(within(detail).getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(document.activeElement).toBe(detailTrigger));

    view.unmount();
    expect(runtimeCleanup).toHaveBeenCalledOnce();
    expect(disconnectObserver).toHaveBeenCalled();
  });

  it('renders the missing-route announcement in the active language and clears it on valid navigation', async () => {
    const { container } = render(<App bootstrapApp={async () => false} />);
    const status = container.querySelector('#detail-route-status')!;
    expect(status.textContent).toBe('');
    detailRouteMissing.value = true;
    await waitFor(() => expect(status.textContent).toBe('找不到该节点。'));
    lang.value = 'en';
    await waitFor(() => expect(status.textContent).toBe('Node not found.'));
    fireEvent.click(container.querySelector<HTMLElement>('.km-node-card')!);
    await waitFor(() => expect(status.textContent).toBe(''));
  });

  it('hides table traffic via the node display menu without hiding the site-wide total', async () => {
    displayOverrides.value = { ...displayOverrides.value, view: 'table', show_summary_bar: true, show_total_traffic: true };
    const { container } = render(<App bootstrapApp={async () => false} />);
    const total = () => container.querySelector('#net-top-header .sg-panel-meta')?.textContent;
    const before = total();
    expect(before).toMatch(/^累计 /);
    const trafficColumn = () => screen.queryByRole('columnheader', { name: '累计流量' });
    expect(trafficColumn()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '显示项设置' }));
    fireEvent.click(screen.getByRole('switch', { name: '累计流量列' }));
    await waitFor(() => expect(trafficColumn()).toBeNull());
    expect(total()).toBe(before);
  });

  it('keeps the original wordmark overlap treatment when both the notice and overview are visible', () => {
    displayOverrides.value = { ...displayOverrides.value, show_event_feed: true };
    const { container } = render(<App bootstrapApp={async () => false} />);
    const wrapper = container.querySelector('#hero-stage > #hero-wordmark-wrap');
    expect(wrapper?.getAttribute('data-overlap')).toBe('true');
    expect(container.querySelector('#notice-bar + #overview-hero > #event-feed-panel')).not.toBeNull();
    expect(screen.getByText('Fleet ready')).not.toBeNull();
  });

  it('renders the component error fallback', () => {
    const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    function Broken(): never { throw new Error('broken component'); }
    render(<AppErrorBoundary><Broken /></AppErrorBoundary>);
    expect(screen.getByRole('alert').textContent).toContain('Could not load the dashboard.');
    expect(failure).toHaveBeenCalled();
  });
});
