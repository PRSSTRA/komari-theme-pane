export const DEFAULT_REFRESH_SECONDS = 2, MIN_REFRESH_SECONDS = 1, MAX_REFRESH_SECONDS = 60;
export const MAP_SCALES = ['75', '100', '125', '150', '175', '200'] as const;
export type MapScale = typeof MAP_SCALES[number];

export function normalizeRefreshInterval(value: unknown): number;
export function normalizeRefreshInterval<T>(value: unknown, fallback: T): number | T;
export function normalizeRefreshInterval(value: unknown, fallback: unknown = DEFAULT_REFRESH_SECONDS): unknown {
  const parsed = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed)) return fallback;
  if (parsed === 0 || (parsed >= MIN_REFRESH_SECONDS && parsed <= MAX_REFRESH_SECONDS)) return parsed;
  return fallback;
}
