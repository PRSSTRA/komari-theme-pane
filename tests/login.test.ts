import assert from 'node:assert/strict';
import { afterEach, expect, test, vi } from 'vitest';
import type { LoginResultStatus } from '../src/core/types';
import { loadDashboard, login } from '../src/core/komari';

const credentials = { username: 'fixture-user', password: 'fixture-password' };
const refused = (status: number, message: string) => (): Response =>
  Response.json({ status: 'error', message }, { status });

type LoginResponseFactory = () => Response | { type: 'opaqueredirect'; status: 0 };
const cases: Array<[string, LoginResultStatus, LoginResponseFactory]> = [
  ['accepts the Komari success envelope', 'success', () => Response.json({ status: 'success' })],
  ['recognizes explicit credential refusal', 'invalid_credentials', refused(401, 'Invalid credentials')],
  ['requests a missing second factor', '2fa_required', refused(401, '2FA code is required')],
  ['rejects an invalid second factor', '2fa_invalid', refused(401, 'Invalid 2FA code')],
  ['recognizes disabled password sign-in', 'password_disabled', refused(403, 'Password login is disabled')],
  ['does not interpret an unfamiliar 401 as bad credentials', 'protocol_error', refused(401, 'Proxy: Invalid credentials')],
  ['requires the Komari error envelope', 'protocol_error', () => Response.json({ message: 'Invalid credentials' }, { status: 401 })],
  ['does not interpret a success envelope on a 401 as success', 'protocol_error', () => Response.json({ status: 'success' }, { status: 401 })],
  ['does not interpret HTML from a proxy 401 as bad credentials', 'protocol_error', () => new Response('<html>', { status: 401 })],
  ['distinguishes a malformed successful response', 'protocol_error', () => new Response('<html>')],
  ['recognizes rate limits independently of the body', 'rate_limited', () => new Response('proxy', { status: 429 })],
  ['recognizes a service error independently of the body', 'server_error', () => new Response('proxy', { status: 502 })],
  ['recognizes an HTTP timeout independently of the body', 'timeout', () => new Response('proxy', { status: 408 })],
  ['handles an unfollowed redirect as a protocol failure', 'protocol_error', () => ({ type: 'opaqueredirect', status: 0 })],
  ['distinguishes transport failure', 'network_error', () => { throw new TypeError('Failed to fetch'); }],
  ['distinguishes request timeout', 'timeout', () => { throw new DOMException('Timed out', 'TimeoutError'); }],
  ['recognizes a timeout while reading the body', 'timeout', () => new Response(new ReadableStream({
    start(stream) { stream.error(new DOMException('Timed out', 'TimeoutError')); },
  }))],
];

function mockDashboardFetch(nodes: () => Response) {
  const requests: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = String(input);
    requests.push(path);
    if (!init?.signal) throw new Error('Missing request signal');
    if (path === '/api/public') {
      return Response.json({ status: 'success', data: { private_site: false, theme_settings: {} } });
    }
    if (path === '/api/me') return Response.json({ logged_in: false });
    if (path === '/api/nodes') return nodes();
    throw new Error(`Unexpected request: ${path}`);
  });
  return requests;
}

function stalledNodeResponse() {
  const state = { cancelled: false, readSettled: false };
  let bodyStarted = (): void => undefined;
  const started = new Promise<void>((resolve) => { bodyStarted = resolve; });
  let rejectRead = (_reason?: unknown): void => undefined;
  const promise = new Promise<unknown>((_resolve, reject) => { rejectRead = reject; });
  const reading = promise.then(
    (value: unknown) => { state.readSettled = true; return value; },
    (reason: unknown) => { state.readSettled = true; throw reason; },
  );
  const cancel = vi.fn((reason?: unknown) => {
    state.cancelled = true;
    rejectRead(reason);
    return Promise.resolve();
  });
  const response = {
    ok: true,
    status: 200,
    body: { cancel },
    json: vi.fn(() => { bodyStarted(); return reading; }),
  } as unknown as Response;
  return { response, started, cancel, state };
}

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

for (const [name, status, respond] of cases) {
  test(`login ${name}`, async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond() as Response);
    assert.deepEqual(await login(credentials), { status });
  });
}

test('dashboard requests still time out when an external signal is supplied', async () => {
  vi.useFakeTimers();
  const signals: AbortSignal[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation((_input, init) => {
    const signal = init?.signal;
    if (!signal) throw new Error('Missing request signal');
    signals.push(signal);
    return new Promise<Response>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  const external = new AbortController();
  const pending = loadDashboard(external.signal);
  const rejection = expect(pending).rejects.toMatchObject({ name: 'TimeoutError' });
  await vi.advanceTimersByTimeAsync(10_000);
  await rejection;
  assert.equal(external.signal.aborted, false);
  assert.equal(signals.length, 2);
  assert.equal(signals.every((signal) => signal.aborted), true);
  assert.equal(vi.getTimerCount(), 0);
});

test('dashboard reads a completed nodes response stream without cancelling it', async () => {
  vi.useFakeTimers();
  const nodes = [{ uuid: 'node-1', name: 'Test node' }];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(JSON.stringify({ status: 'success', data: nodes })));
      controller.close();
    },
  });
  const response = new Response(body, { headers: { 'Content-Type': 'application/json' } });
  const cancel = vi.spyOn(response.body!, 'cancel');
  const requests = mockDashboardFetch(() => response);

  const dashboard = await loadDashboard();

  assert.equal(requests.includes('/api/nodes'), true);
  assert.deepEqual(dashboard.nodes, nodes);
  expect(cancel).not.toHaveBeenCalled();
  assert.equal(vi.getTimerCount(), 0);
});

test('dashboard timeout cancels and settles a stalled nodes response stream', async () => {
  vi.useFakeTimers();
  const stalled = stalledNodeResponse();
  const requests = mockDashboardFetch(() => stalled.response);
  const pending = loadDashboard();
  const rejection = expect(pending).rejects.toMatchObject({ name: 'TimeoutError' });
  await stalled.started;
  assert.equal(requests.includes('/api/nodes'), true);

  await vi.advanceTimersByTimeAsync(10_000);
  await rejection;

  expect(stalled.cancel).toHaveBeenCalledOnce();
  assert.equal(stalled.state.cancelled, true);
  assert.equal(stalled.state.readSettled, true);
  assert.equal(vi.getTimerCount(), 0);
});

test('an external abort immediately cancels and settles a stalled nodes response stream', async () => {
  vi.useFakeTimers();
  const stalled = stalledNodeResponse();
  const requests = mockDashboardFetch(() => stalled.response);
  const external = new AbortController();
  const pending = loadDashboard(external.signal);
  const rejection = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await stalled.started;
  assert.equal(requests.includes('/api/nodes'), true);

  await vi.advanceTimersByTimeAsync(100);
  external.abort();
  await rejection;

  expect(stalled.cancel).toHaveBeenCalledOnce();
  assert.equal(stalled.state.cancelled, true);
  assert.equal(stalled.state.readSettled, true);
  assert.equal(vi.getTimerCount(), 0);
});

test('an external abort immediately cancels dashboard requests and clears their timeouts', async () => {
  vi.useFakeTimers();
  const signals: AbortSignal[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation((_input, init) => {
    const signal = init?.signal;
    if (!signal) throw new Error('Missing request signal');
    signals.push(signal);
    return new Promise<Response>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  const external = new AbortController();
  const pending = loadDashboard(external.signal);
  const rejection = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  external.abort();
  await rejection;
  assert.equal(signals.every((signal) => signal.aborted), true);
  assert.equal(vi.getTimerCount(), 0);
});
