import type { LoadingEffect } from './types';

export const DEFAULT_REFRESH_SECONDS = 2, MIN_REFRESH_SECONDS = 1, MAX_REFRESH_SECONDS = 60;
export const LOADING_EFFECTS = [
  'drive', 'blade', 'radar', 'ripple', 'chart', 'telemetry',
] as const satisfies readonly LoadingEffect[];

export function normalizeRefreshInterval(value: unknown): number;
export function normalizeRefreshInterval<T>(value: unknown, fallback: T): number | T;
export function normalizeRefreshInterval(value: unknown, fallback: unknown = DEFAULT_REFRESH_SECONDS): unknown {
  const parsed = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed)) return fallback;
  if (parsed === 0 || (parsed >= MIN_REFRESH_SECONDS && parsed <= MAX_REFRESH_SECONDS)) return parsed;
  return fallback;
}

export function normalizeLoadingEffect(effect: unknown): LoadingEffect {
  const key = typeof effect === 'string' ? effect.toLowerCase() : 'drive';
  return LOADING_EFFECTS.find((candidate) => candidate === key) ?? 'drive';
}
