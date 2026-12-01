import manifest from '../komari-theme.json' with { type: 'json' };
import countryLabelPoints from './country-label-points.js';

const MiB = 1024 ** 2;
const GiB = 1024 ** 3;
const TiB = 1024 ** 4;
const DAY_MS = 86_400_000;
const REQUEST_TIMEOUT_MS = 10_000;
export const DEFAULT_REFRESH_SECONDS = 2;
export const MIN_REFRESH_SECONDS = 1;
export const MAX_REFRESH_SECONDS = 60;
const POLL_INTERVAL_MS = DEFAULT_REFRESH_SECONDS * 1_000;
const MAX_RETRY_MS = 15_000;

export function normalizeRefreshInterval(value, fallback = DEFAULT_REFRESH_SECONDS) {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) return fallback;
  if (parsed === 0 || (parsed >= MIN_REFRESH_SECONDS && parsed <= MAX_REFRESH_SECONDS)) return parsed;
  return fallback;
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string' ? value : '';
const number = (value) => Number.isFinite(value) ? value : 0;
const timestamp = (value) => typeof value === 'string' && !value.startsWith('0001-') && Number.isFinite(Date.parse(value)) ? value : null;

function fetchKomari(path, init) {
  return fetch(path, {
    cache: 'no-store',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    ...init,
  });
}

function postJson(body) {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function readJson(response, path) {
  try {
    return await response.json();
  } catch (cause) {
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`, { cause });
    if (cause instanceof SyntaxError) throw new Error(`${path}: Invalid JSON response`, { cause });
    throw cause;
  }
}

function responseError(response, path, body) {
  return new Error(text(body?.message) || `${path}: ${response.ok ? 'Unexpected API response' : `HTTP ${response.status}`}`);
}

async function requestData(path, init) {
  const response = await fetchKomari(path, init);
  const body = await readJson(response, path);
  if (!response.ok || body?.status !== 'success') throw responseError(response, path, body);
  return body.data;
}

function readThemeSettings(publicSettings) {
  if (!isObject(publicSettings)) throw new Error('/api/public: Expected a settings object');
  return isObject(publicSettings.theme_settings) ? publicSettings.theme_settings : {};
}

export async function loadDashboard() {
  const [publicSettings, me] = await Promise.all([
    requestData('/api/public'),
    fetchKomari('/api/me').then(async (response) => {
      const body = await readJson(response, '/api/me');
      if (!response.ok || typeof body?.logged_in !== 'boolean') throw responseError(response, '/api/me', body);
      return body;
    }),
  ]);
  const settings = readThemeSettings(publicSettings);

  const loggedIn = me.logged_in;
  // Komari reports private_site:false to guests holding a valid temporary share cookie.
  const privateGuest = !loggedIn && publicSettings.private_site === true;
  const [nodes, pingTasks] = privateGuest
    ? [[], []]
    : await Promise.all([
        requestData('/api/nodes'),
        requestData('/api/task/ping').catch(() => []),
      ]);
  if (!Array.isArray(nodes)) throw new Error('/api/nodes: Expected a node array');
  return { nodes, pingTasks: Array.isArray(pingTasks) ? pingTasks : [], settings, loggedIn, publicSettings };
}

export async function login({ username, password, twoFactorCode }) {
  const path = '/api/login';
  const response = await fetchKomari(path, {
    ...postJson({ username, password, '2fa_code': twoFactorCode }),
    mode: 'same-origin',
    redirect: 'error',
  });
  const body = await readJson(response, path);
  if (response.ok && body?.status === 'success') return { status: 'success' };
  if (response.status === 401 && body?.message === '2FA code is required') return { status: '2fa_required' };
  if (response.status === 401 && body?.message === 'Invalid 2FA code') return { status: '2fa_invalid' };
  throw responseError(response, path, body);
}

export async function saveThemeSettings(changes) {
  // Komari replaces the whole configuration; keep fields not edited here.
  const publicSettings = await requestData('/api/public');
  const settings = readThemeSettings(publicSettings);
  if (publicSettings.theme !== manifest.short) throw new Error('Pane is no longer the active theme');
  const query = new URLSearchParams({ theme: manifest.short });
  await requestData(`/api/admin/theme/settings?${query}`, postJson({
    ...settings,
    ...changes,
    featured_nodes: JSON.stringify(changes.featured_nodes ?? readFeaturedNodes(settings.featured_nodes)),
  }));
}

export function readFeaturedNodes(value) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return []; }
  }
  return Array.isArray(value) ? value.filter((uuid) => typeof uuid === 'string') : [];
}

export function readPingNodeIds(pingTasks) {
  const ids = new Set();
  if (!Array.isArray(pingTasks)) return ids;
  for (const task of pingTasks) {
    if (!Array.isArray(task?.clients)) continue;
    for (const uuid of task.clients) {
      if (typeof uuid === 'string' && uuid) ids.add(uuid);
    }
  }
  return ids;
}

function countryCode(value) {
  const region = text(value).trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(region)) return region;
  if (/^[\u{1F1E6}-\u{1F1FF}]{2}$/u.test(region)) {
    return String.fromCharCode(region.codePointAt(0) - 0x1f1a5, region.codePointAt(2) - 0x1f1a5);
  }
  return '';
}

function quotaBytes(up, down, type) {
  switch (text(type).toLowerCase()) {
    case 'up': return up;
    case 'down': return down;
    case 'sum': return up + down;
    case 'min': return Math.min(up, down);
    default: return Math.max(up, down);
  }
}

// Keep Komari's last recorded counters for offline nodes. Presence is unknown
// before the first snapshot; freshness after that is tracked by watchTelemetry.
export function normalizeNodes(rawNodes, snapshot, { loggedIn = false } = {}) {
  const online = snapshot ? new Set(snapshot.online) : null;
  const now = Date.now();
  return rawNodes.map((node) => {
    const report = snapshot?.data[node.uuid];
    const region = countryCode(node.region);
    const point = countryLabelPoints[region];
    const flag = region ? String.fromCodePoint(region.charCodeAt(0) + 0x1f1a5, region.charCodeAt(1) + 0x1f1a5) : '';
    const up = number(report?.network?.totalUp);
    const down = number(report?.network?.totalDown);
    const trafficLimit = Math.max(0, number(node.traffic_limit));
    const expiredAt = loggedIn ? timestamp(node.expired_at) : null;
    const billingCycleDays = loggedIn ? Math.max(0, number(node.billing_cycle)) : 0;
    const currency = text(node.currency).trim();
    const price = loggedIn && node.price > 0 ? [currency, node.price].filter(Boolean).join(' ') : '';
    const swapUsedGB = number(report?.swap?.used) / GiB;
    const swapTotalGB = number(report?.swap?.total ?? node.swap_total) / GiB;

    return {
      uuid: node.uuid,
      name: text(node.name),
      region,
      flag,
      group: text(node.group),
      city: '',
      lng: point?.[0] ?? null,
      lat: point?.[1] ?? null,
      os: text(node.os),
      kernel: text(node.kernel_version),
      virt: text(node.virtualization),
      arch: text(node.arch || report?.cpu?.arch),
      cpu_name: text(node.cpu_name || report?.cpu?.name),
      cores: number(node.cpu_cores || report?.cpu?.cores),
      physicalCores: number(node.cpu_physical_cores),
      gpuName: text(node.gpu_name),
      public_remark: text(node.public_remark),
      online: online?.has(node.uuid) ?? null,
      hasTelemetry: Boolean(report),
      updatedAt: timestamp(report?.updated_at),
      weight: number(node.weight),
      tags: text(node.tags).split(';').map((tag) => tag.trim()).filter(Boolean),
      price,
      billingAmount: price,
      billingCycleDays,
      autoRenewal: loggedIn && node.auto_renewal === true,
      expiredDate: expiredAt?.slice(0, 10) ?? '',
      expireDays: expiredAt ? Math.ceil((Date.parse(expiredAt) - now) / DAY_MS) : null,
      uptimeSec: number(report?.uptime),
      cpu: number(report?.cpu?.usage),
      ramUsed: number(report?.ram?.used) / GiB,
      ramTotal: number(report?.ram?.total ?? node.mem_total) / GiB,
      diskUsed: number(report?.disk?.used) / GiB,
      diskTotal: number(report?.disk?.total ?? node.disk_total) / GiB,
      swapUsed: swapUsedGB,
      swapTotal: swapTotalGB,
      swapUsedGB,
      swapTotalGB,
      netIn: number(report?.network?.down) / MiB,
      netOut: number(report?.network?.up) / MiB,
      // Komari supplies effective counters (session totals or ledger totals).
      // Quota consumption uses the configured direction, not always their sum.
      trafficUsedTB: (trafficLimit > 0 ? quotaBytes(up, down, node.traffic_limit_type) : up + down) / TiB,
      trafficLimitTB: trafficLimit / TiB,
      totalUpGB: up / GiB,
      totalDownGB: down / GiB,
      load: number(report?.load?.load1),
      load5: number(report?.load?.load5),
      load15: number(report?.load?.load15),
      temp: number(report?.temp), // Komari's current WS reports omit system temperature.
      proc: number(report?.process),
      tcp: number(report?.connections?.tcp),
      udp: number(report?.connections?.udp),
    };
  });
}

// Snapshots are unwrapped {online, data} replies. Status is independent of
// node presence: a dropped connection never emits an empty/offline snapshot.
export function watchTelemetry(onSnapshot, onStatus, { intervalMs = POLL_INTERVAL_MS, pauseWhenHidden = true } = {}) {
  const url = new URL('/api/clients', location.origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';

  let socket;
  let timer;
  let stopped = false;
  let status;
  let retryMs = 1_000;
  let inFlight = false;
  let hasInitialSnapshot = false;
  let forceOneShot = false;
  let lastSnapshotAt = 0;
  let currentIntervalMs = normalizeIntervalMs(intervalMs);

  function normalizeIntervalMs(ms) {
    if (ms === 0) return 0;
    const numeric = Number(ms);
    if (!Number.isFinite(numeric) || numeric <= 0) return POLL_INTERVAL_MS;
    return Math.min(MAX_REFRESH_SECONDS * 1_000, Math.max(MIN_REFRESH_SECONDS * 1_000, Math.round(numeric)));
  }

  function isHidden() {
    return pauseWhenHidden && typeof document !== 'undefined' && document.hidden;
  }

  function publishStatus(next) {
    if (status === next) return;
    status = next;
    onStatus?.(next);
  }

  function closeSocket() {
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    socket.close();
    socket = undefined;
    inFlight = false;
  }

  function schedulePoll(delayMs) {
    clearTimeout(timer);
    if (stopped || currentIntervalMs === 0 || isHidden()) return;
    timer = setTimeout(request, delayMs);
  }

  function reconnect(next) {
    clearTimeout(timer);
    closeSocket();
    if (stopped) return;
    if (isHidden() && hasInitialSnapshot) {
      publishStatus(next);
      return;
    }
    if (currentIntervalMs === 0 && hasInitialSnapshot && !forceOneShot) {
      publishStatus('paused');
      return;
    }
    timer = setTimeout(connect, retryMs);
    retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    publishStatus(next);
  }

  function request() {
    if (stopped) return;
    if (socket?.readyState !== WebSocket.OPEN) {
      reconnect('disconnected');
      return;
    }
    // One outstanding request. A silent or malformed response cannot keep the feed live.
    inFlight = true;
    clearTimeout(timer);
    timer = setTimeout(() => reconnect('stale'), REQUEST_TIMEOUT_MS);
    socket.send('get');
  }

  function connect() {
    if (stopped) return;
    clearTimeout(timer);
    closeSocket();
    try {
      socket = new WebSocket(url);
    } catch {
      reconnect('disconnected');
      return;
    }
    timer = setTimeout(() => reconnect('disconnected'), REQUEST_TIMEOUT_MS);
    socket.onopen = () => {
      clearTimeout(timer);
      if (stopped) return;
      if (!hasInitialSnapshot || forceOneShot || (currentIntervalMs > 0 && !isHidden())) {
        request();
      } else if (currentIntervalMs === 0) {
        publishStatus('paused');
      } else {
        publishStatus('live');
      }
    };
    socket.onerror = socket.onclose = () => reconnect('disconnected');
    socket.onmessage = ({ data }) => {
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      const snapshot = message?.data;
      if (message?.status !== 'success' || !Array.isArray(snapshot?.online) || !isObject(snapshot.data)) return;
      clearTimeout(timer);
      inFlight = false;
      forceOneShot = false;
      hasInitialSnapshot = true;
      lastSnapshotAt = Date.now();
      retryMs = 1_000;
      if (currentIntervalMs === 0) {
        publishStatus('paused');
      } else {
        publishStatus('live');
        if (!isHidden()) schedulePoll(currentIntervalMs);
      }
      if (!stopped) onSnapshot(snapshot);
    };
    publishStatus('connecting');
  }

  function refreshNow() {
    if (stopped) return;
    forceOneShot = true;
    if (socket?.readyState === WebSocket.OPEN) {
      if (!inFlight) {
        clearTimeout(timer);
        request();
      }
      return;
    }
    if (!socket || socket.readyState === WebSocket.CLOSED || socket.readyState === WebSocket.CLOSING) {
      clearTimeout(timer);
      retryMs = 1_000;
      connect();
    }
  }

  function setIntervalMs(nextMs) {
    const normalized = normalizeIntervalMs(nextMs);
    if (normalized === currentIntervalMs) return;
    currentIntervalMs = normalized;
    if (stopped) return;
    if (currentIntervalMs === 0) {
      if (!inFlight && socket?.readyState === WebSocket.OPEN) clearTimeout(timer);
      if (hasInitialSnapshot && (status === 'live' || status === 'connecting')) {
        publishStatus('paused');
      }
      return;
    }
    if (isHidden()) return;
    if (socket?.readyState === WebSocket.OPEN) {
      publishStatus('live');
      if (!inFlight) {
        const elapsed = lastSnapshotAt ? Date.now() - lastSnapshotAt : currentIntervalMs;
        const delay = Math.max(0, currentIntervalMs - elapsed);
        if (delay === 0) request();
        else schedulePoll(delay);
      }
      return;
    }
    if (!socket || socket.readyState === WebSocket.CLOSED || socket.readyState === WebSocket.CLOSING) {
      clearTimeout(timer);
      retryMs = 1_000;
      connect();
    }
  }

  function handleVisibilityChange() {
    if (stopped || !pauseWhenHidden) return;
    if (document.hidden) {
      if (!inFlight) clearTimeout(timer);
      return;
    }
    if (currentIntervalMs > 0 || !hasInitialSnapshot) {
      refreshNow();
    }
  }

  if (pauseWhenHidden && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  connect();
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      if (pauseWhenHidden && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      closeSocket();
    },
    setIntervalMs,
    refreshNow,
  };
}
