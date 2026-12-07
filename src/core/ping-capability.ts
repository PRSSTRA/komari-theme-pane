import { signal } from '@preact/signals';
import { loadPingNodeIds } from './komari';
import type { RawThemeSettings } from './types';

export const pingNodeIds = signal<ReadonlySet<string>>(new Set());
let request: AbortController | undefined;

export function clearPingCapabilities(): void {
  request?.abort();
  request = undefined;
  if (pingNodeIds.peek().size) pingNodeIds.value = new Set();
}

export function refreshPingCapabilities(): void {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  void loadPingNodeIds(controller.signal).then((ids) => {
    if (!controller.signal.aborted) pingNodeIds.value = ids;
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
