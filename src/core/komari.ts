import manifest from '../../komari-theme.json' with { type: 'json' };
import countryLabelPoints from '../data/country-label-points';
import { devPreviewBridge } from '../dev/preview-session';
import type { ConnectionStatus, LoginResultStatus, NormalizedNode, RawNode, RawPingTask,
  RawPublicSettings, RawTelemetryReport, RawThemeSettings, TelemetrySnapshot } from './types';
const MiB = 1024 ** 2, GiB = 1024 ** 3, TiB = 1024 ** 4, DAY_MS = 86_400_000;
const REQUEST_TIMEOUT_MS = 10_000, POLL_INTERVAL_MS = 2_000, MAX_RETRY_MS = 15_000;
export const DEFAULT_REFRESH_SECONDS = 2, MIN_REFRESH_SECONDS = 1, MAX_REFRESH_SECONDS = 60;
type JsonObject = Record<string, unknown>;
type Timer = ReturnType<typeof setTimeout>;
export function normalizeRefreshInterval(value: unknown): number;
export function normalizeRefreshInterval<T>(value: unknown, fallback: T): number | T;
export function normalizeRefreshInterval(value: unknown, fallback: unknown = DEFAULT_REFRESH_SECONDS): unknown {
  const parsed = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed)) return fallback;
  if (parsed === 0 || (parsed >= MIN_REFRESH_SECONDS && parsed <= MAX_REFRESH_SECONDS)) return parsed;
  return fallback;
}
const isObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const number = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? value : 0;
const timestamp = (value: unknown): string | null =>
  typeof value === 'string' && !value.startsWith('0001-') && Number.isFinite(Date.parse(value)) ? value : null;
async function fetchKomari<T>(path: string, init: RequestInit | undefined, consume: (response: Response) => Promise<T>): Promise<T> {
  const controller = new AbortController(), external = init?.signal;
  const abort = (): void => { controller.abort(external?.reason); };
  if (external?.aborted) abort(); else external?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), REQUEST_TIMEOUT_MS);
  let response: Response | undefined;
  let rejectCancelled: (reason?: unknown) => void = () => undefined; const cancelled = new Promise<never>((_, reject) => { rejectCancelled = reject; });
  const cancel = (): void => { try { void response?.body?.cancel(controller.signal.reason).catch(() => undefined); } catch {} rejectCancelled(controller.signal.reason); };
  controller.signal.addEventListener('abort', cancel, { once: true }); if (controller.signal.aborted) cancel();
  try {
    const request = fetch(path, { cache: 'no-store', credentials: 'same-origin', ...init, signal: controller.signal })
      .then((value) => { response = value; controller.signal.throwIfAborted(); return consume(value); });
    return await Promise.race([request, cancelled]);
  } finally { clearTimeout(timeout); external?.removeEventListener('abort', abort); controller.signal.removeEventListener('abort', cancel); }
}
const postJson = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
async function readJson(response: Response, path: string): Promise<unknown> {
  try {
    return await response.json() as unknown;
  } catch (cause) {
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`, { cause });
    if (cause instanceof SyntaxError) throw new Error(`${path}: Invalid JSON response`, { cause });
    throw cause;
  }
}
function responseError(response: Response, path: string, body: unknown): Error {
  const message = isObject(body) ? text(body.message) : '';
  return new Error(message || `${path}: ${response.ok ? 'Unexpected API response' : `HTTP ${response.status}`}`);
}
async function requestData<T>(path: string, init?: RequestInit): Promise<T> {
  return fetchKomari(path, init, async (response) => {
    const body = await readJson(response, path);
    if (!response.ok || !isObject(body) || body.status !== 'success') throw responseError(response, path, body);
    return body.data as T;
  });
}
function readThemeSettings(publicSettings: unknown): RawThemeSettings {
  if (!isObject(publicSettings)) throw new Error('/api/public: Expected a settings object');
  return isObject(publicSettings.theme_settings) ? publicSettings.theme_settings : {};
}
export async function loadDashboard(signal?: AbortSignal): Promise<{
  nodes: RawNode[];
  settings: RawThemeSettings;
  loggedIn: boolean;
  publicSettings: RawPublicSettings;
}> {
  const [publicSettings, me] = await Promise.all([
    requestData<RawPublicSettings>('/api/public', { signal }),
    fetchKomari('/api/me', { signal }, async (response) => {
      const body = await readJson(response, '/api/me');
      if (!response.ok || !isObject(body) || typeof body.logged_in !== 'boolean') {
        throw responseError(response, '/api/me', body);
      }
      return { logged_in: body.logged_in };
    }),
  ]);
  const settings = readThemeSettings(publicSettings);
  const loggedIn = me.logged_in;
  // A valid temporary share cookie makes Komari report private_site:false to a guest.
  const privateGuest = !loggedIn && publicSettings.private_site === true;
  signal?.throwIfAborted();
  const nodes = privateGuest ? [] : await requestData<RawNode[]>('/api/nodes', { signal });
  if (!Array.isArray(nodes)) throw new Error('/api/nodes: Expected a node array');
  return { nodes, settings, loggedIn, publicSettings };
}
export async function login(
  credentials: { username: string; password: string; twoFactorCode?: string },
): Promise<{ status: LoginResultStatus }> {
  if (import.meta.env.DEV && devPreviewBridge.peek()) return { status: 'success' };
  try {
    return await fetchKomari('/api/login', {
      ...postJson({
        username: credentials.username,
        password: credentials.password,
        '2fa_code': credentials.twoFactorCode,
      }),
      mode: 'same-origin',
      redirect: 'manual',
    }, async (response) => {
      if (response.status === 429) return { status: 'rate_limited' };
      if (response.status === 408) return { status: 'timeout' };
      if (response.status >= 500) return { status: 'server_error' };
      if (response.type === 'opaqueredirect') return { status: 'protocol_error' };
      let body: unknown;
      try {
        body = await response.json() as unknown;
      } catch (error) {
        if (error instanceof Error && error.name === 'TimeoutError') return { status: 'timeout' };
        return { status: error instanceof SyntaxError ? 'protocol_error' : 'network_error' };
      }
      if (response.status === 200 && isObject(body) && body.status === 'success') return { status: 'success' };
      // Komari 1.6.2 exposes exact messages rather than error codes for these refusals.
      if (response.status === 401 && isObject(body) && body.status === 'error') {
        switch (body.message) {
          case 'Invalid credentials': return { status: 'invalid_credentials' };
          case '2FA code is required': return { status: '2fa_required' };
          case 'Invalid 2FA code': return { status: '2fa_invalid' };
        }
      }
      if (response.status === 403 && isObject(body) && body.status === 'error'
        && body.message === 'Password login is disabled') return { status: 'password_disabled' };
      return { status: 'protocol_error' };
    });
  } catch (error) {
    return { status: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network_error' };
  }
}
let themeWrite = Promise.resolve(false);
export function saveThemeSettings(changes: RawThemeSettings, isCurrent: () => boolean): Promise<boolean> {
  if (import.meta.env.DEV && devPreviewBridge.peek()) return Promise.resolve(isCurrent());
  const write = themeWrite.then(async () => {
    if (!isCurrent()) return false;
    const publicSettings = await requestData<RawPublicSettings>('/api/public');
    if (!isCurrent()) return false;
    if (publicSettings.theme !== manifest.short) throw new Error('Pane is no longer the active theme');
    const settings = readThemeSettings(publicSettings);
    const featured_nodes = JSON.stringify(changes.featured_nodes ?? readFeaturedNodes(settings.featured_nodes));
    await requestData(`/api/admin/theme/settings?${new URLSearchParams({ theme: manifest.short })}`, postJson({ ...settings, ...changes, featured_nodes }));
    return isCurrent();
  }).catch((error: unknown) => { if (isCurrent()) throw error; return false; });
  themeWrite = write.catch(() => false); return write;
}
export function readFeaturedNodes(value: unknown): string[] {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) as unknown; } catch { return []; }
  }
  return Array.isArray(value) ? value.filter((uuid): uuid is string => typeof uuid === 'string') : [];
}
export async function loadPingNodeIds(signal?: AbortSignal): Promise<Set<string>> {
  const pingTasks = await requestData<RawPingTask[] | null>('/api/task/ping', { signal });
  const ids = new Set<string>();
  if (!Array.isArray(pingTasks)) return ids;
  for (const task of pingTasks) {
    if (!Array.isArray(task?.clients)) continue;
    for (const uuid of task.clients) if (typeof uuid === 'string' && uuid) ids.add(uuid);
  }
  return ids;
}
function countryCode(value: unknown): string {
  const region = text(value).trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(region)) return region;
  if (/^[\u{1F1E6}-\u{1F1FF}]{2}$/u.test(region)) {
    return String.fromCharCode(region.codePointAt(0)! - 0x1f1a5, region.codePointAt(2)! - 0x1f1a5);
  }
  return '';
}
function quotaBytes(up: number, down: number, type: unknown): number {
  switch (text(type).toLowerCase()) {
    case 'up': return up;
    case 'down': return down;
    case 'sum': return up + down;
    case 'min': return Math.min(up, down);
    default: return Math.max(up, down);
  }
}
export function normalizeNodes(
  rawNodes: readonly RawNode[],
  snapshot?: TelemetrySnapshot | null,
  { loggedIn = false }: { loggedIn?: boolean } = {},
): NormalizedNode[] {
  const online = snapshot ? new Set(snapshot.online) : null;
  const now = Date.now();
  return rawNodes.map((node) => {
    const report: RawTelemetryReport | undefined = snapshot?.data[node.uuid];
    const region = countryCode(node.region);
    const point = countryLabelPoints[region];
    const flag = region
      ? String.fromCodePoint(region.charCodeAt(0) + 0x1f1a5, region.charCodeAt(1) + 0x1f1a5) : '';
    const up = number(report?.network?.totalUp);
    const down = number(report?.network?.totalDown);
    const trafficLimit = Math.max(0, number(node.traffic_limit));
    const expiredAt = loggedIn ? timestamp(node.expired_at) : null;
    const billingCycleDays = loggedIn ? Math.max(0, number(node.billing_cycle)) : 0;
    const currency = text(node.currency).trim();
    const numericPrice = number(node.price);
    const price = loggedIn && numericPrice > 0 ? [currency, numericPrice].filter(Boolean).join(' ') : '';
    const swapUsedGB = number(report?.swap?.used) / GiB;
    const swapTotalGB = number(report?.swap?.total ?? node.swap_total) / GiB;
    return {
      uuid: node.uuid, name: text(node.name), region, flag, group: text(node.group), city: '',
      lng: point?.[0] ?? null, lat: point?.[1] ?? null, os: text(node.os),
      kernel: text(node.kernel_version), virt: text(node.virtualization),
      arch: text(node.arch || report?.cpu?.arch), cpu_name: text(node.cpu_name || report?.cpu?.name),
      cores: number(node.cpu_cores || report?.cpu?.cores), physicalCores: number(node.cpu_physical_cores),
      gpuName: text(node.gpu_name), public_remark: text(node.public_remark),
      online: online?.has(node.uuid) ?? null, hasTelemetry: Boolean(report),
      updatedAt: timestamp(report?.updated_at), weight: number(node.weight),
      tags: text(node.tags).split(';').map((tag) => tag.trim()).filter(Boolean),
      price, billingAmount: price, billingCycleDays,
      autoRenewal: loggedIn && node.auto_renewal === true,
      expiredDate: expiredAt?.slice(0, 10) ?? '',
      expireDays: expiredAt ? Math.ceil((Date.parse(expiredAt) - now) / DAY_MS) : null,
      uptimeSec: number(report?.uptime), cpu: number(report?.cpu?.usage),
      ramUsed: number(report?.ram?.used) / GiB, ramTotal: number(report?.ram?.total ?? node.mem_total) / GiB,
      diskUsed: number(report?.disk?.used) / GiB, diskTotal: number(report?.disk?.total ?? node.disk_total) / GiB,
      swapUsed: swapUsedGB, swapTotal: swapTotalGB, swapUsedGB, swapTotalGB,
      netIn: number(report?.network?.down) / MiB, netOut: number(report?.network?.up) / MiB,
      trafficUsedTB: (trafficLimit > 0 ? quotaBytes(up, down, node.traffic_limit_type) : up + down) / TiB,
      trafficLimitTB: trafficLimit / TiB, totalUpGB: up / GiB, totalDownGB: down / GiB,
      load: number(report?.load?.load1), load5: number(report?.load?.load5),
      load15: number(report?.load?.load15), temp: number(report?.temp),
      proc: number(report?.process), tcp: number(report?.connections?.tcp), udp: number(report?.connections?.udp),
    };
  });
}
export interface TelemetryWatcher {
  stop(): void;
  setIntervalMs(nextMs: number): void;
  refreshNow(): void;
}
export function watchTelemetry(
  onSnapshot: (snapshot: TelemetrySnapshot) => void,
  onStatus?: (status: ConnectionStatus) => void,
  { intervalMs = POLL_INTERVAL_MS, pauseWhenHidden = true }: {
    intervalMs?: number;
    pauseWhenHidden?: boolean;
  } = {},
): TelemetryWatcher {
  const url = new URL('/api/clients', location.origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  let socket: WebSocket | undefined;
  let nextRequestTimer: Timer | undefined;
  let deadlineTimer: Timer | undefined;
  let stopped = false;
  let status: ConnectionStatus | undefined;
  let retryMs = 1_000;
  let inFlight = false;
  let hasInitialSnapshot = false;
  let forceOneShot = false;
  let lastSnapshotAt = 0;
  let currentIntervalMs = normalizeIntervalMs(intervalMs);
  function normalizeIntervalMs(ms: unknown): number {
    if (ms === 0) return 0;
    const numeric = Number(ms);
    if (!Number.isFinite(numeric) || numeric <= 0) return POLL_INTERVAL_MS;
    return Math.min(MAX_REFRESH_SECONDS * 1_000, Math.max(MIN_REFRESH_SECONDS * 1_000, Math.round(numeric)));
  }
  const isHidden = (): boolean => pauseWhenHidden && typeof document !== 'undefined' && document.hidden;
  function publishStatus(next: ConnectionStatus): void {
    if (status === next) return;
    status = next;
    onStatus?.(next);
  }
  function closeSocket(): void {
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    socket.close();
    socket = undefined;
    inFlight = false;
  }
  function schedulePoll(delayMs: number): void {
    clearTimeout(nextRequestTimer);
    if (stopped || currentIntervalMs === 0 || isHidden()) return;
    nextRequestTimer = setTimeout(request, delayMs);
  }
  function reconnect(next: ConnectionStatus): void {
    clearTimeout(nextRequestTimer);
    clearTimeout(deadlineTimer);
    closeSocket();
    if (stopped) return;
    if (currentIntervalMs === 0 && hasInitialSnapshot && !forceOneShot) {
      publishStatus('paused');
      return;
    }
    if (isHidden() && hasInitialSnapshot) {
      publishStatus(next);
      return;
    }
    nextRequestTimer = setTimeout(connect, retryMs);
    retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    publishStatus(next);
  }
  function request(): void {
    if (stopped) return;
    if (socket?.readyState !== WebSocket.OPEN) {
      reconnect('disconnected');
      return;
    }
    inFlight = true;
    clearTimeout(nextRequestTimer);
    deadlineTimer = setTimeout(() => reconnect('stale'), REQUEST_TIMEOUT_MS);
    socket.send('get');
  }
  function connect(): void {
    if (stopped) return;
    clearTimeout(nextRequestTimer);
    clearTimeout(deadlineTimer);
    closeSocket();
    try { socket = new WebSocket(url); } catch { reconnect('disconnected'); return; }
    deadlineTimer = setTimeout(() => reconnect('disconnected'), REQUEST_TIMEOUT_MS);
    socket.onopen = () => {
      clearTimeout(deadlineTimer);
      if (stopped) return;
      if (!hasInitialSnapshot || forceOneShot || (currentIntervalMs > 0 && !isHidden())) request();
      else if (currentIntervalMs === 0) publishStatus('paused');
    };
    socket.onerror = socket.onclose = () => reconnect('disconnected');
    socket.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (typeof data !== 'string') return;
      let message: unknown;
      try { message = JSON.parse(data) as unknown; } catch { return; }
      if (!isObject(message) || message.status !== 'success' || !isObject(message.data)) return;
      const value = message.data;
      if (!Array.isArray(value.online) || !isObject(value.data)) return;
      const snapshot = value as unknown as TelemetrySnapshot;
      clearTimeout(deadlineTimer);
      inFlight = false;
      forceOneShot = false;
      hasInitialSnapshot = true;
      lastSnapshotAt = Date.now();
      retryMs = 1_000;
      publishStatus(currentIntervalMs === 0 ? 'paused' : 'live');
      schedulePoll(currentIntervalMs);
      if (!stopped) onSnapshot(snapshot);
    };
    publishStatus('connecting');
  }
  function refreshNow(): void {
    if (stopped) return;
    forceOneShot = true;
    if (socket?.readyState === WebSocket.OPEN) {
      if (!inFlight) request();
      return;
    }
    if (!socket || socket.readyState === WebSocket.CLOSED || socket.readyState === WebSocket.CLOSING) {
      retryMs = 1_000;
      connect();
    }
  }
  function setIntervalMs(nextMs: number): void {
    const normalized = normalizeIntervalMs(nextMs);
    if (normalized === currentIntervalMs) return;
    currentIntervalMs = normalized;
    if (stopped) return;
    if (currentIntervalMs === 0) {
      if (hasInitialSnapshot && !forceOneShot) {
        clearTimeout(nextRequestTimer);
        publishStatus('paused');
      }
      return;
    }
    if (isHidden()) return;
    if (socket?.readyState === WebSocket.OPEN) {
      if (status === 'paused') publishStatus('live');
      if (!inFlight) {
        const elapsed = lastSnapshotAt ? Date.now() - lastSnapshotAt : currentIntervalMs;
        const delay = Math.max(0, currentIntervalMs - elapsed);
        if (delay === 0) request(); else schedulePoll(delay);
      }
      return;
    }
    if (!socket || socket.readyState === WebSocket.CLOSED || socket.readyState === WebSocket.CLOSING) {
      retryMs = 1_000;
      connect();
    }
  }
  function handleVisibilityChange(): void {
    if (stopped || !pauseWhenHidden) return;
    if (document.hidden) { clearTimeout(nextRequestTimer); return; }
    if (currentIntervalMs > 0 || !hasInitialSnapshot || forceOneShot) refreshNow();
  }
  if (pauseWhenHidden && typeof document !== 'undefined') document.addEventListener('visibilitychange', handleVisibilityChange);
  connect();
  return {
    stop() {
      stopped = true;
      clearTimeout(nextRequestTimer); clearTimeout(deadlineTimer);
      if (pauseWhenHidden && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      closeSocket();
    },
    setIntervalMs, refreshNow,
  };
}
