import { clamp, sgSmoothstep } from './easing';

type Rgb = readonly [number, number, number];

export interface SlatGridTheme {
  readonly rgb: Rgb;
  readonly glint: Rgb;
  readonly alpha: number;
  readonly guide: string;
  readonly vignette: string;
}

export const SLAT_GRID = {
  dark: {
    rgb: [134, 134, 144],
    glint: [166, 166, 178],
    alpha: 0.068,
    guide: 'rgba(255, 255, 255, 0.085)',
    vignette: '20, 20, 23',
  },
  light: {
    rgb: [98, 98, 112],
    glint: [68, 68, 82],
    alpha: 0.062,
    guide: 'rgba(68, 68, 86, 0.09)',
    vignette: '234, 234, 240',
  },
} as const satisfies Record<'dark' | 'light', SlatGridTheme>;

export function drawSlatRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function fillEasedVignette(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: string,
  maximumAlpha: number,
  rectX: number,
  rectY: number,
  rectWidth: number,
  rectHeight: number,
): void {
  if (maximumAlpha <= 0 || rectWidth <= 0 || rectHeight <= 0) return;
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  const stops = [
    [0, 1],
    [0.22, 0.78],
    [0.48, 0.44],
    [0.72, 0.16],
    [0.88, 0.035],
    [1, 0],
  ] as const;
  for (const [offset, alpha] of stops) {
    gradient.addColorStop(offset, `rgba(${rgb}, ${(maximumAlpha * alpha).toFixed(3)})`);
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(rectX, rectY, rectWidth, rectHeight);
}

export interface EasedVignette {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly rgb: string;
  readonly maximumAlpha: number;
  readonly rectX: number;
  readonly rectY: number;
  readonly rectWidth: number;
  readonly rectHeight: number;
}

export function applyDestinationOutVignettes(
  ctx: CanvasRenderingContext2D,
  vignettes: readonly EasedVignette[],
): void {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  try {
    for (const vignette of vignettes) {
      fillEasedVignette(
        ctx,
        vignette.x0,
        vignette.y0,
        vignette.x1,
        vignette.y1,
        vignette.rgb,
        vignette.maximumAlpha,
        vignette.rectX,
        vignette.rectY,
        vignette.rectWidth,
        vignette.rectHeight,
      );
    }
  } finally {
    ctx.restore();
  }
}

export interface SlatWave {
  readonly light: number;
  readonly tint: number;
}

export function computeSlatWave(
  centerX: number,
  centerY: number,
  width: number,
  height: number,
): SlatWave {
  const direction = (271 * Math.PI) / 180;
  const turns = [0, 0.34, -0.42, 0.78] as const;
  const lengths = [1.8, 1.15, 0.76, 0.48] as const;
  const amplitudes = [1, 0.58, 0.34, 0.18] as const;
  const shifts = [0.6, 2.1, 4.3, 1.4] as const;
  const horizon = 8;
  const vertical = clamp(centerY / height);
  const depth = (1 + horizon) / (vertical + horizon);
  const waveX = (((centerX - width * 0.5) / height) * depth) / 2.5;
  const waveY = ((depth - 1) * horizon * 2.2) / 2.5;
  const meander =
    0.55 * Math.sin((waveX * 0.23 + waveY * 0.41) * 0.9) +
    0.3 * Math.sin((waveX * -0.37 + waveY * 0.19) * 1.4);
  let waveHeight = 0;
  let amplitudeTotal = 0;
  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index]!;
    const length = lengths[index]!;
    const amplitude = amplitudes[index]!;
    const angle = direction + turn;
    const waveNumber = (Math.PI * 2) / length;
    const theta =
      waveNumber * (waveX * Math.cos(angle) + waveY * Math.sin(angle)) +
      shifts[index]! +
      meander * (0.6 + 0.3 * index);
    waveHeight += amplitude * Math.cos(theta);
    amplitudeTotal += amplitude;
  }
  const level = clamp(0.5 + (0.5 * waveHeight) / (amplitudeTotal * 0.85));
  const crest = sgSmoothstep(0.6, 1, level);
  const glint = crest * crest * 0.8;
  return {
    light: clamp(Math.pow(level, 0.7) + glint * 0.8, 0.35, 1),
    tint: clamp(glint * 1.4),
  };
}
