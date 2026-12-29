import type { NormalizedNode, RawNode, RawTelemetryReport } from './types';

const TiB = 1024 ** 4;

function quotaBytes(up: number | undefined, down: number | undefined, mode: unknown): number | undefined {
  const type = typeof mode === 'string' ? mode.toLowerCase() : '';
  if (type === 'up') return up;
  if (type === 'down') return down;
  if (up === undefined || down === undefined) return undefined;
  if (type === 'sum') return up + down;
  if (type === 'min') return Math.min(up, down);
  return Math.max(up, down);
}

export function normalizeTraffic(node: RawNode, network: RawTelemetryReport['network']) {
  const up = Number.isFinite(network?.totalUp) ? network?.totalUp : undefined;
  const down = Number.isFinite(network?.totalDown) ? network?.totalDown : undefined;
  const limit = Number.isFinite(node.traffic_limit) ? Math.max(0, node.traffic_limit!) : 0;
  const used = limit > 0 ? quotaBytes(up, down, node.traffic_limit_type) : (up ?? 0) + (down ?? 0);
  return {
    quotaKnown: used !== undefined,
    trafficUsedTB: (used ?? 0) / TiB,
    trafficLimitTB: limit / TiB,
    totalUpGB: (up ?? 0) / 1024 ** 3,
    totalDownGB: (down ?? 0) / 1024 ** 3,
  };
}

export function quotaUsedTB(node: NormalizedNode): number | undefined {
  return node.hasTelemetry && node.quotaKnown !== false ? node.trafficUsedTB : undefined;
}
