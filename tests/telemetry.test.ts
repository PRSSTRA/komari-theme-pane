import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { PropertySymbol, type Document as HappyDocument, type Window as HappyWindow } from 'happy-dom';
import { WebSocketServer, type WebSocket as Peer } from 'ws';
import { afterEach, onTestFinished, test, vi } from 'vitest';
import { watchTelemetry, type TelemetryWatcher } from '../src/core/komari';
import { normalizeRefreshInterval } from '../src/core/preference-values';
import { loadNodeHistory } from '../src/core/history';
import { liveNetworkWindowSize, sampleLiveNetworkWindow } from '../src/core/live-network';
import type {
  ConnectionStatus,
  RawLoadRecord,
  RawMetricPoint,
  RawMetricSeries,
  RawPingRecord,
  TelemetrySnapshot,
} from '../src/core/types';
import type { PingSeriesSample } from '../src/core/history';

type MockRequestInit = RequestInit & { body: string; signal: AbortSignal };

function mockFetch(handler: (url: string, init: MockRequestInit) => Response | Promise<Response>): void {
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return Promise.resolve(handler(url, (init ?? {}) as MockRequestInit));
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('a blank interval inherits the default; an explicit zero pauses', () => {
  assert.equal(normalizeRefreshInterval(' \t '), 2);
  assert.equal(normalizeRefreshInterval([], null), null);
  assert.equal(normalizeRefreshInterval('0'), 0);
  assert.equal(normalizeRefreshInterval(' 15 '), 15);
});

test('hiding the page during a stalled WebSocket handshake still allows recovery', () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const page = Object.assign(new EventTarget(), { hidden: false });
  const sockets: Socket[] = [];
  class Socket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    readyState = Socket.CONNECTING;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;

    constructor() { sockets.push(this); }
    close() { this.readyState = Socket.CLOSED; }
    send() {
      this.onmessage?.({ data: JSON.stringify({
        status: 'success',
        data: { online: ['node'], data: {} },
      }) });
    }
  }
  vi.stubGlobal('document', page);
  vi.stubGlobal('location', new URL('https://pane.test'));
  vi.stubGlobal('WebSocket', Socket);
  const statuses: ConnectionStatus[] = [];
  const snapshots: TelemetrySnapshot[] = [];
  const telemetry = watchTelemetry(
    (snapshot) => snapshots.push(snapshot),
    (status) => statuses.push(status),
  );
  onTestFinished(() => telemetry.stop());

  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(10_000);
  assert.equal(statuses.at(-1), 'disconnected');

  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  const recovered = sockets.at(-1);
  assert.ok(recovered);
  recovered.readyState = Socket.OPEN;
  recovered.onopen?.();
  assert.equal(statuses.at(-1), 'live');
  assert.deepEqual(snapshots.map((snapshot) => snapshot.online), [['node']]);
});

test('resuming waits for valid frames across timeout, reconnect and a second pause', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  const clientWindow = (document as unknown as HappyDocument)[PropertySymbol.defaultView] as HappyWindow;
  const browser = clientWindow.happyDOM;
  const original = location.href;
  const requests = new EventEmitter();
  server.on('connection', (peer) => peer.on('message', (body) => {
    if (body.toString() === 'get') requests.emit('poll', peer);
  }));
  const nextPoll = async (): Promise<Peer> => (await once(requests, 'poll'))[0];
  const send = async (peer: Peer, payload: string) => {
    const client = clientWindow[PropertySymbol.openWebSockets].find((socket) => socket.readyState === WebSocket.OPEN);
    assert.ok(client);
    const received = once(client as unknown as EventTarget, 'message');
    peer.send(payload);
    const [message] = await received;
    assert.equal(message.data, payload);
  };
  const snapshots: TelemetrySnapshot[] = [];
  const statuses: ConnectionStatus[] = [];
  let watcher: TelemetryWatcher | undefined;
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    browser.setURL(`http://127.0.0.1:${address.port}/`);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const initial = nextPoll();
    watcher = watchTelemetry((frame) => snapshots.push(frame), (status) => statuses.push(status),
      { intervalMs: 0, pauseWhenHidden: false });
    const first = await initial;
    await send(first, JSON.stringify({ status: 'success', data: { online: [], data: {} } }));
    assert.equal(statuses.at(-1), 'paused');
    const pending = nextPoll();
    watcher.setIntervalMs(1_000);
    assert.equal(statuses.at(-1), 'connecting');
    vi.advanceTimersByTime(1_000);
    assert.equal(await pending, first);
    await send(first, JSON.stringify({ status: 'success', data: { online: [] } }));
    assert.equal(statuses.at(-1), 'connecting');
    assert.equal(snapshots.length, 1);

    const closed = once(first, 'close');
    vi.advanceTimersByTime(10_000);
    assert.equal(statuses.at(-1), 'stale');
    await send(first, JSON.stringify({ status: 'success', data: { online: ['late'], data: {} } }));
    await closed;
    const retry = nextPoll();
    vi.advanceTimersByTime(1_000);
    const second = await retry;
    assert.notEqual(second, first);
    assert.equal(statuses.at(-1), 'connecting');
    assert.equal(snapshots.length, 1);
    const cancelled = once(second, 'close');
    watcher.setIntervalMs(0);
    await send(second, JSON.stringify({ status: 'success', data: { online: ['cancelled'], data: {} } }));
    await cancelled;
    assert.equal(statuses.at(-1), 'paused');
    const resumed = nextPoll();
    watcher.setIntervalMs(2_000);
    const third = await resumed;
    assert.notEqual(third, second);
    assert.equal(statuses.at(-1), 'connecting');
    assert.equal(snapshots.length, 1);
    await send(third, JSON.stringify({ status: 'success', data: { online: ['node'], data: {} } }));
    assert.equal(statuses.at(-1), 'live');
    assert.deepEqual(snapshots.map((frame) => frame.online), [[], ['node']]);
  } finally {
    watcher?.stop();
    for (const peer of server.clients) peer.terminate();
    server.close();
    browser.setURL(original);
  }
});

type MetricPointFixture = Omit<RawMetricPoint, 'value'> & { value: number | null };

function loadSeries(
  metric_key: string,
  interval_seconds: number,
  points: MetricPointFixture[] | null,
  entity_id = 'node',
): RawMetricSeries {
  return { entity_id, metric_key, interval_seconds, downsampled: true, points: points as RawMetricPoint[] | null };
}

function metricResponse(series: RawMetricSeries[]): Response {
  return Response.json({ jsonrpc: '2.0', id: 1, result: { series } });
}

const loadRecordsUrl = '/api/records/load?uuid=node&hours=1&load_type=all';

function loadRecordsResponse(records: unknown[] | null): Response {
  return Response.json({ status: 'success', data: { records } });
}

function metricStoreRecord(time: number, fields: Partial<RawLoadRecord> = {}): RawLoadRecord {
  return {
    client: 'node',
    time: new Date(time).toISOString(),
    cpu: 60,
    ram: 40,
    ram_total: 0,
    traffic_up: 0,
    traffic_down: 0,
    ...fields,
  };
}

test('Load REST history skips null and malformed records without dropping valid samples', async () => {
  const end = Date.UTC(2026, 0, 1, 12);
  const start = end - 6 * 3_600_000;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(end);
  mockFetch(async () => loadRecordsResponse([
    null, 'bad', { client: 'node' },
    { client: 'node', time: new Date(start + 60_000).toISOString(), cpu: 25, ram: 50, ram_total: 100 },
  ]));
  const sample = (await loadNodeHistory('node', 6, 'load')).sample(60);
  assert.ok(sample.cpu.includes(25));
  assert.ok(sample.ram.includes(50));
});

test('Load RPC history skips null and malformed points without dropping valid samples', async () => {
  const end = Date.UTC(2026, 0, 1, 12);
  const start = end - 3_600_000;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(end);
  const points = (value: number): MetricPointFixture[] => [
    null, 'bad', { time: new Date(start + 60_000).toISOString(), value },
  ] as unknown as MetricPointFixture[];
  mockFetch(async (url) => url === loadRecordsUrl
    ? loadRecordsResponse([metricStoreRecord(start)])
    : metricResponse([
      loadSeries('cpu.usage', 60, points(30)),
      loadSeries('memory.used', 60, points(40)),
    ]));
  const sample = (await loadNodeHistory('node', 1, 'load')).sample(60, 100);
  assert.ok(sample.cpu.includes(30));
  assert.ok(sample.ram.includes(40));
});

test('Ping REST history skips null and malformed records without dropping valid samples', async () => {
  const end = Date.UTC(2026, 0, 1, 12);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(end);
  const valid = { client: 'node', task_id: 1, time: new Date(end - 60_000).toISOString(), value: 20 };
  mockFetch(async (url) => url === '/api/rpc2'
    ? metricResponse([])
    : Response.json({ status: 'success', data: {
      tasks: [{ id: 1, name: 'REST Ping', interval: 60 }],
      records: [null, 'bad', { task_id: 1 }, valid],
    } }));
  const history = await loadNodeHistory('node', 1, 'ping');
  assert.equal(history.series[0]?.latest?.value, 20);
  assert.ok(history.sample(60).series[0]?.values.includes(20));
});

test('Ping RPC history skips null and malformed points without dropping valid samples', async () => {
  const end = Date.UTC(2026, 0, 1, 12);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(end);
  const rest = { client: 'node', task_id: 1, time: new Date(end - 120_000).toISOString(), value: 10 };
  mockFetch(async (url) => {
    if (url !== '/api/rpc2') return Response.json({ status: 'success', data: {
      tasks: [{ id: 1, name: 'RPC Ping', interval: 60 }], records: [rest],
    } });
    return Response.json({ jsonrpc: '2.0', id: 1, result: { series: [{
      entity_id: 'node', metric_key: 'ping.latency_ms', tags: { task_id: '1' },
      downsampled: true, interval_seconds: 60,
      points: [null, 'bad', { task_id: 1 }, {
        time: new Date(end - 60_000).toISOString(), value: 35,
      }],
    }] } });
  });
  const history = await loadNodeHistory('node', 1, 'ping');
  assert.equal(history.series[0]?.latest?.value, 35);
  assert.ok(history.sample(60).series[0]?.values.includes(35));
});

const loadScenarios: Array<[string, number, (index: number) => boolean]> = [
  ['complete minute rollups', 60_000, () => true],
  ['one missing minute', 60_000, (index) => index !== 29],
  ['a missing minute shorter than the narrow column pitch', 60_000, (index) => index !== 28],
  ['two missing minutes between each record', 60_000, (index) => index % 3 === 0],
  ['continuous five-minute rollups with a partially visible first bucket', 300_000, () => true],
];

for (const [scenario, width, hasBucket] of loadScenarios) {
  test(`1h load history: ${scenario}`, async () => {
    const base = Date.UTC(2026, 0, 1, 11);
    const start = base + 90_000;
    const end = start + 3_600_000;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(end);
    mockFetch(async (url, init) => {
      if (url === loadRecordsUrl) return loadRecordsResponse([metricStoreRecord(base)]);
      assert.equal(url, '/api/rpc2');
      const { method, params } = JSON.parse(init.body);
      assert.equal(method, 'public:queryMetrics');
      assert.deepEqual(params.metric_keys, ['cpu.usage', 'memory.used']);
      assert.equal(params.entity_id, 'node');
      assert.equal(params.aggregation, 'avg');
      assert.equal(params.fill_empty, false);
      assert.equal(params.max_points, 60);
      assert.deepEqual([Date.parse(params.start), Date.parse(params.end)], [start, end]);
      const points = (value: (index: number) => number | null): MetricPointFixture[] => {
        const result: MetricPointFixture[] = [];
        // Komari floors the scan start to the backing tier, not the display window.
        for (let time = Math.floor(start / width) * width; time <= end; time += width) {
          const index = (time - base) / width;
          if (hasBucket(index)) result.push({ time: new Date(time).toISOString(), value: value(index) });
        }
        return result;
      };
      return metricResponse([
        loadSeries('cpu.usage', width / 1000, points((index) => index === 4 ? null : index === 6 ? 0 : 30 + index)),
        loadSeries('memory.used', width / 1000, points((index) => index === 5 ? null : index === 6 ? 0 : 40)),
      ]);
    });

    const history = await loadNodeHistory('node', 1, 'load');
    for (const cols of [36, 84, 180]) {
      const { cpu, ram, buckets } = history.sample(cols, 100);
      for (let column = 0; column < cols; column++) {
        const center = start + (column + 0.5) * 3_600_000 / cols;
        const i = Math.floor((center - base) / width);
        const index = buckets.columns![column]!;
        if (!hasBucket(i)) {
          assert.equal(index, -1, `${cols} columns: missing bucket ${i}`);
          continue;
        }
        assert.notEqual(index, -1, `${cols} columns: observed bucket ${i}`);
        assert.deepEqual([cpu[index], ram[index]], [
          i === 4 ? null : i === 6 ? 0 : 30 + i, i === 5 ? null : i === 6 ? 0 : 40,
        ]);
        assert.deepEqual([buckets.starts[index], buckets.ends[index]], [
          Math.max(start, base + i * width), Math.min(end, base + (i + 1) * width),
        ], `${cols} columns: hover range for bucket ${i}`);
      }
    }
  });
}

test('1h load history excludes buckets starting at the right edge and leaves unobserved columns unmapped', async () => {
  const end = Date.UTC(2026, 0, 1, 12);
  const start = end - 3_600_000;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(end);
  const points: MetricPointFixture[] = [
    [start - 60_000, 99], [start, 0], [start + 60_000, 40], [end, 99],
  ].map(([time, value]) => ({ time: new Date(time!).toISOString(), value: value! }));
  mockFetch(async (url) => url === loadRecordsUrl
    ? loadRecordsResponse([metricStoreRecord(start)])
    : metricResponse([
      loadSeries('cpu.usage', 60, null),
      loadSeries('memory.used', 60, points),
    ]));
  const history = await loadNodeHistory('node', 1, 'load');
  const { buckets, cpu, ram } = history.sample(60);
  const index = buckets.columns![0]!;
  assert.notEqual(index, -1);
  assert.deepEqual([cpu[index], ram[index]], [null, 0]);
  assert.deepEqual([buckets.starts[index], buckets.ends[index]], [start, start + 60_000]);
  assert.ok(buckets.columns!.slice(1).every((bucket) => bucket === -1));
  assert.ok(!ram.includes(99));
  assert.deepEqual(history.sample(60, 100).ram, [0, 40]);
});

const legacyScenarios: Array<[string, number, number, string?]> = [
  ['dense non-UTC legacy minute ticks with jitter', 1, 4_500],
  ['sparse non-UTC legacy minute ticks', 3, 0],
  ['non-UTC 1.2.5 ticks with traffic fields', 1, 4_500, '1.2.5'],
];

for (const [mode, stride, drift, version] of legacyScenarios) {
  test(`1h load history: ${mode}`, async () => {
    const start = Date.UTC(2026, 0, 1, 11);
    const end = start + 3_600_000;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(end);
    const records: RawLoadRecord[] = [];
    for (let i = 0; i < 60; i += stride) {
      const time = start + i * 60_000 + 23_000 + (i % 2 ? drift : -drift);
      records.push(version ? metricStoreRecord(time, { cpu: 20 + i, ram_total: 80 })
        : { time: new Date(time).toISOString(), cpu: 20 + i, ram: 40, ram_total: 80 });
    }
    mockFetch(async (url) => {
      if (version && url === '/api/version') return Response.json({ status: 'success', data: { version } });
      assert.equal(url, loadRecordsUrl);
      return loadRecordsResponse(records);
    });
    const history = await loadNodeHistory('node', 1, 'load');
    for (const cols of [36, 84, 180]) {
      const { cpu, ram, buckets } = history.sample(cols, 100);
      for (let c = 0; c < cols; c++) {
        const time = start + (c + 0.5) * 3_600_000 / cols;
        const observed = records.findIndex((record) => Date.parse(record.time) > time);
        const until = observed < 0 ? -1 : Date.parse(records[observed]!.time);
        const from = stride === 1 && observed > 0
          ? Date.parse(records[observed - 1]!.time) : until - 60_000;
        const index = buckets.columns![c]!;
        if (observed < 0 || time < from) {
          assert.equal(index, -1);
        } else {
          assert.deepEqual([cpu[index], ram[index]], [20 + observed * stride, 50]);
          assert.deepEqual([buckets.starts[index], buckets.ends[index]], [Math.max(start, from), until]);
        }
      }
    }
  });
}

test('1h load history uses dense 1.2.7 REST buckets and their historical RAM capacity', async () => {
  const gib = 2 ** 30;
  const start = Date.UTC(2026, 0, 1, 11);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(start + 3_600_000);
  const records: RawLoadRecord[] = [];
  for (let elapsed = 0; elapsed < 3_600_000; elapsed += 5000) {
    const minute = Math.floor(elapsed / 60_000);
    if (minute === 29) continue;
    // Same percentage on either side of a mid-minute capacity change.
    const total = elapsed < 30 * 60_000 + 30_000 ? 8 * gib : 4 * gib;
    records.push(metricStoreRecord(start + elapsed, { ram: 0.75 * total, ram_total: total }));
  }
  mockFetch(async (url) => {
    if (url === '/api/version') return Response.json({ status: 'success', data: { version: '1.2.7' } });
    assert.equal(url, loadRecordsUrl);
    return loadRecordsResponse(records);
  });
  const history = await loadNodeHistory('node', 1, 'load');
  for (const cols of [36, 84, 180]) {
    const { cpu, ram, buckets } = history.sample(cols, 4 * gib);
    for (let c = 0; c < cols; c++) {
      const minute = Math.floor((c + 0.5) * 60 / cols);
      const index = buckets.columns![c]!;
      if (minute === 29) {
        assert.equal(index, -1);
      } else {
        assert.deepEqual([cpu[index], ram[index]], [60, 75], `${cols} columns: minute ${minute}`);
      }
    }
  }
});

test('1h load history keeps the actual missing UTC minute when POST RPC is blocked', async () => {
  const start = Date.UTC(2026, 0, 1, 11);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(start + 3_600_000);
  const records = Array.from({ length: 60 }, (_, index) => index !== 29
    ? metricStoreRecord(start + index * 60_000, {
      cpu: index === 18 ? 0 : 60,
      ram: index === 18 ? 0 : 40,
    })
    : null).filter((record): record is RawLoadRecord => record !== null);
  mockFetch(async (url) => {
    if (url === '/api/rpc2') return new Response(null, { status: 403 });
    if (url === '/api/version') return Response.json({ status: 'success', data: { version: '1.6.2' } });
    assert.equal(url, loadRecordsUrl);
    return loadRecordsResponse(records);
  });
  const { cpu, ram, buckets } = (await loadNodeHistory('node', 1, 'load')).sample(180, 100);
  for (let column = 0; column < buckets.columns!.length; column++) {
    const i = Math.floor(column / 3);
    const index = buckets.columns![column]!;
    if (i === 29) {
      assert.equal(index, -1);
    } else {
      assert.deepEqual([cpu[index], ram[index]], i === 18 ? [0, 0] : [60, 40]);
      assert.equal(buckets.starts[index], start + i * 60_000);
    }
  }
});

test('1h load history only requests REST in the absence of metric-store records', async () => {
  mockFetch(async (url) => {
    assert.equal(url, loadRecordsUrl);
    return loadRecordsResponse(null);
  });
  const history = await loadNodeHistory('node', 1, 'load');
  assert.equal(history.empty, true);
  assert.ok(history.sample(36).buckets.columns!.every((index) => index === -1));
});

test('1h load history cancels an in-flight metrics request', async () => {
  const controller = new AbortController();
  let resolveStarted: (() => void) | undefined;
  const started = new Promise<void>((resolve) => { resolveStarted = resolve; });
  mockFetch((url, { signal }) => {
    if (url === loadRecordsUrl) return loadRecordsResponse([metricStoreRecord(Date.now() - 60_000)]);
    assert.equal(url, '/api/rpc2');
    resolveStarted?.();
    return new Promise<Response>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  const pending = loadNodeHistory('node', 1, 'load', controller.signal);
  await started;
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('1h load history preserves the original REST denial', async () => {
  mockFetch(async (url) => {
    assert.equal(url, loadRecordsUrl);
    return new Response(null, { status: 403 });
  });
  await assert.rejects(loadNodeHistory('node', 1, 'load'), /HTTP 403/);
});

test('longer load history still covers multi-minute rollups in 6h and 24h views', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2026, 0, 1, 12));
  mockFetch(async (url) => {
    const hours = Number(new URL(url, 'https://pane.test').searchParams.get('hours'));
    const start = Date.now() - hours * 3_600_000;
    const records: RawLoadRecord[] = [20, 30, 40].map((cpu, index) => ({
      cpu,
      ram: cpu,
      ram_total: 100,
      time: new Date(start + index * 300_000).toISOString(),
    }));
    return Response.json({ status: 'success', data: { records } });
  });
  for (const hours of [6, 24] as const) {
    const { cpu, ram, buckets } = (await loadNodeHistory('node', hours, 'load')).sample(30 * hours);
    assert.deepEqual(Array.from(buckets.columns!.slice(0, 4), (index) => [cpu[index], ram[index]]),
      [[20, 20], [20, 20], [30, 30], [30, 30]]);
  }
});

test('Ping history leaves missing minute buckets empty even at regular intervals', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2026, 0, 1, 12));
  const start = Date.now() - 3_600_000;
  const points = (task_id: number, offsets: number[]): RawPingRecord[] => offsets.map((seconds) => ({
    task_id,
    time: new Date(start + 1000 * seconds).toISOString(),
    value: 20,
    client: 'node',
  }));
  const sparse = points(1, [0, 180, 360, 540, 720]);
  const rollup = points(2, [0, 60, 120, 240]);
  mockFetch(async (url, init) => {
    if (url === '/api/rpc2') {
      const { method, params } = JSON.parse(init.body);
      assert.equal(method, 'public:queryMetrics');
      assert.equal(params.entity_id, 'node');
      assert.equal(params.metric_key, 'ping.latency_ms');
      const series = [
        { tags: { task_id: '1' }, downsampled: true, interval_seconds: 60, points: sparse },
        { tags: { task_id: '2' }, downsampled: true, interval_seconds: 60, points: rollup },
      ].map((item) => ({ metric_key: params.metric_key, entity_id: 'node', ...item }));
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
  assert.ok(sparseSamples);
  assert.ok(rollupSamples);
  const valueAt = ({ values, buckets }: PingSeriesSample, column: number): number | null =>
    values[buckets.columns![column]!] ?? null;
  assert.equal(valueAt(sparseSamples, 2), 20); // 50s: covered by the first minute
  assert.equal(valueAt(sparseSamples, 4), null); // 90s: the second bucket was missing
  assert.equal(valueAt(sparseSamples, 9), 20); // 190s: the next observed bucket
  assert.equal(valueAt(rollupSamples, 2), 20); // 50s: inside the real 1-minute bucket
  assert.equal(valueAt(rollupSamples, 9), null); // 190s: the 3-minute bucket was missing
  assert.equal(valueAt(rollupSamples, 12), 20); // 250s: the next observed bucket
});

test('a reported five-minute Ping rollup covers its actual interval in the six-hour view', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2026, 0, 1, 12));
  const start = Date.now() - 6 * 3_600_000;
  const records: RawPingRecord[] = Array.from({ length: 72 }, (_, index) => ({
    client: 'node',
    task_id: 1,
    time: new Date(start + index * 300_000).toISOString(),
    value: 20,
  }));
  mockFetch(async (url, init) => {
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
  assert.ok(ping);
  assert.equal(ping.recordTimesOnly, false);
  assert.equal(ping.buckets.ends[0]! - ping.buckets.starts[0]!, 300_000);
  assert.equal(ping.buckets.columns!.filter((index) => ping.values[index] === 20).length, 90);
});

test('legacy Ping without a reported interval plots recorded times without inventing a five-minute span', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2026, 0, 1, 12));
  const start = Date.now() - 6 * 3_600_000;
  const records: RawPingRecord[] = Array.from({ length: 72 }, (_, index) => ({
    task_id: 1,
    time: new Date(start + index * 300_000).toISOString(),
    value: 20,
  }));
  mockFetch(async (url) => {
    if (url === '/api/rpc2') {
      return Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } });
    }
    return Response.json({ status: 'success', data: url === '/api/task/ping'
      ? [{ id: 1, name: 'Ping', interval: 10 }]
      : { records },
    });
  });
  const { series: [ping] } = (await loadNodeHistory('node', 6, 'ping')).sample(90);
  assert.ok(ping);
  assert.equal(ping.name, 'Ping');
  assert.equal(ping.recordTimesOnly, true);
  assert.equal(ping.values.filter((value) => value === 20).length, 72);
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
  const projections = [
    [overview, 20, 25, 26],
    [detail, 10, 12, 13],
  ] as const;
  for (const [chart, firstCol, upCol, downCol] of projections) {
    assert.equal(chart.upSamples.findIndex((value) => value !== null), firstCol);
    assert.equal(chart.downSamples.findIndex((value) => value !== null), firstCol);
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
    const byNode = i < 3
      ? new Map([['node', rates]])
      : new Map<string, { up: number; down: number }>();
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
