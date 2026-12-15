import { parseColor, parseCssAngle, wrapHue } from './color';

export type GradientStop = { color: string; position: number };
export type GradientKind = 'linear' | 'radial' | 'conic';
// Keep the inactive geometry while switching kinds in the picker.
export type Gradient = {
  kind: GradientKind;
  angle: number;
  center: [number, number];
  shape: 'circle' | 'ellipse';
  stops: GradientStop[];
};
export const DEFAULT_GRADIENT = 'linear-gradient(90deg, #2b3a67, #ffcf8b)';

/** A bare string must infer the same control both at runtime and after a source edit. */
export function isColorValue(value: string): boolean {
  return value !== 'transparent' && !!(parseColor(value) || parseGradient(value));
}

// Keep existing explicit color strings (including CSS variables) usable.
export function acceptsFill(value: unknown, allowGradient = true): value is string {
  if (typeof value !== 'string' || /^\s*url\s*\(/i.test(value)) return false;
  return !/^\s*[\w-]*gradient\s*\(/i.test(value) || (allowGradient && !!parseGradient(value));
}

function percentage(token: string): number | undefined {
  if (!/^(?:\d+\.?\d*|\.\d+)%$/.test(token)) return;
  const value = parseFloat(token);
  if (value <= 100) return value;
}

function parseCenter(text: string): Gradient['center'] | undefined {
  const [a, b, extra] = text.split(' ');
  if (extra) return;
  const x = (token: string) => token === 'left' ? 0 : token === 'right' ? 100 : token === 'center' ? 50 : percentage(token);
  const y = (token: string) => token === 'top' ? 0 : token === 'bottom' ? 100 : token === 'center' ? 50 : percentage(token);
  if ((a === 'top' || a === 'bottom') && (!b || ['left', 'center', 'right'].includes(b))) return [x(b ?? 'center')!, y(a)!];
  const left = x(a), top = y(b ?? 'center');
  if (left !== undefined && top !== undefined) return [left, top];
}

// Split only at the outer commas to support both modern functions and rgb(r, g, b).
export function parseGradient(value: unknown): Gradient | undefined {
  if (typeof value !== 'string') return;
  const match = /^(linear|radial|conic)-gradient\(([\s\S]+)\)$/i.exec(value.trim());
  if (!match) return;
  const kind = match[1].toLowerCase() as GradientKind;
  const body = match[2];
  const parts: string[] = [];
  let start = 0, depth = 0;
  for (let i = 0; i < body.length; i++) {
    const char = body[i];
    if (char === '(') depth++;
    if (char === ')' && --depth < 0) return;
    if (!depth && char === ',') {
      parts.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(body.slice(start).trim());
  if (depth || !parts[0]) return;

  let angle = kind === 'linear' ? 180 : 0;
  let center: Gradient['center'] = [50, 50];
  let shape: Gradient['shape'] = 'ellipse';
  const header = parts[0].toLowerCase().replace(/\s+/g, ' ');
  if (kind === 'linear') {
    const direction = ['to top', 'to right', 'to bottom', 'to left'].indexOf(header);
    const degrees = direction >= 0 ? direction * 90 : parseCssAngle(header);
    if (degrees !== null) {
      angle = degrees;
      parts.shift();
    }
  } else {
    const geometry = kind === 'radial'
      ? /^(?:(circle|ellipse)(?: |$))?(?:at (.+))?$/.exec(header)
      : /^(?:from (\S+)(?: |$))?(?:at (.+))?$/.exec(header);
    if (geometry) {
      if (kind === 'radial' && geometry[1] === 'circle') shape = 'circle';
      if (kind === 'conic' && geometry[1]) {
        const degrees = parseCssAngle(geometry[1]);
        if (degrees === null) return;
        angle = degrees;
      }
      if (geometry[2]) {
        const position = parseCenter(geometry[2]);
        if (!position) return;
        center = position;
      }
      parts.shift();
    }
  }
  if (parts.length < 2) return;
  if (angle < 0 || angle > 360) angle = wrapHue(angle);

  const stops: GradientStop[] = [];
  let previous = 0;
  for (const [i, part] of parts.entries()) {
    const suffix = /\s+(\S+)$/.exec(part);
    const token = suffix?.[1];
    let explicit = token && token.endsWith('%') ? percentage(token) : undefined;
    if (token && kind === 'conic' && explicit === undefined) {
      const degrees = parseCssAngle(token);
      if (degrees !== null) explicit = degrees / 360 * 100;
    }
    const color = explicit === undefined ? part : part.slice(0, suffix!.index);
    if (!parseColor(color)) return;
    const position = explicit ?? (!i ? 0 : i === parts.length - 1 ? 100 : NaN);
    if (position < 0 || position > 100) return;
    stops.push({ color, position });
    if (i && Number.isFinite(position)) {
      const from = stops[previous].position;
      if (position < from) return;
      for (let j = previous + 1; j < i; j++) {
        stops[j].position = from + (position - from) * (j - previous) / (i - previous);
      }
      previous = i;
    }
  }
  return { kind, angle, center, shape, stops };
}

function stopCSS(stops: GradientStop[]) {
  return stops.map(s => `${s.color} ${+s.position.toFixed(4)}%`).join(', ');
}

export function rampCSS(stops: GradientStop[]): string {
  return `linear-gradient(90deg, ${stopCSS(stops)})`;
}

export function gradientCSS({ kind, angle, center, shape, stops }: Gradient): string {
  const origin = `at ${center[0]}% ${center[1]}%`;
  const geometry = kind === 'linear' ? `${angle}deg`
    : kind === 'radial' ? `${shape} ${origin}` : `from ${angle}deg ${origin}`;
  return `${kind}-gradient(${geometry}, ${stopCSS(stops)})`;
}
