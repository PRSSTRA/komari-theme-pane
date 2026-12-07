export type EasingFunction = (progress: number) => number;

export function clamp(value: number, minimum = 0, maximum = 1): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function sgSmoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const progress = clamp((value - edge0) / (edge1 - edge0));
  return progress * progress * (3 - 2 * progress);
}

export function createCubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): EasingFunction {
  const sampleX = (u: number): number =>
    ((1 - 3 * x2 + 3 * x1) * u + (3 * x2 - 6 * x1)) * u * u + 3 * x1 * u;
  const sampleY = (u: number): number =>
    ((1 - 3 * y2 + 3 * y1) * u + (3 * y2 - 6 * y1)) * u * u + 3 * y1 * u;
  const slopeX = (u: number): number =>
    (3 * (1 - 3 * x2 + 3 * x1) * u + 2 * (3 * x2 - 6 * x1)) * u + 3 * x1;

  return (progress: number): number => {
    if (progress <= 0) return 0;
    if (progress >= 1) return 1;
    let u = progress;
    for (let iteration = 0; iteration < 6; iteration += 1) {
      const delta = sampleX(u) - progress;
      if (Math.abs(delta) < 1e-7) return sampleY(u);
      const slope = slopeX(u);
      if (Math.abs(slope) < 1e-7) break;
      u -= delta / slope;
    }
    let low = 0;
    let high = 1;
    u = progress;
    for (let iteration = 0; iteration < 20; iteration += 1) {
      const x = sampleX(u);
      if (Math.abs(x - progress) < 1e-7) break;
      if (x < progress) low = u;
      else high = u;
      u = (low + high) * 0.5;
    }
    return sampleY(u);
  };
}

export function invertEasing(easing: EasingFunction, target: number): number {
  const clampedTarget = clamp(target);
  let low = 0;
  let high = 1;
  for (let iteration = 0; iteration < 24; iteration += 1) {
    const midpoint = (low + high) * 0.5;
    if (easing(midpoint) < clampedTarget) low = midpoint;
    else high = midpoint;
  }
  return (low + high) * 0.5;
}
