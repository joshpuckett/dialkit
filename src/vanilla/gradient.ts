import { clamp, colorToRgb, formatColor, parseColor, rgbToColor } from '../color';
import { handleSliderKey } from '../control-keyboard';
import { gradientCSS, rampCSS, type Gradient } from '../gradient';
import { ICON_PLUS, ICON_TRASH } from '../icons';
import { startPointerGesture, type StopGesture } from '../pointer-gesture';
import { normalizeControl, type AngleConfig, type VectorConfig } from '../value-controls';
import { element, icon } from './dom';
import { mountValueControl } from './value-control';

export function colorAt({ stops }: Gradient, position: number) {
  // Insertion goes after all coincident stops, so sample the right side of a hard edge.
  const i = stops.findIndex(s => s.position > position);
  if (i < 0) return stops[stops.length - 1].color;
  if (!i) return stops[0].color;
  const a = stops[i - 1], b = stops[i];
  if (a.position === position) return a.color;
  const t = (position - a.position) / (b.position - a.position);
  const left = parseColor(a.color)!, right = parseColor(b.color)!;
  const x = colorToRgb(left), y = colorToRgb(right);
  const alpha = left.a * (1 - t) + right.a * t;
  const mix = (i: number) => alpha ? (x[i] * left.a * (1 - t) + y[i] * right.a * t) / alpha : 0;
  return formatColor(rgbToColor([mix(0), mix(1), mix(2)], alpha), 'hex');
}

type GradientState = { gradient: Gradient; selected: number; label: string; value: string };

const angleSpec: AngleConfig = { type: 'angle' };
const centerSpec: VectorConfig = { type: 'vector', default: [50, 50], min: 0, max: 100, step: 1, unit: '%' };

/** The picker edits the active stop directly. These are the same rows as in a panel. */
export function mountGradientEditor(
  host: HTMLElement,
  initial: GradientState,
  onSelect: (index: number) => void,
  onChange: (gradient: Gradient, selected: number, value: string) => void,
) {
  let { gradient, selected, label, value } = initial;
  const commit = () => onChange(gradient, selected, gradientCSS(gradient));
  const body = element('div', 'dialkit-gradient-editor');
  const track = element('div', 'dialkit-gradient-track');
  const strip = element('div', 'dialkit-gradient-strip');
  const add = element('button', 'dialkit-value-button');
  const remove = element('button', 'dialkit-value-button');
  add.setAttribute('aria-label', add.title = 'Add color stop');
  remove.setAttribute('aria-label', remove.title = 'Remove color stop');
  add.append(icon(ICON_PLUS));
  remove.append(icon(ICON_TRASH));
  strip.append(track, add, remove);
  body.append(strip);
  host.append(body);
  let gesture: StopGesture | null = null;
  let angle: ReturnType<typeof mountValueControl> | undefined;
  let center: ReturnType<typeof mountValueControl> | undefined;
  let drawnKind: Gradient['kind'] | undefined;
  function clearGeometry() {
    angle?.destroy();
    center?.destroy();
    angle = center = undefined;
  }
  function paintGeometry() {
    if (drawnKind !== gradient.kind) {
      clearGeometry();
      drawnKind = gradient.kind;
    }
    if (gradient.kind !== 'radial') {
      const props = {
        label: 'Angle', spec: angleSpec, value: gradient.angle,
        onChange(value: unknown) {
          const degrees = normalizeControl(angleSpec, value);
          if (typeof degrees !== 'number' || gradient.angle === degrees) return;
          gradient.angle = degrees;
          commit();
        },
      };
      if (angle) angle.update(props);
      else angle = mountValueControl(body, props);
    }
    if (gradient.kind !== 'linear') {
      const props = {
        label: 'Center', spec: centerSpec, value: gradient.center,
        onChange(value: unknown) {
          const point = normalizeControl(centerSpec, value);
          if (!Array.isArray(point) || point.length !== 2) return;
          if (point[0] === gradient.center[0] && point[1] === gradient.center[1]) return;
          gradient.center = point;
          commit();
        },
      };
      if (center) center.update(props);
      else center = mountValueControl(body, props);
    }
  }
  const handles: HTMLDivElement[] = [];
  function select(i: number) {
    handles[i].focus({ preventScroll: true });
  }
  function insert(position: number) {
    const stops = gradient.stops;
    const next = stops.findIndex(s => s.position > position);
    selected = next < 0 ? stops.length : next;
    stops.splice(selected, 0, { position, color: colorAt(gradient, position) });
    commit();
    select(selected);
  }
  // Releasing a cancelled handle drag over the strip can also dispatch a click.
  let pressedTrack = false;
  track.onpointerdown = e => {
    if (e.isPrimary && e.button === 0) pressedTrack = e.target === track;
  };
  track.onclick = e => {
    if (!pressedTrack || e.target !== track) return;
    pressedTrack = false;
    const rect = track.getBoundingClientRect();
    insert(Math.round(clamp((e.clientX - rect.left) / rect.width) * 100));
  };
  add.onclick = () => {
    const stops = gradient.stops;
    const gaps = [0, ...stops.map(s => s.position), 100];
    let widest = 0;
    for (let i = 1; i < gaps.length - 1; i++) {
      if (gaps[i + 1] - gaps[i] > gaps[widest + 1] - gaps[widest]) widest = i;
    }
    insert((gaps[widest] + gaps[widest + 1]) / 2);
  };
  remove.onclick = () => {
    if (gradient.stops.length <= 2) return;
    gradient.stops.splice(selected, 1);
    selected = Math.min(selected, gradient.stops.length - 1);
    commit();
    select(selected);
  };
  function makeHandle(i: number) {
    const node = element('div', 'dialkit-gradient-stop');
    node.tabIndex = 0;
    node.setAttribute('role', 'slider');
    const move = (v: number) => {
      const stops = gradient.stops;
      const position = clamp(v, stops[i - 1]?.position ?? 0, stops[i + 1]?.position ?? 100);
      if (position === stops[i].position) return;
      stops[i].position = position;
      commit();
    };
    node.onfocus = () => onSelect(i);
    node.onkeydown = e => {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        remove.click();
        return;
      }
      handleSliderKey(e, gradient.stops[i].position, 0, 100, 1, move, () => select(i));
    };
    node.onpointerdown = e => {
      if (e.button || !e.isPrimary || gesture) return;
      e.preventDefault();
      select(i);
      const start = gradient.stops[i].position, width = track.getBoundingClientRect().width;
      const original = value;
      gesture = startPointerGesture(e, node, {
        move: next => move(Math.round(start + (next.clientX - e.clientX) / width * 100)),
        end(cancelled) {
          gesture = null;
          if (!cancelled || value === original) return;
          // Restore omitted positions and authored directions as well as the handle.
          gradient.stops[i].position = start;
          onChange(gradient, selected, original);
        },
      });
    };
    track.append(node);
    return node;
  }
  function paint() {
    const stops = gradient.stops;
    if (stops.length !== handles.length) {
      gesture?.(false);
      while (handles.length > stops.length) handles.pop()!.remove();
      while (handles.length < stops.length) handles.push(makeHandle(handles.length));
    }
    track.style.setProperty('--dial-color', rampCSS(stops));
    handles.forEach((node, i) => {
      const stop = stops[i];
      node.setAttribute('aria-label', label + ' stop ' + (i + 1) + ' position');
      node.dataset.selected = String(i === selected);
      node.style.left = stop.position + '%';
      node.style.backgroundColor = stop.color;
      node.setAttribute('aria-valuenow', String(stop.position));
      node.setAttribute('aria-valuetext', stop.position + '%');
      node.setAttribute('aria-valuemin', String(stops[i - 1]?.position ?? 0));
      node.setAttribute('aria-valuemax', String(stops[i + 1]?.position ?? 100));
    });
    remove.disabled = stops.length <= 2;
    paintGeometry();
  }
  paint();
  return {
    update(next: GradientState) {
      if (next.gradient !== gradient) gesture?.(false);
      ({ gradient, selected, label, value } = next);
      paint();
    },
    destroy() {
      gesture?.(false);
      clearGeometry();
      body.remove();
    },
  };
}
