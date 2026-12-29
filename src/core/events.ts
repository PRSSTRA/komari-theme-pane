import type { NormalizedNode, TelemetryEventItem, TelemetryEventType } from './types';
import { quotaUsedTB } from './quota';

export interface TelemetryEventState {
  readonly items: readonly TelemetryEventItem[];
  readonly nextId: number;
  readonly highCpuNodeIds: ReadonlySet<string>;
  readonly overQuotaNodeIds: ReadonlySet<string>;
}

export interface TelemetryEventOptions {
  loggedIn: boolean;
  at?: number;
  maxItems?: number;
  formatTime?: (at: number) => string;
}

const INITIAL_EVENT_ORDER: Partial<Record<TelemetryEventType, number>> = {
  offline: 0,
  high_cpu: 1,
  quota: 2,
  expiring: 3,
};

function quotaPercent(node: NormalizedNode): number | undefined {
  if (node.trafficLimitTB <= 0) return 0;
  const used = quotaUsedTB(node);
  return used === undefined ? undefined : used / node.trafficLimitTB * 100;
}

function isExpiring(node: NormalizedNode, loggedIn: boolean): boolean {
  return loggedIn && node.expireDays !== null && node.expireDays <= 7;
}

export function summarizeTelemetry(
  nodes: readonly NormalizedNode[], loggedIn: boolean, highCpuNodeIds: ReadonlySet<string>,
) {
  let online = 0, offline = 0, highLoad = 0, alerts = 0, danger = false;
  let incomplete = nodes.length === 0;
  for (const node of nodes) {
    if (node.online === null) { incomplete = true; continue; }
    if (!node.online) { offline++; alerts++; danger = true; continue; }
    online++;
    const cpuKnown = node.hasTelemetry && node.cpuKnown !== false;
    const pct = quotaPercent(node);
    if (!cpuKnown || pct === undefined) incomplete = true;
    if (cpuKnown && (node.cpu >= 88 || (node.cpu >= 78 && highCpuNodeIds.has(node.uuid)))) {
      highLoad++;
      alerts++;
    }
    if (pct !== undefined && pct >= 85) alerts++;
    if (pct !== undefined && pct >= 98) danger = true;
    if (isExpiring(node, loggedIn)) alerts++;
  }
  return { online, offline, highLoad, alerts, danger, incomplete };
}

export function createTelemetryEventState(): TelemetryEventState {
  return { items: [], nextId: 1, highCpuNodeIds: new Set(), overQuotaNodeIds: new Set() };
}

export function getVisibleAlertEvents(
  events: readonly TelemetryEventItem[],
  loggedIn: boolean,
  privateSite: boolean,
): TelemetryEventItem[] {
  if (privateSite) return [];
  return events.filter((item) => item.isAlert && (loggedIn || item.type !== 'expiring'));
}

export function formatEventTime(at: number): string {
  const date = new Date(at);
  const part = (value: number): string => String(value).padStart(2, '0');
  return `${part(date.getHours())}:${part(date.getMinutes())}:${part(date.getSeconds())}`;
}

export function diffTelemetryEvents(
  previous: readonly NormalizedNode[],
  current: readonly NormalizedNode[],
  state: TelemetryEventState,
  options: TelemetryEventOptions,
): TelemetryEventState {
  const oldById = new Map(previous.map((node) => [node.uuid, node]));
  const highCpuNodeIds = new Set(state.highCpuNodeIds);
  const overQuotaNodeIds = new Set(state.overQuotaNodeIds);
  const additions: TelemetryEventItem[] = [];
  const at = options.at ?? Date.now();
  const timeStr = (options.formatTime ?? formatEventTime)(at);
  let nextId = state.nextId;
  const add = (
    node: NormalizedNode,
    type: TelemetryEventType,
    severity: TelemetryEventItem['severity'],
    fields: Partial<TelemetryEventItem> = {},
  ): void => {
    additions.push({
      id: nextId++,
      nodeUuid: node.uuid,
      nodeName: node.name,
      type,
      severity,
      isAlert: severity !== 'success',
      timeStr,
      ...fields,
    });
  };

  for (const node of current) {
    const old = oldById.get(node.uuid);
    if (node.online === null) continue;
    const pct = quotaPercent(node);
    const crossedQuota = pct !== undefined && pct >= 85 && !overQuotaNodeIds.has(node.uuid);
    if (pct !== undefined) {
      if (pct >= 85) overQuotaNodeIds.add(node.uuid);
      else overQuotaNodeIds.delete(node.uuid);
    }
    if (!node.online) {
      highCpuNodeIds.delete(node.uuid);
      if (!old || old.online) add(node, 'offline', 'danger');
      continue;
    }
    const wasHigh = highCpuNodeIds.has(node.uuid);
    const cpuKnown = node.hasTelemetry && node.cpuKnown !== false;
    if (cpuKnown && node.cpu >= 88 && !wasHigh) {
      highCpuNodeIds.add(node.uuid);
      add(node, 'high_cpu', 'warn', { cpu: node.cpu, load: node.load });
    } else if (cpuKnown && wasHigh && node.cpu < 78) {
      highCpuNodeIds.delete(node.uuid);
      add(node, 'recovered', 'success', { cpu: node.cpu });
    }
    if (crossedQuota) {
      add(node, 'quota', pct >= 98 ? 'danger' : 'warn', {
        pct,
        used: node.trafficUsedTB,
        limit: node.trafficLimitTB,
      });
    }
    if (isExpiring(node, options.loggedIn) && node.expireDays !== old?.expireDays) {
      add(node, 'expiring', 'warn', { days: node.expireDays!, price: node.price });
    }
    if (old && !old.online) add(node, 'online', 'success');
    if (old?.online && node.uptimeSec > 0 && node.uptimeSec < old.uptimeSec) {
      add(node, 'reboot', 'warn');
    }
  }

  if (previous.length === 0) {
    additions.sort((left, right) =>
      (INITIAL_EVENT_ORDER[left.type] ?? Number.MAX_SAFE_INTEGER)
      - (INITIAL_EVENT_ORDER[right.type] ?? Number.MAX_SAFE_INTEGER));
  }
  const existing = options.loggedIn
    ? state.items
    : state.items.filter((item) => item.type !== 'expiring');
  const items = [...additions, ...existing]
    .filter((item) => options.loggedIn || item.type !== 'expiring')
    .slice(0, options.maxItems ?? 32);
  return { items, nextId, highCpuNodeIds, overQuotaNodeIds };
}
