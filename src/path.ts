/** An open SVG path consisting of one absolute move and one or more cubic segments. */
export type PathValue = string;
export type PathConfig = {
  type: 'path';
  default?: PathValue;
  /** CSS selector of a positioned HTML container for editing directly on the artwork. */
  canvas?: string;
  /** Dimensions of the editor's coordinate system, independent of its display size. */
  width?: number;
  height?: number;
};

export type PathPoint = { x: number; y: number };
export type PathAnchor = PathPoint & { in: PathPoint; out: PathPoint };

export function isPathConfig(value: unknown): value is PathConfig {
  return typeof value === 'object' && value !== null && 'type' in value && value.type === 'path';
}

export function pathSize(spec: PathConfig) {
  const size = (n: number | undefined, fallback: number) =>
    typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : fallback;
  return { width: size(spec.width, 270), height: size(spec.height, 134) };
}

// Parse the complete value. Extracting numbers alone would silently reinterpret
// unsupported SVG commands, or accept trailing text that cannot be rendered.
export function parsePath(text: string): PathAnchor[] | null {
  if (typeof text !== 'string') return null;
  const token = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
  const space = /[ \t\n\r]*/y;
  let at = 0;
  function skip() {
    space.lastIndex = at;
    space.exec(text);
    at = space.lastIndex;
  }
  function number(allowComma: boolean) {
    skip();
    if (allowComma && text[at] === ',') { at++; skip(); }
    token.lastIndex = at;
    const match = token.exec(text);
    if (!match) return NaN;
    at = token.lastIndex;
    return Number(match[0]);
  }
  function pair(allowComma: boolean): PathPoint | null {
    const x = number(allowComma);
    const y = number(true);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }
  skip();
  if (text[at++] !== 'M') return null;
  const start = pair(false);
  if (!start) return null;
  const anchors: PathAnchor[] = [{ ...start, in: start, out: start }];
  skip();
  if (text[at] !== 'C') return null;
  while (at < text.length) {
    // SVG permits repeated coordinate sets after a single C.
    const command = text[at] === 'C';
    if (command) at++;
    const outgoing = pair(!command);
    const incoming = pair(true);
    const end = pair(true);
    if (!outgoing || !incoming || !end) return null;
    anchors[anchors.length - 1].out = outgoing;
    anchors.push({ ...end, in: incoming, out: end });
    skip();
  }
  return anchors;
}

function thousandths({ x, y }: PathPoint): PathPoint {
  return { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) };
}

export function toPathString(points: readonly PathAnchor[], map = thousandths): PathValue {
  const xy = (point: PathPoint) => {
    const { x, y } = map(point);
    return x + ' ' + y;
  };
  return points.map((p, i) => i === 0 ? 'M ' + xy(p) : 'C ' + xy(points[i - 1].out) + ' ' + xy(p.in) + ' ' + xy(p)).join(' ');
}

export function normalizePath(_spec: PathConfig, value: unknown): PathValue | undefined {
  return typeof value === 'string' && parsePath(value) ? value : undefined;
}

export function defaultPath(spec: PathConfig): PathValue {
  const initial = normalizePath(spec, spec.default);
  if (initial !== undefined) return initial;
  const { width, height } = pathSize(spec);
  const point = (x: number, y: number) => ({ x: x * width, y: y * height });
  const start = point(.06, .78), end = point(.94, .22);
  return toPathString([
    { ...start, in: start, out: point(.41, .78) },
    { ...end, in: point(.59, .22), out: end },
  ]);
}
