import type { MapOverlapMode, NormalizedNode } from '../core/types';
import { projectNode } from '../data/world-mask';
import { clamp } from './easing';
import { drawSlatRoundRect, fillEasedVignette } from './slats';
import {
  ensurePatternWavesField,
  PATTERN_WAVES,
  type PatternWavesField,
  type WorldMapInset,
} from './world-map-field';

export function fadeWorldMap(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  if (width <= 0 || height <= 0 || typeof ctx.createLinearGradient !== 'function') return;
  const topH = Math.min(92, height * 0.28);
  const botH = Math.min(98, height * 0.3);
  const sideW = Math.min(148, width * 0.18);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  try {
    fillEasedVignette(ctx, 0, 0, 0, topH, '0, 0, 0', 0.96, 0, 0, width, topH);
    fillEasedVignette(ctx, 0, height, 0, height - botH, '0, 0, 0', 1, 0, height - botH, width, botH);
    fillEasedVignette(ctx, 0, 0, sideW, 0, '0, 0, 0', 0.96, 0, 0, sideW, height);
    fillEasedVignette(ctx, width, 0, width - sideW, 0, '0, 0, 0', 0.96, width - sideW, 0, sideW, height);
  } finally {
    ctx.restore();
  }
}

const SPIRAL_OFFSETS = [
  [0, 0], [1, 0], [0, 1], [1, 1], [-1, 0], [0, -1], [-1, 1], [1, -1],
  [-1, -1], [2, 0], [0, 2], [-2, 0], [0, -2],
] as const;

export interface MapCluster {
  readonly key: string;
  readonly xPct: number;
  readonly yPct: number;
  readonly nodes: readonly NormalizedNode[];
  readonly active: boolean;
}

export interface MapCellHit {
  readonly cx: number;
  readonly cy: number;
  readonly node: NormalizedNode;
}

export interface MapHit {
  readonly cluster: MapCluster;
  readonly cells: readonly MapCellHit[];
  readonly cx: number;
  readonly cy: number;
  readonly xPct: number;
  readonly yPct: number;
}

interface WorldMapRenderOptions {
  readonly width: number;
  readonly height: number;
  readonly clusters: readonly MapCluster[];
  readonly overlapMode: MapOverlapMode;
  readonly isLight: boolean;
  readonly showTerminator: boolean;
  readonly selectedKeys?: ReadonlySet<string>;
  readonly keyboardKey?: string | null;
  readonly nowMs?: number;
  readonly edgeFade?: boolean;
  readonly atlasInset?: WorldMapInset;
}

interface ServerCell extends MapCellHit {
  readonly index: number;
  readonly cluster: MapCluster;
  readonly rgb: readonly [number, number, number];
  readonly active: boolean;
}

export function sortNodesBySeverity(
  nodes: readonly NormalizedNode[],
): readonly NormalizedNode[] {
  return [...nodes].sort((left, right) => {
    const leftRank = !left.online ? 0 : left.cpu >= 88 ? 1 : 2;
    const rightRank = !right.online ? 0 : right.cpu >= 88 ? 1 : 2;
    return leftRank === rightRank ? right.cpu - left.cpu : leftRank - rightRank;
  });
}

export function buildMapClusters(
  nodes: readonly NormalizedNode[],
  activeNodeIds: ReadonlySet<string>,
  overlapMode: MapOverlapMode,
): readonly MapCluster[] {
  const projected = nodes.flatMap((node) => {
    if (node.lng === null || node.lat === null
      || !Number.isFinite(node.lng) || !Number.isFinite(node.lat)) return [];
    const point = projectNode(node.lng, node.lat);
    return [{ node, ...point, active: activeNodeIds.has(node.uuid) }];
  });
  if (overlapMode === 'cluster') {
    const clusters: { key: string; xPct: number; yPct: number; nodes: NormalizedNode[]; active: boolean }[] = [];
    for (const item of projected) {
      const match = clusters.find((cluster) => Math.hypot(
        item.xPct - cluster.xPct,
        (item.yPct - cluster.yPct) / 2.165,
      ) < 1.8);
      if (!match) {
        clusters.push({
          key: `c-${item.node.uuid}`,
          xPct: item.xPct,
          yPct: item.yPct,
          nodes: [item.node],
          active: item.active,
        });
        continue;
      }
      match.nodes.push(item.node);
      match.active ||= item.active;
      const points = match.nodes.map((node) => projectNode(node.lng!, node.lat!));
      match.xPct = points.reduce((sum, point) => sum + point.xPct, 0) / points.length;
      match.yPct = points.reduce((sum, point) => sum + point.yPct, 0) / points.length;
    }
    return clusters;
  }

  const coordinateGroups = new Map<string, typeof projected>();
  for (const item of projected) {
    const key = `${item.xPct.toFixed(1)},${item.yPct.toFixed(1)}`;
    const group = coordinateGroups.get(key);
    if (group) group.push(item);
    else coordinateGroups.set(key, [item]);
  }
  const clusters: MapCluster[] = [];
  for (const group of coordinateGroups.values()) {
    group.forEach((item, index) => {
      const angle = index / group.length * Math.PI * 2 - Math.PI / 2;
      const radiusX = group.length <= 2 ? 0.9 : 1.15;
      clusters.push({
        key: `s-${item.node.uuid}`,
        xPct: item.xPct + (group.length > 1 ? Math.cos(angle) * radiusX : 0),
        yPct: item.yPct + (group.length > 1 ? Math.sin(angle) * radiusX * 2.165 : 0),
        nodes: [item.node],
        active: item.active,
      });
    });
  }
  return clusters;
}

export function renderWorldMap(
  context: CanvasRenderingContext2D,
  options: WorldMapRenderOptions,
): readonly MapHit[] {
  const field = ensurePatternWavesField(
    options.width, options.height, options.isLight, options.showTerminator,
    options.nowMs, options.atlasInset,
  );
  const { cells, hits } = assignServerCells(field, options.clusters, options.overlapMode, options.isLight);
  drawBackgroundField(context, field, cells, options);
  if (options.edgeFade) fadeWorldMap(context, options.width, options.height);
  drawServerMarkers(context, field, cells, options);
  drawFocusRings(context, field, hits, options);
  return hits;
}

function assignServerCells(
  field: PatternWavesField,
  clusters: readonly MapCluster[],
  overlapMode: MapOverlapMode,
  isLight: boolean,
): { cells: ReadonlyMap<number, ServerCell>; hits: readonly MapHit[] } {
  const cells = new Map<number, ServerCell>();
  const occupied = new Set<number>();
  const hits: MapHit[] = [];
  for (const cluster of clusters) {
    const sorted = sortNodesBySeverity(cluster.nodes);
    const baseColumn = clamp(Math.round(
      ((cluster.xPct / 100 * field.mapW + field.mapX) - field.originX) / field.pitch - 0.5,
    ), 1, field.cols - 2);
    const baseRow = clamp(Math.round(
      ((cluster.yPct / 100 * field.mapH + field.mapY) - field.originY) / field.pitch - 0.5,
    ), 1, field.rows - 2);
    const count = overlapMode === 'cluster' ? Math.min(sorted.length, 4) : 1;
    const assigned: ServerCell[] = [];
    for (let index = 0; index < count; index += 1) {
      let column = baseColumn;
      let row = baseRow;
      for (const [columnOffset, rowOffset] of SPIRAL_OFFSETS) {
        const candidateColumn = clamp(baseColumn + columnOffset, 1, field.cols - 2);
        const candidateRow = clamp(baseRow + rowOffset, 1, field.rows - 2);
        const candidate = candidateRow * field.cols + candidateColumn;
        if (occupied.has(candidate)) continue;
        column = candidateColumn;
        row = candidateRow;
        occupied.add(candidate);
        break;
      }
      const cellIndex = row * field.cols + column;
      const node = sorted[index] ?? sorted[0]!;
      const cell: ServerCell = {
        index: cellIndex,
        cx: field.originX + (column + 0.5) * field.pitch,
        cy: field.originY + (row + 0.5) * field.pitch - field.lift[cellIndex]! * field.pitch,
        node,
        cluster,
        rgb: nodeStatusRgb(node, isLight),
        active: cluster.active,
      };
      cells.set(cellIndex, cell);
      assigned.push(cell);
    }
    const cx = assigned.reduce((sum, cell) => sum + cell.cx, 0) / assigned.length;
    const cy = assigned.reduce((sum, cell) => sum + cell.cy, 0) / assigned.length;
    hits.push({
      cluster,
      cells: assigned,
      cx,
      cy,
      xPct: cx / field.width * 100,
      yPct: cy / field.height * 100,
    });
  }
  return { cells, hits };
}

function nodeStatusRgb(
  node: Pick<NormalizedNode, 'online' | 'cpu'>,
  isLight: boolean,
): readonly [number, number, number] {
  if (!node.online) return isLight ? [217, 107, 99] : [218, 114, 105];
  if (node.cpu >= 88) return isLight ? [212, 154, 82] : [219, 165, 89];
  return isLight ? [86, 168, 121] : [99, 186, 137];
}

function drawBackgroundField(
  context: CanvasRenderingContext2D, field: PatternWavesField,
  serverCells: ReadonlyMap<number, ServerCell>, options: WorldMapRenderOptions,
): void {
  const light = options.isLight;
  const palette: Palette = {
    dayBase: light ? [102, 102, 116] : [192, 192, 206],
    nightBase: light ? [62, 62, 74] : [192, 192, 206],
    flatBase: light ? [68, 68, 82] : [192, 192, 206],
    accent: light ? [34, 34, 44] : [236, 236, 246],
    ocean: light ? [72, 72, 86] : [196, 196, 210],
  };
  const span = field.pitch * PATTERN_WAVES.markSize;
  for (let row = 0; row < field.rows; row += 1) {
    for (let column = 0; column < field.cols; column += 1) {
      const index = row * field.cols + column;
      if (serverCells.has(index)) continue;
      const x = field.originX + (column + 0.5) * field.pitch;
      const y = field.originY + (row + 0.5) * field.pitch - field.lift[index]! * field.pitch;
      drawFieldCell(context, field, index, x, y, span, options, palette);
    }
  }
}

function drawServerMarkers(
  context: CanvasRenderingContext2D, field: PatternWavesField,
  serverCells: ReadonlyMap<number, ServerCell>, options: WorldMapRenderOptions,
): void {
  const span = field.pitch * PATTERN_WAVES.markSize;
  const target = options.isLight ? [24, 28, 34] : [255, 255, 255];
  for (const server of serverCells.values()) {
    const highlighted = options.keyboardKey === server.cluster.key || options.selectedKeys?.has(server.cluster.key) === true;
    const mix = Math.min(1, (options.isLight ? 0 : field.emphasis[server.index]! * 0.08) + (highlighted ? 0.22 : 0));
    const scale = options.edgeFade ? (highlighted ? 1.16 : 1.08) : (highlighted ? 1.05 : 1);
    drawSquare(context, server.cx, server.cy, span * 0.5 * scale, mixColor(server.rgb, target, mix), server.active ? 1 : 0.24);
  }
}

type Palette = Readonly<Record<'dayBase' | 'nightBase' | 'flatBase' | 'accent' | 'ocean', readonly number[]>>;

function drawFieldCell(
  context: CanvasRenderingContext2D, field: PatternWavesField, index: number,
  x: number, y: number, span: number, options: WorldMapRenderOptions, palette: Palette,
): void {
  const coverage = field.land[index]!;
  const day = field.dayFactor[index]!;
  const dome = field.sunDome[index]!;
  const glow = field.termGlow[index]!;
  const emphasis = field.emphasis[index]!;
  const fade = field.fade[index]!;
  const light = options.isLight;
  if (coverage > 0.06) {
    if (!options.showTerminator) {
      const level = clamp(coverage * ((light ? 0.42 : 0.44) + (day - 0.5) * 0.14), 0, 0.88);
      drawSquare(context, x, y, span * 0.5 * Math.max(Math.sqrt(level), 0.18), palette.flatBase,
        ((light ? 0.44 : 0.32) + (light ? 0.56 : 0.68) * fade) * (light ? 0.5 : 0.46));
    } else if (light) {
      const night = 1 - day;
      const level = clamp(coverage * (0.25 + night * 0.26 + glow * 0.44), 0, 0.88);
      const base = palette.dayBase.map((c, i) => c + (palette.nightBase[i]! - c) * night);
      drawSquare(context, x, y, span * 0.5 * Math.max(Math.sqrt(level), 0.2),
        mixColor(base, palette.accent, clamp(emphasis * 0.78)),
        (0.48 + 0.52 * fade) * clamp(0.35 + night * 0.2 + glow * 0.3, 0, 0.76));
    } else {
      const level = clamp(coverage * (0.28 + day * 0.23 + dome * 0.06 + glow * 0.34), 0, 0.88);
      drawSquare(context, x, y, span * 0.5 * Math.max(Math.sqrt(level), 0.18),
        mixColor(palette.dayBase, palette.accent, clamp(emphasis * 0.68)),
        (0.3 + 0.7 * fade) * clamp(0.28 + day * 0.2 + dome * 0.05 + glow * 0.26, 0, 0.76));
    }
    return;
  }
  const oceanFade = 0.14 + 0.86 * fade;
  if (!options.showTerminator) {
    drawSquare(context, x, y, span * 0.11, palette.ocean, oceanFade * (light ? 0.08 : 0.095), 0.008);
  } else if (light) {
    const night = 1 - day;
    drawSquare(context, x, y, span * 0.5 * (0.2 + night * 0.07 + glow * 0.25),
      mixColor(palette.ocean, palette.accent, clamp(emphasis * 0.72)),
      oceanFade * clamp(0.065 + night * 0.055 + glow * 0.24, 0, 0.36), 0.008);
  } else {
    drawSquare(context, x, y, span * 0.5 * (0.22 + day * 0.07 + glow * 0.19),
      mixColor(palette.ocean, palette.accent, clamp(emphasis * 0.65)),
      oceanFade * (0.085 + day * 0.045 + glow * 0.16), 0.008);
  }
}

function mixColor(from: readonly number[], to: readonly number[], amount: number): readonly number[] {
  return from.map((channel, index) => Math.round(channel + (to[index]! - channel) * amount));
}

function drawSquare(
  context: CanvasRenderingContext2D, x: number, y: number, extent: number,
  color: readonly number[], alpha: number, minimumAlpha = 0.015,
): void {
  if (alpha < minimumAlpha) return;
  context.fillStyle = `rgba(${color[0]},${color[1]},${color[2]},${alpha.toFixed(3)})`;
  const left = x - extent;
  const top = y - extent;
  const size = extent * 2;
  const radius = extent * 0.3;
  if (typeof context.roundRect === 'function') {
    context.beginPath();
    context.roundRect(left, top, size, size, radius);
  } else {
    drawSlatRoundRect(context, left, top, size, size, radius);
  }
  context.fill();
}

function drawFocusRings(
  context: CanvasRenderingContext2D, field: PatternWavesField,
  hits: readonly MapHit[], options: WorldMapRenderOptions,
): void {
  const span = field.pitch * PATTERN_WAVES.markSize;
  for (const hit of hits) {
    if (options.keyboardKey !== hit.cluster.key && !options.selectedKeys?.has(hit.cluster.key)) continue;
    const xs = hit.cells.flatMap((cell) => [cell.cx - span * 0.5, cell.cx + span * 0.5]);
    const ys = hit.cells.flatMap((cell) => [cell.cy - span * 0.5, cell.cy + span * 0.5]);
    const pad = 2.2;
    const left = Math.min(...xs) - pad;
    const top = Math.min(...ys) - pad;
    context.save();
    context.strokeStyle = options.isLight ? 'rgba(24,27,36,0.55)' : 'rgba(255,255,255,0.65)';
    context.lineWidth = 1;
    context.beginPath();
    const width = Math.max(...xs) - Math.min(...xs) + pad * 2;
    const height = Math.max(...ys) - Math.min(...ys) + pad * 2;
    if (typeof context.roundRect === 'function') context.roundRect(left, top, width, height, 2.5);
    else context.rect(left, top, width, height);
    context.stroke();
    context.restore();
  }
}

export function hitTestMapCluster(
  hits: readonly MapHit[], x: number, y: number, radius = 12,
): MapCluster | null {
  let match: MapCluster | null = null;
  let nearest = radius;
  for (const hit of hits) for (const cell of hit.cells) {
    const distance = Math.hypot(x - cell.cx, y - cell.cy);
    if (distance < nearest) { nearest = distance; match = hit.cluster; }
  }
  return match;
}

export function hitTestMapTouch(
  hits: readonly MapHit[], x: number, y: number, radius = 24,
): readonly MapCluster[] | null {
  const matches = hits.flatMap((hit) => {
    const distance = Math.min(...hit.cells.map((cell) => Math.hypot(x - cell.cx, y - cell.cy)));
    return distance < radius ? [{ cluster: hit.cluster, distance }] : [];
  }).sort((left, right) => left.distance - right.distance);
  return matches.length > 0 ? matches.map(({ cluster }) => cluster) : null;
}
