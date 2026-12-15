import type { EasingConfig } from './store/DialStore';

export type BezierPoints = EasingConfig['ease'];
export type GraphPoint = { x: number; y: number };

const MIN_Y = -1;
const MAX_Y = 2;
const clampY = (value: number) => Math.max(MIN_Y, Math.min(MAX_Y, value));

export const easingPresets: Record<string, BezierPoints> = {
  linear: [0, 0, 1, 1],
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.42, 0, 0.58, 1],
};

export function formatEase(ease: BezierPoints): string {
  return ease.join(', ');
}

export function parseEase(text: string): BezierPoints | null {
  const parts = text.split(',').map(part => part.trim());
  if (parts.length !== 4 || parts.some(part => !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(part))) return null;
  const values = parts.map(Number);
  if (!values.every(Number.isFinite) || values[0] < 0 || values[0] > 1 || values[2] < 0 || values[2] > 1) return null;
  values[1] = clampY(values[1]);
  values[3] = clampY(values[3]);
  return values as BezierPoints;
}

/** Defensive rendering for externally supplied values; valid overshoot is never clamped. */
export function normalizeEase(ease: BezierPoints): BezierPoints {
  return ease.map((value, index) => {
    const finite = Number.isFinite(value) ? value : (index < 2 ? 0 : 1);
    return index % 2 === 0 ? Math.max(0, Math.min(1, finite)) : finite;
  }) as BezierPoints;
}

/** Give the unit curve two thirds of the plot height, leaving space for overshoot.
 * During a drag the initial points determine the axes until release. */
export function fitEasingGraph(ease: BezierPoints, width: number, height: number, basis = ease) {
  const value = normalizeEase(ease);
  const inset = Math.min(12, width / 4, height / 4);
  const span = width - 2 * Math.min(width / 10, 24);
  const min = Math.min(0, basis[1], basis[3]);
  const max = Math.max(1, basis[1], basis[3]);
  const scale = { x: span, y: Math.min(height * 2 / 3, (height - 2 * inset) / (max - min)) };
  const baseline = Math.max(inset + max * scale.y,
    Math.min((height + scale.y) / 2, height - inset + min * scale.y));
  const project = (x: number, y: number): GraphPoint => ({
    x: (width - span) / 2 + x * scale.x,
    y: baseline - y * scale.y,
  });
  return { scale, start: project(0, 0), end: project(1, 1), handles: [project(value[0], value[1]), project(value[2], value[3])] };
}

/** Deltas use the pointer-down scale so refitting the display cannot amplify a drag. */
export function moveEasingHandle(ease: BezierPoints, handle: 0 | 1, dx: number, dy: number, scale: GraphPoint): BezierPoints {
  const next = [...ease] as BezierPoints;
  if (!Number.isFinite(scale.x) || !Number.isFinite(scale.y) || scale.x <= 0 || scale.y <= 0) return next;
  const index = handle * 2;
  const x = ease[index] + dx / scale.x;
  const y = ease[index + 1] - dy / scale.y;
  if (dx !== 0) next[index] = Number(Math.max(0, Math.min(1, x)).toFixed(2));
  if (dy !== 0 && Number.isFinite(y)) next[index + 1] = Number(clampY(y).toFixed(2));
  return next;
}

export function easingHandleFromKey(ease: BezierPoints, handle: 0 | 1, key: string, shift: boolean): BezierPoints | undefined {
  const delta = shift ? 0.1 : 0.01;
  const scale = { x: 1, y: 1 };
  if (key === 'ArrowLeft') return moveEasingHandle(ease, handle, -delta, 0, scale);
  if (key === 'ArrowRight') return moveEasingHandle(ease, handle, delta, 0, scale);
  if (key === 'ArrowUp') return moveEasingHandle(ease, handle, 0, -delta, scale);
  if (key === 'ArrowDown') return moveEasingHandle(ease, handle, 0, delta, scale);
}
