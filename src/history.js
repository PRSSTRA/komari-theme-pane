const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const MIB = 1024 * 1024;
const LOAD_FIELDS = ['cpu', 'ram', 'up', 'down'];
const LOAD_METRICS = { 'cpu.usage': 'cpu', 'memory.used': 'ramUsed' };
const PING_METRIC = 'ping.latency_ms';

async function getData(path, signal) {
  const response = await fetch(path, { signal });
  if (!response.ok) throw new Error(`Komari history request failed (HTTP ${response.status})`);
  const body = await response.json();
  if (body?.status !== 'success' || body.data == null) {
    throw new Error(body?.message || 'Komari history request failed');
  }
  return body.data;
}

function getRecords(data) {
  // The legacy Go adapter can serialize an empty slice as null.
  if (data.records === null) return [];
  if (!Array.isArray(data.records)) throw new Error('Invalid Komari history records');
  return data.records;
}

function nonnegative(value) {
  return Number.isFinite(value) && value >= 0;
}

function recordTime(record, uuid) {
  if (typeof record?.time !== 'string' || (record.client && record.client !== uuid)) return NaN;
  return Date.parse(record.time);
}

function measureLoadCadence(points) {
  const intervals = [];
  for (let i = 1; i < points.length; i++) {
    const interval = points[i].time - points[i - 1].time;
    if (interval > 0) intervals.push(interval);
  }
  intervals.sort((a, b) => a - b);
  return intervals.length >= 2 ? intervals[Math.floor((intervals.length - 1) / 2)] : 0;
}

function bucketLayout(start, end, cols, points, cadence, bucketSpan = Math.round(cadence * 1.15)) {
  const step = (end - start) / cols;
  // A server rollup can start just before the requested window.
  const index = (time) => time < start - (cadence || step) || time >= end
    ? -1 : Math.max(0, Math.floor((time - start) / step));
  if (cadence <= step) {
    const edges = Array.from({ length: cols + 1 }, (_, i) => Math.round(start + i * step));
    return { count: cols, starts: edges.slice(0, -1), ends: edges.slice(1), columns: null, index };
  }
  return observationBuckets(start, end, cols, points, bucketSpan);
}

function observationBuckets(start, end, cols, points, span, trailing = false) {
  const step = (end - start) / cols;

  // RPC rollups mark the start. Old REST snapshots timestamp the preceding
  // minute at write time; adjacent ticks can drift slightly without a missed tick.
  const starts = [];
  const ends = [];
  const byTime = new Map();
  let previous = -Infinity;
  for (const { time } of points) {
    if (time === previous) continue;
    const from = trailing ? (time - previous <= span + 9_000 ? previous : time - span) : time;
    const to = trailing ? time : time + span;
    previous = time;
    if (from >= end || to <= start || (trailing && time > end)) continue;
    if (ends.length && ends[ends.length - 1] > from) ends[ends.length - 1] = from;
    byTime.set(time, starts.length);
    starts.push(Math.max(start, from));
    ends.push(Math.min(end, to));
  }
  const columns = new Int32Array(cols).fill(-1);
  for (let i = 0, bucket = 0; i < cols && bucket < starts.length; i++) {
    const time = start + (i + 0.5) * step;
    while (bucket < ends.length && time >= ends[bucket]) bucket++;
    if (bucket < starts.length && time >= starts[bucket]) columns[i] = bucket;
  }
  return { count: starts.length, starts, ends, columns, index: time => byTime.get(time) ?? -1 };
}

function minuteLoadBuckets(start, end, cols) {
  const firstMinute = Math.floor(start / MINUTE_MS);
  const count = Math.ceil(end / MINUTE_MS) - firstMinute;
  const edge = i => (firstMinute + i) * MINUTE_MS;
  const starts = Array.from({ length: count }, (_, i) => Math.max(start, edge(i)));
  const ends = Array.from({ length: count }, (_, i) => Math.min(end, edge(i + 1)));
  const step = (end - start) / cols;
  const columns = Int32Array.from({ length: cols }, (_, i) =>
    Math.floor((start + (i + 0.5) * step) / MINUTE_MS) - firstMinute);
  // Only the minute containing the actual sample gets a value; never fill a
  // minute from its neighbor. The first minute can overlap the left edge.
  const index = time => time < edge(0) || time >= end ? -1 : Math.floor(time / MINUTE_MS) - firstMinute;
  return { count, starts, ends, columns, index };
}

function timeline(hours, endTime, project) {
  const startTime = endTime - hours * HOUR_MS;
  const samples = new Map();

  return {
    startTime,
    endTime,
    sample(cols, ramCapacityBytes) {
      if (!Number.isInteger(cols) || cols < 1) throw new RangeError('Expected at least one history column');
      const cached = samples.get(cols);
      if (cached && cached.ramCapacityBytes === ramCapacityBytes) return cached.result;

      const result = project(startTime, endTime, cols, ramCapacityBytes);
      // Load and Network cards use different widths and redraw on pointer movement.
      if (!cached && samples.size === 2) samples.delete(samples.keys().next().value);
      samples.set(cols, { ramCapacityBytes, result });
      return result;
    },
  };
}

function loadRecordPoints(records, uuid) {
  const points = [];
  for (const record of records) {
    const time = recordTime(record, uuid);
    if (!Number.isFinite(time)) continue;
    points.push({
      time,
      cpu: nonnegative(record.cpu) ? record.cpu : null,
      ramUsed: nonnegative(record.ram) ? record.ram : null,
      ramTotal: record.ram_total,
      up: nonnegative(record.net_out) ? record.net_out / MIB : null,
      down: nonnegative(record.net_in) ? record.net_in / MIB : null,
    });
  }
  return points;
}

function loadHistory(points, hours, endTime, oneHourBuckets) {
  if (oneHourBuckets !== minuteLoadBuckets) points.sort((a, b) => a.time - b.time);
  const cadence = hours === 1 ? 0 : measureLoadCadence(points);
  return { empty: points.length === 0, ...timeline(hours, endTime, (start, end, cols, currentRamBytes) => {
    const { index: bucketIndex, count, ...buckets } = oneHourBuckets
      ? oneHourBuckets(start, end, cols)
      : bucketLayout(start, end, cols, points, cadence);
    const sums = LOAD_FIELDS.map(() => Array(count).fill(0));
    const counts = LOAD_FIELDS.map(() => new Uint32Array(count));
    let usesCurrentRamCapacity = false;
    const hasCurrentCapacity = Number.isFinite(currentRamBytes) && currentRamBytes > 0;
    const accumulate = (field, index, value) => {
      if (value === null) return;
      sums[field][index] += value;
      counts[field][index]++;
    };

    for (const point of points) {
      const index = bucketIndex(point.time);
      if (index < 0) continue;
      const hasHistoricalCapacity = Number.isFinite(point.ramTotal) && point.ramTotal > 0;
      const canUseCurrentCapacity = !hasHistoricalCapacity && hasCurrentCapacity
        && point.ramUsed !== null && point.ramUsed <= currentRamBytes;
      accumulate(0, index, point.cpu);
      if (hours === 1 && point.ramUsed === 0) {
        accumulate(1, index, 0); // A genuine zero does not depend on the capacity.
      } else if (point.ramUsed !== null && (hasHistoricalCapacity || canUseCurrentCapacity)) {
        const capacity = hasHistoricalCapacity ? point.ramTotal : currentRamBytes;
        accumulate(1, index, 100 * point.ramUsed / capacity);
        usesCurrentRamCapacity ||= canUseCurrentCapacity;
      }
      accumulate(2, index, point.up);
      accumulate(3, index, point.down);
    }

    const result = { buckets, usesCurrentRamCapacity };
    for (let field = 0; field < LOAD_FIELDS.length; field++) {
      const values = sums[field];
      for (let i = 0; i < count; i++) values[i] = counts[field][i] ? values[i] / counts[field][i] : null;
      result[LOAD_FIELDS[field]] = values;
    }
    if (oneHourBuckets) {
      for (let c = 0; c < cols; c++) {
        const index = buckets.columns[c];
        if (index >= 0 && result.cpu[index] === null && result.ram[index] === null) buckets.columns[c] = -1;
      }
    }
    return result;
  }) };
}

function validTaskId(id) {
  return Number.isSafeInteger(id) && id > 0;
}

function taskName(name) {
  return typeof name === 'string' && name.trim() ? name : '';
}

function historyDeadline(signal) {
  const timeout = AbortSignal.timeout(10_000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function usesLegacyLoadTicks(signal) {
  try {
    const { version } = await getData('/api/version', historyDeadline(signal));
    const release = typeof version === 'string' && /^v?1\.(\d+)\.(\d+)(?:[-+]|$)/.exec(version);
    // 1.2.5 already serialized the traffic fields but still used the ticker.
    // 1.2.6 switched the same response shape to metric-store bucket starts.
    return Boolean(release && (+release[1] < 2 || (+release[1] === 2 && +release[2] < 6)));
  } catch (error) {
    if (signal?.aborted) throw error;
    // Without a recognized version do not shift buckets backwards.
    return false;
  }
}

async function queryMetrics(params, signal) {
  try {
    const response = await fetch('/api/rpc2', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: historyDeadline(signal),
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'public:queryMetrics',
        params,
      }),
    });
    if (!response.ok) return [];
    const { result } = await response.json();
    return Array.isArray(result?.series) ? result.series : [];
  } catch (error) {
    if (signal?.aborted) throw error;
    // Older servers may not implement the public metric method.
    return [];
  }
}

function loadMetricPoints(series, uuid, start, end) {
  let span;
  const points = [];
  for (const metric of series) {
    if (metric?.entity_id !== uuid || !Object.hasOwn(LOAD_METRICS, metric.metric_key)) continue;
    if (metric.downsampled !== true || !Number.isFinite(metric.interval_seconds) || metric.interval_seconds <= 0
      || (metric.points !== null && !Array.isArray(metric.points))) return null;
    const interval = metric.interval_seconds * 1000;
    // Both metrics use the same window and point budget, so Komari selects one interval.
    if (span !== undefined && span !== interval) return null;
    span = interval;
    const field = LOAD_METRICS[metric.metric_key];
    for (const point of metric.points ?? []) {
      const time = recordTime(point, uuid);
      if (!Number.isFinite(time) || time >= end || time + span <= start || !nonnegative(point.value)) continue;
      points.push({ time, cpu: null, ramUsed: null, up: null, down: null, [field]: point.value });
    }
  }
  return span === undefined ? null : { points, span };
}

async function queryLoadRollups(uuid, end, signal) {
  const start = end - HOUR_MS;
  // Komari floors the read start to the backing tier, including an overlapping
  // first bucket without widening the query (which could change its tier).
  const series = await queryMetrics({
    entity_id: uuid, metric_keys: Object.keys(LOAD_METRICS),
    start: new Date(start).toISOString(), end: new Date(end).toISOString(),
    aggregation: 'avg', max_points: HOUR_MS / MINUTE_MS, fill_empty: false,
  }, signal);
  return loadMetricPoints(series, uuid, start, end);
}

function pingObservation(time, value) {
  return { time, value: value < 0 ? null : value, loss: value < 0 ? 100 : 0 };
}

function pingMetricProjection(series, uuid, tasks) {
  const metrics = new Map();
  for (const metric of series) {
    const id = Number(metric?.tags?.task_id);
    if (metric?.entity_id !== uuid || metric.metric_key !== PING_METRIC || !tasks.has(id)
      || !Array.isArray(metric.points)) continue;
    const raw = metric.downsampled === false;
    const span = metric.interval_seconds * 1000;
    if (!raw && (metric.downsampled !== true || !Number.isFinite(span) || span <= 0)) continue;
    const points = [];
    for (const point of metric.points) {
      const time = recordTime(point, uuid);
      if (Number.isFinite(time) && Number.isFinite(point.value)) points.push(pingObservation(time, point.value));
    }
    if (points.length) metrics.set(id, { points, span: raw ? 0 : span });
  }
  return metrics;
}

function pingBuckets(start, end, cols, points, span) {
  if (span !== null) return bucketLayout(start, end, cols, points, span, span);
  // A legacy record supplies a timestamp, not the duration of the bucket.
  const step = (end - start) / cols;
  return {
    count: cols, starts: Array(cols), ends: Array(cols), columns: null,
    index: time => time < start || time >= end ? -1 : Math.floor((time - start) / step),
  };
}

async function pingHistory(data, uuid, hours, endTime, signal, featuredOrder) {
  const tasks = new Map();
  for (const task of data.tasks ?? []) {
    if (validTaskId(task?.id)) tasks.set(task.id, { api: task, points: [] });
  }
  for (const record of getRecords(data)) {
    const time = recordTime(record, uuid);
    if (!Number.isFinite(time) || !validTaskId(record.task_id) || !Number.isFinite(record.value)) continue;
    const id = record.task_id;
    if (!tasks.has(id)) tasks.set(id, { api: { id }, points: [] });
    tasks.get(id).points.push(pingObservation(time, record.value));
  }

  const groups = [...tasks.values()];
  if (featuredOrder?.size) {
    // Order both the legend and the plotted samples once, preserving the API order for other tasks.
    groups.sort((a, b) => (featuredOrder.get(a.api.id) ?? featuredOrder.size)
      - (featuredOrder.get(b.api.id) ?? featuredOrder.size));
  }
  const [metrics, catalog] = await Promise.all([
    groups.some(({ points }) => points.length) ? queryMetrics({
      entity_id: uuid, metric_key: PING_METRIC, hours, end: new Date(endTime).toISOString(),
      aggregation: 'last', max_points: 4000, fill_empty: false,
    }, signal) : [],
    groups.some(({ api }) => !taskName(api.name) || !(api.interval > 0))
      ? getData('/api/task/ping', signal).catch(error => {
        if (signal?.aborted) throw error;
        // Missing task metadata must not discard otherwise valid history.
        return [];
      })
      : [],
  ]);
  const publicTasks = new Map(Array.isArray(catalog) ? catalog.map(task => [task.id, task]) : []);
  const projections = pingMetricProjection(metrics, uuid, tasks);
  const plot = groups.map(({ api, points }) => {
    const metric = projections.get(api.id);
    const observations = metric?.points ?? points;
    observations.sort((a, b) => a.time - b.time);
    const probeSeconds = Number(api.interval > 0 ? api.interval : publicTasks.get(api.id)?.interval);
    // A reported rollup span is independent of the task's configured period.
    // Only a confirmed raw series may use the probe cadence.
    const probeSpan = Number.isFinite(probeSeconds) && probeSeconds > 0 ? probeSeconds * 1000 : null;
    return { points: observations, span: metric ? metric.span || probeSpan : null };
  });

  const series = groups.map(({ api }, i) => {
    const { points, span } = plot[i];
    let latest = null;
    let maxLatency = null;
    let failures = 0;
    for (const point of points) {
      if (!latest || point.time > latest.time) latest = point;
      if (point.value === null) failures++;
      else if (maxLatency === null || point.value > maxLatency) maxLatency = point.value;
    }
    const serverLoss = api.total > 0 && nonnegative(api.loss) && api.loss <= 100 ? api.loss : null;
    return {
      id: api.id,
      name: taskName(api.name) || taskName(publicTasks.get(api.id)?.name) || `#${api.id}`,
      latest,
      recordTimesOnly: span === null && points.length > 0,
      avgLoss: serverLoss ?? (points.length ? 100 * failures / points.length : null),
      maxLatency,
    };
  });

  return {
    ...timeline(hours, endTime, (start, end, cols) => ({
      series: plot.map(({ points, span }, i) => {
        const { index: bucketIndex, count, ...buckets } = pingBuckets(start, end, cols, points, span);
        const values = Array(count).fill(0);
        const losses = Array(count).fill(0);
        const successes = new Uint32Array(count);
        for (const point of points) {
          const index = bucketIndex(point.time);
          if (index < 0) continue;
          if (span === null) {
            buckets.starts[index] ??= point.time;
            buckets.ends[index] = point.time;
          }
          if (point.value === null) losses[index]++;
          else {
            values[index] += point.value;
            successes[index]++;
          }
        }
        for (let c = 0; c < count; c++) {
          const total = successes[c] + losses[c];
          values[c] = successes[c] ? values[c] / successes[c] : null;
          losses[c] = total ? 100 * losses[c] / total : null;
        }
        return { ...series[i], buckets, values, losses };
      }),
    })),
    series,
  };
}

/** Fetch one tab. Aggregate each record once and retain the time bounds of its display bucket. */
export async function loadNodeHistory(uuid, hours, tab, signal, featuredOrder) {
  if (typeof uuid !== 'string' || !uuid) throw new TypeError('A node UUID is required');
  if (!Number.isInteger(hours) || hours <= 0) throw new RangeError('Expected a positive history hour count');
  if (tab !== 'load' && tab !== 'ping') throw new TypeError('Unknown history tab');

  const params = new URLSearchParams({ uuid, hours });
  if (tab === 'load') params.set('load_type', 'all');
  const data = await getData(`/api/records/${tab}?${params}`, signal);
  const endTime = Date.now();
  if (tab === 'ping') return pingHistory(data, uuid, hours, endTime, signal, featuredOrder);

  const records = getRecords(data);
  const points = loadRecordPoints(records, uuid);
  if (hours !== 1) return loadHistory(points, hours, endTime);

  // The pre-traffic Record shape predates the metric store. For newer shapes,
  // use declared bucket widths when no historical RAM capacity would be lost.
  const hasTrafficFields = records.some(record => Number.isFinite(record?.traffic_up) && Number.isFinite(record?.traffic_down));
  const trailingBuckets = (start, end, cols) => observationBuckets(start, end, cols, points, MINUTE_MS, true);
  if (!hasTrafficFields) return loadHistory(points, hours, endTime, trailingBuckets);

  // Keep each historical used/total pair intact when aggregating dense buckets.
  if (!points.some(({ ramTotal }) => Number.isFinite(ramTotal) && ramTotal > 0)) {
    const rollups = await queryLoadRollups(uuid, endTime, signal);
    signal?.throwIfAborted();
    if (rollups) {
      return loadHistory(rollups.points, hours, endTime,
        (start, end, cols) => observationBuckets(start, end, cols, rollups.points, rollups.span));
    }
  }
  const trailing = await usesLegacyLoadTicks(signal);
  signal?.throwIfAborted();
  if (trailing) return loadHistory(points, hours, endTime, trailingBuckets);
  return loadHistory(points, hours, endTime, minuteLoadBuckets);
}
