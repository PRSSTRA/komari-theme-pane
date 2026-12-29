import { clamp, sgSmoothstep } from './easing';
import { SLAT_GRID, computeSlatWave, drawSlatRoundRect } from './slats';

export const BREATH_PERIOD_MS = 2800;
export const DOT_INTRO_DELAY_MS = 60;
export const DOT_INTRO_DURATION_MS = 680;
export const LABEL_INTRO_DELAY_MS = 140;
export const LABEL_INTRO_DURATION_MS = 620;
export const REDUCED_MOTION_PULSE = 0.55;
export const DOT_SIZE = 6;
export const DOT_RADIUS = 1.5;
export const MAX_HALO_RADIUS = 64;
export const HALO_FALLBACK_STOPS = 12;

const INNER_SIGMA = 9.5;
const OUTER_SIGMA = 22.0;
const EDGE_FADE_START = 0.72;
const SLAT_SIZE = 5.5;
const SLAT_PITCH_X = 8.0;
const SLAT_PITCH_Y = 7.3;
const SLAT_RADIUS = Math.max(0.6, 0.25 * SLAT_SIZE * 0.5);
const SLAT_DITHER_AMP = 0.0035;
const SLAT_DITHER_RAMP = 0.012;
const MAX_SLAT_RADIUS_X = 185;
const MAX_SLAT_RADIUS_Y = 145;
export const LOADING_HALF_WIDTH = MAX_SLAT_RADIUS_X + SLAT_SIZE;
export const LOADING_HALF_HEIGHT = MAX_SLAT_RADIUS_Y + SLAT_SIZE;

export interface LoadingBreathFrame {
  readonly width: number;
  readonly height: number;
  readonly dotX: number;
  readonly dotY: number;
  readonly isDark: boolean;
  readonly pulse: number;
  readonly intro?: number;
  readonly dpr?: number;
}

type Rgb = readonly [number, number, number];

interface ThemePalette {
  readonly dotDim: Rgb;
  readonly dotDimAlpha: number;
  readonly dotPeak: Rgb;
  readonly dotPeakAlpha: number;
  readonly haloRgb: Rgb;
  readonly innerMinAlpha: number;
  readonly innerMaxAlpha: number;
  readonly outerMinAlpha: number;
  readonly outerMaxAlpha: number;
  readonly slatPeakAlpha: number;
}

// Balanced neutral halo RGB keeps R/G/B stepping equally against the background to avoid chroma banding.
const PALETTE: Readonly<Record<'dark' | 'light', ThemePalette>> = {
  dark: {
    dotDim: [166, 168, 178],
    dotDimAlpha: 0.28,
    dotPeak: [226, 228, 236],
    dotPeakAlpha: 0.9,
    haloRgb: [255, 255, 255],
    innerMinAlpha: 0.02,
    innerMaxAlpha: 0.135,
    outerMinAlpha: 0.006,
    outerMaxAlpha: 0.048,
    slatPeakAlpha: 0.105,
  },
  light: {
    dotDim: [108, 110, 122],
    dotDimAlpha: 0.24,
    dotPeak: [68, 70, 82],
    dotPeakAlpha: 0.86,
    haloRgb: [76, 76, 84],
    innerMinAlpha: 0.018,
    innerMaxAlpha: 0.11,
    outerMinAlpha: 0.005,
    outerMaxAlpha: 0.038,
    slatPeakAlpha: 0.095,
  },
};

interface HaloSprite {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly imageData: ImageData;
  readonly innerProfile: Float32Array;
  readonly outerProfile: Float32Array;
  readonly ign: Float32Array;
  readonly size: number;
  readonly halfSize: number;
  readonly dpr: number;
  isDark: boolean | null;
}

let cachedSprite: HaloSprite | null = null;
let spriteUnavailable = false;

export function sampleBreathPulse(elapsedMs: number): number {
  const normalized = ((elapsedMs % BREATH_PERIOD_MS) + BREATH_PERIOD_MS) % BREATH_PERIOD_MS;
  const phase = normalized / BREATH_PERIOD_MS;
  const wave = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
  // Power shaping keeps the trough calm and unhurried while rising gently to peak brightness.
  return Math.pow(wave, 1.5);
}

export function sampleDotIntro(elapsedMs: number): number {
  if (elapsedMs <= DOT_INTRO_DELAY_MS) return 0;
  return sgSmoothstep(0, 1, (elapsedMs - DOT_INTRO_DELAY_MS) / DOT_INTRO_DURATION_MS);
}

export function sampleLabelIntro(elapsedMs: number): number {
  if (elapsedMs <= LABEL_INTRO_DELAY_MS) return 0;
  return sgSmoothstep(0, 1, (elapsedMs - LABEL_INTRO_DELAY_MS) / LABEL_INTRO_DURATION_MS);
}

export function interleavedGradientNoise(x: number, y: number): number {
  const dot = 0.06711056 * x + 0.00583715 * y;
  const inner = dot - Math.floor(dot);
  const wave = 52.9829189 * inner;
  return wave - Math.floor(wave);
}

export function evaluateHaloProfile(distance: number): { readonly inner: number; readonly outer: number } {
  const t = distance / MAX_HALO_RADIUS;
  if (t >= 1) return { inner: 0, outer: 0 };
  const edgeFade = 1 - sgSmoothstep(EDGE_FADE_START, 1, t);
  const d2 = distance * distance;
  return {
    inner: Math.exp(-0.5 * d2 / (INNER_SIGMA * INNER_SIGMA)) * edgeFade,
    outer: Math.exp(-0.5 * d2 / (OUTER_SIGMA * OUTER_SIGMA)) * edgeFade,
  };
}

export function quantizeDitheredAlpha(normalizedAlpha: number, noise: number): number {
  const raw = normalizedAlpha * 255;
  if (raw <= 0.001) return 0;
  return Math.min(255, Math.max(0, Math.floor(raw + noise)));
}

function lerp(from: number, to: number, progress: number): number {
  return from + (to - from) * progress;
}

function ensureHaloSprite(dpr: number): HaloSprite | null {
  if (spriteUnavailable || typeof document === 'undefined') return null;
  if (cachedSprite && cachedSprite.dpr === dpr) return cachedSprite;
  const canvas = document.createElement('canvas');
  let offCtx: CanvasRenderingContext2D | null = null;
  try {
    offCtx = canvas.getContext('2d');
  } catch {
    spriteUnavailable = true;
    return null;
  }
  if (!offCtx || typeof offCtx.createImageData !== 'function' || typeof offCtx.putImageData !== 'function') {
    spriteUnavailable = true;
    return null;
  }
  const halfSize = Math.ceil((MAX_HALO_RADIUS + 1) * dpr);
  const size = halfSize * 2 + 1;
  canvas.width = size;
  canvas.height = size;
  const imageData = offCtx.createImageData(size, size);
  const count = size * size;
  const innerProfile = new Float32Array(count);
  const outerProfile = new Float32Array(count);
  const ign = new Float32Array(count);
  for (let py = 0; py < size; py += 1) {
    const dy = (py - halfSize) / dpr;
    const rowOffset = py * size;
    for (let px = 0; px < size; px += 1) {
      const dx = (px - halfSize) / dpr;
      const idx = rowOffset + px;
      const profile = evaluateHaloProfile(Math.hypot(dx, dy));
      innerProfile[idx] = profile.inner;
      outerProfile[idx] = profile.outer;
      ign[idx] = interleavedGradientNoise(px, py);
    }
  }
  cachedSprite = {
    canvas,
    ctx: offCtx,
    imageData,
    innerProfile,
    outerProfile,
    ign,
    size,
    halfSize,
    dpr,
    isDark: null,
  };
  return cachedSprite;
}

function drawDitheredHalo(
  ctx: CanvasRenderingContext2D,
  frame: LoadingBreathFrame,
  palette: ThemePalette,
  innerAlpha: number,
  outerAlpha: number,
  dpr: number,
): boolean {
  if (typeof ctx.drawImage !== 'function') return false;
  const sprite = ensureHaloSprite(dpr);
  if (!sprite) return false;
  const data = sprite.imageData.data;
  if (sprite.isDark !== frame.isDark) {
    const [red, green, blue] = palette.haloRgb;
    for (let p = 0; p < data.length; p += 4) {
      data[p] = red;
      data[p + 1] = green;
      data[p + 2] = blue;
    }
    sprite.isDark = frame.isDark;
  }
  const { innerProfile, outerProfile, ign } = sprite;
  for (let i = 0; i < ign.length; i += 1) {
    const combined = innerAlpha * innerProfile[i]! + outerAlpha * outerProfile[i]!;
    data[i * 4 + 3] = quantizeDitheredAlpha(combined, ign[i]!);
  }
  sprite.ctx.putImageData(sprite.imageData, 0, 0);
  const drawX = (Math.round(frame.dotX * dpr) - sprite.halfSize) / dpr;
  const drawY = (Math.round(frame.dotY * dpr) - sprite.halfSize) / dpr;
  const drawSize = sprite.size / dpr;
  const previousSmoothing = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = false;
  try {
    ctx.drawImage(sprite.canvas, drawX, drawY, drawSize, drawSize);
  } finally {
    ctx.imageSmoothingEnabled = previousSmoothing;
  }
  return true;
}

function drawFallbackHalo(
  ctx: CanvasRenderingContext2D,
  frame: LoadingBreathFrame,
  palette: ThemePalette,
  innerAlpha: number,
  outerAlpha: number,
): void {
  const [red, green, blue] = palette.haloRgb;
  const gradient = ctx.createRadialGradient(frame.dotX, frame.dotY, 0, frame.dotX, frame.dotY, MAX_HALO_RADIUS);
  for (let stop = 0; stop <= HALO_FALLBACK_STOPS; stop += 1) {
    const offset = stop / HALO_FALLBACK_STOPS;
    const profile = evaluateHaloProfile(offset * MAX_HALO_RADIUS);
    const alpha = clamp(innerAlpha * profile.inner + outerAlpha * profile.outer, 0, 1);
    gradient.addColorStop(offset, `rgba(${red}, ${green}, ${blue}, ${alpha.toFixed(4)})`);
  }
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(frame.dotX, frame.dotY, MAX_HALO_RADIUS, 0, Math.PI * 2);
  ctx.fill();
}

function drawBackgroundSlats(
  ctx: CanvasRenderingContext2D,
  frame: LoadingBreathFrame,
  palette: ThemePalette,
  pulse: number,
  intro: number,
): void {
  const reveal = Math.pow(pulse, 1.35) * intro;
  if (reveal <= 0.003) return;
  const radiusX = clamp(frame.width * 0.22, 125, MAX_SLAT_RADIUS_X);
  const radiusY = clamp(frame.height * 0.22, 105, MAX_SLAT_RADIUS_Y);
  const maxCol = Math.ceil(radiusX / SLAT_PITCH_X);
  const maxRow = Math.ceil(radiusY / SLAT_PITCH_Y);
  const grid = SLAT_GRID[frame.isDark ? 'dark' : 'light'];
  const half = SLAT_SIZE * 0.5;
  for (let col = -maxCol; col <= maxCol; col += 1) {
    const cx = frame.dotX + col * SLAT_PITCH_X;
    if (cx < -SLAT_SIZE || cx > frame.width + SLAT_SIZE) continue;
    const nx = (cx - frame.dotX) / radiusX;
    for (let row = -maxRow; row <= maxRow; row += 1) {
      if (col === 0 && row === 0) continue;
      const cy = frame.dotY + row * SLAT_PITCH_Y;
      if (cy < -SLAT_SIZE || cy > frame.height + SLAT_SIZE) continue;
      const ny = (cy - frame.dotY) / radiusY;
      const normDist = Math.hypot(nx, ny);
      if (normDist >= 1) continue;
      const falloff = Math.pow(1 - sgSmoothstep(0, 1, normDist), 1.9);
      const wave = computeSlatWave(cx, cy, frame.width, frame.height);
      const texture = 0.84 + 0.16 * wave.light;
      const baseAlpha = palette.slatPeakAlpha * reveal * falloff * texture;
      if (baseAlpha <= 0.002) continue;
      const dither = (interleavedGradientNoise(col + 100, row + 100) - 0.5) * 2
        * SLAT_DITHER_AMP * Math.min(1, baseAlpha / SLAT_DITHER_RAMP);
      const alpha = clamp(baseAlpha + dither, 0, 1);
      if (alpha <= 0.002) continue;
      drawSlatRoundRect(ctx, cx - half, cy - half, SLAT_SIZE, SLAT_SIZE, SLAT_RADIUS);
      ctx.fillStyle = `rgba(${grid.rgb[0]}, ${grid.rgb[1]}, ${grid.rgb[2]}, ${alpha.toFixed(4)})`;
      ctx.fill();
    }
  }
}

export function drawLoadingBreathFrame(
  ctx: CanvasRenderingContext2D,
  frame: LoadingBreathFrame,
): void {
  if (frame.width <= 0 || frame.height <= 0) return;
  const pulse = clamp(frame.pulse, 0, 1);
  const dpr = Number.isFinite(frame.dpr) && frame.dpr! > 0 ? Math.min(frame.dpr!, 2) : 1;
  const palette = PALETTE[frame.isDark ? 'dark' : 'light'];

  ctx.clearRect(frame.dotX - LOADING_HALF_WIDTH, frame.dotY - LOADING_HALF_HEIGHT,
    LOADING_HALF_WIDTH * 2, LOADING_HALF_HEIGHT * 2);
  const intro = frame.intro === undefined ? 1 : clamp(frame.intro, 0, 1);
  if (intro <= 0.001) return;
  drawBackgroundSlats(ctx, frame, palette, pulse, intro);

  const innerAlpha = lerp(palette.innerMinAlpha, palette.innerMaxAlpha, pulse) * intro;
  const outerAlpha = lerp(palette.outerMinAlpha, palette.outerMaxAlpha, pulse) * intro;
  if (!drawDitheredHalo(ctx, frame, palette, innerAlpha, outerAlpha, dpr)) {
    drawFallbackHalo(ctx, frame, palette, innerAlpha, outerAlpha);
  }

  const red = Math.round(lerp(palette.dotDim[0], palette.dotPeak[0], pulse));
  const green = Math.round(lerp(palette.dotDim[1], palette.dotPeak[1], pulse));
  const blue = Math.round(lerp(palette.dotDim[2], palette.dotPeak[2], pulse));
  const dotAlpha = lerp(palette.dotDimAlpha, palette.dotPeakAlpha, pulse) * intro;
  drawSlatRoundRect(ctx, frame.dotX - DOT_SIZE * 0.5, frame.dotY - DOT_SIZE * 0.5, DOT_SIZE, DOT_SIZE, DOT_RADIUS);
  ctx.fillStyle = `rgba(${red}, ${green}, ${blue}, ${dotAlpha.toFixed(3)})`;
  ctx.fill();
}
