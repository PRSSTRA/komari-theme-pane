import type { DetailTab, ResolvedTheme } from '../core/types';
import type { HistoryBuckets, LoadHistorySample, PingSeriesSample } from '../core/history';
import { sgSmoothstep } from './easing';
import { computeSlatWave, drawSlatRoundRect, SLAT_GRID } from './slats';
import { drawDormantDetailSlats, fadeDetailSlats } from './detail-dormant';
export { fadeDetailSlats } from './detail-dormant';
const SLAT_WIDTH = 5.5;
const SLAT_HEIGHT = 5.5;
const PITCH_Y = 7.3;
const COLLAPSED_PING_TRACKS = 2;
const PING_TRACK_ROWS = 9;
export const DETAIL_PLOT_BASE_HEIGHT = 212;
type PaletteKey = 'cpu' | 'ram' | 'ct' | 'cu' | 'cm';
type Rgb = readonly [number, number, number];
interface Palette { readonly base: Rgb; readonly glint: Rgb; readonly rim: string }
interface BaseLayout {
  readonly columns: number; readonly rows: number; readonly plotColumns: number;
  readonly pitchX: number; readonly originX: number; readonly originY: number;
  readonly rowStart: number; readonly rowEnd: number; readonly unifiedRowEnd: number;
  readonly plotRows: number; readonly guideEndX: number;
  readonly radius: number; readonly visibleHeight: number;
}

export interface DetailSlatsGeometry {
  readonly width: number; readonly height: number; readonly visibleHeight?: number;
  readonly plotTop: number; readonly plotHeight: number;
  readonly layoutPlotTop?: number; readonly layoutPlotHeight?: number;
  readonly theme: ResolvedTheme; readonly reveal?: number; readonly hoverColumn?: number;
  readonly dormant?: boolean;
}

interface LoadDetailOptions extends DetailSlatsGeometry {
  readonly mode: 'load';
  readonly dormant?: false;
  readonly sample: LoadHistorySample;
}
interface DormantLoadDetailOptions extends DetailSlatsGeometry {
  readonly mode: 'load'; readonly dormant: true; readonly sample?: LoadHistorySample;
}


interface PingDetailOptions extends DetailSlatsGeometry {
  readonly mode: 'ping';
  readonly series: readonly PingSeriesSample[];
  readonly expanded: boolean;
  readonly expansionProgress?: number;
  readonly focusIndex?: number;
}

export type DetailSlatsOptions = LoadDetailOptions | DormantLoadDetailOptions | PingDetailOptions;

export interface DetailSlatsMeta {
  readonly mode: DetailTab;
  readonly plotColumns: number;
  readonly originX: number;
  readonly pitchX: number;
  readonly gridTopY: number;
  readonly gridBottomY: number;
  readonly maxY: number;
  readonly trackBounds: readonly { readonly topY: number; readonly bottomY: number; readonly alpha: number }[];
}

export interface PingTrackLayout {
  readonly series: PingSeriesSample;
  readonly palette: PaletteKey;
  readonly rowStart: number;
  readonly rowEnd: number;
  readonly rowCount: number;
  readonly topY: number;
  readonly bottomY: number;
  readonly alpha: number;
  readonly tops: readonly number[];
}

export type PingCellKind = 'dormant' | 'latency' | 'partial-loss' | 'full-loss';

export function detailPlotHeight(
  tab: DetailTab,
  pingCount: number,
  expanded: boolean,
  isolated = false,
): number {
  if (tab !== 'ping' || !expanded || isolated || pingCount <= COLLAPSED_PING_TRACKS) {
    return DETAIL_PLOT_BASE_HEIGHT;
  }
  const totalRows = pingCount * PING_TRACK_ROWS + pingCount - 1;
  return Math.max(DETAIL_PLOT_BASE_HEIGHT, Math.ceil(totalRows * PITCH_Y) + 74);
}

export function detailColumnAtX(x: number, pitchX: number, plotColumns: number): number {
  if (!Number.isFinite(x) || pitchX <= 0 || plotColumns < 1) return -1;
  const column = Math.floor(x / pitchX);
  return column >= 0 && column < plotColumns ? column : -1;
}

export function loadColumnTops(values: readonly (number | null)[], rowStart: number, rowEnd: number): number[] {
  const rows = Math.max(1, rowEnd - rowStart + 1);
  return values.map((value) => {
    if (value === null || value <= 0) return rowEnd + 1;
    const lit = Math.max(1, Math.round(Math.max(0.06, Math.min(1, value / 100)) * rows));
    return Math.max(rowStart, rowEnd - lit + 1);
  });
}

function bucketForColumn(buckets: HistoryBuckets, column: number): number {
  return buckets.columns?.[column] ?? column;
}

export function pingCellKind(
  value: number | null,
  loss: number | null,
  row: number,
  track: Pick<PingTrackLayout, 'rowStart' | 'rowEnd'>,
  topRow: number,
): PingCellKind {
  if (row < track.rowStart || row > track.rowEnd) return 'dormant';
  if ((loss ?? 0) >= 100) return 'full-loss';
  if (value === null || topRow < 0 || row < topRow) return 'dormant';
  return (loss ?? 0) > 0 && row === topRow ? 'partial-loss' : 'latency';
}

export function layoutPingTracks(
  series: readonly PingSeriesSample[],
  plotRowStart: number,
  plotRowEnd: number,
  originY: number,
  expanded: boolean,
  expansionProgress = expanded ? 1 : 0,
  focusIndex = -1,
  soloRowEnd = plotRowEnd,
): { tracks: PingTrackLayout[]; maxY: number; gridBottomY: number } {
  const validFocus = focusIndex >= 0 && focusIndex < series.length ? focusIndex : -1;
  const expandable = series.length > COLLAPSED_PING_TRACKS;
  const visible = validFocus >= 0
    ? [series[validFocus]!]
    : expandable && expansionProgress <= 0.001 ? series.slice(0, COLLAPSED_PING_TRACKS) : series;
  const maxY = Math.max(120, Math.ceil(Math.max(0, ...series.map((item) => item.maxLatency ?? 0)) / 40) * 40);
  const plotRows = Math.max(12, plotRowEnd - plotRowStart + 1);
  const trackRows = expandable ? PING_TRACK_ROWS
    : Math.max(5, Math.floor((plotRows + 1 - visible.length) / visible.length));
  const progress = Math.max(0, Math.min(1, expansionProgress));
  const fullRowEnd = visible.length === 1 ? soloRowEnd
    : plotRowStart + (visible.length - 1) * (trackRows + 1) + trackRows - 1;
  const lastRowEnd = !expandable && visible.length > 1 ? Math.min(plotRowEnd, fullRowEnd) : fullRowEnd;
  const fullBottom = originY + lastRowEnd * PITCH_Y + SLAT_HEIGHT;
  const collapsedBottom = originY + (plotRowStart + COLLAPSED_PING_TRACKS * (trackRows + 1) - 2) * PITCH_Y + SLAT_HEIGHT;
  const currentBottom = visible.length > COLLAPSED_PING_TRACKS
    ? collapsedBottom + (fullBottom - collapsedBottom) * progress : fullBottom;
  const tracks = visible.map((item, index): PingTrackLayout => {
    const rowStart = visible.length === 1 ? plotRowStart : plotRowStart + index * (trackRows + 1);
    const rowEnd = index === visible.length - 1 ? lastRowEnd : rowStart + trackRows - 1;
    const rowCount = Math.max(visible.length === 1 ? 6 : 4, rowEnd - rowStart + 1);
    const topY = originY + rowStart * PITCH_Y;
    const bottomY = originY + rowEnd * PITCH_Y + SLAT_HEIGHT;
    const extra = validFocus < 0 && index >= COLLAPSED_PING_TRACKS;
    const alpha = extra ? sgSmoothstep(topY, bottomY, currentBottom)
      * (0.25 + 0.75 * sgSmoothstep(0, 1, progress)) : 1;
    const tops = item.values.map((value, column) => {
      if ((item.losses[column] ?? 0) >= 100 || value === null) return -1;
      const lit = Math.max(1, Math.round(Math.max(0.05, Math.min(1, value / maxY)) * rowCount));
      return Math.max(rowStart, rowEnd - lit + 1);
    });
    return {
      series: item,
      palette: (['ct', 'cu', 'cm'] as const)[series.indexOf(item) % 3]!,
      rowStart, rowEnd, rowCount,
      topY, bottomY,
      alpha, tops,
    };
  });
  return {
    tracks,
    maxY,
    gridBottomY: currentBottom,
  };
}


function palettes(theme: ResolvedTheme): Record<PaletteKey, Palette> & { loss: { rgb: Rgb; rim: string } } {
  const lightRim = 'rgba(255, 255, 255, 0.52)';
  return theme === 'dark' ? {
    cpu: { base: [150, 196, 236], glint: [176, 218, 252], rim: 'rgba(218, 240, 255, 0.56)' },
    ram: { base: [99, 186, 137], glint: [126, 210, 162], rim: 'rgba(186, 242, 210, 0.56)' },
    ct: { base: [150, 196, 236], glint: [176, 218, 252], rim: 'rgba(218, 240, 255, 0.56)' },
    cu: { base: [219, 165, 89], glint: [238, 192, 124], rim: 'rgba(252, 226, 184, 0.56)' },
    cm: { base: [99, 186, 137], glint: [126, 210, 162], rim: 'rgba(186, 242, 210, 0.56)' },
    loss: { rgb: [218, 114, 105], rim: 'rgba(255, 198, 192, 0.62)' },
  } : {
    cpu: { base: [68, 118, 164], glint: [44, 90, 134], rim: lightRim },
    ram: { base: [86, 168, 121], glint: [64, 146, 100], rim: lightRim },
    ct: { base: [68, 118, 164], glint: [44, 90, 134], rim: lightRim },
    cu: { base: [212, 154, 82], glint: [188, 130, 58], rim: lightRim },
    cm: { base: [86, 168, 121], glint: [64, 146, 100], rim: lightRim },
    loss: { rgb: [217, 107, 99], rim: 'rgba(255, 255, 255, 0.58)' },
  };
}

function fillLitSlat(
  ctx: CanvasRenderingContext2D,
  palette: Palette,
  x: number,
  y: number,
  radius: number,
  light: number,
  tint: number,
  crest: boolean,
  alpha: number,
  dark: boolean,
  boost: number,
  edgeAttenuation: number,
): void {
  const rgb = palette.base.map((value, index) => Math.round(value + (palette.glint[index]! - value) * tint));
  const opacity = crest ? (dark ? 0.86 : 0.82) : (dark ? 0.62 + light * 0.18 : 0.58 + light * 0.18);
  ctx.fillStyle = `rgba(${rgb.join(', ')}, ${Math.min(0.96, (opacity + boost) * edgeAttenuation * alpha).toFixed(3)})`;
  ctx.fill();
  if (crest && alpha > 0.2) {
    ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = palette.rim;
    ctx.fillRect(x + radius, y, Math.max(1, SLAT_WIDTH - radius * 2), 1);
    ctx.restore();
  }
}
function drawGuideLines(ctx: CanvasRenderingContext2D, theme: ResolvedTheme, endX: number, visibleHeight: number,
  lines: readonly (readonly [number, number])[]): void {
  ctx.save();
  ctx.strokeStyle = SLAT_GRID[theme].guide; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
  for (const [y, alpha] of lines) {
    if (y > visibleHeight + 1) continue;
    ctx.globalAlpha = alpha; ctx.beginPath(); ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(endX, Math.round(y) + 0.5); ctx.stroke();
  }
  ctx.restore();
}
function drawLoad(ctx: CanvasRenderingContext2D, options: DetailSlatsGeometry,
  sample: LoadHistorySample, base: BaseLayout): DetailSlatsMeta {
  const { rowStart, rows, columns, plotColumns, originX, originY, pitchX, radius } = base;
  const cpuEnd = rowStart + Math.max(5, Math.floor((base.plotRows - 3) / 2)) - 1;
  const ramStart = cpuEnd + 4;
  const ramEnd = base.unifiedRowEnd;
  const cpuTops = loadColumnTops(sample.cpu, rowStart, cpuEnd);
  const ramTops = loadColumnTops(sample.ram, ramStart, ramEnd);
  const reveal = options.reveal ?? 1;
  const palette = palettes(options.theme);
  const grid = SLAT_GRID[options.theme];
  for (let column = 0; column < columns; column += 1) for (let row = 0; row < rows; row += 1) {
    const x = originX + column * pitchX;
    const y = originY + row * PITCH_Y;
    const centerX = x + SLAT_WIDTH / 2;
    const centerY = y + SLAT_HEIGHT / 2;
    const leftFade = 0.78 + 0.22 * sgSmoothstep(2, 22, centerX);
    const rightFade = 0.62 + 0.38 * sgSmoothstep(options.width - 2, options.width - 46, centerX);
    const hovered = column < plotColumns && column === options.hoverColumn;
    const bucket = column < plotColumns ? bucketForColumn(sample.buckets, column) : -1;
    const inCpu = row >= rowStart && row <= cpuEnd;
    const inRam = row >= ramStart && row <= ramEnd;
    const cpuLit = bucket >= 0 && inCpu && row >= (cpuTops[bucket] ?? cpuEnd + 1);
    const ramLit = bucket >= 0 && inRam && row >= (ramTops[bucket] ?? ramEnd + 1);
    drawSlatRoundRect(ctx, x, y, SLAT_WIDTH, SLAT_HEIGHT, radius);
    const lit = cpuLit || ramLit;
    if (!lit || reveal < 0.995) {
      const cpuHalf = row <= cpuEnd;
      const vertical = cpuHalf ? 0.28 + 0.72 * sgSmoothstep(6, originY + rowStart * PITCH_Y + 4, centerY)
        : (0.28 + 0.72 * sgSmoothstep(originY + (cpuEnd + 1) * PITCH_Y, originY + ramStart * PITCH_Y + 10, centerY))
          * (0.28 + 0.72 * sgSmoothstep(base.visibleHeight - 2, originY + ramEnd * PITCH_Y + SLAT_HEIGHT + 4, centerY));
      const edge = 1 + (vertical * leftFade * rightFade - 1) * reveal;
      ctx.fillStyle = `rgba(${grid.rgb.join(', ')}, ${(grid.alpha * edge * (hovered && (inCpu || inRam) ? 1.8 : 1)).toFixed(4)})`;
      ctx.fill();
    }
    if (lit && reveal > 0.01) {
      const wave = computeSlatWave(centerX, centerY, options.width, 420);
      const top = cpuLit ? cpuTops[bucket]! : ramTops[bucket]!;
      const boost = hovered ? 0.14 : column === plotColumns - 1 ? 0.06 : 0;
      const edge = hovered ? 1 : (0.92 + 0.08 * leftFade) * (0.82 + 0.18 * rightFade);
      fillLitSlat(ctx, cpuLit ? palette.cpu : palette.ram, x, y, radius, wave.light, wave.tint,
        row === top, reveal, options.theme === 'dark', boost, edge);
    }
  }
  const topY = originY + rowStart * PITCH_Y;
  const cpuBottomY = originY + cpuEnd * PITCH_Y + SLAT_HEIGHT;
  const ramTopY = originY + ramStart * PITCH_Y;
  const bottomY = originY + ramEnd * PITCH_Y + SLAT_HEIGHT;
  fadeDetailSlats(ctx, options.width, base.visibleHeight, Math.min(base.visibleHeight, topY + 4),
    Math.min(base.visibleHeight - 2, bottomY + 2), options.theme,
    { start: originY + (cpuEnd + 1) * PITCH_Y, end: Math.min(base.visibleHeight, ramTopY + 12), alphaScale: reveal });
  drawGuideLines(ctx, options.theme, base.guideEndX, base.visibleHeight,
    [[topY, reveal], [(topY + cpuBottomY) / 2, reveal], [cpuBottomY, reveal],
      [ramTopY, reveal], [(ramTopY + bottomY) / 2, reveal], [bottomY, reveal]]);
  return { mode: 'load', plotColumns, originX, pitchX, gridTopY: topY, gridBottomY: bottomY, maxY: 100,
    trackBounds: [{ topY, bottomY: cpuBottomY, alpha: reveal }, { topY: ramTopY, bottomY, alpha: reveal }] };
}
function drawPing(ctx: CanvasRenderingContext2D, options: PingDetailOptions, base: BaseLayout): DetailSlatsMeta {
  const { tracks, maxY, gridBottomY } = layoutPingTracks(options.series, base.rowStart, base.rowEnd,
    base.originY, options.expanded, options.expansionProgress, options.focusIndex, base.unifiedRowEnd);
  const palette = palettes(options.theme);
  const grid = SLAT_GRID[options.theme];
  const reveal = options.reveal ?? 1;
  const uncovering = tracks.length > COLLAPSED_PING_TRACKS;
  const rowTracks: Array<PingTrackLayout | undefined> = Array(base.rows);
  const separators: number[] = [];
  for (const [index, track] of tracks.entries()) {
    for (let row = track.rowStart; row <= track.rowEnd; row += 1) rowTracks[row] = track;
    const next = tracks[index + 1];
    if (next) separators[track.rowEnd + 1] = reveal * Math.min(track.alpha, next.alpha);
  }
  const gridRgb = grid.rgb.join(', ');
  for (let column = 0; column < base.columns; column += 1) for (let row = 0; row < base.rows; row += 1) {
    const x = base.originX + column * base.pitchX;
    const y = base.originY + row * PITCH_Y;
    const centerX = x + SLAT_WIDTH / 2;
    const centerY = y + SLAT_HEIGHT / 2;
    const leftFade = 0.78 + 0.22 * sgSmoothstep(2, 22, centerX);
    const rightFade = 0.62 + 0.38 * sgSmoothstep(options.width - 2, options.width - 46, centerX);
    const hovered = column < base.plotColumns && column === options.hoverColumn;
    const track = rowTracks[row];
    const separatorAlpha = separators[row] ?? 0;
    if (separatorAlpha >= 0.995) continue;
    const bucket = track && column < base.plotColumns ? bucketForColumn(track.series.buckets, column) : -1;
    const value = bucket >= 0 && track ? track.series.values[bucket] ?? null : null;
    const loss = bucket >= 0 && track ? track.series.losses[bucket] ?? null : null;
    const kind = track && bucket >= 0 && (!uncovering || y + SLAT_HEIGHT <= gridBottomY + 1)
      ? pingCellKind(value, loss, row, track, track.tops[bucket] ?? -1) : 'dormant';
    const alpha = (track?.alpha ?? 1) * reveal;
    drawSlatRoundRect(ctx, x, y, SLAT_WIDTH, SLAT_HEIGHT, base.radius);
    if (kind === 'dormant' || alpha < 0.995) {
      const vertical = (0.28 + 0.72 * sgSmoothstep(6, (tracks[0]?.topY ?? 6) + 4, centerY))
        * (0.28 + 0.72 * sgSmoothstep(base.visibleHeight - 2, gridBottomY + 4, centerY));
      const edge = 1 + (vertical * leftFade * rightFade - 1) * reveal;
      ctx.fillStyle = `rgba(${gridRgb}, ${(grid.alpha * edge * (hovered && track && alpha > 0.5 ? 1.8 : 1) * (1 - separatorAlpha)).toFixed(4)})`;
      ctx.fill();
      if (kind === 'dormant') continue;
    }
    if (alpha <= 0.01) continue;
    const wave = computeSlatWave(centerX, centerY, options.width, 420);
    const boost = hovered ? 0.14 : column === base.plotColumns - 1 ? 0.06 : 0;
    const edge = hovered ? 1 : (0.90 + 0.10 * leftFade) * (0.82 + 0.18 * rightFade);
    if (kind === 'full-loss' || kind === 'partial-loss') {
      const cap = kind === 'partial-loss' || row === track?.rowStart;
      const baseAlpha = cap
        ? (options.theme === 'dark' ? 0.90 : 0.86)
        : (options.theme === 'dark' ? 0.22 + wave.light * 0.08 : 0.18 + wave.light * 0.08);
      ctx.fillStyle = `rgba(${palette.loss.rgb.join(', ')}, ${Math.min(0.96, (baseAlpha + boost * (cap ? 1 : 0.45)) * edge * alpha).toFixed(3)})`;
      ctx.fill();
      if (cap && alpha > 0.2) {
        ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = palette.loss.rim;
        ctx.fillRect(x + base.radius, y, Math.max(1, SLAT_WIDTH - base.radius * 2), 1);
        ctx.restore();
      }
    } else if (track) {
      fillLitSlat(ctx, palette[track.palette], x, y, base.radius, wave.light, wave.tint,
        row === track.tops[bucket], alpha, options.theme === 'dark', boost, edge);
    }
  }
  const topY = tracks[0]?.topY ?? base.originY + base.rowStart * PITCH_Y;
  fadeDetailSlats(ctx, options.width, base.visibleHeight, Math.min(base.visibleHeight, topY + 4),
    Math.min(base.visibleHeight - 2, gridBottomY + 2), options.theme);
  const guideLines: Array<readonly [number, number]> = tracks.length === 1
    ? [0, 0.25, 0.5, 0.75, 1].map((ratio) => [topY + (gridBottomY - topY) * (1 - ratio), tracks[0]!.alpha * reveal] as const)
    : tracks.flatMap(({ topY, bottomY, alpha }) => alpha * reveal <= 0.02 ? []
      : [topY, bottomY].filter((y) => !uncovering || y <= gridBottomY + 1).map((y) => [y, alpha * reveal] as const));
  drawGuideLines(ctx, options.theme, base.guideEndX, base.visibleHeight, guideLines);
  return { mode: 'ping', plotColumns: base.plotColumns, originX: base.originX, pitchX: base.pitchX,
    gridTopY: topY, gridBottomY, maxY,
    trackBounds: tracks.map(({ topY: boundTop, bottomY, alpha }) => ({ topY: boundTop, bottomY, alpha })) };
}
function baseLayout(options: DetailSlatsGeometry, hasPingExpand: boolean): BaseLayout {
  const columns = Math.max(24, Math.round(options.width / 8));
  const pitchX = options.width / columns;
  const originX = (pitchX - SLAT_WIDTH) * 0.5;
  const originY = 2;
  const rows = Math.max(22, Math.ceil((options.height - originY + 1.8) / PITCH_Y) + 1);
  const plotColumns = Math.max(16, columns - Math.min(7, Math.max(6, Math.ceil(50 / pitchX))));
  const visibleHeight = options.visibleHeight ?? options.height;
  const plotTop = options.layoutPlotTop ?? options.plotTop;
  const plotHeight = options.layoutPlotHeight ?? options.plotHeight;
  const rowStart = Math.max(1, Math.ceil((plotTop + (hasPingExpand ? 12 : 10) - originY) / PITCH_Y));
  const rowEnd = Math.min(rows - 2, Math.floor((plotTop + plotHeight
    - (hasPingExpand ? 54 : 26) - SLAT_HEIGHT - originY) / PITCH_Y));
  const plotRows = Math.max(12, rowEnd - rowStart + 1);
  const trackRows = Math.max(5, Math.floor((plotRows - 3) / 2));
  const unifiedRowEnd = Math.min(rowEnd, rowStart + trackRows * 2 + 2);
  const guideEndX = Math.max(0, originX + plotColumns * pitchX + 1.5);
  return { columns, pitchX, originX, originY, rows, plotColumns, rowStart, rowEnd, unifiedRowEnd, guideEndX, plotRows,
    radius: Math.max(0.6, 0.25 * SLAT_HEIGHT * 0.5), visibleHeight };
}
export function drawDetailSlats(ctx: CanvasRenderingContext2D, options: DetailSlatsOptions): DetailSlatsMeta | null {
  if (options.width < 20 || options.height < 20 || options.plotHeight < 20) return null;
  ctx.clearRect(0, 0, options.width, options.height);
  const base = baseLayout(options, options.mode === 'ping' && options.series.length > COLLAPSED_PING_TRACKS);
  const sample = options.mode === 'load' ? options.sample : undefined;
  const hasHistory = options.mode === 'load'
    ? Boolean(sample && (sample.cpu.length > 0 || sample.ram.length > 0))
    : options.series.length > 0;
  if (options.dormant === true || (options.dormant === undefined && !hasHistory)) {
    drawDormantDetailSlats(ctx, { ...base, pitchY: PITCH_Y, slatWidth: SLAT_WIDTH, slatHeight: SLAT_HEIGHT }, options.theme);
    fadeDetailSlats(ctx, options.width, base.visibleHeight, base.originY + base.rowStart * PITCH_Y,
      base.originY + base.rowEnd * PITCH_Y + SLAT_HEIGHT, options.theme);
    return null;
  }
  if (options.mode === 'load') return sample ? drawLoad(ctx, options, sample, base) : null;
  return drawPing(ctx, options, base);
}
