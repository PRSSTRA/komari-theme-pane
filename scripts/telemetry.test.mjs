import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeRefreshInterval, watchTelemetry } from '../src/komari.js';
import { loadNodeHistory } from '../src/history.js';
import { liveNetworkWindowSize, sampleLiveNetworkWindow } from '../src/live-network.js';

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

test('Ping history leaves missing minute buckets empty even at regular intervals', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1, 12) });
  const start = Date.now() - 3_600_000;
  const points = (task_id, offsets) => offsets.map((seconds) => ({
    task_id, time: new Date(start + 1000 * seconds).toISOString(), value: 20, client: 'node',
  }));
  const sparse = points(1, [0, 180, 360, 540, 720]);
  const rollup = points(2, [0, 60, 120, 240]);
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === '/api/rpc2') {
      const { method, params } = JSON.parse(init.body);
      assert.equal(method, 'public:queryMetrics');
      assert.equal(params.entity_id, 'node');
      assert.equal(params.metric_key, 'ping.latency_ms');
      const series = [
        { tags: { task_id: '1' }, downsampled: true, interval_seconds: 60, points: sparse },
        { tags: { task_id: '2' }, downsampled: true, interval_seconds: 60, points: rollup },
      ].map(item => ({ metric_key: params.metric_key, entity_id: 'node', ...item }));
      return Response.json({ jsonrpc: '2.0', id: 1, result: { series } });
    }
    assert.equal(url, '/api/records/ping?uuid=node&hours=1');
    return Response.json({ status: 'success', data: {
      tasks: [
        { id: 1, name: 'Sparse minute rollup', interval: 60 },
        { id: 2, name: 'Legacy minute rollup', interval: 10 },
      ],
      records: [...sparse, ...rollup],
    } });
  });
  const history = await loadNodeHistory('node', 1, 'ping');
  const [sparseSamples, rollupSamples] = history.sample(180).series;
  const valueAt = ({ values, buckets }, column) => values[buckets.columns[column]] ?? null;
  assert.equal(valueAt(sparseSamples, 2), 20); // 50s: covered by the first minute
  assert.equal(valueAt(sparseSamples, 4), null); // 90s: the second bucket was missing
  assert.equal(valueAt(sparseSamples, 9), 20); // 190s: the next observed bucket
  assert.equal(valueAt(rollupSamples, 2), 20); // 50s: inside the real 1-minute bucket
  assert.equal(valueAt(rollupSamples, 9), null); // 190s: the 3-minute bucket was missing
  assert.equal(valueAt(rollupSamples, 12), 20); // 250s: the next observed bucket
});

test('a reported five-minute Ping rollup covers its actual interval in the six-hour view', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1, 12) });
  const start = Date.now() - 6 * 3_600_000;
  const records = Array.from({ length: 72 }, (_, i) => ({
    client: 'node', task_id: 1, time: new Date(start + i * 300_000).toISOString(), value: 20,
  }));
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === '/api/rpc2') {
      const request = JSON.parse(init.body);
      assert.equal(request.params.hours, 6);
      return Response.json({ jsonrpc: '2.0', id: 1, result: { series: [{
        metric_key: 'ping.latency_ms', entity_id: 'node', tags: { task_id: '1' },
        downsampled: true, interval_seconds: 300,
        points: records.map(({ time, value }) => ({ time, value })),
      }] } });
    }
    return Response.json({ status: 'success', data: { tasks: [{ id: 1, name: 'Ping', interval: 10 }], records } });
  });
  const { series: [ping] } = (await loadNodeHistory('node', 6, 'ping')).sample(90);
  assert.equal(ping.recordTimesOnly, false);
  assert.equal(ping.buckets.ends[0] - ping.buckets.starts[0], 300_000);
  assert.equal(ping.buckets.columns.filter(index => ping.values[index] === 20).length, 90);
});

test('legacy Ping without a reported interval plots recorded times without inventing a five-minute span', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1, 12) });
  const start = Date.now() - 6 * 3_600_000;
  const records = Array.from({ length: 72 }, (_, i) => ({
    task_id: 1, time: new Date(start + i * 300_000).toISOString(), value: 20,
  }));
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === '/api/rpc2') {
      return Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } });
    }
    return Response.json({ status: 'success', data: url === '/api/task/ping'
      ? [{ id: 1, name: 'Ping', interval: 10 }]
      : { records },
    });
  });
  const { series: [ping] } = (await loadNodeHistory('node', 6, 'ping')).sample(90);
  assert.equal(ping.name, 'Ping');
  assert.equal(ping.recordTimesOnly, true);
  assert.equal(ping.values.filter(value => value === 20).length, 72);
  assert.equal(ping.values[4], null);
  assert.equal(ping.buckets.starts[5], start + 1_200_000);
  assert.equal(ping.buckets.ends[5], ping.buckets.starts[5]);
});

test('live network projects shared endpoints and independently timed peaks at each plot width', () => {
  const frames = Array.from({ length: 50 }, (_, i) => {
    const up = i === 0 ? 10_000 : i === 11 ? 100 : i === 8 ? 12 : i === 49 ? 20 : 1;
    const down = i === 10 ? 55 : i === 49 ? 8 : 4;
    return { time: `frame ${i}`, up, down, byNode: new Map([['node', { up, down }]]) };
  });
  const windowFrames = liveNetworkWindowSize(320);
  const overview = sampleLiveNetworkWindow(frames, windowFrames, 35);
  const detail = sampleLiveNetworkWindow(frames, windowFrames, 18, 'node');
  for (const chart of [overview, detail]) {
    assert.equal(chart.startLabel, 'frame 8');
    assert.equal(chart.upTimes[0], 'frame 8');
    assert.equal(chart.endLabel, 'frame 49');
    assert.equal(chart.upTimes.at(-1), 'frame 49');
    assert.equal(chart.downTimes.at(-1), 'frame 49');
    assert.equal(chart.upSamples.at(-1), 20);
    assert.equal(chart.downSamples.at(-1), 8);
    assert.equal(chart.upTimes[chart.upSamples.indexOf(100)], 'frame 11');
    assert.equal(chart.downTimes[chart.downSamples.indexOf(55)], 'frame 10');
    assert.equal(chart.upMax, 120);
    assert.equal(chart.downMax, 70);
  }
  assert.equal(detail.upSamples.indexOf(100), detail.downSamples.indexOf(55));

  const resizedWindow = liveNetworkWindowSize(256);
  const resizedOverview = sampleLiveNetworkWindow(frames, resizedWindow, 27);
  const resizedDetail = sampleLiveNetworkWindow(frames, resizedWindow, 18, 'node');
  for (const chart of [resizedOverview, resizedDetail]) {
    assert.equal(chart.startLabel, 'frame 16');
    assert.equal(chart.endLabel, 'frame 49');
    assert.equal(chart.upMax, 25); // The narrowing window no longer includes the peak.
  }

  const newRates = { up: 75, down: 77 };
  frames.push({ time: 'frame 50', ...newRates, byNode: new Map([['node', newRates]]) });
  const slid = sampleLiveNetworkWindow(frames, windowFrames, 18, 'node');
  assert.equal(slid.startLabel, 'frame 9');
  assert.equal(slid.endLabel, 'frame 50');
  assert.equal(slid.upSamples.at(-1), 75);
  assert.equal(slid.downSamples.at(-1), 77);
  assert.equal(slid.upTimes.at(-1), 'frame 50');
  assert.equal(slid.downTimes.at(-1), 'frame 50');
});

test('partial live network history occupies the same share of the window at two plot widths', () => {
  const frames = Array.from({ length: 18 }, (_, i) => {
    const rates = { up: i === 6 ? 100 : 2, down: i === 7 ? 55 : 4 };
    return { time: `frame ${i}`, ...rates, byNode: new Map([['node', rates]]) };
  });
  const windowFrames = liveNetworkWindowSize(320);
  assert.equal(windowFrames, 42);
  const overview = sampleLiveNetworkWindow(frames, windowFrames, 35);
  const detail = sampleLiveNetworkWindow(frames, windowFrames, 18, 'node');
  for (const [chart, firstCol, upCol, downCol] of [[overview, 20, 25, 26], [detail, 10, 12, 13]]) {
    assert.equal(chart.upSamples.findIndex(value => value !== null), firstCol);
    assert.equal(chart.downSamples.findIndex(value => value !== null), firstCol);
    assert.equal(chart.upSamples[upCol], 100);
    assert.equal(chart.upTimes[upCol], 'frame 6');
    assert.equal(chart.downSamples[downCol], 55);
    assert.equal(chart.downTimes[downCol], 'frame 7');
    assert.equal(chart.upMax, 120);
    assert.equal(chart.downMax, 70);
    assert.equal(chart.upTimes.at(-1), 'frame 17');
    assert.equal(chart.downTimes.at(-1), 'frame 17');
  }
});

test('live network keeps original samples when uncompressed and leaves missing node buckets empty', () => {
  const frames = Array.from({ length: 4 }, (_, i) => {
    const rates = { up: 1 + i, down: 2 + i };
    const byNode = i < 3 ? new Map([['node', rates]]) : new Map();
    return { time: `frame ${i}`, ...rates, byNode };
  });
  const windowFrames = liveNetworkWindowSize(320);
  const overview = sampleLiveNetworkWindow(frames, windowFrames, 35);
  assert.deepEqual(overview.upTimes.slice(-5), ['', '', 'frame 1', 'frame 2', 'frame 3']);
  const uncompressed = sampleLiveNetworkWindow(frames, windowFrames, 45, 'node');
  assert.deepEqual(uncompressed.upTimes.slice(-5), ['', 'frame 0', 'frame 1', 'frame 2', '']);
  assert.deepEqual(uncompressed.downTimes.slice(-5), uncompressed.upTimes.slice(-5));
  assert.deepEqual(uncompressed.upSamples.slice(-5), [null, 1, 2, 3, null]);
  const detail = sampleLiveNetworkWindow(frames, windowFrames, 18, 'node');
  assert.deepEqual(detail.upSamples.slice(-3), [null, 2, 3]);
  const missing = sampleLiveNetworkWindow(frames, windowFrames, 18, 'other-node');
  assert.deepEqual(missing.upSamples, Array(18).fill(null));
  assert.deepEqual(missing.downTimes, Array(18).fill(''));
  assert.equal(detail.startLabel, 'frame 0');
  assert.equal(detail.endLabel, 'frame 3');

  const first = sampleLiveNetworkWindow(frames.slice(0, 1), windowFrames, 18, 'node');
  assert.equal(first.startLabel, '');
  assert.equal(first.endLabel, 'frame 0');
  assert.deepEqual(first.upSamples.slice(-2), [null, 1]);
  const empty = sampleLiveNetworkWindow([], windowFrames, 18);
  assert.equal(empty.endLabel, '');
  assert.equal(empty.upSamples.at(-1), null);
});

test('live network shows the real timestamp when an edge bucket peak precedes its axis endpoint', () => {
  const frames = Array.from({ length: 8 }, (_, i) => ({
    time: `frame ${i}`, up: i === 6 ? 80 : 0, down: i === 1 ? 100 : 0,
  }));
  const chart = sampleLiveNetworkWindow(frames, 8, 3);
  assert.deepEqual(chart.upSamples, [0, 0, 80]);
  assert.deepEqual(chart.downSamples, [100, 0, 0]);
  assert.equal(chart.downTimes[0], 'frame 1');
  assert.equal(chart.upTimes[2], 'frame 6');
  assert.equal(chart.upMax, 100);
  assert.equal(chart.downMax, 120);
  assert.equal(chart.startLabel, 'frame 0');
  assert.equal(chart.endLabel, 'frame 7');
});
