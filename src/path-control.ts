import { pathSize, defaultPath, parsePath, toPathString, type PathAnchor, type PathConfig, type PathPoint } from './path';
import { startPointerGesture, type StopGesture } from './pointer-gesture';
import { element, observeSize, svg, type Mounted } from './vanilla/dom';
import { mountSegmentedControl } from './vanilla/segmented';

export interface PathControlProps {
  label: string;
  spec: PathConfig;
  value: string;
  onChange: (value: string) => void;
}

type Kind = 'point' | 'in' | 'out';
type Mode = 'idle' | 'edit' | 'draw';

const lerp = (a: PathPoint, b: PathPoint, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const distance = (a: PathPoint, b: PathPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const position = (a: PathAnchor, kind: Kind) => kind === 'point' ? a : a[kind];
const mapAnchor = (a: PathAnchor, map: (p: PathPoint) => PathPoint): PathAnchor => ({ ...map(a), in: map(a.in), out: map(a.out) });

/** De Casteljau subdivision preserves the path exactly when inserting an anchor. */
function split(from: PathAnchor, to: PathAnchor, t: number) {
  const a = lerp(from, from.out, t), b = lerp(from.out, to.in, t), c = lerp(to.in, to, t);
  const d = lerp(a, b, t), e = lerp(b, c, t);
  return { fromOut: a, middle: { ...lerp(d, e, t), in: d, out: e }, toIn: c };
}

function move(points: PathAnchor[], index: number, kind: Kind, dx: number, dy: number, independent: boolean) {
  const point = points[index];
  const shift = (p: PathPoint) => ({ x: p.x + dx, y: p.y + dy });
  const result = points.slice();
  if (kind === 'point') {
    result[index] = mapAnchor(point, shift);
  } else {
    const at = shift(point[kind]);
    const next = result[index] = { ...point, [kind]: at };
    // Alt breaks the tangent. Otherwise the opposite handle keeps its length.
    const reach = distance(point, at);
    if (!independent && index > 0 && index < points.length - 1 && reach > 0) {
      const other = kind === 'in' ? 'out' : 'in';
      next[other] = lerp(point, at, -distance(point, point[other]) / reach);
    }
  }
  return result;
}

/** Least-squares fit with fixed endpoints and arc length as the parameter. */
function fitCubic(points: PathPoint[]) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + distance(points[i], points[i - 1]));
  const total = lengths[lengths.length - 1] || 1;
  const start = points[0], end = points[points.length - 1];
  let a11 = 0, a12 = 0, a22 = 0, x1 = 0, y1 = 0, x2 = 0, y2 = 0;
  const shares = lengths.map((length) => length / total);
  points.forEach((point, index) => {
    const t = shares[index];
    const b0 = (1 - t) ** 3, b1 = 3 * (1 - t) ** 2 * t, b2 = 3 * (1 - t) * t * t, b3 = t ** 3;
    const rx = point.x - b0 * start.x - b3 * end.x, ry = point.y - b0 * start.y - b3 * end.y;
    a11 += b1 * b1; a12 += b1 * b2; a22 += b2 * b2;
    x1 += b1 * rx; y1 += b1 * ry; x2 += b2 * rx; y2 += b2 * ry;
  });
  const det = a11 * a22 - a12 * a12;
  const c1 = Math.abs(det) < 1e-9 ? lerp(start, end, 1 / 3) : { x: (a22 * x1 - a12 * x2) / det, y: (a22 * y1 - a12 * y2) / det };
  const c2 = Math.abs(det) < 1e-9 ? lerp(start, end, 2 / 3) : { x: (a11 * x2 - a12 * x1) / det, y: (a11 * y2 - a12 * y1) / det };
  // Where the stroke strays furthest from this curve is where another point would help most.
  let worst = 0;
  points.forEach((point, index) => {
    const t = shares[index];
    const b0 = (1 - t) ** 3, b1 = 3 * (1 - t) ** 2 * t, b2 = 3 * (1 - t) * t * t, b3 = t ** 3;
    const on = {
      x: b0 * start.x + b1 * c1.x + b2 * c2.x + b3 * end.x,
      y: b0 * start.y + b1 * c1.y + b2 * c2.y + b3 * end.y,
    };
    const gap = distance(point, on);
    worst = Math.max(worst, gap);
  });
  return { start, c1, c2, end, worst };
}
/** A stroke to a path: as few points as hold its shape, smooth through each one. */
function fitStroke(stroke: PathPoint[], current: PathAnchor[]) {
  let length = 0;
  for (let i = 1; i < stroke.length; i++) length += distance(stroke[i], stroke[i - 1]);
  if (stroke.length < 2 || length < 10) return null;
  // A stroke that begins or ends on the current ends keeps them.
  const snap = (point: PathPoint, to: PathPoint) => (distance(point, to) < 9 ? { x: to.x, y: to.y } : point);
  stroke[0] = snap(stroke[0], current[0]);
  stroke[stroke.length - 1] = snap(stroke[stroke.length - 1], current[current.length - 1]);
  // Evenly spaced points, and no more of them than the shape needs.
  const marks = [0];
  for (let i = 1; i < stroke.length; i++) marks.push(marks[i - 1] + distance(stroke[i], stroke[i - 1]));
  let cubics: ReturnType<typeof fitCubic>[] = [];
  for (let count = 1; count <= 5; count++) {
    const cuts = [0];
    for (let piece = 1; piece < count; piece++) {
      const index = marks.findIndex(mark => mark >= marks[marks.length - 1] * piece / count);
      if (index > cuts[cuts.length - 1] && index < stroke.length - 1) cuts.push(index);
    }
    cuts.push(stroke.length - 1);
    cubics = cuts.slice(1).map((cut, index) => fitCubic(stroke.slice(cuts[index], cut + 1)));
    if (Math.max(...cubics.map((cubic) => cubic.worst)) < 6) break;
  }
  const points: PathAnchor[] = [{ ...cubics[0].start, in: { ...cubics[0].start }, out: cubics[0].c1 }];
  cubics.forEach((cubic, index) => {
    const next = cubics[index + 1];
    points.push({ ...cubic.end, in: cubic.c2, out: next ? next.c1 : { ...cubic.end } });
  });
  // Each point in the middle gets one straight line through both its handles.
  for (let i = 1; i < points.length - 1; i++) {
    const point = points[i];
    const span = distance(point.out, point.in);
    if (span < 0.5) continue;
    const dir = { x: (point.out.x - point.in.x) / span, y: (point.out.y - point.in.y) / span };
    const inLength = distance(point.in, point), outLength = distance(point.out, point);
    point.in = { x: point.x - dir.x * inLength, y: point.y - dir.y * inLength };
    point.out = { x: point.x + dir.x * outLength, y: point.y + dir.y * outLength };
  }
  return points;
}

/** Keep the configured coordinate space visible, extending it for outlying handles. */
function viewport(spec: PathConfig, points: PathAnchor[]) {
  const { width, height } = pathSize(spec);
  let left = 0, right = width, top = 0, bottom = height;
  // Never auto-fit the overlay. Its axes must coincide with the artwork.
  if (!spec.canvas) for (const a of points) {
    for (const p of [a, a.in, a.out]) {
      left = Math.min(left, p.x - width * .04);
      right = Math.max(right, p.x + width * .04);
      top = Math.min(top, p.y - height * .08);
      bottom = Math.max(bottom, p.y + height * .08);
    }
  }
  const sx = (right - left) / 270, sy = (bottom - top) / 134;
  return {
    sx, sy,
    project: (p: PathPoint) => ({ x: (p.x - left) / sx, y: (p.y - top) / sy }),
    unproject: (p: PathPoint) => ({ x: left + p.x * sx, y: top + p.y * sy }),
  };
}

let nextId = 0;
const modes = [{ label: 'Edit', value: 'edit' }, { label: 'Draw', value: 'draw' }] as const;

export function mountPathControl(host: HTMLElement, initial: PathControlProps): Mounted<PathControlProps> {
  let props = initial;
  let value = props.value;
  let points = parsePath(value) ?? parsePath(defaultPath(props.spec))!;
  let view = viewport(props.spec, points);
  let selected = 0;
  let mode: Mode = props.spec.canvas ? 'idle' : 'edit';
  let stop: StopGesture | null = null;

  const root = element('div', 'dialkit-path');
  root.setAttribute('role', 'group');
  const surface = svg('svg', { class: 'dialkit-path-surface', viewBox: '0 0 270 134', preserveAspectRatio: 'none' });
  // Stop editing when the entire panel is hidden but remains mounted.
  const stopSize = observeSize(root, width => {
    if (props.spec.canvas) {
      if (!width && surface.isConnected) setMode('idle');
    } else if (width) surface.style.setProperty('--dial-path-grip-scale', String(270 / width));
  });
  const tangents = svg('path', { class: 'dialkit-path-tangents' });
  const curve = svg('path', { class: 'dialkit-path-curve' });
  const reach = svg('path', { class: 'dialkit-path-reach' });
  const stroke = svg('polyline', { class: 'dialkit-path-stroke' });
  const handles = svg('g');
  const anchors = svg('g');
  surface.append(tangents, curve, reach, stroke, handles, anchors);
  const help = element('span', 'dialkit-easing-instructions',
    'Arrow keys move a point. Shift moves faster. Enter adds a point, Delete removes one. Alt moves handles independently. Escape cancels a drag.');
  help.id = 'dialkit-path-help-' + ++nextId;
  const row = element('div', 'dialkit-labeled-control');
  const label = element('span', 'dialkit-labeled-control-label');
  row.append(label);
  const warning = element('span', 'dialkit-path-warning');
  warning.setAttribute('role', 'status');
  root.append(help, row, warning);
  if (!props.spec.canvas) root.prepend(surface);
  host.append(root);
  const options = [...modes];
  const choose = (next: Mode) => setMode(props.spec.canvas && next === mode ? 'idle' : next);
  const buttons = mountSegmentedControl<Mode>(row, { value: mode, options, onChange: choose });
  const grips = new Map<string, SVGGElement>();

  let detach: (() => void) | undefined;

  function attachCanvas(selector: string) {
    const tree = root.getRootNode();
    let target: Element | null;
    try {
      target = (tree instanceof ShadowRoot && tree.querySelector(selector)) || document.querySelector(selector);
    } catch { return false; }
    if (!(target instanceof HTMLElement) || target instanceof HTMLCanvasElement || target.contains(root) || root.contains(target)) return false;
    // Only one active set of handles per artwork.
    target.querySelector<SVGSVGElement>(':scope > .dialkit-path-overlay')?.dispatchEvent(new Event('dialkit-path-close'));
    surface.classList.add('dialkit-path-overlay');
    target.append(surface);
    const size = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) {
        surface.style.setProperty('--dial-path-grip-scale', String(270 / width));
        surface.style.setProperty('--dial-path-grip-scale-y', String(134 / height));
      }
    });
    size.observe(target);
    const close = () => setMode('idle');
    // A disabled or collapsed row must not leave an interactive overlay behind.
    const status = new MutationObserver(() => {
      if (root.closest('[aria-disabled="true"],[inert],[aria-hidden="true"]')) close();
    });
    for (let node: Element | null = root; node; node = node.parentElement) {
      status.observe(node, { attributeFilter: ['aria-disabled', 'inert', 'aria-hidden'] });
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !stop && !e.defaultPrevented) close();
    };
    surface.addEventListener('dialkit-path-close', close);
    document.addEventListener('keydown', escape);
    detach = () => {
      size.disconnect();
      status.disconnect();
      document.removeEventListener('keydown', escape);
      surface.removeEventListener('dialkit-path-close', close);
      surface.remove();
      surface.classList.remove('dialkit-path-overlay');
      surface.style.removeProperty('--dial-path-grip-scale-y');
      detach = undefined;
    };
    return true;
  }

  function setMode(next: Mode) {
    stop?.();
    warning.textContent = '';
    if (props.spec.canvas) {
      if (next === 'idle') detach?.();
      else if (!surface.isConnected) {
        detach?.();
        if (!attachCanvas(props.spec.canvas)) {
          warning.textContent = 'Canvas unavailable';
          next = 'idle';
        }
      }
    }
    mode = next;
    buttons.update({ options, value: mode, onChange: choose });
    render();
  }

  function commit(next: PathAnchor[], text = toPathString(next)) {
    if (value === text) return;
    points = next;
    value = text;
    render();
    props.onChange(value);
  }

  function insert(index: number, t: number) {
    const a = points[index - 1], b = points[index];
    const { fromOut, middle, toIn } = split(a, b, t);
    const next = points.slice();
    next.splice(index - 1, 2, { ...a, out: fromOut }, middle, { ...b, in: toIn });
    selected = index;
    commit(next);
    grips.get('point' + selected)?.focus({ preventScroll: true });
  }

  function remove(index: number) {
    if (points.length <= 2 || stop) return;
    selected = Math.min(index, points.length - 2);
    commit(points.filter((_, i) => i !== index));
    grips.get('point' + selected)?.focus({ preventScroll: true });
  }

  function local(event: PointerEvent) {
    // Invert the full transform, including rotations on the artwork's ancestors.
    const transform = surface.getScreenCTM();
    if (!transform || transform.a * transform.d === transform.b * transform.c) return null;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
    return Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null;
  }

  reach.addEventListener('pointerdown', event => {
    if (mode !== 'edit' || event.button !== 0 || stop) return;
    event.preventDefault();
    event.stopPropagation();
    const at = local(event);
    if (!at) return;
    let gap = Infinity, index = 1, t = .5;
    for (let i = 1; i < points.length; i++) {
      for (let step = 1; step < 64; step++) {
        const p = split(points[i - 1], points[i], step / 64).middle;
        const d = distance(at, view.project(p));
        if (d < gap) { gap = d; index = i; t = step / 64; }
      }
    }
    insert(index, t);
  });

  surface.addEventListener('pointerdown', event => {
    if (mode !== 'draw' || event.button !== 0 || stop) return;
    event.preventDefault();
    event.stopPropagation();
    const start = local(event);
    if (!start) return;
    const line = [start];
    const append = (next: PointerEvent) => {
      const p = local(next);
      if (!p || distance(line[line.length - 1], p) < 1) return;
      line.push(p);
      stroke.setAttribute('points', line.map(a => a.x + ',' + a.y).join(' '));
    };
    stop = startPointerGesture(event, surface, {
      move: append,
      end(cancelled, last) {
        stop = null;
        if (last && !cancelled) append(last);
        stroke.removeAttribute('points');
        if (!last || cancelled) return;
        const fitted = fitStroke(line, points.map(a => mapAnchor(a, view.project)));
        if (!fitted) return;
        selected = 0;
        setMode('edit');
        commit(fitted.map(a => mapAnchor(a, view.unproject)));
      },
    });
  });

  function createGrip(index: number, kind: Kind) {
    const grip = svg('g', {
      class: 'dialkit-path-grip', role: 'button', tabindex: 0, 'aria-describedby': help.id,
      'data-kind': kind, 'data-index': index,
    });
    grip.append(svg('circle', { r: 11, fill: 'transparent' }), kind === 'point'
      ? svg('rect', { class: 'dialkit-path-mark', x: -4, y: -4, width: 8, height: 8, rx: 2 })
      : svg('circle', { class: 'dialkit-path-mark', r: 4.5 }));
    (kind === 'point' ? anchors : handles).append(grip);
    grip.addEventListener('pointerdown', event => {
      if (mode !== 'edit' || event.button !== 0 || stop) return;
      event.preventDefault();
      event.stopPropagation();
      selected = index;
      grip.focus({ preventScroll: true });
      const start = local(event), before = points, text = value;
      if (!start) return;
      const drag = (next: PointerEvent) => {
        const at = local(next);
        if (!at) return;
        // A selection click or a drag back to the origin must not rewrite the
        // original spelling (commas, precision, or implied C commands).
        if (at.x === start.x && at.y === start.y) return commit(before, text);
        commit(move(before, index, kind, (at.x - start.x) * view.sx, (at.y - start.y) * view.sy, next.altKey));
      };
      stop = startPointerGesture(event, grip, {
        move: drag,
        end(cancelled, last) {
          delete grip.dataset.dragging;
          if (cancelled) commit(before, text);
          else if (last) drag(last);
          stop = null;
          render();
        },
      });
      grip.dataset.dragging = 'true';
      render();
    });
    grip.addEventListener('keydown', event => {
      if (mode !== 'edit' || stop || event.metaKey || event.ctrlKey) return;
      const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
      const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
      if (dx || dy) {
        const step = event.shiftKey ? 10 : 1;
        selected = index;
        // Key steps use the configured dimensions, independent of auto-fit.
        const { width, height } = pathSize(props.spec);
        commit(move(points, index, kind, dx * step * width / 270, dy * step * height / 134, event.altKey));
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        remove(index);
      } else if (event.key === 'Enter' || event.key === ' ') {
        insert(Math.min(index + 1, points.length - 1), .5);
      } else return;
      event.preventDefault();
      event.stopPropagation();
    });
    if (kind === 'point') grip.addEventListener('dblclick', () => remove(index));
    return grip;
  }

  function render() {
    if (label.textContent !== props.label) label.textContent = props.label;
    root.setAttribute('aria-label', props.label + ' path');
    surface.dataset.mode = mode;
    selected = Math.min(selected, points.length - 1);
    if (!stop) view = viewport(props.spec, points);
    const d = toPathString(points, view.project);
    curve.setAttribute('d', d);
    reach.setAttribute('d', d);
    const obsolete = new Set(grips.keys());
    let lines = '';
    function show(index: number, kind: Kind) {
      const id = kind + index;
      obsolete.delete(id);
      const grip = grips.get(id) ?? createGrip(index, kind);
      grips.set(id, grip);
      const p = position(points[index], kind);
      const { x, y } = view.project(p);
      grip.setAttribute('transform', 'translate(' + x + ' ' + y + ')');
      grip.setAttribute('aria-label', props.label + ' ' + kind + ' ' + (index + 1) + ', X ' + +p.x.toFixed(3) + ', Y ' + +p.y.toFixed(3));
      grip.setAttribute('tabindex', mode === 'edit' ? '0' : '-1');
      grip.toggleAttribute('data-selected', kind === 'point' && index === selected);
      if (kind !== 'point') {
        const a = view.project(points[index]);
        lines += 'M' + a.x + ' ' + a.y + 'L' + x + ' ' + y;
      }
    }
    points.forEach((_, index) => {
      show(index, 'point');
      if (points.length > 2 && index !== selected) return;
      if (index > 0) show(index, 'in');
      if (index < points.length - 1) show(index, 'out');
    });
    tangents.setAttribute('d', lines);
    for (const id of obsolete) {
      grips.get(id)?.remove();
      grips.delete(id);
    }
  }

  render();
  return {
    update(next) {
      const moved = next.spec.canvas !== props.spec.canvas;
      const changed = moved || next.value !== value || next.spec.width !== props.spec.width || next.spec.height !== props.spec.height;
      const rename = next.label !== props.label;
      props = next;
      if (changed) {
        stop?.(false);
        value = next.value;
        points = parsePath(value) ?? parsePath(defaultPath(next.spec))!;
      }
      if (moved) {
        detach?.();
        surface.remove();
        if (!props.spec.canvas) root.prepend(surface);
        setMode(props.spec.canvas ? 'idle' : 'edit');
      } else if (changed || rename) render();
    },
    destroy() {
      stop?.(false);
      detach?.();
      stopSize();
      buttons.destroy();
      root.remove();
    },
  };
}
