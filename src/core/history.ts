import type { DetailTab, HistoryHours, RawLoadRecord, RawMetricSeries, RawPingHistoryTask, RawPingRecord, RawPingTask } from './types';
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const MIB = 1024 * 1024;
const LOAD_METRICS: Readonly<Record<string, 'cpu' | 'ramUsed'>> = { 'cpu.usage': 'cpu', 'memory.used': 'ramUsed' };
const PING_METRIC = 'ping.latency_ms';
type Timed = { time: number };
type NullableNumbers = Array<number | null>;
export interface HistoryBuckets { starts: number[]; ends: number[]; columns: Int32Array | null }
interface BucketLayout extends HistoryBuckets { count: number; index(time: number): number }
interface Timeline<T> { startTime: number; endTime: number; sample(cols: number, ramCapacityBytes?: number): T }
interface LoadPoint extends Timed { cpu: number | null; ramUsed: number | null; ramTotal?: number; up: number | null; down: number | null }
export interface LoadHistorySample {
  buckets: HistoryBuckets; usesCurrentRamCapacity: boolean; cpu: NullableNumbers; ram: NullableNumbers; up: NullableNumbers; down: NullableNumbers;
}
export interface LoadHistory extends Timeline<LoadHistorySample> { empty: boolean }
interface PingObservation extends Timed { value: number | null; loss: number }
export interface PingSeriesSummary {
  id: number; name: string; latest: PingObservation | null; recordTimesOnly: boolean; avgLoss: number | null; maxLatency: number | null;
}
export interface PingSeriesSample extends PingSeriesSummary { buckets: HistoryBuckets; values: NullableNumbers; losses: NullableNumbers }
export interface PingHistory extends Timeline<{ series: PingSeriesSample[] }> { series: PingSeriesSummary[] }
type LegacyData<T> = { records: T[] | null };
type PingData = LegacyData<RawPingRecord> & { tasks?: RawPingHistoryTask[] | null };
type MetricProjection = { points: LoadPoint[]; span: number };
type PingProjection = { points: PingObservation[]; span: number };
type PingGroup = { api: RawPingHistoryTask; points: PingObservation[] };
type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
async function getData<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal });
  if (!response.ok) throw new Error(`Komari history request failed (HTTP ${response.status})`);
  const body = await response.json() as unknown;
  if (!isObject(body) || body.status !== 'success' || body.data == null) {
    throw new Error(isObject(body) && typeof body.message === 'string'
      ? body.message : 'Komari history request failed');
  }
  return body.data as T;
}
function getRecords<T>(data: LegacyData<T>): T[] {
  if (data.records === null) return [];
  if (!Array.isArray(data.records)) throw new Error('Invalid Komari history records');
  return data.records;
}
const nonnegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
function recordTime(record: { time?: unknown; client?: unknown }, uuid: string): number {
  if (typeof record.time !== 'string' || (record.client && record.client !== uuid)) return Number.NaN;
  return Date.parse(record.time);
}
function measureLoadCadence(points: readonly Timed[]): number {
  const intervals: number[] = [];
  for (let index = 1; index < points.length; index++) {
    const interval = points[index]!.time - points[index - 1]!.time;
    if (interval > 0) intervals.push(interval);
  }
  intervals.sort((left, right) => left - right);
  return intervals.length >= 2 ? intervals[Math.floor((intervals.length - 1) / 2)]! : 0;
}
function bucketLayout(start: number, end: number, cols: number, points: readonly Timed[],
  cadence: number, bucketSpan = Math.round(cadence * 1.15)): BucketLayout {
  const step = (end - start) / cols;
  const index = (time: number): number => time < start - (cadence || step) || time >= end
    ? -1 : Math.max(0, Math.floor((time - start) / step));
  if (cadence <= step) {
    const edges = Array.from({ length: cols + 1 }, (_, edge) => Math.round(start + edge * step));
    return { count: cols, starts: edges.slice(0, -1), ends: edges.slice(1), columns: null, index };
  }
  return observationBuckets(start, end, cols, points, bucketSpan);
}
function observationBuckets(start: number, end: number, cols: number, points: readonly Timed[],
  span: number, trailing = false): BucketLayout {
  const step = (end - start) / cols;
  const starts: number[] = [];
  const ends: number[] = [];
  const byTime = new Map<number, number>();
  let previous = -Infinity;
  for (const { time } of points) {
    if (time === previous) continue;
    const from = trailing ? (time - previous <= span + 9_000 ? previous : time - span) : time;
    const to = trailing ? time : time + span;
    previous = time;
    if (from >= end || to <= start || (trailing && time > end)) continue;
    const prior = ends.length - 1;
    if (prior >= 0 && ends[prior]! > from) ends[prior] = from;
    byTime.set(time, starts.length);
    starts.push(Math.max(start, from));
    ends.push(Math.min(end, to));
  }
  const columns = new Int32Array(cols).fill(-1);
  for (let column = 0, bucket = 0; column < cols && bucket < starts.length; column++) {
    const time = start + (column + 0.5) * step;
    while (bucket < ends.length && time >= ends[bucket]!) bucket++;
    if (bucket < starts.length && time >= starts[bucket]!) columns[column] = bucket;
  }
  return { count: starts.length, starts, ends, columns, index: (time) => byTime.get(time) ?? -1 };
}
function minuteLoadBuckets(start: number, end: number, cols: number): BucketLayout {
  const firstMinute = Math.floor(start / MINUTE_MS);
  const count = Math.ceil(end / MINUTE_MS) - firstMinute;
  const edge = (index: number): number => (firstMinute + index) * MINUTE_MS;
  const starts = Array.from({ length: count }, (_, index) => Math.max(start, edge(index)));
  const ends = Array.from({ length: count }, (_, index) => Math.min(end, edge(index + 1)));
  const step = (end - start) / cols;
  const columns = Int32Array.from({ length: cols }, (_, index) =>
    Math.floor((start + (index + 0.5) * step) / MINUTE_MS) - firstMinute);
  return { count, starts, ends, columns,
    index: (time) => time < edge(0) || time >= end ? -1 : Math.floor(time / MINUTE_MS) - firstMinute };
}
function timeline<T>(hours: HistoryHours, endTime: number,
  project: (start: number, end: number, cols: number, ramCapacityBytes?: number) => T): Timeline<T> {
  const startTime = endTime - hours * HOUR_MS;
  const samples = new Map<number, { ramCapacityBytes?: number; result: T }>();
  return { startTime, endTime,
    sample(cols, ramCapacityBytes) {
      if (!Number.isInteger(cols) || cols < 1) throw new RangeError('Expected at least one history column');
      const cached = samples.get(cols);
      if (cached && cached.ramCapacityBytes === ramCapacityBytes) return cached.result;
      const result = project(startTime, endTime, cols, ramCapacityBytes);
      if (!cached && samples.size === 2) {
        const oldest = samples.keys().next().value;
        if (oldest !== undefined) samples.delete(oldest);
      }
      samples.set(cols, { ramCapacityBytes, result });
      return result;
    },
  };
}
function loadRecordPoints(records: readonly RawLoadRecord[], uuid: string): LoadPoint[] {
  const points: LoadPoint[] = [];
  for (const record of records) {
    const time = recordTime(record, uuid);
    if (!Number.isFinite(time)) continue;
    points.push({
      time, cpu: nonnegative(record.cpu) ? record.cpu : null,
      ramUsed: nonnegative(record.ram) ? record.ram : null, ramTotal: record.ram_total,
      up: nonnegative(record.net_out) ? record.net_out / MIB : null,
      down: nonnegative(record.net_in) ? record.net_in / MIB : null,
    });
  }
  return points;
}
function loadHistory(points: LoadPoint[], hours: HistoryHours, endTime: number,
  oneHourBuckets?: (start: number, end: number, cols: number) => BucketLayout): LoadHistory {
  if (oneHourBuckets !== minuteLoadBuckets) points.sort((left, right) => left.time - right.time);
  const cadence = hours === 1 ? 0 : measureLoadCadence(points);
  return { empty: points.length === 0, ...timeline(hours, endTime, (start, end, cols, currentRamBytes) => {
    const layout = oneHourBuckets
      ? oneHourBuckets(start, end, cols) : bucketLayout(start, end, cols, points, cadence);
    const { index: bucketIndex, count, ...buckets } = layout;
    const sums = Array.from({ length: 4 }, () => Array<number>(count).fill(0));
    const counts = Array.from({ length: 4 }, () => new Uint32Array(count));
    let usesCurrentRamCapacity = false;
    const hasCurrentCapacity = nonnegative(currentRamBytes) && currentRamBytes > 0;
    const accumulate = (field: number, index: number, value: number | null): void => {
      if (value === null) return;
      sums[field]![index] = sums[field]![index]! + value;
      counts[field]![index] = counts[field]![index]! + 1;
    };
    for (const point of points) {
      const index = bucketIndex(point.time);
      if (index < 0) continue;
      const hasHistoricalCapacity = nonnegative(point.ramTotal) && point.ramTotal > 0;
      const canUseCurrentCapacity = !hasHistoricalCapacity && hasCurrentCapacity
        && point.ramUsed !== null && point.ramUsed <= currentRamBytes;
      accumulate(0, index, point.cpu);
      if (hours === 1 && point.ramUsed === 0) accumulate(1, index, 0);
      else if (point.ramUsed !== null && (hasHistoricalCapacity || canUseCurrentCapacity)) {
        const capacity = hasHistoricalCapacity ? point.ramTotal : currentRamBytes;
        accumulate(1, index, 100 * point.ramUsed / capacity!);
        usesCurrentRamCapacity ||= canUseCurrentCapacity;
      }
      accumulate(2, index, point.up);
      accumulate(3, index, point.down);
    }
    const values = sums.map((field, fieldIndex) => field.map((sum, index) =>
      counts[fieldIndex]![index] ? sum / counts[fieldIndex]![index]! : null));
    const [cpu, ram, up, down] = values as [NullableNumbers, NullableNumbers, NullableNumbers, NullableNumbers];
    if (oneHourBuckets && buckets.columns) {
      for (let column = 0; column < cols; column++) {
        const index = buckets.columns[column]!;
        if (index >= 0 && cpu[index] === null && ram[index] === null) buckets.columns[column] = -1;
      }
    }
    return { buckets, usesCurrentRamCapacity, cpu, ram, up, down };
  }) };
}
const validTaskId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
const taskName = (name: unknown): string => typeof name === 'string' && name.trim() ? name : '';
function historyDeadline(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(10_000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}
async function usesLegacyLoadTicks(signal?: AbortSignal): Promise<boolean> {
  try {
    const { version } = await getData<{ version: string }>('/api/version', historyDeadline(signal));
    const release = typeof version === 'string' && /^v?1\.(\d+)\.(\d+)(?:[-+]|$)/.exec(version);
    return Boolean(release && (+release[1]! < 2 || (+release[1]! === 2 && +release[2]! < 6)));
  } catch (error) {
    if (signal?.aborted) throw error;
    return false;
  }
}
async function queryMetrics(params: JsonObject, signal?: AbortSignal): Promise<RawMetricSeries[]> {
  try {
    const response = await fetch('/api/rpc2', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: historyDeadline(signal),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'public:queryMetrics', params }),
    });
    if (!response.ok) return [];
    const body = await response.json() as unknown;
    if (!isObject(body) || !isObject(body.result) || !Array.isArray(body.result.series)) return [];
    return body.result.series as RawMetricSeries[];
  } catch (error) {
    if (signal?.aborted) throw error;
    return [];
  }
}
function loadMetricPoints(series: readonly RawMetricSeries[], uuid: string,
  start: number, end: number): MetricProjection | null {
  let span: number | undefined;
  const points: LoadPoint[] = [];
  for (const metric of series) {
    const field = LOAD_METRICS[metric?.metric_key];
    if (metric?.entity_id !== uuid || field === undefined) continue;
    if (metric.downsampled !== true || !nonnegative(metric.interval_seconds) || metric.interval_seconds === 0
      || (metric.points !== null && !Array.isArray(metric.points))) return null;
    const interval = metric.interval_seconds * 1000;
    if (span !== undefined && span !== interval) return null;
    span = interval;
    for (const point of metric.points ?? []) {
      const time = recordTime(point, uuid);
      if (!Number.isFinite(time) || time >= end || time + span <= start || !nonnegative(point.value)) continue;
      const projected: LoadPoint = { time, cpu: null, ramUsed: null, up: null, down: null };
      projected[field] = point.value;
      points.push(projected);
    }
  }
  return span === undefined ? null : { points, span };
}
async function queryLoadRollups(uuid: string, end: number, signal?: AbortSignal): Promise<MetricProjection | null> {
  const start = end - HOUR_MS;
  const series = await queryMetrics({
    entity_id: uuid, metric_keys: Object.keys(LOAD_METRICS),
    start: new Date(start).toISOString(), end: new Date(end).toISOString(),
    aggregation: 'avg', max_points: HOUR_MS / MINUTE_MS, fill_empty: false,
  }, signal);
  return loadMetricPoints(series, uuid, start, end);
}
const pingObservation = (time: number, value: number): PingObservation =>
  ({ time, value: value < 0 ? null : value, loss: value < 0 ? 100 : 0 });
function pingMetricProjection(series: readonly RawMetricSeries[], uuid: string,
  tasks: ReadonlyMap<number, PingGroup>): Map<number, PingProjection> {
  const metrics = new Map<number, PingProjection>();
  for (const metric of series) {
    const id = Number(metric?.tags?.task_id);
    if (metric?.entity_id !== uuid || metric.metric_key !== PING_METRIC || !tasks.has(id)
      || !Array.isArray(metric.points)) continue;
    const raw = metric.downsampled === false;
    const span = numberOrNaN(metric.interval_seconds) * 1000;
    if (!raw && (metric.downsampled !== true || !Number.isFinite(span) || span <= 0)) continue;
    const points: PingObservation[] = [];
    for (const point of metric.points) {
      const time = recordTime(point, uuid);
      if (Number.isFinite(time) && Number.isFinite(point.value)) points.push(pingObservation(time, point.value));
    }
    if (points.length) metrics.set(id, { points, span: raw ? 0 : span });
  }
  return metrics;
}
const numberOrNaN = (value: unknown): number => typeof value === 'number' ? value : Number.NaN;
function pingBuckets(start: number, end: number, cols: number,
  points: readonly Timed[], span: number | null): BucketLayout {
  if (span !== null) return bucketLayout(start, end, cols, points, span, span);
  const step = (end - start) / cols;
  return {
    count: cols, starts: Array<number>(cols), ends: Array<number>(cols), columns: null,
    index: (time) => time < start || time >= end ? -1 : Math.floor((time - start) / step),
  };
}
async function pingHistory(data: PingData, uuid: string, hours: HistoryHours, endTime: number,
  signal?: AbortSignal, featuredOrder?: ReadonlyMap<number, number>): Promise<PingHistory> {
  const tasks = new Map<number, PingGroup>();
  for (const task of data.tasks ?? []) if (validTaskId(task?.id)) tasks.set(task.id, { api: task, points: [] });
  for (const record of getRecords(data)) {
    const time = recordTime(record, uuid);
    if (!Number.isFinite(time) || !validTaskId(record.task_id) || !Number.isFinite(record.value)) continue;
    if (!tasks.has(record.task_id)) tasks.set(record.task_id, { api: { id: record.task_id }, points: [] });
    tasks.get(record.task_id)!.points.push(pingObservation(time, record.value));
  }
  const groups = [...tasks.values()];
  if (featuredOrder?.size) groups.sort((left, right) =>
    (featuredOrder.get(left.api.id) ?? featuredOrder.size) - (featuredOrder.get(right.api.id) ?? featuredOrder.size));
  const [metrics, catalog] = await Promise.all([
    groups.some(({ points }) => points.length) ? queryMetrics({
      entity_id: uuid, metric_key: PING_METRIC, hours, end: new Date(endTime).toISOString(),
      aggregation: 'last', max_points: 4000, fill_empty: false,
    }, signal) : [],
    groups.some(({ api }) => !taskName(api.name) || !(numberOrNaN(api.interval) > 0))
      ? getData<RawPingTask[]>('/api/task/ping', signal).catch((error: unknown) => {
        if (signal?.aborted) throw error;
        return [];
      }) : [],
  ]);
  const publicTasks = new Map<number, RawPingTask>(Array.isArray(catalog)
    ? catalog.map((task) => [task.id, task]) : []);
  const projections = pingMetricProjection(metrics, uuid, tasks);
  const plot = groups.map(({ api, points }) => {
    const metric = projections.get(api.id);
    const observations = metric?.points ?? points;
    observations.sort((left, right) => left.time - right.time);
    const configuredInterval = numberOrNaN(numberOrNaN(api.interval) > 0
      ? api.interval : publicTasks.get(api.id)?.interval);
    const probeSpan = Number.isFinite(configuredInterval) && configuredInterval > 0
      ? configuredInterval * 1000 : null;
    return { points: observations, span: metric ? metric.span || probeSpan : null };
  });
  const series: PingSeriesSummary[] = groups.map(({ api }, index) => {
    const { points, span } = plot[index]!;
    let latest: PingObservation | null = null;
    let maxLatency: number | null = null;
    let failures = 0;
    for (const point of points) {
      if (!latest || point.time > latest.time) latest = point;
      if (point.value === null) failures++;
      else if (maxLatency === null || point.value > maxLatency) maxLatency = point.value;
    }
    const serverLoss = numberOrNaN(api.total) > 0 && nonnegative(api.loss) && api.loss <= 100 ? api.loss : null;
    return {
      id: api.id, name: taskName(api.name) || taskName(publicTasks.get(api.id)?.name) || `#${api.id}`,
      latest, recordTimesOnly: span === null && points.length > 0,
      avgLoss: serverLoss ?? (points.length ? 100 * failures / points.length : null), maxLatency,
    };
  });
  return { ...timeline(hours, endTime, (start, end, cols) => ({
    series: plot.map(({ points, span }, seriesIndex) => {
        const layout = pingBuckets(start, end, cols, points, span);
        const { index: bucketIndex, count, ...buckets } = layout;
        const values: NullableNumbers = Array(count).fill(0);
        const losses: NullableNumbers = Array(count).fill(0);
        const successes = new Uint32Array(count);
        for (const point of points) {
          const index = bucketIndex(point.time);
          if (index < 0) continue;
          if (span === null) {
            buckets.starts[index] ??= point.time;
            buckets.ends[index] = point.time;
          }
          if (point.value === null) losses[index] = (losses[index] ?? 0) + 1;
          else {
            values[index] = (values[index] ?? 0) + point.value;
            successes[index] = successes[index]! + 1;
          }
        }
        for (let bucket = 0; bucket < count; bucket++) {
          const failures = losses[bucket] ?? 0;
          const total = successes[bucket]! + failures;
          values[bucket] = successes[bucket] ? (values[bucket] ?? 0) / successes[bucket]! : null;
          losses[bucket] = total ? 100 * failures / total : null;
        }
        return { ...series[seriesIndex]!, buckets, values, losses };
      }),
    })), series };
}
export function loadNodeHistory(uuid: string, hours: HistoryHours, tab: 'load', signal?: AbortSignal,
  featuredOrder?: ReadonlyMap<number, number>): Promise<LoadHistory>;
export function loadNodeHistory(uuid: string, hours: HistoryHours, tab: 'ping', signal?: AbortSignal,
  featuredOrder?: ReadonlyMap<number, number>): Promise<PingHistory>;
export async function loadNodeHistory(uuid: string, hours: HistoryHours, tab: DetailTab,
  signal?: AbortSignal, featuredOrder?: ReadonlyMap<number, number>): Promise<LoadHistory | PingHistory> {
  if (!uuid) throw new TypeError('A node UUID is required');
  if (!Number.isInteger(hours) || hours <= 0) throw new RangeError('Expected a positive history hour count');
  if (tab !== 'load' && tab !== 'ping') throw new TypeError('Unknown history tab');
  const params = new URLSearchParams({ uuid, hours: String(hours) });
  if (tab === 'load') params.set('load_type', 'all');
  if (tab === 'ping') {
    const data = await getData<PingData>(`/api/records/${tab}?${params}`, signal);
    return pingHistory(data, uuid, hours, Date.now(), signal, featuredOrder);
  }
  const data = await getData<LegacyData<RawLoadRecord>>(`/api/records/${tab}?${params}`, signal);
  const endTime = Date.now();
  const records = getRecords(data);
  const points = loadRecordPoints(records, uuid);
  if (hours !== 1) return loadHistory(points, hours, endTime);
  const hasTrafficFields = records.some((record) =>
    Number.isFinite(record?.traffic_up) && Number.isFinite(record?.traffic_down));
  const trailingBuckets = (start: number, end: number, cols: number): BucketLayout =>
    observationBuckets(start, end, cols, points, MINUTE_MS, true);
  if (!hasTrafficFields) return loadHistory(points, hours, endTime, trailingBuckets);
  if (!points.some(({ ramTotal }) => nonnegative(ramTotal) && ramTotal > 0)) {
    const rollups = await queryLoadRollups(uuid, endTime, signal);
    signal?.throwIfAborted();
    if (rollups) return loadHistory(rollups.points, hours, endTime,
      (start, end, cols) => observationBuckets(start, end, cols, rollups.points, rollups.span));
  }
  const trailing = await usesLegacyLoadTicks(signal);
  signal?.throwIfAborted();
  return loadHistory(points, hours, endTime, trailing ? trailingBuckets : minuteLoadBuckets);
}
