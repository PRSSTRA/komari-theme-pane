import { liveNetworkWindowSize, sampleLiveNetworkWindow } from '../core/live-network';
import type { LiveNetworkFrame, ResolvedTheme } from '../core/types';
import { sgSmoothstep } from './easing';
import {
  drawGuides,
  fillLitSlat,
  GAP_X,
  GAP_Y,
  networkPlotColumns,
  networkValueTickTops,
  slatCount,
  SLAT_HEIGHT,
  SLAT_RADIUS,
  SLAT_WIDTH,
  type NetworkDirection,
  type NetworkSlatsHover,
} from './network-slats';
import { drawSlatRoundRect, fillEasedVignette, SLAT_GRID } from './slats';

/** Room above the maximum guide for its 9px tick label. */
const HEADROOM = 14;
const EMPTY_HOVER: NetworkSlatsHover = { direction: null, column: -1 };

export interface NetworkTrackRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface NetworkAtlasOptions {
  readonly width: number;
  readonly height: number;
  readonly upRect: NetworkTrackRect;
  readonly downRect: NetworkTrackRect;
  readonly frames: readonly LiveNetworkFrame[];
  readonly windowFrames?: number;
  readonly nodeId?: string | null;
  readonly edgeFade?: boolean;
}

export interface NetworkAtlasTrackMeta {
  readonly direction: NetworkDirection;
  readonly rect: NetworkTrackRect;
  readonly colStart: number;
  readonly colEnd: number;
  readonly plotColumns: number;
  readonly baseRow: number;
  readonly topRow: number;
  readonly barRows: number;
  readonly samples: readonly (number | null)[];
  readonly times: readonly string[];
  readonly max: number;
  readonly barTopY: number;
  readonly barMidY: number;
  readonly baseLineY: number;
  readonly guideStartX: number;
  readonly guideEndX: number;
  /** Left edge of the oldest reading relative to the track stage. */
  readonly startX: number;
  readonly rightInset: number;
  readonly tickTops: readonly [number, number];
  readonly startLabel: string;
  readonly endLabel: string;
}

export interface NetworkAtlasMeta {
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly rows: number;
  readonly originX: number;
  readonly originY: number;
  readonly pitchX: number;
  readonly pitchY: number;
  readonly layout: 'split' | 'stacked';
  readonly edgeFade: boolean;
  readonly up: NetworkAtlasTrackMeta;
  readonly down: NetworkAtlasTrackMeta;
}

function layoutTrackRegion(
  direction: NetworkDirection,
  rect: NetworkTrackRect,
  grid: { columns: number; rows: number; originX: number; originY: number; pitchX: number; pitchY: number },
  frames: readonly LiveNetworkFrame[],
  windowSize: number,
  nodeId: string | null,
): NetworkAtlasTrackMeta | null {
  if (rect.width < 60 || rect.height < 40) return null;
  const colStart = Math.max(0, Math.min(grid.columns - 12, Math.round((rect.left - grid.originX) / grid.pitchX)));
  const colEnd = Math.max(
    colStart + 12,
    Math.min(grid.columns, Math.round((rect.left + rect.width - grid.originX) / grid.pitchX)),
  );
  const plotColumns = networkPlotColumns(colEnd - colStart, grid.pitchX);
  const baseRow = Math.max(
    4,
    Math.min(grid.rows - 2, Math.floor((rect.top + rect.height - SLAT_HEIGHT - grid.originY) / grid.pitchY)),
  );
  const baseLineY = grid.originY + baseRow * grid.pitchY + SLAT_HEIGHT;
  const plotMinY = rect.top + HEADROOM;
  const barRows = Math.max(4, Math.floor((baseLineY - SLAT_HEIGHT - plotMinY) / grid.pitchY) + 1);
  const topRow = Math.max(0, baseRow - barRows + 1);
  const barTopY = grid.originY + topRow * grid.pitchY;
  const barMidY = grid.originY + (baseRow - Math.round(barRows * 0.5) + 1) * grid.pitchY;
  const guideStartX = Math.max(0, grid.originX + colStart * grid.pitchX);
  const guideEndX = Math.max(guideStartX, grid.originX + (colStart + plotColumns) * grid.pitchX - GAP_X + 4);
  const sampled = sampleLiveNetworkWindow(frames, windowSize, plotColumns, nodeId);
  const count = Math.min(windowSize, frames.length);
  const visibleColumns = Math.min(plotColumns, windowSize);
  const firstColumn = plotColumns - visibleColumns;
  const scale = windowSize > 1 ? (visibleColumns - 1) / (windowSize - 1) : 0;
  const startOffset = count > 0 ? firstColumn + Math.round((windowSize - count) * scale) : plotColumns;
  const absStartX = grid.originX + (colStart + startOffset) * grid.pitchX;
  const up = direction === 'up';
  return {
    direction,
    rect,
    colStart,
    colEnd,
    plotColumns,
    baseRow,
    topRow,
    barRows,
    samples: up ? sampled.upSamples : sampled.downSamples,
    times: up ? sampled.upTimes : sampled.downTimes,
    max: up ? sampled.upMax : sampled.downMax,
    barTopY,
    barMidY,
    baseLineY,
    guideStartX,
    guideEndX,
    startX: Math.max(0, absStartX - rect.left),
    rightInset: Math.max(0, Math.round(rect.left + rect.width - guideEndX)),
    tickTops: networkValueTickTops(barTopY - rect.top, barMidY - rect.top, 0),
    startLabel: sampled.startLabel,
    endLabel: sampled.endLabel,
  };
}

export function fallbackNetworkTrackRects(
  width: number,
  height: number,
): { upRect: NetworkTrackRect; downRect: NetworkTrackRect } {
  const padX = 16;
  const trackWidth = Math.max(60, width - padX * 2);
  const topOffset = 68;
  const gap = 24;
  const trackHeight = Math.max(44, Math.floor((height - topOffset - gap - 22) * 0.5));
  return {
    upRect: { left: padX, top: topOffset, width: trackWidth, height: trackHeight },
    downRect: { left: padX, top: topOffset + trackHeight + gap, width: trackWidth, height: trackHeight },
  };
}

export function measureNetworkTrackRects(
  upStage: HTMLElement,
  downStage: HTMLElement,
  host: HTMLElement,
  width: number,
  height: number,
): { upRect: NetworkTrackRect; downRect: NetworkTrackRect } {
  const hostRect = host.getBoundingClientRect();
  const scaleX = host.offsetWidth > 0 && hostRect.width > 0 ? host.offsetWidth / hostRect.width : 1;
  const scaleY = host.offsetHeight > 0 && hostRect.height > 0 ? host.offsetHeight / hostRect.height : 1;
  const read = (el: HTMLElement): NetworkTrackRect | null => {
    const elRect = el.getBoundingClientRect();
    const measuredW = el.offsetWidth || elRect.width;
    const measuredH = el.offsetHeight || elRect.height;
    if (measuredW < 60 || measuredH < 40) return null;
    const left = elRect.width > 0 && hostRect.width > 0 ? (elRect.left - hostRect.left) * scaleX : el.offsetLeft;
    const top = elRect.height > 0 && hostRect.height > 0 ? (elRect.top - hostRect.top) * scaleY : el.offsetTop;
    return { left, top, width: measuredW, height: measuredH };
  };
  const upRect = read(upStage);
  const downRect = read(downStage);
  if (!upRect || !downRect) return fallbackNetworkTrackRects(width, height);
  // In unstyled test DOMs both stages can report identical rects; fall back to stacked geometry.
  if (Math.abs(upRect.left - downRect.left) < 1 && Math.abs(upRect.top - downRect.top) < 1) {
    return fallbackNetworkTrackRects(width, height);
  }
  return { upRect, downRect };
}

export function layoutNetworkAtlas({
  width,
  height,
  upRect,
  downRect,
  frames,
  windowFrames,
  nodeId = null,
  edgeFade = false,
}: NetworkAtlasOptions): NetworkAtlasMeta | null {
  if (width < 120 || height < 80) return null;
  const columns = Math.max(20, Math.round(width / (SLAT_WIDTH + GAP_X)));
  const pitchX = width / columns;
  const pitchY = SLAT_HEIGHT + GAP_Y;
  const rows = Math.max(12, Math.ceil((height + GAP_Y) / pitchY) + 1);
  const originX = (pitchX - SLAT_WIDTH) * 0.5;
  const originY = (height - (rows * pitchY - GAP_Y)) * 0.5;
  const grid = { columns, rows, originX, originY, pitchX, pitchY };
  const windowSize = windowFrames ?? liveNetworkWindowSize(upRect.width);
  const up = layoutTrackRegion('up', upRect, grid, frames, windowSize, nodeId);
  const down = layoutTrackRegion('down', downRect, grid, frames, windowSize, nodeId);
  if (!up || !down) return null;
  const layout = downRect.left >= upRect.left + upRect.width - 2 ? 'split' : 'stacked';
  if (layout === 'stacked' && up.barRows !== down.barRows) {
    const barRows = Math.min(up.barRows, down.barRows);
    const normalize = (track: NetworkAtlasTrackMeta): NetworkAtlasTrackMeta => {
      const topRow = track.baseRow - barRows + 1;
      const barTopY = grid.originY + topRow * grid.pitchY;
      const barMidY = grid.originY + (track.baseRow - Math.round(barRows * 0.5) + 1) * grid.pitchY;
      return {
        ...track,
        topRow,
        barRows,
        barTopY,
        barMidY,
        tickTops: networkValueTickTops(barTopY - track.rect.top, barMidY - track.rect.top, 0),
      };
    };
    return { width, height, columns, rows, originX, originY, pitchX, pitchY, layout, edgeFade, up: normalize(up), down: normalize(down) };
  }
  return { width, height, columns, rows, originX, originY, pitchX, pitchY, layout, edgeFade, up, down };
}

export function hitNetworkAtlas(x: number, y: number, meta: NetworkAtlasMeta): NetworkSlatsHover {
  if (!Number.isFinite(x) || !Number.isFinite(y) || meta.pitchX <= 0) return EMPTY_HOVER;
  for (const track of [meta.up, meta.down]) {
    if (y < track.rect.top - 4 || y > Math.max(track.baseLineY + 4, track.rect.top + track.rect.height)) {
      continue;
    }
    const trackOriginX = meta.originX + track.colStart * meta.pitchX;
    const column = Math.floor((x - trackOriginX) / meta.pitchX);
    if (column >= 0 && column < track.plotColumns) {
      return { direction: track.direction, column };
    }
  }
  return EMPTY_HOVER;
}

export function fadeNetworkAtlas(
  ctx: CanvasRenderingContext2D,
  meta: Pick<NetworkAtlasMeta, 'width' | 'height' | 'layout' | 'up' | 'down'> & { readonly edgeFade?: boolean },
  theme: ResolvedTheme,
): void {
  const { width, height, layout, up, down, edgeFade = false } = meta;
  const verticalAlpha = theme === 'dark' ? 0.38 : 0.42;
  const topEnd = edgeFade
    ? Math.min(height * 0.42, Math.max(76, Math.min(up.barTopY, down.barTopY) - 4))
    : Math.min(height, Math.max(54, Math.min(up.barTopY, down.barTopY) + 6));
  const topAlpha = edgeFade ? 0.96 : verticalAlpha;
  const bottomStart = edgeFade
    ? Math.min(height - 2, Math.max(up.baseLineY, down.baseLineY) + 4)
    : Math.min(height - 2, Math.max(up.baseLineY, down.baseLineY) + 2);
  const bottomAlpha = edgeFade ? 0.98 : verticalAlpha;
  const rightEdge = layout === 'split' ? down.rect.left + down.rect.width : up.rect.left + up.rect.width;
  const rightWidth = edgeFade
    ? Math.min(Math.max(28, width - rightEdge + 18), width * 0.14)
    : Math.min(50, width * 0.22);
  const rightAlpha = edgeFade ? 0.96 : (theme === 'dark' ? 0.28 : 0.30);
  const leftWidth = edgeFade
    ? Math.min(Math.max(24, up.rect.left + 8), width * 0.14)
    : Math.min(22, width * 0.09);
  const leftAlpha = edgeFade ? 0.96 : (theme === 'dark' ? 0.18 : 0.20);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  try {
    fillEasedVignette(ctx, 0, 0, 0, topEnd, '0, 0, 0', topAlpha, 0, 0, width, topEnd);
    if (layout === 'split') {
      const seamX = (up.rect.left + up.rect.width + down.rect.left) * 0.5;
      const leftBand = Math.min(56, Math.max(28, seamX - up.guideEndX + 18));
      const rightBand = Math.min(34, Math.max(20, down.rect.left - seamX + 20));
      const seamAlpha = theme === 'dark' ? 0.36 : 0.40;
      fillEasedVignette(ctx, seamX, 0, seamX - leftBand, 0, '0, 0, 0', seamAlpha, seamX - leftBand, 0, leftBand, height);
      fillEasedVignette(ctx, seamX, 0, seamX + rightBand, 0, '0, 0, 0', seamAlpha, seamX, 0, rightBand, height);
    } else {
      const middleStart = up.baseLineY + 2;
      const middleEnd = Math.min(height, Math.max(down.rect.top + 4, down.barTopY + 4));
      fillEasedVignette(
        ctx, 0, middleStart, 0, middleEnd, '0, 0, 0', verticalAlpha,
        0, middleStart, width, Math.max(0, middleEnd - middleStart),
      );
    }
    fillEasedVignette(
      ctx, 0, height, 0, bottomStart, '0, 0, 0', bottomAlpha,
      0, bottomStart, width, height - bottomStart,
    );
    fillEasedVignette(
      ctx, width, 0, width - rightWidth, 0, '0, 0, 0',
      rightAlpha, width - rightWidth, 0, rightWidth, height,
    );
    fillEasedVignette(
      ctx, 0, 0, leftWidth, 0, '0, 0, 0',
      leftAlpha, 0, 0, leftWidth, height,
    );
  } finally {
    ctx.restore();
  }
}

export function drawNetworkAtlas(
  ctx: CanvasRenderingContext2D,
  meta: NetworkAtlasMeta,
  theme: ResolvedTheme,
  hover: NetworkSlatsHover = EMPTY_HOVER,
): void {
  const { width, height, columns, rows, originX, originY, pitchX, pitchY, layout, up, down } = meta;
  const grid = SLAT_GRID[theme];
  const gridRgb = grid.rgb.join(', ');
  const seamX = (up.rect.left + up.rect.width + down.rect.left) * 0.5;
  const splitY = (up.baseLineY + down.rect.top) * 0.5;
  const downHeadY = Math.max(up.baseLineY + 14, down.rect.top - 26);

  ctx.clearRect(0, 0, width, height);
  for (let column = 0; column < columns; column += 1) {
    const upCol = column - up.colStart;
    const downCol = column - down.colStart;
    const upPlotted = upCol >= 0 && upCol < up.plotColumns;
    const downPlotted = downCol >= 0 && downCol < down.plotColumns;
    const upCount = upPlotted ? slatCount(up.samples[upCol], up.max, up.barRows) : 0;
    const downCount = downPlotted ? slatCount(down.samples[downCol], down.max, down.barRows) : 0;
    const upLitTop = up.baseRow - upCount + 1;
    const downLitTop = down.baseRow - downCount + 1;
    const x = originX + column * pitchX;
    const centerX = x + SLAT_WIDTH * 0.5;
    const rightFade = 0.66 + 0.34 * sgSmoothstep(width - 2, width - 44, centerX);
    const leftFade = 0.78 + 0.22 * sgSmoothstep(2, 22, centerX);
    const seamFade = layout === 'split'
      ? centerX < seamX
        ? 0.34 + 0.66 * sgSmoothstep(seamX, Math.min(seamX - 46, up.guideEndX - 6), centerX)
        : 0.34 + 0.66 * sgSmoothstep(seamX, seamX + 26, centerX)
      : 1;

    for (let row = 0; row < rows; row += 1) {
      const y = originY + row * pitchY;
      const centerY = y + SLAT_HEIGHT * 0.5;
      const inUp = upPlotted && row >= up.topRow && row <= up.baseRow;
      const inDown = downPlotted && row >= down.topRow && row <= down.baseRow;
      const litUp = inUp && row >= upLitTop;
      const litDown = inDown && row >= downLitTop;
      const lit = litUp || litDown;
      const hovered = (inUp && hover.direction === 'up' && hover.column === upCol)
        || (inDown && hover.direction === 'down' && hover.column === downCol);

      drawSlatRoundRect(ctx, x, y, SLAT_WIDTH, SLAT_HEIGHT, SLAT_RADIUS);
      if (lit) {
        const crest = litUp ? row === upLitTop : row === downLitTop;
        const latest = litUp ? upCol === up.plotColumns - 1 : downCol === down.plotColumns - 1;
        const boost = hovered ? 0.18 : latest ? 0.06 : 0;
        const attenuation = hovered ? 1 : (0.84 + 0.16 * rightFade) * (0.92 + 0.08 * leftFade);
        fillLitSlat(ctx, x, y, width, height, theme, crest, boost, attenuation);
      } else {
        const upper = layout === 'split' || centerY < splitY;
        const vertical = layout === 'split'
          ? sgSmoothstep(8, Math.max(52, Math.min(up.barTopY, down.barTopY) + 6), centerY)
          : upper
            ? sgSmoothstep(8, Math.max(52, up.barTopY + 6), centerY)
            : sgSmoothstep(downHeadY - 4, Math.max(downHeadY + 28, down.barTopY + 6), centerY);
        const bottomFade = layout === 'split'
          ? 0.28 + 0.72 * sgSmoothstep(height - 2, Math.max(up.baseLineY, down.baseLineY) - 2, centerY)
          : upper
            ? 0.30 + 0.70 * sgSmoothstep(up.baseLineY + 6, up.baseLineY - 2, centerY)
            : 0.28 + 0.72 * sgSmoothstep(height - 2, down.baseLineY - 2, centerY);
        const alpha = grid.alpha * (0.28 + 0.72 * vertical) * rightFade * leftFade * bottomFade * seamFade
          * (hovered ? 1.8 : 1);
        ctx.fillStyle = `rgba(${gridRgb}, ${alpha.toFixed(4)})`;
        ctx.fill();
      }
    }
  }
  fadeNetworkAtlas(ctx, meta, theme);
  drawGuides(ctx, [up.barTopY, up.barMidY, up.baseLineY], up.guideEndX, theme, up.guideStartX);
  drawGuides(ctx, [down.barTopY, down.barMidY, down.baseLineY], down.guideEndX, theme, down.guideStartX);
}
