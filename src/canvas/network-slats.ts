import type { ResolvedTheme } from '../core/types';
import { clamp } from './easing';
import { computeSlatWave, SLAT_GRID } from './slats';

export const SLAT_WIDTH = 5.5;
export const SLAT_HEIGHT = 5.5;
export const GAP_X = 2.5;
export const GAP_Y = 1.8;
export const SLAT_RADIUS = Math.max(0.6, 0.25 * Math.min(SLAT_WIDTH * 0.5, SLAT_HEIGHT * 0.5));

export type NetworkDirection = 'up' | 'down';

export interface NetworkSlatsHover {
  readonly direction: NetworkDirection | null;
  readonly column: number;
}

export function formatNetworkRateTick(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return '0';
  const bytes = rate * 1024 ** 2;
  if (bytes < 1024) return `${Math.round(bytes)}B`;
  const [value, unit] = bytes < 1024 ** 2 ? [bytes / 1024, 'K']
    : bytes < 1024 ** 3 ? [rate, 'M'] : [rate / 1024, 'G'];
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)}${unit}`;
}

export function networkValueTickTops(barTop: number, barMid: number, clearY: number): readonly [number, number] {
  const maxTop = Math.max(clearY, barTop - 11);
  return [maxTop, Math.max(maxTop + 13, barMid - 11)];
}

export function resizeNetworkCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  devicePixelRatio = globalThis.devicePixelRatio || 1,
  sizeCss = true,
): CanvasRenderingContext2D | null {
  const dpr = Math.min(Math.max(devicePixelRatio, 1), 2);
  const pixelWidth = Math.round(width * dpr);
  const pixelHeight = Math.round(height * dpr);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  if (sizeCss) {
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }
  const context = canvas.getContext('2d');
  context?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return context;
}

/** Leaves full-bleed dormant slats; only data columns stop at the tick gutter. */
export function networkPlotColumns(columns: number, pitchX: number): number {
  return Math.max(12, columns - Math.min(5, Math.max(4, Math.ceil(38 / pitchX))));
}

export function drawGuides(
  ctx: CanvasRenderingContext2D,
  ys: readonly number[],
  endX: number,
  theme: ResolvedTheme,
  startX = 0,
): void {
  ctx.save();
  try {
    ctx.strokeStyle = SLAT_GRID[theme].guide;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    for (const y of ys) {
      ctx.beginPath();
      ctx.moveTo(startX, Math.round(y) + 0.5);
      ctx.lineTo(endX, Math.round(y) + 0.5);
      ctx.stroke();
    }
  } finally {
    ctx.restore();
  }
}

/** Fills the current path as one lit slat. */
export function fillLitSlat(
  ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number,
  theme: ResolvedTheme, crest: boolean, boost: number, attenuation: number,
): void {
  const grid = SLAT_GRID[theme];
  const dark = theme === 'dark';
  const { light, tint } = computeSlatWave(x + SLAT_WIDTH * 0.5, y + SLAT_HEIGHT * 0.5, width, height);
  const rgb = grid.rgb.map((value, index) => Math.round(value + (grid.glint[index]! - value) * tint));
  const base = crest ? (dark ? 0.72 : 0.68) : (dark ? 0.42 : 0.36) + light * 0.22;
  ctx.fillStyle = `rgba(${rgb.join(', ')}, ${Math.min(0.88, (base + boost) * attenuation).toFixed(3)})`;
  ctx.fill();
  if (crest) {
    ctx.fillStyle = dark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.44)';
    ctx.fillRect(x + SLAT_RADIUS, y, Math.max(1, SLAT_WIDTH - SLAT_RADIUS * 2), 1);
  }
}

export function slatCount(value: number | null | undefined, max: number, rows: number): number {
  return typeof value === 'number' && value > 0 && max > 0
    ? Math.max(1, Math.round(clamp(value / max, 0.08, 1) * rows))
    : 0;
}
