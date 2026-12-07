import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import type { LoginResultStatus } from '../src/core/types';
import { login } from '../src/core/komari';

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

afterEach(() => vi.restoreAllMocks());

for (const [name, status, respond] of cases) {
  test(`login ${name}`, async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond() as Response);
    assert.deepEqual(await login(credentials), { status });
  });
}
