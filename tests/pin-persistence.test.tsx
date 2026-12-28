import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { bootstrap, captureThemeSettingsWrite, confirmAuthorization, resetStoreForTest, signOut } from '../src/core/store';

const ids = ['a', 'b', 'c'];
const rawNodes = ids.map((uuid) => ({ uuid, name: `Node ${uuid.toUpperCase()}`, region: 'JP' }));
const ok = (data: unknown) => Response.json({ status: 'success', data });

interface ResponseGate { promise: Promise<Response>; resolve: (response: Response) => void }
function deferredResponse(): ResponseGate {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve };
}

function fixture() {
  let authenticated = true;
  let persisted = ids;
  let publicGate: ResponseGate | undefined;
  const writes: string[][] = [];
  const firstPost = deferredResponse();
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    switch (new URL(path, 'http://localhost').pathname) {
      case '/api/public': {
        if (publicGate) {
          const { promise } = publicGate;
          publicGate = undefined;
          return promise;
        }
        return ok({ theme: 'pane', theme_settings: { featured_nodes: JSON.stringify(persisted), default_show_map: false, default_show_network: false, default_show_events: false } });
      }
      case '/api/me': return Response.json({ logged_in: authenticated });
      case '/api/nodes': return ok(rawNodes);
      case '/api/task/ping': return ok([]);
      case '/api/records/load': return ok({ records: [] });
      case '/api/rpc2': return Response.json({ jsonrpc: '2.0', id: 1, result: { series: [] } });
      case '/api/admin/theme/settings': {
        if (!authenticated) throw new Error('Test received a signed-out admin write');
        const next = JSON.parse(JSON.parse(String(init?.body)).featured_nodes) as string[];
        writes.push(next);
        const response = writes.length === 1 ? await firstPost.promise : ok(null);
        if (response.ok) persisted = next;
        return response;
      }
      default: throw new Error(`Unexpected request: ${path}`);
    }
  });
  vi.stubGlobal('fetch', fetcher);
  const bootstrapApp = () => bootstrap({
    target: window, storage: null,
    watchTelemetry(snapshot, status) {
      snapshot({ online: ids, data: {} });
      status?.('live');
      return { stop() {}, setIntervalMs() {}, refreshNow() {} };
    },
  });
  return {
    renderApp: () => render(<App bootstrapApp={bootstrapApp} />),
    fetcher, firstPost, writes,
    signInAs: (value: boolean) => { authenticated = value; },
    holdPublicRead: () => (publicGate = deferredResponse()),
  };
}

async function open(container: Element, trigger: string, control: string) {
  fireEvent.click(container.querySelector<HTMLElement>(trigger)!);
  await waitFor(() => expect(container.querySelector(control)).not.toBeNull());
}

beforeEach(() => {
  resetStoreForTest();
  window.history.replaceState({}, '', '/');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  resetStoreForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('pin persistence across dashboard entry points', () => {
  it.each(['table', 'detail'])('keeps card → %s → drawer order when the first save is held, including after reload', async (entry) => {
    const { renderApp, firstPost, writes } = fixture();
    const view = renderApp();
    const { container } = view;
    await waitFor(() => expect(container.querySelectorAll('[data-unpin-node]')).toHaveLength(3));
    fireEvent.click(container.querySelector<HTMLElement>('[data-unpin-node="a"]')!);
    await waitFor(() => expect(writes).toEqual([['b', 'c']]));
    expect(container.querySelector('[data-unpin-node="a"]')).toBeNull();

    if (entry === 'table') {
      fireEvent.click(container.querySelector<HTMLElement>('#btn-view-options')!);
      await open(container, '#btn-view-table', '.km-ui-table [data-unpin-node="b"]');
      fireEvent.click(container.querySelector<HTMLElement>('.km-ui-table [data-unpin-node="b"]')!);
    } else {
      await open(container, '[data-node="b"]', '#detail-modal[open] #btn-detail-pin');
      fireEvent.click(container.querySelector<HTMLElement>('#btn-detail-pin')!);
      expect(container.querySelector('#btn-detail-pin')?.getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(container.querySelector<HTMLElement>('#btn-close-detail')!);
      await waitFor(() => expect(container.querySelector('#detail-modal[open]')).toBeNull());
    }
    await open(container, '#btn-managed', '#managed-drawer[open] #btn-clear-pinned');
    expect(container.querySelectorAll('[data-pin-sw][aria-checked=true]')).toHaveLength(1);
    fireEvent.click(container.querySelector<HTMLElement>('#btn-clear-pinned')!);
    expect(container.querySelectorAll('[data-pin-sw][aria-checked=true]')).toHaveLength(0);
    expect(writes).toEqual([['b', 'c']]);
    // A late failure must not roll back or display an error for the superseded selection.
    await act(async () => { firstPost.resolve(new Response(null, { status: 503 })); });
    await waitFor(() => expect(writes).toEqual([['b', 'c'], ['c'], []]));
    expect(container.textContent).not.toContain('未能保存置顶节点');
    expect(container.querySelectorAll('[data-pin-sw][aria-checked=true]')).toHaveLength(0);

    view.unmount();
    const reopened = renderApp();
    await open(reopened.container, '#btn-managed', '#managed-drawer[open] [data-pin-sw="c"]');
    expect(reopened.container.querySelectorAll('[data-pin-sw][aria-checked=true]')).toHaveLength(0);
    expect(reopened.container.querySelectorAll('[data-unpin-node]')).toHaveLength(0);
  });

  it('keeps the latest detail choice visible and reports a failed write', async () => {
    const { renderApp, firstPost, writes } = fixture();
    const { container } = renderApp();
    await waitFor(() => expect(container.querySelector('[data-node="a"]')).not.toBeNull());
    await open(container, '[data-node="a"]', '#detail-modal[open] #btn-detail-pin');
    const pin = container.querySelector<HTMLElement>('#btn-detail-pin')!;
    fireEvent.click(pin);
    expect(pin.getAttribute('aria-pressed')).toBe('false');
    await waitFor(() => expect(writes).toEqual([['b', 'c']]));
    firstPost.resolve(new Response(null, { status: 503 }));
    await waitFor(() => expect(container.querySelector('#detail-dialog')?.textContent).toContain('未能保存置顶节点'));
    expect(pin.getAttribute('aria-pressed')).toBe('false');
  });

  it.each([false, true])('discards the waiting intent after logout (new login: %s)', async (reauthenticate) => {
    const { renderApp, firstPost, writes, signInAs, fetcher } = fixture();
    const { container } = renderApp();
    await waitFor(() => expect(container.querySelectorAll('[data-unpin-node]')).toHaveLength(3));
    fireEvent.click(container.querySelector<HTMLElement>('[data-unpin-node="a"]')!);
    await waitFor(() => expect(writes).toEqual([['b', 'c']]));
    fireEvent.click(container.querySelector<HTMLElement>('[data-unpin-node="b"]')!);
    expect(container.querySelector('[data-unpin-node="b"]')).toBeNull();
    signInAs(false);
    act(signOut);
    if (reauthenticate) {
      signInAs(true);
      await act(async () => { await confirmAuthorization(); });
      await waitFor(() => expect(container.querySelector('[data-unpin-node="a"]')).not.toBeNull());
    }
    const write = captureThemeSettingsWrite();
    const before = fetcher.mock.calls.filter(([path]) => path === '/api/public').length;
    await act(async () => {
      firstPost.resolve(ok(null));
      // This write drains the same transport queue. Only the new authenticated intent can reach it.
      expect(await write({ hero_title: 'Current session' })).toBe(reauthenticate);
    });
    expect(fetcher.mock.calls.filter(([path]) => path === '/api/public')).toHaveLength(before + Number(reauthenticate));
    expect(writes).toEqual(reauthenticate ? [['b', 'c'], ['b', 'c']] : [['b', 'c']]);
    expect(container.textContent).not.toContain('未能保存置顶节点');
  });

  it('does not POST a write whose merge read returns after logout', async () => {
    const { renderApp, writes, fetcher, signInAs, holdPublicRead } = fixture();
    const { container } = renderApp();
    await waitFor(() => expect(container.querySelectorAll('[data-unpin-node]')).toHaveLength(3));
    const before = fetcher.mock.calls.length;
    const pending = holdPublicRead();
    fireEvent.click(container.querySelector<HTMLElement>('[data-unpin-node="a"]')!);
    await waitFor(() => expect(fetcher.mock.calls.slice(before).some(([path]) => path === '/api/public')).toBe(true));
    signInAs(false);
    act(signOut);
    await act(async () => {
      pending.resolve(ok({ theme: 'pane', theme_settings: { featured_nodes: JSON.stringify(ids) } }));
      expect(await captureThemeSettingsWrite()({})).toBe(false);
    });
    expect(writes).toEqual([]);
  });
});
