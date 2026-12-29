import { clamp, sgSmoothstep } from './easing';
import { sampleWorldLand } from '../data/world-mask';

export const WORLD_MAP_ASPECT = 1024 / 473;

export const PATTERN_WAVES = {
  spacing: 5,
  markSize: 0.95,
  depth: 0.95,
  shine: 0.75,
  scale: 3,
  fadeSize: 0.45,
} as const;

export interface SolarSubpoint {
  readonly declRad: number;
  readonly subsolarLngRad: number;
}

export interface WorldMapInset {
  readonly top: number;
  readonly bottom: number;
  readonly x: number;
  readonly pitch?: number;
}

export interface PatternWavesField {
  readonly key: string;
  readonly width: number;
  readonly height: number;
  readonly mapX: number;
  readonly mapY: number;
  readonly mapW: number;
  readonly mapH: number;
  readonly cols: number;
  readonly rows: number;
  readonly originX: number;
  readonly originY: number;
  readonly pitch: number;
  readonly land: Float32Array;
  readonly dayFactor: Float32Array;
  readonly sunDome: Float32Array;
  readonly termGlow: Float32Array;
  readonly emphasis: Float32Array;
  readonly fade: Float32Array;
  readonly lift: Float32Array;
}

export type RgbColor = readonly [number, number, number];
export type WorldMapPalette = Readonly<Record<'dayBase' | 'nightBase' | 'flatBase' | 'accent' | 'ocean', RgbColor>>;

export interface FieldCellStyle {
  readonly extent: number;
  readonly color: RgbColor;
  readonly alpha: number;
  readonly minimumAlpha: number;
}

const LIGHT_PALETTE: WorldMapPalette = {
  dayBase: [76, 80, 96],
  nightBase: [50, 54, 68],
  flatBase: [64, 68, 82],
  accent: [40, 44, 58],
  ocean: [86, 90, 106],
};

const DARK_PALETTE: WorldMapPalette = {
  dayBase: [192, 192, 206],
  nightBase: [192, 192, 206],
  flatBase: [192, 192, 206],
  accent: [236, 236, 246],
  ocean: [196, 196, 210],
};

export function getWorldMapPalette(isLight: boolean): WorldMapPalette {
  return isLight ? LIGHT_PALETTE : DARK_PALETTE;
}

export function mixRgb(from: RgbColor, to: RgbColor, amount: number): RgbColor {
  return [
    Math.round(from[0] + (to[0] - from[0]) * amount),
    Math.round(from[1] + (to[1] - from[1]) * amount),
    Math.round(from[2] + (to[2] - from[2]) * amount),
  ];
}

export function resolveFieldCellStyle(
  field: PatternWavesField,
  index: number,
  span: number,
  isLight: boolean,
  showTerminator: boolean,
  palette: WorldMapPalette,
): FieldCellStyle {
  const coverage = field.land[index]!;
  const day = field.dayFactor[index]!;
  const dome = field.sunDome[index]!;
  const glow = field.termGlow[index]!;
  const emphasis = field.emphasis[index]!;
  const fade = field.fade[index]!;
  if (coverage > 0.06) {
    if (!showTerminator) {
      const level = clamp(coverage * ((isLight ? 0.42 : 0.44) + (day - 0.5) * 0.14), 0, 0.88);
      return {
        extent: span * 0.5 * Math.max(Math.sqrt(level), 0.18),
        color: palette.flatBase,
        alpha: ((isLight ? 0.44 : 0.32) + (isLight ? 0.56 : 0.68) * fade) * (isLight ? 0.5 : 0.46),
        minimumAlpha: 0.015,
      };
    }
    if (isLight) {
      const night = 1 - day;
      const level = clamp(coverage * (0.40 + night * 0.14 + glow * 0.18), 0, 0.86);
      const base = mixRgb(palette.dayBase, palette.nightBase, night);
      return {
        extent: span * 0.5 * Math.max(Math.sqrt(level), 0.2),
        color: mixRgb(base, palette.accent, clamp(emphasis * 0.42)),
        alpha: (0.58 + 0.42 * fade) * clamp(0.48 + night * 0.14 + glow * 0.13, 0, 0.72),
        minimumAlpha: 0.015,
      };
    }
    const level = clamp(coverage * (0.28 + day * 0.23 + dome * 0.06 + glow * 0.34), 0, 0.88);
    return {
      extent: span * 0.5 * Math.max(Math.sqrt(level), 0.18),
      color: mixRgb(palette.dayBase, palette.accent, clamp(emphasis * 0.60)),
      alpha: (0.3 + 0.7 * fade) * clamp(0.28 + day * 0.2 + dome * 0.05 + glow * 0.26, 0, 0.76),
      minimumAlpha: 0.015,
    };
  }
  const oceanFade = 0.14 + 0.86 * fade;
  if (!showTerminator) {
    return {
      extent: span * 0.11,
      color: palette.ocean,
      alpha: oceanFade * (isLight ? 0.08 : 0.095),
      minimumAlpha: 0.008,
    };
  }
  if (isLight) {
    const night = 1 - day;
    return {
      extent: span * 0.5 * (0.18 + night * 0.03 + glow * 0.13),
      color: mixRgb(palette.ocean, palette.accent, clamp(emphasis * 0.36)),
      alpha: oceanFade * clamp(0.075 + night * 0.035 + glow * 0.10, 0, 0.21),
      minimumAlpha: 0.008,
    };
  }
  return {
    extent: span * 0.5 * (0.21 + day * 0.04 + glow * 0.14),
    color: mixRgb(palette.ocean, palette.accent, clamp(emphasis * 0.50)),
    alpha: oceanFade * (0.08 + day * 0.035 + glow * 0.12),
    minimumAlpha: 0.008,
  };
}

type Gradient = readonly [number, number, number];

let cachedField: PatternWavesField | null = null;

function scramble3(ix: number, iy: number, iz: number): Gradient {
  let x = (Math.imul((ix + 4096) | 0, 1_664_525) + 1_013_904_223) >>> 0;
  let y = (Math.imul((iy + 4096) | 0, 1_664_525) + 1_013_904_223) >>> 0;
  let z = (Math.imul((iz + 4096) | 0, 1_664_525) + 1_013_904_223) >>> 0;
  x = (x + Math.imul(y, z)) >>> 0;
  y = (y + Math.imul(z, x)) >>> 0;
  z = (z + Math.imul(x, y)) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  y = (y ^ (y >>> 16)) >>> 0;
  z = (z ^ (z >>> 16)) >>> 0;
  x = (x + Math.imul(y, z)) >>> 0;
  y = (y + Math.imul(z, x)) >>> 0;
  z = (z + Math.imul(x, y)) >>> 0;
  return [
    (x & 65_535) / 32_767.5 - 1,
    (y & 65_535) / 32_767.5 - 1,
    (z & 65_535) / 32_767.5 - 1,
  ];
}

function dotLattice(
  ix: number,
  iy: number,
  iz: number,
  fx: number,
  fy: number,
  fz: number,
): number {
  const gradient = scramble3(ix, iy, iz);
  return gradient[0] * fx + gradient[1] * fy + gradient[2] * fz;
}

function pwGradientNoise(px: number, py: number, pz: number): number {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);
  const fx = px - ix;
  const fy = py - iy;
  const fz = pz - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const n000 = dotLattice(ix, iy, iz, fx, fy, fz);
  const n100 = dotLattice(ix + 1, iy, iz, fx - 1, fy, fz);
  const n010 = dotLattice(ix, iy + 1, iz, fx, fy - 1, fz);
  const n110 = dotLattice(ix + 1, iy + 1, iz, fx - 1, fy - 1, fz);
  const n001 = dotLattice(ix, iy, iz + 1, fx, fy, fz - 1);
  const n101 = dotLattice(ix + 1, iy, iz + 1, fx - 1, fy, fz - 1);
  const n011 = dotLattice(ix, iy + 1, iz + 1, fx, fy - 1, fz - 1);
  const n111 = dotLattice(ix + 1, iy + 1, iz + 1, fx - 1, fy - 1, fz - 1);
  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;
  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;
  return nxy0 + (nxy1 - nxy0) * uz;
}

export function getSolarSubpoint(nowMs: number): SolarSubpoint {
  const date = new Date(nowMs);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = (nowMs - yearStart) / 86_400_000;
  const declRad = (-23.44 * Math.PI / 180)
    * Math.cos(2 * Math.PI * (dayOfYear + 10) / 365);
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60
    + date.getUTCSeconds() / 3600;
  const longitude = ((12 - utcHours) * 15 + 540) % 360 - 180;
  return { declRad, subsolarLngRad: longitude * Math.PI / 180 };
}

export function ensurePatternWavesField(
  width: number,
  height: number,
  isLight: boolean,
  showTerminator: boolean,
  nowMs = Date.now(),
  inset?: WorldMapInset,
): PatternWavesField {
  const minuteBucket = showTerminator ? Math.floor(nowMs / 60_000) : 0;
  const insetKey = inset ? `:${inset.top},${inset.bottom},${inset.x},${inset.pitch ?? ''}` : '';
  const key = `${Math.round(width)}x${Math.round(height)}:${isLight ? 'L' : 'D'}:${showTerminator ? 'T' : 'F'}:${minuteBucket}${insetKey}`;
  if (cachedField?.key === key) return cachedField;

  const padX = inset?.x ?? 0;
  const padTop = inset?.top ?? 0;
  const padBottom = inset?.bottom ?? 0;
  const availW = Math.max(1, width - padX * 2);
  const availH = Math.max(1, height - padTop - padBottom);
  const viewAspect = availW / availH;
  const mapH = viewAspect > WORLD_MAP_ASPECT ? availH : availW / WORLD_MAP_ASPECT;
  const mapW = viewAspect > WORLD_MAP_ASPECT ? availH * WORLD_MAP_ASPECT : availW;
  const mapX = (width - mapW) * 0.5;
  const mapY = padTop + (availH - mapH) * 0.5;
  const pitch = inset?.pitch ?? PATTERN_WAVES.spacing;
  const cols = Math.ceil(width / pitch) + 1;
  const rows = Math.ceil(height / pitch) + 1;
  const originX = Math.floor((width - cols * pitch) * 0.5);
  const originY = Math.floor((height - rows * pitch) * 0.5);
  const count = cols * rows;
  const land = new Float32Array(count);
  const sinAltitude = new Float32Array(count);
  const dayFactor = new Float32Array(count);
  const sunDome = new Float32Array(count);
  const termGlow = new Float32Array(count);
  const emphasis = new Float32Array(count);
  const fade = new Float32Array(count);
  const lift = new Float32Array(count);
  const termMask = new Float32Array(count);
  const { declRad, subsolarLngRad } = getSolarSubpoint(nowMs);
  const sinDecl = Math.sin(declRad);
  const cosDecl = Math.cos(declRad);
  const noiseUnit = 520 * PATTERN_WAVES.scale;
  const edgeU = Math.min(0.06, 24 / Math.max(1, mapW));
  const edgeV = Math.min(0.08, 18 / Math.max(1, mapH));
  const widthScale = clamp((mapW / pitch) / 160, 0.58, 1.05);

  for (let row = 0; row < rows; row += 1) {
    const y = originY + (row + 0.5) * pitch;
    const yGl = height - y;
    const v = (y - mapY) / mapH;
    const maskV = sgSmoothstep(0, edgeV, v) * sgSmoothstep(1, 1 - edgeV, v);
    const latitude = clamp((26.807 - v * 48) / 0.3259, -85, 85);
    const latitudeRad = latitude * Math.PI / 180;
    const sinLat = Math.sin(latitudeRad);
    const cosLat = Math.cos(latitudeRad);
    const longitudeFactor = 1 - 0.11 * Math.pow(latitude / 90, 2);
    for (let column = 0; column < cols; column += 1) {
      const x = originX + (column + 0.5) * pitch;
      const u = (x - mapX) / mapW;
      const index = row * cols + column;
      const noise = pwGradientNoise(
        ((x - 0.5 * width) / noiseUnit) * 2.4,
        ((yGl - 0.5 * height) / noiseUnit) * 2.4,
        0,
      );
      land[index] = sampleWorldLand(u, v);
      fade[index] = sgSmoothstep(0, PATTERN_WAVES.fadeSize, yGl / height);
      if (showTerminator) {
        const maskU = sgSmoothstep(0, edgeU, u) * sgSmoothstep(1, 1 - edgeU, u);
        termMask[index] = maskU * maskV;
        const longitude = (u * 104 - 42.323) / (0.3108 * longitudeFactor) * Math.PI / 180;
        const raw = sinLat * sinDecl + cosLat * cosDecl * Math.cos(longitude - subsolarLngRad);
        sinAltitude[index] = raw + noise * 0.008;
      } else {
        dayFactor[index] = 0.5 + noise * 0.18;
        lift[index] = clamp(noise * 0.08 * PATTERN_WAVES.depth, -0.14, 0.14);
      }
    }
  }

  if (showTerminator) computeTerminator(
    cols, rows, isLight, widthScale, sinAltitude, termMask,
    dayFactor, sunDome, termGlow, emphasis, lift,
  );
  cachedField = {
    key, width, height, mapX, mapY, mapW, mapH, cols, rows, originX, originY, pitch,
    land, dayFactor, sunDome, termGlow, emphasis, fade, lift,
  };
  return cachedField;
}

function computeTerminator(
  cols: number,
  rows: number,
  isLight: boolean,
  widthScale: number,
  sinAltitude: Float32Array,
  termMask: Float32Array,
  dayFactor: Float32Array,
  sunDome: Float32Array,
  termGlow: Float32Array,
  emphasis: Float32Array,
  lift: Float32Array,
): void {
  const shineScale = clamp(PATTERN_WAVES.shine / 0.75, 0.2, 2);
  const coreWidth = (isLight ? 0.75 : 0.86) * widthScale;
  const haloWidth = (isLight ? 1.55 : 1.95) * widthScale;
  const haloStrength = isLight ? 0.14 : 0.20;
  for (let row = 0; row < rows; row += 1) {
    const up = Math.max(0, row - 1);
    const down = Math.min(rows - 1, row + 1);
    for (let column = 0; column < cols; column += 1) {
      const left = Math.max(0, column - 1);
      const right = Math.min(cols - 1, column + 1);
      const index = row * cols + column;
      const mask = termMask[index]!;
      if (mask === 0) {
        dayFactor[index] = 0.5;
        continue;
      }
      const altitude = sinAltitude[index]!;
      const dx = (sinAltitude[row * cols + right]! - sinAltitude[row * cols + left]!)
        * (column > 0 && column < cols - 1 ? 0.5 : 1);
      const dy = (sinAltitude[down * cols + column]! - sinAltitude[up * cols + column]!)
        * (row > 0 && row < rows - 1 ? 0.5 : 1);
      const distance = altitude / Math.max(Math.hypot(dx, dy), 0.0045);
      const core = Math.exp(-Math.pow(distance / coreWidth, 2));
      const glow = clamp(
        (core + Math.exp(-Math.pow(distance / haloWidth, 2)) * haloStrength) * shineScale,
      );
      const rawDayFactor = sgSmoothstep(-2.4, 3.4, distance);
      const rawSunDome = Math.pow(clamp(altitude), 0.85);
      const emphasisVal = clamp(core * (isLight ? 0.68 : 1.08) * shineScale);
      const rawLift = clamp(
        (glow * 0.24 + (rawDayFactor - 0.5) * 0.14) * PATTERN_WAVES.depth,
        -0.38,
        0.38,
      );
      dayFactor[index] = 0.5 + (rawDayFactor - 0.5) * mask;
      sunDome[index] = rawSunDome * mask;
      termGlow[index] = glow * mask;
      emphasis[index] = emphasisVal * mask;
      lift[index] = rawLift * mask;
    }
  }
}
