import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeRefreshInterval, watchTelemetry } from '../src/komari.js';

test('a blank interval inherits the default; an explicit zero pauses', () => {
  assert.equal(normalizeRefreshInterval(' \t '), 2);
  assert.equal(normalizeRefreshInterval([], null), null);
  assert.equal(normalizeRefreshInterval('0'), 0);
  assert.equal(normalizeRefreshInterval(' 15 '), 15);
});

test('hiding the page during a stalled WebSocket handshake still allows recovery', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = Object.assign(new EventTarget(), { hidden: false });
  const sockets = [];
  class Socket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 3;
    readyState = Socket.CONNECTING;

    constructor() { sockets.push(this); }
    close() { this.readyState = Socket.CLOSED; }
    send() {
      this.onmessage({ data: JSON.stringify({ status: 'success', data: { online: ['node'], data: {} } }) });
    }
  }
  const globals = { document: page, location: new URL('https://pane.test'), WebSocket: Socket };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  const statuses = [];
  const snapshots = [];
  const telemetry = watchTelemetry(snapshot => snapshots.push(snapshot), status => statuses.push(status));
  t.after(() => telemetry.stop());

  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(10_000);
  assert.equal(statuses.at(-1), 'disconnected');

  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  const recovered = sockets.at(-1);
  recovered.readyState = Socket.OPEN;
  recovered.onopen();
  assert.equal(statuses.at(-1), 'live');
  assert.deepEqual(snapshots.map(snapshot => snapshot.online), [['node']]);
});
