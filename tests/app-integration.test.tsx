import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { AppErrorBoundary } from '../src/app/AppErrorBoundary';
import { DEFAULT_PREFERENCES } from '../src/core/preferences';
import { buildPreviewDetailHistory, mountLoaderPreview } from '../src/dev/loader-preview';
import {
  bootstrap,
  detailRouteMissing,
  displayOverrides,
  events,
  historyOverride,
  connection,
  lastSyncAt,
  initializeRuntime,
  lang,
  loading,
  nodes,
  registerDevPreviewBridge,
  resetStoreForTest,
  signOut,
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
    ramUsed: 1, ramTotal: 2, diskUsed: 1, diskTotal: 4,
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
  it('initializes a preview deep link and confines real login, save and pin controls to the preview', async () => {
    const fetcher = vi.fn();
    const socket = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    vi.stubGlobal('WebSocket', socket);
    window.history.replaceState({}, '', '/instance/preview-node-1');
    const { container } = render(<App bootstrapApp={async () => { initializeRuntime(); return false; }}
      onRuntimeReady={(runtime) => mountLoaderPreview({
        ...runtime, search: '?loader=preview', releaseBridge: registerDevPreviewBridge(runtime.bridge),
      })?.destroy} />);
    const element = (selector: string) => container.querySelector<HTMLElement>(selector)!;
    await waitFor(() => expect(element('#detail-title')?.textContent).toBe('Preview Edge · Tokyo'));
    fireEvent.click(element('#btn-close-detail'));
    await waitFor(() => expect(element('#detail-modal').hasAttribute('open')).toBe(false));
    expect(location.pathname).toBe('/');
    fireEvent.click(element('[data-preview-theme="light"]'));
    fireEvent.click(element('[data-preview-lang]'));
    expect(document.documentElement.lang).toBe('en');
    fireEvent.click(element('[data-preview-lang]'));
    fireEvent.click(element('[data-preview-detail-transition]'));
    await waitFor(() => expect(document.documentElement.classList.contains('dark')).toBe(false));
    expect(element('#sg-stage').dataset.theme).toBe('light');
    fireEvent.click(element('#btn-close-detail'));
    await waitFor(() => expect(element('#detail-modal').hasAttribute('open')).toBe(false));
    fireEvent.click(element('#btn-auth'));
    fireEvent.input(element('#auth-user'), { target: { value: 'preview' } });
    fireEvent.input(element('#auth-pass'), { target: { value: 'preview' } });
    fireEvent.submit(element('#auth-dialog'));
    await waitFor(() => expect(element('#auth-modal').hasAttribute('open')).toBe(false));
    fireEvent.click(element('#btn-managed'));
    await waitFor(() => expect(element('#input-hero-title')).not.toBeNull());
    fireEvent.input(element('#input-hero-title'), { target: { value: 'Virtual Fleet' } });
    expect(element('#hero-wordmark').textContent?.replace(/\s/g, ' ')).toContain('Virtual Fleet');
    fireEvent.click(element('#btn-drawer-close'));
    await waitFor(() => expect(element('#managed-drawer').hasAttribute('open')).toBe(false));
    fireEvent.click(element('[data-preview-detail]'));
    await waitFor(() => expect(element('#detail-title')?.textContent).toBe('Preview Edge · Tokyo'));
    const staticSource = historyOverride.peek();
    fireEvent.click(element('#btn-close-detail'));
    await waitFor(() => expect(element('#detail-modal').hasAttribute('open')).toBe(false));
    expect(historyOverride.peek()).not.toBe(staticSource);
    fireEvent.click(element('[data-node="preview-node-1"]'));
    await waitFor(() => expect(element('#detail-title')?.textContent).toBe('Preview Edge · Tokyo'));
    fireEvent.click(element('#detail-dialog .sg-pin-btn'));
    expect(element('#detail-pin-label').textContent).toBe('取消置顶');
    await waitFor(() => expect(element('#detail-history-status').textContent).toBe(''));
    fireEvent.click(element('[data-dtab="ping"]'));
    await waitFor(() => expect(container.querySelectorAll('#detail-legend-slot [data-ping-focus]')).toHaveLength(5));
    expect(fetcher).not.toHaveBeenCalled();
    expect(socket).not.toHaveBeenCalled();
  });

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
    expect(panel.classList.contains('glass-panel')).toBe(false);
    expect(panel.querySelector('#toolbar-section > div:first-child > #group-tabs')?.textContent).toContain('1');
    expect(panel.querySelector('#toolbar-section + p#detail-route-status[role="status"] + #nodes-container')).not.toBeNull();
    expect(panel.querySelector(':scope > #nodes-container.km-node-display .km-node-card')).not.toBeNull();
    expect(view.container.querySelector('.km-navbar #navbar-brand #hero-wordmark')).not.toBeNull();
    expect(view.container.querySelector('.km-navbar .km-navbar-controls > #probe-status-root')).not.toBeNull();
    expect(view.container.querySelector('#hero-wordmark-wrap')).toBeNull();
    expect(view.container.querySelector('#hero-stage > #overview-hero')).not.toBeNull();
    expect(view.container.querySelector('#hero-stage > #overview-hero ~ #notice-bar')).not.toBeNull();
    expect(screen.getByText('Fleet ready')).not.toBeNull();
    expect(view.container.querySelector('#detail-modal:not([open]) > #detail-dialog')?.childElementCount).toBe(0);
    expect(view.container.querySelector('#managed-drawer:not([open]) > #managed-drawer-panel')).not.toBeNull();
    expect(view.container.querySelector('#managed-drawer [data-drawer-density]')).toBeNull();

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
    expect(view.container.querySelectorAll('#managed-drawer')).toHaveLength(1);
    expect(drawer.querySelector('#managed-drawer-panel')?.parentElement).toBe(drawer);
    expect(within(drawer).getByRole('switch', { name: '网络与流量' })).not.toBeNull();
    expect(within(drawer).getByRole('switch', { name: '事件记录' })).not.toBeNull();
    const clock = within(drawer).getByRole('switch', { name: '导航栏时钟' });
    fireEvent.click(clock);
    expect(view.container.querySelector('#navbar-brand #map-clock-time')).toBeNull();
    fireEvent.click(clock);
    expect(view.container.querySelector('#navbar-brand #map-clock-time')).not.toBeNull();
    expect(drawer.querySelector('[data-drawer-density]')).not.toBeNull();
    fireEvent.click(within(drawer).getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(document.activeElement).toBe(drawerTrigger));

    const detailTrigger = view.container.querySelector<HTMLElement>('.km-node-card')!;
    fireEvent.click(detailTrigger);
    await waitFor(() => {
      expect(view.container.querySelector<HTMLDialogElement>('#detail-modal')?.open).toBe(true);
    });
    const detail = view.container.querySelector<HTMLDialogElement>('#detail-modal')!;
    expect(view.container.querySelectorAll('#detail-modal')).toHaveLength(1);
    expect(detail.querySelector('#detail-dialog')?.parentElement).toBe(detail);
    fireEvent.click(within(detail).getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(document.activeElement).toBe(detailTrigger));

    view.unmount();
    expect(runtimeCleanup).toHaveBeenCalledOnce();
    expect(disconnectObserver).toHaveBeenCalled();
  });

  it.each(['failed', 'late-empty'] as const)('remembers Ping in App with a %s catalog', async (catalog) => {
    const tasks = [1, 2, 3, 4].map((id) => ({ id, clients: ['node-a'], name: `Route ${id}`, interval: 60 }));
    let sendEmpty!: (response: Response) => void;
    const pendingEmpty = new Promise<Response>((resolve) => { sendEmpty = resolve; });
    let sendCatalog!: (response: Response) => void;
    const pendingCatalog = new Promise<Response>((resolve) => { sendCatalog = resolve; });
    let signedIn = false;
    let sendOldHistory!: (response: Response) => void;
    const oldHistory = new Promise<Response>((resolve) => { sendOldHistory = resolve; });
    let oldSignal: AbortSignal | null | undefined;
    const ok = (data: unknown) => Response.json({ status: 'success', data });
    const pingData = (uuid: string) => ok({ tasks, records: tasks.map(({ id }) => ({
      client: uuid, task_id: id, time: new Date(Date.now() - 60_000).toISOString(), value: 20 + id,
    })) });
    let emptyRequests = 0;
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      const { pathname, searchParams } = new URL(url, 'http://localhost');
      if (pathname === '/api/login') { signedIn = true; return ok(null); }
      if (pathname === '/api/task/ping') {
        if (signedIn) return ok([]);
        return catalog === 'failed' ? new Response(null, { status: 503 }) : pendingCatalog;
      }
      if (pathname === '/api/records/load') return ok({ records: [] });
      if (pathname === '/api/rpc2') return Response.json({ jsonrpc: '2.0', id: 1, result: { series: [] } });
      if (pathname === '/api/records/ping') {
        if (signedIn) return ok({ records: [], tasks: [] });
        if (searchParams.get('uuid') === 'node-b') {
          oldSignal = init?.signal;
          return oldHistory;
        }
        if (searchParams.get('hours') === '24') {
          emptyRequests += 1;
          return emptyRequests === 1 ? pendingEmpty : ok({ records: [], tasks: [] });
        }
        if (searchParams.get('hours') === '1') return new Response(null, { status: 503 });
        return ok({ tasks, records: [] });
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetcher);
    historyOverride.value = null;
    window.history.replaceState({}, '', '/');
    const raw = [{ uuid: 'node-a', name: 'Tokyo Edge', region: 'JP' }, { uuid: 'node-b', name: 'Osaka Edge', region: 'JP' }];
    const { container } = render(<App bootstrapApp={() => bootstrap({
      target: window, storage: null,
      loadDashboard: async () => ({
        nodes: raw, loggedIn: signedIn, publicSettings: {},
        settings: { default_show_map: false, default_show_network: false, default_show_events: false },
      }),
      watchTelemetry: () => ({ stop() {}, setIntervalMs() {}, refreshNow() {} }),
    })} />);
    const button = (selector: string) => container.querySelector<HTMLElement>(selector)!;
    await waitFor(() => expect(container.querySelector('[data-node="node-a"]')).not.toBeNull());
    fireEvent.click(button('[data-node="node-a"]'));
    await waitFor(() => expect(button('[data-dtab="ping"]')).not.toBeNull());
    fireEvent.click(button('[data-dtab="ping"]'));
    await screen.findByRole('button', { name: /Route 4/ });
    expect(screen.getByRole('button', { name: /Route 4/ }).textContent).toBe('Route 4 · — · —');
    expect(container.querySelector('#detail-history-status')?.textContent).toBe('');
    if (catalog === 'late-empty') {
      await act(async () => { sendCatalog(ok([])); });
      expect(button('[data-dtab="ping"]').getAttribute('aria-pressed')).toBe('true');
    }
    const expanded = () => button('#btn-detail-ping-expand').getAttribute('aria-expanded');
    fireEvent.click(button('#btn-detail-ping-expand'));
    const plotHeight = button('#detail-plot-area').style.height;
    expect(expanded()).toBe('true');
    fireEvent.click(button('[data-ping-focus="1"]'));
    expect(button('[data-ping-focus="1"]').dataset.focused).toBe('true');

    fireEvent.click(button('[data-dhours="24"]'));
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url.includes('/api/records/ping?uuid=node-a&hours=24'))).toBe(true));
    expect(button('[data-dhours="24"]').getAttribute('aria-pressed')).toBe('true');
    expect(button('[data-dtab="ping"]').getAttribute('aria-pressed')).toBe('true');
    expect(button('#btn-detail-ping-expand')).toBeNull();
    expect(button('#detail-plot-area').style.height).toBe('212px');
    expect(button('[data-ping-focus="1"]')).toBeNull();

    sendEmpty(ok({ records: [], tasks: [] }));
    await screen.findByText('暂无历史记录');
    expect(button('#btn-detail-ping-expand')).toBeNull();
    expect(button('#detail-plot-area').style.height).not.toBe(plotHeight);
    expect(container.querySelectorAll('#detail-yticks > span')).toHaveLength(0);
    fireEvent.click(button('#btn-close-detail'));
    await waitFor(() => expect(container.querySelector('#detail-modal[open]')).toBeNull());
    fireEvent.click(button('[data-node="node-a"]'));
    await waitFor(() => expect(button('[data-dtab="ping"]')).not.toBeNull());
    expect(button('[data-dhours="24"]').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button('[data-dtab="ping"]'));
    await screen.findByText('暂无历史记录');
    expect(emptyRequests).toBe(2);
    expect(button('[data-ping-focus]')).toBeNull();

    fireEvent.click(button('[data-dhours="1"]'));
    await screen.findByText('读取记录失败');
    expect(button('[data-dtab="ping"]').getAttribute('aria-pressed')).toBe('true');
    expect(button('#btn-detail-ping-expand')).toBeNull();
    fireEvent.click(button('[data-dhours="6"]'));
    await screen.findByRole('button', { name: /Route 4/ });
    fireEvent.click(button('#btn-detail-ping-expand'));
    expect(expanded()).toBe('true');
    expect(button('#detail-plot-area').style.height).toBe(plotHeight);
    fireEvent.click(button('[data-dhours="1"]'));
    await screen.findByText('读取记录失败');
    fireEvent.click(button('#btn-close-detail'));
    await waitFor(() => expect(container.querySelector('#detail-modal[open]')).toBeNull());
    fireEvent.click(button('[data-node="node-a"]'));
    await waitFor(() => expect(button('[data-dtab="ping"]')).not.toBeNull());
    expect(button('[data-dhours="1"]').getAttribute('aria-pressed')).toBe('true');


    window.history.replaceState({}, '', '/instance/node-b');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await waitFor(() => expect(button('#detail-title').textContent).toBe('Osaka Edge'));
    expect(button('[data-dtab="ping"]')).toBeNull();
    expect(button('#detail-history-title').textContent).toBe('负载历史');
    expect(button('[data-dhours="1"]').getAttribute('aria-pressed')).toBe('true');
    expect(button('#btn-detail-ping-expand')).toBeNull();
    expect(container.textContent).not.toContain('读取记录失败');
    await waitFor(() => expect(oldSignal).toBeDefined());
    fireEvent.click(button('#btn-close-detail'));
    await waitFor(() => expect(container.querySelector('#detail-modal[open]')).toBeNull());
    fireEvent.click(button('#btn-auth'));
    fireEvent.input(button('#auth-user'), { target: { value: 'viewer' } });
    fireEvent.input(button('#auth-pass'), { target: { value: 'fixture-only' } });
    fireEvent.submit(button('#auth-dialog'));
    await waitFor(() => expect(button('#btn-admin').hidden).toBe(false));
    expect(oldSignal?.aborted).toBe(true);
    await act(async () => { sendOldHistory(pingData('node-b')); });
    for (const [id, name] of [['node-a', 'Tokyo Edge'], ['node-b', 'Osaka Edge']]) {
      fireEvent.click(button(`[data-node="${id}"]`));
      await waitFor(() => expect(button('#detail-modal[open] #detail-title')?.textContent).toBe(name));
      expect(button('[data-dtab="ping"]')).toBeNull();
      fireEvent.click(button('#btn-close-detail'));
      await waitFor(() => expect(container.querySelector('#detail-modal[open]')).toBeNull());
    }
    act(signOut);
    expect(button('#btn-admin').hidden).toBe(true);
    window.history.replaceState({}, '', '/');
  });

  it.each(['fast', 'slow', 'cancelled', 'other-focus', 'rejected', 'guest', 'logout'] as const)('settles login focus after %s authorization', async (order) => {
    const guest = { nodes: [], loggedIn: false, publicSettings: {}, settings: {} };
    const authorized = { ...guest, loggedIn: true };
    let finish!: (dashboard: typeof guest) => void;
    let fail!: (error: Error) => void;
    const pending = new Promise<typeof guest>((resolve, reject) => { finish = resolve; fail = reject; });
    const loadDashboard = vi.fn().mockResolvedValueOnce(guest)
      .mockImplementationOnce(() => order === 'fast' ? Promise.resolve(authorized) : pending);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status: 'success', data: [] }))));
    const { container } = render(<App bootstrapApp={() => bootstrap({
      target: window, storage: null, loadDashboard,
      watchTelemetry: () => ({ stop() {}, setIntervalMs() {}, refreshNow() {} }),
    })} />);
    await waitFor(() => expect(loadDashboard).toHaveBeenCalledOnce());
    connection.value = 'live';
    lastSyncAt.value = 123;
    const el = (s: string) => container.querySelector<HTMLElement>(s)!;
    el('#mobile-dock').style.display = 'none'; // Desktop CSS is not loaded in the DOM test.
    const dialog = el('#auth-modal') as HTMLDialogElement;
    // Model native close and its later event separately, as in the browser.
    vi.spyOn(dialog, 'close').mockImplementation(() => { dialog.open = false; });
    const guestButton = el('#btn-auth');
    guestButton.focus();
    fireEvent.click(guestButton);
    await waitFor(() => expect(dialog.dataset.open).toBe('true'));
    fireEvent.input(el('#auth-user'), { target: { value: 'viewer' } });
    fireEvent.input(el('#auth-pass'), { target: { value: 'fixture-only' } });
    fireEvent.submit(el('#auth-dialog'));
    await waitFor(() => expect(loadDashboard).toHaveBeenCalledTimes(2));
    if (order !== 'fast') {
      expect(dialog.open).toBe(true);
      expect(dialog.dataset.open).not.toBe('false');
      expect(el('#btn-admin').hidden).toBe(true);
      expect(connection.value).toBe('connecting');
      expect(lastSyncAt.value).toBe(0);
      if (order === 'rejected' || order === 'guest' || order === 'logout') {
        if (order === 'logout') signOut();
        await act(async () => {
          if (order === 'rejected') fail(new Error('dashboard unavailable'));
          else finish(order === 'guest' ? guest : authorized);
        });
        expect(dialog.open).toBe(true);
        expect(el('#btn-admin').hidden).toBe(true);
        await waitFor(() => expect((el('#btn-auth-submit') as HTMLButtonElement).disabled).toBe(false));
        expect(el('#auth-error').textContent).toBe({
          rejected: '服务器暂时无法处理登录，请稍后重试。',
          guest: '服务器返回了无法识别的登录响应。',
          logout: '',
        }[order]);
        return;
      }
      if (order === 'cancelled') {
        fireEvent.click(el('#btn-auth-cancel'));
        await waitFor(() => expect(dialog.open).toBe(false));
        fireEvent(dialog, new Event('close'));
        expect(document.activeElement).toBe(guestButton);
        el('#search-input').focus();
      }
      await act(async () => { finish(authorized); });
    }
    await waitFor(() => expect(el('#btn-admin').hidden).toBe(false));
    await waitFor(() => expect(dialog.open).toBe(false));
    if (order !== 'cancelled') {
      if (order === 'other-focus') el('#search-input').focus();
      fireEvent(dialog, new Event('close'));
    }
    expect(guestButton.hidden).toBe(true);
    expect(document.activeElement).toBe(el(order === 'cancelled' || order === 'other-focus' ? '#search-input' : '#btn-admin'));
  });

  it.each(['A', 'B'] as const)('shares authorization when %s returns first across two Auth presentations', async (first) => {
    const guest = { nodes: [], loggedIn: false, publicSettings: {}, settings: {} };
    let authorize!: (dashboard: typeof guest) => void;
    const confirming = new Promise<typeof guest>((resolve) => { authorize = resolve; });
    let signal: AbortSignal | undefined;
    const loadDashboard = vi.fn().mockResolvedValueOnce(guest)
      .mockImplementationOnce((request: AbortSignal) => { signal = request; return confirming; });
    const replies: Array<(response: Response) => void> = [];
    vi.stubGlobal('fetch', vi.fn((input: string) => input === '/api/login'
      ? new Promise<Response>((resolve) => { replies.push(resolve); })
      : Promise.resolve(Response.json({ status: 'success', data: [] }))));
    const { container } = render(<App bootstrapApp={() => bootstrap({
      target: window, storage: null, loadDashboard,
      watchTelemetry: () => ({ stop() {}, setIntervalMs() {}, refreshNow() {} }),
    })} />);
    await waitFor(() => expect(loadDashboard).toHaveBeenCalledOnce());
    const el = (id: string) => container.querySelector<HTMLElement>(`#${id}`)!;
    el('mobile-dock').style.display = 'none';
    const dialog = el('auth-modal') as HTMLDialogElement;
    const submit = (user: string) => {
      fireEvent.click(el('btn-auth'));
      fireEvent.input(el('auth-user'), { target: { value: user } });
      fireEvent.input(el('auth-pass'), { target: { value: 'fixture-only' } });
      fireEvent.submit(el('auth-dialog'));
    };
    const deliver = async (index: number) => act(async () => { replies[index]!(Response.json({ status: 'success' })); });
    submit('A');
    expect(replies).toHaveLength(1);
    fireEvent.click(el('btn-auth-cancel'));
    await waitFor(() => expect(dialog.open).toBe(false));
    if (first === 'A') {
      await deliver(0);
      await waitFor(() => expect(loadDashboard).toHaveBeenCalledTimes(2));
    }
    submit('B');
    expect(replies).toHaveLength(2);
    await deliver(1);
    await waitFor(() => expect(loadDashboard).toHaveBeenCalledTimes(2));
    if (first === 'B') await deliver(0);
    expect(signal?.aborted).toBe(false);
    expect(loadDashboard).toHaveBeenCalledTimes(2);
    expect(dialog.open).toBe(true);
    expect((el('btn-auth-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(el('btn-admin').hidden).toBe(true);
    await act(async () => { authorize({ ...guest, loggedIn: true }); });
    await waitFor(() => expect(document.activeElement).toBe(el('btn-admin')));
    expect(dialog.open).toBe(false);
  });

  it.each(['without competition', 'drawer', 'auth', 'new route'] as const)('resumes an authorized private route %s', async (owner) => {
    window.history.replaceState({}, '', '/instance/node-a');
    try {
      const guest = { nodes: [], loggedIn: false, publicSettings: { private_site: true }, settings: {} };
      const authorized = { ...guest, loggedIn: true, nodes: [{ uuid: 'node-a', name: 'Tokyo Edge', region: 'JP' }] };
      let finish!: (dashboard: typeof authorized) => void;
      const pending = new Promise<typeof authorized>((resolve) => { finish = resolve; });
      const loadDashboard = vi.fn().mockResolvedValueOnce(guest).mockImplementationOnce(() => pending);
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'success', data: [] })));
      const { container } = render(<App bootstrapApp={() => bootstrap({
        target: window, storage: null, loadDashboard,
        watchTelemetry: () => ({ stop() {}, setIntervalMs() {}, refreshNow() {} }),
      })} />);
      const el = (selector: string) => container.querySelector<HTMLElement>(selector)!;
      await waitFor(() => expect(el('#sg-stage').dataset.privateLocked).toBe('true'));
      fireEvent.click(el('#btn-auth'));
      fireEvent.input(el('#auth-user'), { target: { value: 'viewer' } });
      fireEvent.input(el('#auth-pass'), { target: { value: 'fixture-only' } });
      fireEvent.submit(el('#auth-dialog'));
      await waitFor(() => expect(loadDashboard).toHaveBeenCalledTimes(2));
      if (owner !== 'without competition') {
        fireEvent.click(el('#btn-auth-cancel'));
        await waitFor(() => expect(el('#auth-modal[open]')).toBeNull());
        fireEvent.click(el(owner === 'auth' ? '#btn-auth' : '#btn-managed'));
        const sheet = owner === 'auth' ? '#auth-modal' : '#managed-drawer';
        await waitFor(() => expect(el(`${sheet}[open][data-open=true]`)).not.toBeNull());
        const focused = document.activeElement;
        if (owner === 'new route') {
          window.history.replaceState({}, '', '/');
          window.dispatchEvent(new PopStateEvent('popstate'));
        }
        await act(async () => { finish(authorized); });
        expect(el('#sg-stage').dataset.privateLocked).toBe('false');
        expect(el(`${sheet}[open]`)).not.toBeNull();
        expect(el('#detail-modal[open]')).toBeNull();
        expect(document.activeElement).toBe(focused);
        fireEvent.click(el(owner === 'auth' ? '#btn-auth-cancel' : '#btn-drawer-close'));
        if (owner === 'new route') {
          await waitFor(() => expect(el(`${sheet}[open]`)).toBeNull());
          expect(el('#detail-modal[open]')).toBeNull();
          expect(window.location.pathname).toBe('/');
          return;
        }
      } else await act(async () => { finish(authorized); });
      await waitFor(() => expect(el('#detail-modal[open] #detail-title')?.textContent).toBe('Tokyo Edge'));
      expect(window.location.pathname).toBe('/instance/node-a');
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it.each(['escape', 'outside', 'sort', 'portal', 'navigate', 'switch'] as const)(
    'settles a private direct link at the menu %s boundary', async (action) => {
      window.history.replaceState({}, '', '/instance/node-a');
      const guest = { nodes: [], loggedIn: false, publicSettings: { private_site: true }, settings: {} };
      const authorized = { ...guest, loggedIn: true, nodes: [{ uuid: 'node-a', name: 'Tokyo Edge', region: 'JP' }] };
      let finish!: (dashboard: typeof authorized) => void;
      const pending = new Promise<typeof authorized>((resolve) => { finish = resolve; });
      const loadDashboard = vi.fn().mockResolvedValueOnce(guest).mockImplementationOnce(() => pending);
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'success', data: [] })));
      if (action === 'portal') vi.stubGlobal('matchMedia', (query: string) => ({
        ...mediaQuery(query), matches: query.includes('pointer: coarse') || mediaQuery(query).matches,
      }));
      try {
        const { container } = render(<App bootstrapApp={() => bootstrap({
          target: window, storage: null, loadDashboard,
          watchTelemetry: () => ({ stop() {}, setIntervalMs() {}, refreshNow() {} }),
        })} />);
        const el = (selector: string) => container.querySelector<HTMLElement>(selector)!;
        await waitFor(() => expect(el('#sg-stage').dataset.privateLocked).toBe('true'));
        fireEvent.click(el('#btn-auth'));
        fireEvent.input(el('#auth-user'), { target: { value: 'viewer' } });
        fireEvent.input(el('#auth-pass'), { target: { value: 'fixture-only' } });
        fireEvent.submit(el('#auth-dialog'));
        await waitFor(() => expect(loadDashboard).toHaveBeenCalledTimes(2));
        fireEvent.click(el('#btn-auth-cancel'));
        await waitFor(() => expect(el('#auth-modal[open]')).toBeNull());
        const trigger = action === 'sort' ? '#sort-select-trigger' : '#btn-view-options';
        fireEvent.click(el(trigger));
        await waitFor(() => expect(el(trigger).getAttribute('aria-expanded')).toBe('true'));
        if (action === 'switch') fireEvent.pointerDown(el('#btn-managed'));
        await act(async () => { finish(authorized); });
        expect(el(trigger).getAttribute('aria-expanded')).toBe('true');
        expect(el('#detail-modal[open]')).toBeNull();
        if (action === 'switch') {
          fireEvent.click(el('#btn-managed'));
          await waitFor(() => expect(el('#managed-drawer[open]')).not.toBeNull());
          expect(el('#detail-modal[open]')).toBeNull();
          fireEvent.click(el('#btn-drawer-close'));
        } else if (action === 'outside') {
          fireEvent.pointerDown(el('#search-input'));
          fireEvent.click(el('#search-input'));
        } else if (action === 'sort') {
          fireEvent.click(el('[data-sort-val="cpu"]'));
          expect(el('#sort-select-label').textContent).toBe('CPU 占用');
        } else if (action === 'portal') {
          fireEvent.click(el('[data-header-popover-backdrop][data-open=true]'));
        } else {
          if (action === 'navigate') {
            window.history.replaceState({}, '', '/');
            window.dispatchEvent(new PopStateEvent('popstate'));
          }
          fireEvent.keyDown(document, { key: 'Escape' });
        }
        expect(el(trigger).getAttribute('aria-expanded')).toBe('false');
        if (action === 'navigate') {
          expect(el('#detail-modal[open]')).toBeNull();
          expect(window.location.pathname).toBe('/');
        } else {
          await waitFor(() => expect(el('#detail-modal[open] #detail-title')?.textContent).toBe('Tokyo Edge'));
          expect(document.activeElement).not.toBe(el(trigger));
        }
      } finally {
        window.history.replaceState({}, '', '/');
      }
    },
  );

  it.each(['removed', 'retained'] as const)('validates an open public node %s by authorization', async (nodeStatus) => {
    const raw = { uuid: 'node-a', name: 'Tokyo Edge', region: 'JP' };
    const guest = { nodes: [raw], loggedIn: false, publicSettings: {}, settings: {} };
    let finish!: (dashboard: typeof guest) => void;
    const pending = new Promise<typeof guest>((resolve) => { finish = resolve; });
    const loadDashboard = vi.fn().mockResolvedValueOnce(guest).mockImplementationOnce(() => pending);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'success', data: [] })));
    try {
      const { container } = render(<App bootstrapApp={() => bootstrap({
        target: window, storage: null, loadDashboard,
        watchTelemetry: () => ({ stop() {}, setIntervalMs() {}, refreshNow() {} }),
      })} />);
      const el = (selector: string) => container.querySelector<HTMLElement>(selector)!;
      await waitFor(() => expect(el('.km-node-card')).not.toBeNull());
      fireEvent.click(el('#btn-auth'));
      fireEvent.input(el('#auth-user'), { target: { value: 'viewer' } });
      fireEvent.input(el('#auth-pass'), { target: { value: 'fixture-only' } });
      fireEvent.submit(el('#auth-dialog'));
      await waitFor(() => expect(loadDashboard).toHaveBeenCalledTimes(2));
      fireEvent.click(el('#btn-auth-cancel'));
      await waitFor(() => expect(el('#auth-modal[open]')).toBeNull());
      fireEvent.click(el('[data-node="node-a"]'));
      await waitFor(() => expect(el('#detail-modal[open] #detail-title')?.textContent).toBe('Tokyo Edge'));
      const dialog = el('#detail-modal') as HTMLDialogElement;
      const showModal = vi.spyOn(dialog, 'showModal');
      fireEvent.click(el('[data-dhours="24"]'));
      const next = nodeStatus === 'removed' ? [] : [{ ...raw, name: 'Tokyo Updated' }];
      await act(async () => { finish({ ...guest, loggedIn: true, nodes: next }); });
      expect(showModal).not.toHaveBeenCalled();
      if (nodeStatus === 'removed') {
        await waitFor(() => expect(dialog.open).toBe(false));
        expect(window.location.pathname).toBe('/');
        expect(el('#detail-route-status').textContent).toBe('找不到该节点。');
      } else {
        expect(el('#detail-modal[open]')).toBe(dialog);
        expect(el('#detail-title').textContent).toBe('Tokyo Updated');
        expect(el('[data-dhours="24"]').getAttribute('aria-pressed')).toBe('true');
        expect(window.location.pathname).toBe('/instance/node-a');
        expect(el('#detail-route-status').textContent).toBe('');
      }
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('neither requests Ping tasks nor opens detail for a locked private-site deep link', async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 403 }));
    vi.stubGlobal('fetch', fetcher);
    window.history.replaceState({}, '', '/instance/node-a');
    const { container } = render(<App bootstrapApp={() => bootstrap({
      target: window, storage: null,
      loadDashboard: async () => ({ nodes: [], settings: {}, loggedIn: false, publicSettings: { private_site: true } }),
    })} />);
    await waitFor(() => expect(container.querySelector('#sg-stage')?.getAttribute('data-private-locked')).toBe('true'));
    expect(container.querySelector('#detail-modal:not([open]) > #detail-dialog')?.childElementCount).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
    window.history.replaceState({}, '', '/');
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
    fireEvent.click(screen.getByRole('switch', { name: '节点累计流量' }));
    await waitFor(() => expect(trafficColumn()).toBeNull());
    expect(total()).toBe(before);
  });

  it('surfaces live alert events inside the navbar probe hub and opens node detail from an event row', async () => {
    displayOverrides.value = { ...displayOverrides.value, show_event_feed: true };
    const { container } = render(<App bootstrapApp={async () => false} />);
    expect(container.querySelector('#hero-wordmark-wrap')).toBeNull();
    expect(container.querySelector('#event-feed-panel')).toBeNull();
    expect(container.querySelector('#overview-hero')?.className).toContain('hidden');
    expect(container.querySelector('#overview-hero ~ #notice-bar')).not.toBeNull();
    expect(screen.getByText('Fleet ready')).not.toBeNull();

    act(() => {
      connection.value = 'live';
      nodes.value = [{ ...node(), online: false, hasTelemetry: false }];
      events.value = [{
        id: 1,
        nodeUuid: 'node-a',
        nodeName: 'Tokyo Edge',
        region: 'JP',
        type: 'offline',
        severity: 'danger',
        isAlert: true,
        timeStr: '12:00:00',
      }];
    });
    expect(container.querySelector('#probe-alert-badge')?.textContent).toBe('1');
    const trigger = container.querySelector<HTMLButtonElement>('#probe-status-trigger')!;
    fireEvent.click(trigger);
    const row = container.querySelector<HTMLButtonElement>('#probe-status-menu [data-event-node="node-a"]')!;
    fireEvent.click(row);
    await waitFor(() => expect(container.querySelector<HTMLDialogElement>('#detail-modal')?.open).toBe(true));
    expect(container.querySelector('#detail-title')?.textContent).toBe('Tokyo Edge');
  });

  it('keeps a valid direct link behind the startup loader until telemetry is ready', async () => {
    loading.value = true;
    let finish!: () => void;
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'success', data: [] })));
    window.history.replaceState({}, '', '/instance/node-a');
    try {
      const { container } = render(<App bootstrapApp={() => bootstrap({
        target: window, storage: null,
        loadDashboard: async () => ({
          nodes: [{ uuid: 'node-a', name: 'Tokyo Edge', region: 'JP' }],
          settings: {}, loggedIn: false, publicSettings: {},
        }),
        watchTelemetry: (snapshot) => {
          finish = () => snapshot({ online: [], data: {} });
          return { stop() {}, setIntervalMs() {}, refreshNow() {} };
        },
      })} />);
      expect(container.querySelector('#global-loader:not([hidden])')).not.toBeNull();
      await waitFor(() => expect(container.querySelector('#global-loader-status')?.textContent).toBe('正在同步实时遥测'));
      expect(container.querySelector('#detail-modal[open]')).toBeNull();
      await act(async () => finish());
      await waitFor(() => expect(container.querySelector('#detail-modal[open] #detail-title')?.textContent).toBe('Tokyo Edge'));
      expect(container.querySelector('#global-loader:not([hidden])')).toBeNull();
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('replaces the already-visible startup loader when dashboard startup fails', async () => {
    loading.value = true;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { container } = render(<AppErrorBoundary><App bootstrapApp={async () => {
      throw new Error('dashboard unavailable');
    }} /></AppErrorBoundary>);
    expect(container.querySelector('#global-loader:not([hidden])')).not.toBeNull();
    await screen.findByText(/Could not load the dashboard/);
    expect(container.querySelector('#global-loader')).toBeNull();
    expect(screen.getByRole('button', { name: /Reload/ })).toBeTruthy();
  });

  it('hides #hero-stage when overview panels and site notice are all disabled', () => {
    displayOverrides.value = { show_world_map: false, show_summary_bar: false };
    siteSettings.value = { ...siteSettings.value, site_notice: '' };
    const { container } = render(<App bootstrapApp={async () => true} />);
    const heroStage = container.querySelector<HTMLElement>('#hero-stage')!;
    expect(heroStage.hidden).toBe(true);
    expect(heroStage.querySelector('#overview-hero')).not.toBeNull();
    expect(heroStage.querySelector('#notice-bar')).not.toBeNull();

    act(() => { siteSettings.value = { ...siteSettings.value, site_notice: 'Maintenance window' }; });
    expect(heroStage.hidden).toBe(false);
  });

  it('renders the component error fallback', () => {
    const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    function Broken(): never { throw new Error('broken component'); }
    render(<AppErrorBoundary><Broken /></AppErrorBoundary>);
    expect(screen.getByRole('alert').textContent).toContain('Could not load the dashboard.');
    expect(failure).toHaveBeenCalled();
  });
});
