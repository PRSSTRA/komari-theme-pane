import type { LoadingEffect } from '../core/types';
import { clamp, createCubicBezier, invertEasing, sgSmoothstep } from './easing';
import { SLAT_GRID, computeSlatWave, drawSlatRoundRect, fillEasedVignette } from './slats';

const SWEEP_WIDTH_COLUMNS = 5;
const SLAT_ROUNDNESS = 0.25;
const EASE_DRIVE = createCubicBezier(0.38, 0, 0.22, 1);
const EASE_BLADE = createCubicBezier(0.34, 0, 0.2, 1);
const EASE_RADAR = createCubicBezier(0.45, 0, 0.55, 1);
const EASE_RIPPLE = createCubicBezier(0.36, 0, 0.22, 1);

export interface EffectMeta {
  readonly periodMs: number;
  readonly midPhase?: number;
  readonly midSec?: number;
  readonly isChart: boolean;
  readonly zh: string;
  readonly en: string;
}

export const LOADING_EFFECTS = [
  'drive',
  'blade',
  'radar',
  'ripple',
  'chart',
  'telemetry',
] as const satisfies readonly LoadingEffect[];

export const EFFECT_META: Readonly<Record<LoadingEffect, EffectMeta>> = {
  drive: { periodMs: 1650, midPhase: invertEasing(EASE_DRIVE, 0.48), isChart: false, zh: '人字波前扫光', en: 'Chevron Drive Sweep' },
  blade: { periodMs: 1550, midPhase: invertEasing(EASE_BLADE, 0.48), isChart: false, zh: '斜切光刃扫光', en: 'Diagonal Glass Blade' },
  radar: { periodMs: 2250, midPhase: 0.25, isChart: false, zh: '往返探测扫光', en: 'Ping-Pong Scanner' },
  ripple: { periodMs: 1850, midPhase: invertEasing(EASE_RIPPLE, 0.24), isChart: false, zh: '节点涟漪扫光', en: 'Radial Node Ripple' },
  chart: { periodMs: 1900, midSec: 1.45, isChart: true, zh: '流量柱状波', en: 'Traffic Bar Stream' },
  telemetry: { periodMs: 1900, midSec: 1.45, isChart: true, zh: '双轨负载波', en: 'Dual Load Waveform' },
};

export function normalizeEffect(effect: unknown): LoadingEffect {
  const normalized = typeof effect === 'string' ? effect.toLowerCase() : 'drive';
  return LOADING_EFFECTS.find((candidate) => candidate === normalized) ?? 'drive';
}

interface SlatCell {
  readonly column: number;
  readonly row: number;
  readonly x: number;
  readonly y: number;
  readonly centerX: number;
  readonly light: number;
  readonly tint: number;
  readonly chevronX: number;
  readonly bladeX: number;
  readonly rippleRadius: number;
}

export interface SlatLayout {
  readonly width: number;
  readonly height: number;
  readonly slatWidth: number;
  readonly slatHeight: number;
  readonly columns: number;
  readonly minimumVisibleRow: number;
  readonly maximumVisibleRow: number;
  readonly maximumChevron: number;
  readonly minimumBlade: number;
  readonly maximumBlade: number;
  readonly maximumRipple: number;
  readonly cells: readonly SlatCell[];
}

export interface LayoutOptions {
  readonly rippleOriginRatio?: number | null;
  readonly compact?: boolean;
}

export function buildSlatLayout(
  width: number,
  height: number,
  options: LayoutOptions = {},
): SlatLayout {
  const compact = options.compact ?? false;
  const slatWidth = compact ? 4.8 : 5.5;
  const slatHeight = compact ? 4.8 : 5.5;
  const gapX = compact ? 2.2 : 2.5;
  const gapY = compact ? 1.6 : 1.8;
  const pitchX = slatWidth + gapX;
  const pitchY = slatHeight + gapY;
  const columns = Math.max(10, Math.ceil((width + gapX) / pitchX) + 1);
  const rows = Math.max(4, Math.ceil((height + gapY) / pitchY) + 1);
  const originX = (width - (columns * pitchX - gapX)) * 0.5;
  const originY = (height - (rows * pitchY - gapY)) * 0.5;
  const middleRow = (rows - 1) * 0.5;
  const rippleOriginX = options.rippleOriginRatio == null
    ? Math.min(compact ? 19 : 25, width * 0.12)
    : width * options.rippleOriginRatio;
  const rippleOriginY = height * 0.5;
  const cells: SlatCell[] = [];
  let maximumChevron = 0;
  let minimumBlade = Number.POSITIVE_INFINITY;
  let maximumBlade = Number.NEGATIVE_INFINITY;
  let maximumRipple = 0;
  let minimumVisibleRow = rows - 1;
  let maximumVisibleRow = 0;
  for (let column = 0; column < columns; column += 1) {
    const x = originX + column * pitchX;
    const centerX = x + slatWidth * 0.5;
    for (let row = 0; row < rows; row += 1) {
      const y = originY + row * pitchY;
      const centerY = y + slatHeight * 0.5;
      if (column === 0 && centerY >= 2 && centerY <= height - 2) {
        minimumVisibleRow = Math.min(minimumVisibleRow, row);
        maximumVisibleRow = Math.max(maximumVisibleRow, row);
      }
      const chevronX = column + Math.abs(row - middleRow) * 0.72;
      const bladeX = column - (row - middleRow) * 0.68;
      const rippleRadius = Math.hypot(
        (centerX - rippleOriginX) / pitchX,
        (centerY - rippleOriginY) / pitchY,
      );
      maximumChevron = Math.max(maximumChevron, chevronX);
      minimumBlade = Math.min(minimumBlade, bladeX);
      maximumBlade = Math.max(maximumBlade, bladeX);
      maximumRipple = Math.max(maximumRipple, rippleRadius);
      const wave = computeSlatWave(centerX, centerY, width, height);
      cells.push({ column, row, x, y, centerX, ...wave, chevronX, bladeX, rippleRadius });
    }
  }
  return {
    width,
    height,
    slatWidth,
    slatHeight,
    columns,
    minimumVisibleRow,
    maximumVisibleRow,
    maximumChevron,
    minimumBlade,
    maximumBlade,
    maximumRipple,
    cells,
  };
}

function fiveSlatPulse(distanceBehindHead: number, width = SWEEP_WIDTH_COLUMNS): number {
  if (distanceBehindHead <= 0 || distanceBehindHead >= width) return 0;
  const leadingEdge = Math.min(1, width * 0.22);
  const crestEnd = Math.min(2, width * 0.4);
  if (distanceBehindHead < leadingEdge) return sgSmoothstep(0, leadingEdge, distanceBehindHead);
  if (distanceBehindHead < crestEnd) return 1;
  return 1 - sgSmoothstep(crestEnd, width, distanceBehindHead);
}

function symmetricPulse(distance: number, halfWidth: number): number {
  const absoluteDistance = Math.abs(distance);
  return absoluteDistance >= halfWidth ? 0 : 1 - sgSmoothstep(0, halfWidth, absoluteDistance);
}

interface ChartBars {
  readonly heights: Int16Array;
  readonly series: Uint8Array | null;
}

function sampleChartBars(columns: number, visibleRows: number, seconds: number, dual: boolean): ChartBars {
  const heights = new Int16Array(columns);
  const series = dual ? new Uint8Array(columns) : null;
  const scroll = seconds * 5.2;
  const seriesScroll = seconds * 3.4;
  for (let column = 0; column < columns; column += 1) {
    const sample = column - scroll;
    const wave =
      0.46 +
      0.26 * Math.sin(sample * 0.42) +
      0.16 * Math.sin(sample * 0.91 + 1.4) +
      0.14 * Math.cos(sample * 1.53 - 0.7);
    const burst = Math.pow(Math.max(0, Math.sin(sample * 0.27 + 0.8)), 4) * 0.42;
    heights[column] = Math.max(1, Math.min(visibleRows, Math.round(clamp(wave + burst, 0.14, 1) * visibleRows)));
    if (series) series[column] = Math.sin((column - seriesScroll) * 0.32) >= 0 ? 0 : 1;
  }
  return { heights, series };
}

const TELEMETRY_PALETTE = {
  dark: {
    cpu: { base: [150, 196, 236], glint: [176, 218, 252], rim: 'rgba(218, 240, 255, 0.52)' },
    ram: { base: [99, 186, 137], glint: [126, 210, 162], rim: 'rgba(186, 242, 210, 0.52)' },
  },
  light: {
    cpu: { base: [68, 118, 164], glint: [44, 90, 134], rim: 'rgba(255, 255, 255, 0.52)' },
    ram: { base: [86, 168, 121], glint: [64, 146, 100], rim: 'rgba(255, 255, 255, 0.52)' },
  },
} as const;

export interface LoadingEffectFrame {
  readonly effect: LoadingEffect;
  readonly isDark: boolean;
  readonly phase?: number;
  readonly simSec?: number;
  readonly staticReduced?: boolean;
  readonly textVignette?: { readonly startX: number; readonly endX: number } | null;
}

export function drawLoadingEffectFrame(
  ctx: CanvasRenderingContext2D,
  layout: SlatLayout,
  frame: LoadingEffectFrame,
): void {
  const theme = frame.isDark ? 'dark' : 'light';
  const grid = SLAT_GRID[theme];
  const phase = frame.phase ?? 0;
  const visibleRows = Math.max(3, layout.maximumVisibleRow - layout.minimumVisibleRow + 1);
  const radius = Math.max(0.6, SLAT_ROUNDNESS * Math.min(layout.slatWidth * 0.5, layout.slatHeight * 0.5));
  const driveHead = EASE_DRIVE(phase) * (layout.maximumChevron + SWEEP_WIDTH_COLUMNS + 2);
  const bladeHead = layout.minimumBlade + EASE_BLADE(phase) * (layout.maximumBlade - layout.minimumBlade + 5.5);
  const returning = phase >= 0.5;
  const radarLeg = returning ? (phase - 0.5) * 2 : phase * 2;
  const radarPosition = (returning ? 1 - EASE_RADAR(radarLeg) : EASE_RADAR(radarLeg)) * (layout.columns - 1);
  const rippleHead = EASE_RIPPLE(phase) * (layout.maximumRipple + 5.5);
  const chartMode = frame.effect === 'chart' || frame.effect === 'telemetry';
  const chart = chartMode
    ? sampleChartBars(layout.columns, visibleRows, frame.simSec ?? 0, frame.effect === 'telemetry')
    : null;
  const palette = TELEMETRY_PALETTE[theme];
  const vignetteStart = frame.textVignette ? Math.max(0, frame.textVignette.startX - 5) : 0;
  const vignetteEnd = frame.textVignette?.endX ?? 0;
  const baseRim = frame.isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.44)';
  ctx.clearRect(0, 0, layout.width, layout.height);
  for (const cell of layout.cells) {
    drawSlatRoundRect(ctx, cell.x, cell.y, layout.slatWidth, layout.slatHeight, radius);
    const ramp = frame.textVignette ? sgSmoothstep(vignetteStart, vignetteEnd, cell.centerX) : 0;
    const sweepVisibility = 1 - ramp * 0.72;
    const dormantAlpha = grid.alpha * (0.85 + 0.3 * cell.light) * (1 - ramp * 0.45);
    if (chart && chartMode) {
      const barHeight = chart.heights[cell.column] ?? 0;
      const topRow = layout.maximumVisibleRow - barHeight + 1;
      if (cell.row <= layout.maximumVisibleRow && cell.row >= topRow) {
        const crest = cell.row === topRow;
        const colors = frame.effect === 'telemetry'
          ? ((chart.series?.[cell.column] ?? 0) === 0 ? palette.cpu : palette.ram)
          : { base: grid.rgb, glint: grid.glint, rim: baseRim };
        const red = Math.round(colors.base[0] + (colors.glint[0] - colors.base[0]) * cell.tint);
        const green = Math.round(colors.base[1] + (colors.glint[1] - colors.base[1]) * cell.tint);
        const blue = Math.round(colors.base[2] + (colors.glint[2] - colors.base[2]) * cell.tint);
        const litAlpha = crest
          ? (frame.isDark ? 0.72 : 0.68)
          : (frame.isDark ? 0.42 : 0.36) + cell.light * 0.22;
        ctx.fillStyle = `rgba(${red}, ${green}, ${blue}, ${Math.min(0.88, litAlpha * sweepVisibility).toFixed(3)})`;
        ctx.fill();
        if (crest && sweepVisibility > 0.3) drawRim(ctx, cell.x, cell.y, layout.slatWidth, radius, colors.rim, sweepVisibility);
      } else {
        ctx.fillStyle = `rgba(${grid.rgb.join(', ')}, ${dormantAlpha.toFixed(4)})`;
        ctx.fill();
      }
      continue;
    }
    let energy = 0;
    if (frame.staticReduced) {
      const anchor = frame.textVignette ? vignetteStart + 18 : layout.width * 0.5;
      energy = (1 - sgSmoothstep(layout.width * 0.06, anchor, cell.centerX)) * 0.5 * cell.light;
    } else if (frame.effect === 'blade') energy = fiveSlatPulse(bladeHead - cell.bladeX, 4.5);
    else if (frame.effect === 'radar') energy = symmetricPulse(cell.column - radarPosition, 2.6) * (returning ? 0.72 : 1);
    else if (frame.effect === 'ripple') energy = fiveSlatPulse(rippleHead - cell.rippleRadius, 4.8);
    else energy = fiveSlatPulse(driveHead - cell.chevronX);
    if (energy > 0.015) {
      const tint = Math.min(1, cell.tint + energy * 0.35);
      const red = Math.round(grid.rgb[0] + (grid.glint[0] - grid.rgb[0]) * tint);
      const green = Math.round(grid.rgb[1] + (grid.glint[1] - grid.rgb[1]) * tint);
      const blue = Math.round(grid.rgb[2] + (grid.glint[2] - grid.rgb[2]) * tint);
      const peakAlpha = (frame.isDark ? 0.48 + cell.light * 0.28 : 0.42 + cell.light * 0.28) * sweepVisibility;
      const alpha = dormantAlpha + (peakAlpha - dormantAlpha) * energy;
      ctx.fillStyle = `rgba(${red}, ${green}, ${blue}, ${Math.min(0.86, alpha).toFixed(3)})`;
      ctx.fill();
      if (energy > 0.25 && sweepVisibility > 0.32) {
        drawRim(ctx, cell.x, cell.y, layout.slatWidth, radius, baseRim, Math.min(1, (energy - 0.25) / 0.45) * sweepVisibility);
      }
    } else {
      ctx.fillStyle = `rgba(${grid.rgb.join(', ')}, ${dormantAlpha.toFixed(4)})`;
      ctx.fill();
    }
  }
  if (frame.textVignette) {
    const alpha = frame.isDark ? 0.86 : 0.9;
    const rampWidth = Math.max(0, vignetteEnd - vignetteStart);
    if (rampWidth > 0) fillEasedVignette(ctx, vignetteEnd, 0, vignetteStart, 0, grid.vignette, alpha, vignetteStart, 0, rampWidth, layout.height);
    if (vignetteEnd < layout.width) {
      ctx.fillStyle = `rgba(${grid.vignette}, ${alpha.toFixed(3)})`;
      ctx.fillRect(vignetteEnd, 0, layout.width - vignetteEnd, layout.height);
    }
  }
}

function drawRim(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  radius: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(x + radius, y, Math.max(1, width - radius * 2), 1);
  ctx.restore();
}
