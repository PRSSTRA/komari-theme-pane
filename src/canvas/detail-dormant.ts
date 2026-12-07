import type { ResolvedTheme } from '../core/types';
import { drawSlatRoundRect, fillEasedVignette, SLAT_GRID } from './slats';

interface DormantLayout {
  readonly columns: number;
  readonly rows: number;
  readonly originX: number;
  readonly originY: number;
  readonly pitchX: number;
  readonly pitchY: number;
  readonly slatWidth: number;
  readonly slatHeight: number;
  readonly radius: number;
}

export function drawDormantDetailSlats(
  ctx: CanvasRenderingContext2D,
  layout: DormantLayout,
  theme: ResolvedTheme,
): void {
  const grid = SLAT_GRID[theme];
  ctx.fillStyle = `rgba(${grid.rgb.join(', ')}, ${grid.alpha.toFixed(4)})`;
  for (let column = 0; column < layout.columns; column += 1) {
    for (let row = 0; row < layout.rows; row += 1) {
      drawSlatRoundRect(ctx, layout.originX + column * layout.pitchX, layout.originY + row * layout.pitchY,
        layout.slatWidth, layout.slatHeight, layout.radius);
      ctx.fill();
    }
  }
}

export function fadeDetailSlats(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  topEnd: number,
  bottomStart: number,
  theme: ResolvedTheme,
  middle?: { readonly start: number; readonly end: number; readonly alphaScale?: number },
): void {
  const dark = theme === 'dark';
  const leftWidth = Math.min(22, width * 0.08);
  const rightWidth = Math.min(54, width * 0.2);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  try {
    fillEasedVignette(ctx, 0, 0, 0, topEnd, '0, 0, 0', dark ? 0.38 : 0.42, 0, 0, width, topEnd);
    if (middle && middle.end > middle.start && (middle.alphaScale ?? 1) > 0.005) {
      fillEasedVignette(ctx, 0, middle.start, 0, middle.end, '0, 0, 0',
        (dark ? 0.38 : 0.40) * (middle.alphaScale ?? 1), 0, middle.start, width, middle.end - middle.start);
    }
    fillEasedVignette(ctx, 0, 0, leftWidth, 0, '0, 0, 0', dark ? 0.20 : 0.22,
      0, 0, leftWidth, height);
    fillEasedVignette(ctx, 0, height, 0, bottomStart, '0, 0, 0', dark ? 0.36 : 0.40,
      0, bottomStart, width, height - bottomStart);
    fillEasedVignette(ctx, width, 0, width - rightWidth, 0, '0, 0, 0', dark ? 0.36 : 0.40,
      width - rightWidth, 0, rightWidth, height);
  } finally {
    ctx.restore();
  }
}
