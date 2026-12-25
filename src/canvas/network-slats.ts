import type { LiveNetworkFrame, ResolvedTheme } from '../core/types';
import { liveNetworkWindowSize, sampleLiveNetworkWindow, type LiveNetworkSamples } from '../core/live-network';
import { clamp, sgSmoothstep } from './easing';
import { computeSlatWave, drawSlatRoundRect, fillEasedVignette, SLAT_GRID } from './slats';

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

export interface NetworkSlatsOptions {
  readonly width: number;
  readonly height: number;
  readonly topClearY: number;
  readonly frames: readonly LiveNetworkFrame[];
  readonly theme: ResolvedTheme;
  readonly windowFrames?: number;
  readonly nodeId?: string | null;
  readonly detail?: boolean;
  readonly hover?: NetworkSlatsHover | ((meta: NetworkSlatsMeta) => NetworkSlatsHover);
}

export interface NetworkSlatsMeta extends LiveNetworkSamples {
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly plotColumns: number;
  readonly rows: number;
  readonly originX: number;
  readonly originY: number;
  readonly hitOriginX: number;
  readonly pitchX: number;
  readonly pitchY: number;
  readonly slatWidth: number;
  readonly upBaseRow: number;
  readonly downBaseRow: number;
  readonly splitRow: number;
  readonly upBarTopY: number;
  readonly upBarMidY: number;
  readonly upBaseLineY: number;
  readonly downHeaderY: number;
  readonly downBarTopY: number;
  readonly downBarMidY: number;
  readonly downBaseLineY: number;
  readonly guideEndX: number;
}

export interface NetworkTimeAxis {
  readonly startLabel: string;
  readonly endLabel: string;
  readonly baselineY: number;
  readonly rightInset: number;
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

function networkLayout(options: NetworkSlatsOptions): NetworkSlatsMeta | null {
  const { width, height } = options;
  const minimumSize = options.detail ? 20 : 10;
  if (width < minimumSize || height < minimumSize) return null;
  const columns = Math.max(16, Math.round(width / (SLAT_WIDTH + GAP_X)));
  const pitchX = width / columns;
  const pitchY = SLAT_HEIGHT + GAP_Y;
  const rows = Math.max(22, Math.ceil((height + GAP_Y) / pitchY) + 1);
  const originX = (pitchX - SLAT_WIDTH) * 0.5;
  const originY = (height - (rows * pitchY - GAP_Y)) * 0.5;
  const downBaseRow = Math.max(14, Math.min(rows - 2,
    Math.floor((height - 25 - SLAT_HEIGHT - originY) / pitchY)));
  const downBaseLineY = originY + downBaseRow * pitchY + SLAT_HEIGHT;
  const upPlotMinY = options.topClearY + 12;
  const halfPlot = Math.max(4 * pitchY, (downBaseLineY - upPlotMinY - 54) * 0.5);
  const upBaseRow = Math.max(6, Math.min(downBaseRow - 8,
    Math.floor((upPlotMinY + halfPlot - SLAT_HEIGHT - originY) / pitchY)));
  const upBaseLineY = originY + upBaseRow * pitchY + SLAT_HEIGHT;
  const downHeaderY = Math.round(upBaseLineY + 23);
  const splitRow = upBaseRow + 3;
  const upRows = Math.max(4, Math.floor((upBaseLineY - SLAT_HEIGHT - upPlotMinY) / pitchY) + 1);
  const downRows = Math.max(4,
    Math.floor((downBaseLineY - SLAT_HEIGHT - downHeaderY - 30) / pitchY) + 1);
  const barRows = Math.max(4, Math.min(upRows, downRows));
  const plotColumns = networkPlotColumns(columns, pitchX);
  const samples = sampleLiveNetworkWindow(
    options.frames,
    options.windowFrames ?? liveNetworkWindowSize(width),
    plotColumns,
    options.nodeId ?? null,
  );
  return {
    ...samples, width, height, columns, plotColumns, rows, originX, originY, pitchX, pitchY,
    slatWidth: SLAT_WIDTH, upBaseRow, downBaseRow, splitRow,
    upBarTopY: originY + (upBaseRow - barRows + 1) * pitchY,
    upBarMidY: originY + (upBaseRow - Math.round(barRows * 0.5) + 1) * pitchY,
    upBaseLineY, downHeaderY,
    downBarTopY: originY + (downBaseRow - barRows + 1) * pitchY,
    downBarMidY: originY + (downBaseRow - Math.round(barRows * 0.5) + 1) * pitchY,
    downBaseLineY,
    guideEndX: Math.max(0, originX + plotColumns * pitchX - GAP_X + 4),
    hitOriginX: options.detail ? 0 : originX,
  };
}

export function networkColumnAtX(
  x: number, meta: Pick<NetworkSlatsMeta, 'hitOriginX' | 'pitchX' | 'plotColumns'>,
): number {
  if (!Number.isFinite(x) || meta.pitchX <= 0) return -1;
  const column = Math.floor((x - meta.hitOriginX) / meta.pitchX);
  return column >= 0 && column < meta.plotColumns ? column : -1;
}

export function hitNetworkSlats(x: number, y: number, meta: NetworkSlatsMeta): NetworkSlatsHover {
  const column = networkColumnAtX(x, meta);
  if (column < 0) return { direction: null, column: -1 };
  const row = Math.floor((y - meta.originY) / meta.pitchY);
  if (row >= 0 && row <= meta.upBaseRow) return { direction: 'up', column };
  if (row > meta.splitRow && row <= meta.downBaseRow) return { direction: 'down', column };
  return { direction: null, column: -1 };
}

export function networkTimeAxis(meta: NetworkSlatsMeta, direction: NetworkDirection): NetworkTimeAxis {
  return {
    startLabel: meta.startLabel,
    endLabel: meta.endLabel,
    baselineY: direction === 'up' ? meta.upBaseLineY : meta.downBaseLineY,
    rightInset: meta.width - meta.guideEndX,
  };
}

export function fadeNetworkSlats(
  ctx: CanvasRenderingContext2D,
  meta: Pick<NetworkSlatsMeta, 'width' | 'height' | 'upBarTopY' | 'upBaseLineY' | 'downHeaderY' | 'downBarTopY' | 'downBaseLineY'>,
  theme: ResolvedTheme,
): void {
  const { width, height } = meta;
  const verticalAlpha = theme === 'dark' ? 0.38 : 0.42;
  const topEnd = Math.min(height, Math.max(54, meta.upBarTopY + 6));
  const middleStart = meta.upBaseLineY + 2;
  const middleEnd = Math.min(height, Math.max(meta.downHeaderY + 26, meta.downBarTopY + 4));
  const bottomStart = Math.min(height - 2, meta.downBaseLineY + 2);
  const rightWidth = Math.min(50, width * 0.22);
  const leftWidth = Math.min(22, width * 0.09);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  try {
    fillEasedVignette(ctx, 0, 0, 0, topEnd, '0, 0, 0', verticalAlpha, 0, 0, width, topEnd);
    fillEasedVignette(ctx, 0, middleStart, 0, middleEnd, '0, 0, 0', verticalAlpha,
      0, middleStart, width, Math.max(0, middleEnd - middleStart));
    fillEasedVignette(ctx, 0, height, 0, bottomStart, '0, 0, 0', verticalAlpha,
      0, bottomStart, width, height - bottomStart);
    fillEasedVignette(ctx, width, 0, width - rightWidth, 0, '0, 0, 0',
      theme === 'dark' ? 0.28 : 0.30, width - rightWidth, 0, rightWidth, height);
    fillEasedVignette(ctx, 0, 0, leftWidth, 0, '0, 0, 0',
      theme === 'dark' ? 0.18 : 0.20, 0, 0, leftWidth, height);
  } finally {
    ctx.restore();
  }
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

export function drawNetworkSlats(ctx: CanvasRenderingContext2D, options: NetworkSlatsOptions): NetworkSlatsMeta | null {
  const meta = networkLayout(options);
  if (!meta) return null;
  ctx.clearRect(0, 0, meta.width, meta.height);
  const grid = SLAT_GRID[options.theme];
  const gridRgb = grid.rgb.join(', ');
  const barRows = meta.upBaseRow - Math.round((meta.upBarTopY - meta.originY) / meta.pitchY) + 1;
  const hover = (typeof options.hover === 'function' ? options.hover(meta) : options.hover)
    ?? { direction: null, column: -1 };
  for (let column = 0; column < meta.columns; column += 1) {
    const plotted = column < meta.plotColumns;
    const upCount = plotted ? slatCount(meta.upSamples[column], meta.upMax, barRows) : 0;
    const downCount = plotted ? slatCount(meta.downSamples[column], meta.downMax, barRows) : 0;
    const upTop = meta.upBaseRow - upCount + 1;
    const downTop = meta.downBaseRow - downCount + 1;
    for (let row = 0; row < meta.rows; row += 1) {
      const upper = row < meta.splitRow;
      const inTrack = upper ? row <= meta.upBaseRow : row > meta.splitRow && row <= meta.downBaseRow;
      const lit = plotted && inTrack && row >= (upper ? upTop : downTop);
      const hovered = plotted && inTrack && hover.column === column && hover.direction === (upper ? 'up' : 'down');
      const x = meta.originX + column * meta.pitchX;
      const y = meta.originY + row * meta.pitchY;
      const centerX = x + SLAT_WIDTH * 0.5;
      const centerY = y + SLAT_HEIGHT * 0.5;
      const rightFade = 0.66 + 0.34 * sgSmoothstep(meta.width - 2, meta.width - 44, centerX);
      const leftFade = 0.78 + 0.22 * sgSmoothstep(2, 22, centerX);
      drawSlatRoundRect(ctx, x, y, SLAT_WIDTH, SLAT_HEIGHT, SLAT_RADIUS);
      if (lit) {
        const crest = row === (upper ? upTop : downTop);
        const boost = hovered ? 0.18 : column === meta.plotColumns - 1 ? 0.06 : 0;
        const attenuation = hovered ? 1 : (0.84 + 0.16 * rightFade) * (0.92 + 0.08 * leftFade);
        fillLitSlat(ctx, x, y, meta.width, meta.height, options.theme, crest, boost, attenuation);
      } else {
        const vertical = upper
          ? sgSmoothstep(8, Math.max(54, meta.upBarTopY + 6), centerY)
          : sgSmoothstep(meta.downHeaderY - 4, Math.max(meta.downHeaderY + 32, meta.downBarTopY + 6), centerY);
        const bottomFade = upper
          ? 0.30 + 0.70 * sgSmoothstep(meta.upBaseLineY + 6, meta.upBaseLineY - 2, centerY)
          : 0.28 + 0.72 * sgSmoothstep(meta.height - 2, meta.downBaseLineY - 2, centerY);
        ctx.fillStyle = `rgba(${gridRgb}, ${(grid.alpha * (0.28 + 0.72 * vertical) * rightFade * leftFade * bottomFade * (hovered ? 1.8 : 1)).toFixed(4)})`;
        ctx.fill();
      }
    }
  }
  fadeNetworkSlats(ctx, meta, options.theme);
  drawGuides(ctx, [meta.upBarTopY, meta.upBarMidY, meta.upBaseLineY,
    meta.downBarTopY, meta.downBarMidY, meta.downBaseLineY], meta.guideEndX, options.theme);
  return meta;
}
