import { batch, signal } from '@preact/signals';
import { loadPingNodeIds } from './komari';
import type { RawThemeSettings } from './types';

export const pingNodeIds = signal<ReadonlySet<string>>(new Set());
let session = new AbortController();
export const pingCapabilitySession = signal(session.signal);
let request: AbortController | undefined;

export function clearPingCapabilities(): void {
  request?.abort();
  request = undefined;
  session.abort();
  session = new AbortController();
  batch(() => {
    if (pingNodeIds.peek().size) pingNodeIds.value = new Set();
    pingCapabilitySession.value = session.signal;
  });
}

function addPingCapabilities(ids: Iterable<string>): void {
  const known = pingNodeIds.peek();
  let next: Set<string> | undefined;
  for (const id of ids) {
    if (!known.has(id)) (next ??= new Set(known)).add(id);
  }
  if (next) pingNodeIds.value = next;
}

export function rememberPingCapability(uuid: string, scope: AbortSignal): void {
  if (!scope.aborted) addPingCapabilities([uuid]);
}

export function refreshPingCapabilities(): void {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  void loadPingNodeIds(controller.signal).then((ids) => {
    if (!controller.signal.aborted) addPingCapabilities(ids);
  }, () => {
    // The task catalog is optional; a node's own history can still establish its capability.
  });
}

export function readPingTaskOrder(value: RawThemeSettings['featured_ping_tasks']): ReadonlyMap<number, number> {
  let parsed: unknown = value;
  if (typeof parsed === 'string') {
    try { parsed = JSON.parse(parsed) as unknown; } catch { return new Map(); }
  }
  const order = new Map<number, number>();
  if (Array.isArray(parsed)) for (const rawId of parsed) {
    const id = Number(rawId);
    if (Number.isSafeInteger(rawId) && id > 0 && !order.has(id)) order.set(id, order.size);
  }
  return order;
}
