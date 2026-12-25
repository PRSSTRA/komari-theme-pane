import type { NormalizedNode, TelemetryEventItem, TelemetryEventType } from './types';

export interface TelemetryEventState {
  readonly items: readonly TelemetryEventItem[];
  readonly nextId: number;
  readonly highCpuNodeIds: ReadonlySet<string>;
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

export function createTelemetryEventState(): TelemetryEventState {
  return { items: [], nextId: 1, highCpuNodeIds: new Set() };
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
    if (!node.online) {
      highCpuNodeIds.delete(node.uuid);
      if (!old || old.online) add(node, 'offline', 'danger');
      continue;
    }
    const wasHigh = highCpuNodeIds.has(node.uuid);
    if (node.cpu >= 88 && !wasHigh) {
      highCpuNodeIds.add(node.uuid);
      add(node, 'high_cpu', 'warn', { cpu: node.cpu, load: node.load });
    } else if (wasHigh && node.cpu < 78) {
      highCpuNodeIds.delete(node.uuid);
      add(node, 'recovered', 'success', { cpu: node.cpu });
    }
    const pct = node.trafficUsedTB / node.trafficLimitTB * 100;
    const oldAtQuota = Boolean(old && old.trafficLimitTB > 0
      && old.trafficUsedTB / old.trafficLimitTB >= 0.85);
    if (node.trafficLimitTB > 0 && pct >= 85 && !oldAtQuota) {
      add(node, 'quota', pct >= 98 ? 'danger' : 'warn', {
        pct,
        used: node.trafficUsedTB,
        limit: node.trafficLimitTB,
      });
    }
    if (options.loggedIn && node.expireDays !== null
      && node.expireDays <= 7 && node.expireDays !== old?.expireDays) {
      add(node, 'expiring', 'warn', { days: node.expireDays, price: node.price });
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
  return { items, nextId, highCpuNodeIds };
}
