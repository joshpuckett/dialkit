import { handleSliderKey, sliderKeyDirection, sliderKeyValue } from '../control-keyboard';
import { decimalsForStep } from '../numeric';
import { startPointerGesture, type StopGesture } from '../pointer-gesture';
import { anchors, bounds, snap, stepAngle, vectorLabel, vectorUnit, type Bounds, type ControlSpec, type MonitorConfig, type ProgressConfig, type VectorValue } from '../value-controls';
import { TimelineStore } from '../store/TimelineStore';
import type { DialValue } from '../store/types';
import { ICON_LINK, ICON_PLUS } from '../icons';
import { element, icon, observeSize, svg, type Mounted } from './dom';
import { FILL_SPRING, DOT_TEXT_CLEARANCE, MIN_STEP_SPACING, SNAP_PULL, isDiscrete, mountSlider } from './slider';
import { rangeBand, rangeHandle, rangeHit, sliderHandle, type HandlePlace } from './handle-geometry';
import { createAim, onGlide } from './glide';
import { createSpringValue } from './animation';
import { createRubberBand } from './rubber-band';
import { createHandleDodge } from './handle-dodge';
import { createPlayPauseMorph } from './timeline/motion';

type Props = {
  label: string;
  spec: ControlSpec;
  value?: DialValue;
  onChange: (value: DialValue) => void;
};

// How close (px) a range handle may come to the label, lock icon or value before it fades.
const RANGE_HANDLE_CLEARANCE = 8;

const DIE = 'M5 2H11Q14 2 14 5V11Q14 14 11 14H5Q2 14 2 11V5Q2 2 5 2Z M5 5h.35M10.65 5H11M8 8h.16M5 11h.35M10.65 11H11';

function action(title: string, path: string | readonly string[], run: () => void) {
  const button = element('button', 'dialkit-value-button');
  button.setAttribute('aria-label', title);
  button.title = title;
  button.append(icon(path));
  button.onclick = run;
  return button;
}

function setSlider(el: HTMLElement, label: string, value: number, min: number, max: number, text: string) {
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', label);
  el.setAttribute('aria-valuemin', String(min));
  el.setAttribute('aria-valuemax', String(max));
  el.setAttribute('aria-valuenow', String(value));
  el.setAttribute('aria-valuetext', text);
}

function format(value: number, { step, min, max }: Bounds, unit = '') {
  return value.toFixed(Math.min(10, decimalsForStep(step, min, max))) + unit;
}

// Keep the visual suffix independently styleable without changing aria-valuetext.
function numberText(output: HTMLElement, unit?: string) {
  const digits = document.createTextNode('');
  output.append(digits);
  if (unit) output.append(element('span', 'dialkit-value-unit', unit));
  return digits;
}

// Individual row instances keep their gesture, input focus, link state and playhead
// across store writes. Only a new editor configuration recreates the row.
export function mountValueControl(host: HTMLElement, initial: Props): Mounted<Props> {
  const container = element('div', 'dialkit-value-control');
  host.append(container);
  let props = initial;
  let editor = create();
  function create() {
    const { spec, label } = props;
    const change = (v: DialValue) => props.onChange(v);
    if (spec.type === 'progress') return progress(container, label, spec, change);
    const row = element('div', `dialkit-value-row dialkit-${spec.type}-row`);
    const name = element('span', 'dialkit-slider-label dialkit-value-label', label);
    row.append(name);
    container.append(row);
    if (spec.type === 'monitor') return monitor(row, () => props.spec as MonitorConfig);
    if (spec.type === 'anchor') return anchor(row, label, change);
    return numeric(row, label, spec, change);
  }
  editor.paint(initial.value);
  return {
    update(next) {
      const rebuild = props.label !== next.label || (props.spec !== next.spec &&
        JSON.stringify(props.spec) !== JSON.stringify(next.spec));
      props = next;
      if (rebuild) {
        editor.destroy();
        container.replaceChildren();
        editor = create();
      }
      editor.paint(next.value);
    },
    destroy() {
      editor.destroy();
      container.remove();
    },
  };
}

function numeric(row: HTMLElement, label: string, spec: Exclude<ControlSpec, { type: 'anchor' | 'monitor' | 'progress' }>, change: Props['onChange']) {
  let value: number | VectorValue;
  let gesture: StopGesture | null = null;
  const paints: (() => void)[] = [];
  const stops: (() => void)[] = [];
  type Drag = (next: PointerEvent, dx: number) => void;
  function drag(el: HTMLElement, begin: (event: PointerEvent) => Drag | undefined, tap?: () => void, finish?: (cancelled: boolean, last?: PointerEvent) => void) {
    el.classList.add('dialkit-scrubbable');
    el.onpointerdown = event => {
      if (gesture || event.button || !event.isPrimary || (event.target as Element).closest('button, input')) return;
      const before = value;
      const move = begin(event);
      if (!move) return;
      event.preventDefault();
      event.stopPropagation();
      let moved = false;
      gesture = startPointerGesture(event, el, {
        move(next) {
          const dx = next.clientX - event.clientX;
          if (tap && !moved && Math.abs(dx) < 3) return;
          moved = true;
          move(next, dx);
        },
        end(cancelled, last) {
          gesture = null;
          el.removeAttribute('data-dragging');
          finish?.(cancelled, last);
          if (cancelled) change(before);
          else if (!moved && last && Math.hypot(last.clientX - event.clientX, last.clientY - event.clientY) < 3) tap?.();
        },
      });
      el.dataset.dragging = 'true';
    };
  }

  // Vector axes distinguish a tap from a horizontal scrub on release.
  function field(title: string, axis: Bounds, get: () => number, set: (v: number, base: typeof value) => void, unit = '', axisName?: string) {
    const cell = element('span', 'dialkit-value-field');
    const output = element('span', 'dialkit-value-number');
    const digits = numberText(output, unit);
    if (axisName !== undefined) {
      cell.classList.add('dialkit-vector-cell');
      cell.append(element('span', 'dialkit-axis-name', axisName));
    }
    cell.append(output);
    row.append(cell);
    const { min, max, step } = axis;
    const apply = (v: number) => set(v, value);
    const edit = () => {
      if (cell.querySelector('input')) return;
      const input = element('input', 'dialkit-value-input');
      input.inputMode = 'decimal';
      input.setAttribute('aria-label', title);
      input.value = axisName === undefined ? String(get()) : format(get(), axis);
      if (axisName !== undefined) {
        // Leave the axis label and field geometry intact while editing.
        input.style.width = getComputedStyle(output).width;
        output.hidden = true;
      }
      cell.append(input);
      const finish = (cancel: boolean) => {
        input.onblur = null;
        const next = Number(input.value);
        input.remove();
        output.hidden = false;
        if (!cancel && input.value.trim() && Number.isFinite(next)) apply(next);
      };
      input.onblur = () => finish(false);
      input.onkeydown = e => {
        e.stopPropagation();
        if (e.key === 'Escape' || e.key === 'Enter') {
          e.preventDefault();
          finish(e.key === 'Escape');
          cell.focus({ preventScroll: true });
        }
      };
      input.focus({ preventScroll: true });
      input.select();
    };
    cell.ondblclick = edit;
    cell.onkeydown = e => {
      if (spec.type === 'angle' && !e.altKey && !e.ctrlKey && !e.metaKey && e.target === cell) {
        const delta = sliderKeyValue(e.key, 0, -10, 10, 1, e.shiftKey);
        if (delta !== undefined) {
          e.preventDefault();
          e.stopPropagation();
          apply(e.key === 'Home' ? 0 : e.key === 'End' ? stepAngle(0, step, -1) : stepAngle(get(), step, delta));
          return;
        }
      }
      handleSliderKey(e, get(), min, max, step, apply, edit, axis.origin);
    };
    drag(cell, () => {
      const start = get(), base = value;
      cell.focus({ preventScroll: true });
      return (e, dx) => {
        const offset = Math.round(dx / (e.altKey ? 8 : 2));
        set(spec.type === 'angle' ? stepAngle(start, step, offset) : start + offset * step, base);
      };
    }, axisName === undefined ? undefined : edit);
    paints.push(() => {
      const next = get();
      digits.data = format(next, axis);
      setSlider(cell, title, next, min, max, digits.data + unit);
    });
    return cell;
  }

  if (spec.type === 'range') {
    const axis = bounds(spec);
    const { min, max, step } = axis;
    const band = element('span', 'dialkit-slider-fill');
    const out = element('span', 'dialkit-value-number');
    const digits = numberText(out, spec.unit);
    const hashes = element('div', 'dialkit-slider-hashmarks');
    row.append(hashes, band, out);
    // As on a slider: a dot at each stop inside the range while the stops sit at least
    // MIN_STEP_SPACING apart, each where a slider's handle stands at it. The ends hide theirs.
    const count = Math.round((max - min) / step * 1e9) / 1e9;
    let dots: { mark: HTMLElement; at: number; place: HandlePlace; covered: boolean }[] = [];
    let dotsShown = false;
    let dodge: ReturnType<typeof createHandleDodge> | null = null;
    const coverDots = () => {
      const pair = value as VectorValue;
      for (const dot of dots) {
        const covered = Math.abs(dot.at - pair[0]) < step / 2 || Math.abs(dot.at - pair[1]) < step / 2
          || !!dodge?.nearText(dot.place, DOT_TEXT_CLEARANCE);
        if (covered !== dot.covered) dot.mark.toggleAttribute('data-covered', dot.covered = covered);
      }
    };
    const drawDots = (width: number) => {
      const show = width > 0 && count >= 2 && width / count >= MIN_STEP_SPACING;
      if (show === dotsShown) return;
      dotsShown = show;
      dots = [];
      for (let i = 1; show && i < count; i++) {
        const mark = element('div', 'dialkit-slider-hashmark');
        // Where a slider's handle, and this range's end, stands at the stop.
        const place = sliderHandle(i / count * 100);
        mark.style.left = place.css;
        dots.push({ mark, at: min + i * step, place, covered: false });
      }
      hashes.replaceChildren(...dots.map(dot => dot.mark));
      coverDots();
    };
    const updateEnd = (pair: VectorValue, index: number, v: number) =>
      change(index ? [pair[0], Math.max(pair[0], v)] : [Math.min(pair[1], v), pair[1]]);
    const handles = ['start', 'end'].map((side, index) => {
      const handle = element('span', 'dialkit-range-handle');
      row.append(handle);
      handle.onkeydown = e => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        const pair = value as VectorValue;
        const next = sliderKeyValue(e.key, pair[index], min, max, step, e.shiftKey);
        if (next === undefined) return;
        e.preventDefault();
        e.stopPropagation();
        // A key that would take an end past its own bound bumps the row instead.
        const direction = sliderKeyDirection(e.key);
        if (next === pair[index] && (index ? direction > 0 && next >= max : direction < 0 && next <= min))
          stretch.bump(direction as 1 | -1);
        // A key springs the end to its new value, as on a slider.
        glide();
        updateEnd(pair, index, next);
      };
      paints.push(() => {
        const pair = value as VectorValue;
        setSlider(handle, label + ' ' + side, pair[index], index ? pair[0] : min, index ? max : pair[1], format(pair[index], axis, spec.unit));
      });
      return handle;
    });
    const stretch = createRubberBand(row);
    stops.push(() => stretch.stop());
    // The band and handles are drawn where two springs stand, one per end, which follow
    // the value at once unless asked to spring there: after a tap on the track, a restored
    // default, or between stops while dragging a stepped range (as on a slider).
    const discrete = isDiscrete(min, max, step);
    const shown: [number, number] = [min, min];
    const draw = () => {
      const place = rangeBand(shown, min, max);
      band.style.left = place.left;
      band.style.width = place.width;
      handles.forEach((handle, index) => { handle.style.left = rangeHandle(shown, index, min, max).css; });
    };
    const ends = [0, 1].map(index => createSpringValue(min, v => {
      shown[index] = v;
      draw();
    }, FILL_SPRING, (max - min) * 1e-4));
    stops.push(() => ends.forEach(end => end.stop()));
    // While a stepped drag leads the springs, a new value does not move them.
    let leaning = false;
    let glideNext = false;
    let glideTimer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      clearTimeout(glideTimer);
      glideNext = false;
    };
    const glide = () => {
      glideNext = true;
      // The request is for the value about to arrive; if none does, it lapses.
      clearTimeout(glideTimer);
      glideTimer = setTimeout(settle, 500);
    };
    const follow = () => {
      if (leaning) return;
      const pair = value as VectorValue;
      ends.forEach((end, index) => {
        if (end.target() === pair[index] && (end.isAnimating() || end.get() === pair[index])) return;
        if (glideNext) end.set(pair[index]);
        else end.jump(pair[index]);
      });
    };
    /** Draws a stepped drag: each end sits near its stop, leaning toward where the pointer would put it. */
    const lean = (raw: readonly number[]) => {
      const pair = value as VectorValue;
      ends.forEach((end, index) => end.set(pair[index] + (raw[index] - pair[index]) * SNAP_PULL));
    };
    stops.push(onGlide(row, glide), settle);
    let target: HTMLElement | null = null;
    const highlight = (next: HTMLElement | null) => {
      if (next === target) return;
      target?.removeAttribute('data-target');
      next?.setAttribute('data-target', '');
      target = next;
    };
    const pick = (e: MouseEvent, rect: DOMRect) => {
      const hit = rangeHit(value as VectorValue, min, max, rect.width, e.clientX - rect.left);
      highlight(hit.edge ? handles[hit.index] : hit.inside ? band : null);
      return hit;
    };
    const aim = createAim(row);
    // Measured once per hover, not on every move; a resize drops it.
    let hoverRect: DOMRect | null = null;
    const onAim = (e: MouseEvent) => {
      if (gesture) return;
      const { index, edge, inside, at } = pick(e, hoverRect ??= row.getBoundingClientRect());
      if (edge || inside) return aim(null);
      // Snapped as the store snaps a committed value, so the aim matches where a click lands.
      aim({ end: index, value: snap(at, axis) });
    };
    const onEnter = () => { hoverRect = null; };
    const offAim = () => {
      if (!gesture) highlight(null);
      aim(null);
    };
    row.addEventListener('mouseenter', onEnter);
    row.addEventListener('mousemove', onAim);
    row.addEventListener('mouseleave', offAim);
    stops.push(() => {
      row.removeEventListener('mouseenter', onEnter);
      row.removeEventListener('mousemove', onAim);
      row.removeEventListener('mouseleave', offAim);
    });
    drag(row, e => {
      const pair = value as VectorValue, [a, b] = pair;
      const rect = hoverRect = row.getBoundingClientRect();
      aim(null);
      const { index, edge, inside, scale, at } = pick(e, rect);
      if (!edge && !inside) highlight(handles[index]);
      // The row stretches by how far the moving end would pass min or max, not by where the pointer is.
      stretch.press(rect, 0);
      const overshoot = (low: number, high: number) =>
        stretch.overshoot(low < min ? (low - min) / scale : high > max ? (high - max) / scale : 0);
      leaning = discrete;
      if (!edge && inside) return (_, dx) => {
        overshoot(a + dx * scale, b + dx * scale);
        const raw = Math.max(min - a, Math.min(max - b, dx * scale));
        const delta = Math.max(min - a, Math.min(max - b, Math.round(dx * scale / step) * step));
        change([a + delta, b + delta]);
        if (leaning) lean([a + raw, b + raw]);
      };
      handles[index].focus({ preventScroll: true });
      const start = edge ? pair[index] : at;
      // A tap on the track springs the nearer end there, as on a slider; a drag then follows at once.
      if (!edge) {
        glide();
        leaning = false;
        updateEnd(pair, index, at);
        leaning = discrete;
      }
      return (_, dx) => {
        if (Math.abs(dx) >= 3) settle();
        const end = start + dx * scale;
        // Each end only pulls past its own bound; past the other end it just stops there.
        overshoot(index ? min : end, index ? end : max);
        updateEnd(pair, index, end);
        if (leaning) {
          const now = value as VectorValue;
          const raw = index ? Math.max(now[0], Math.min(max, end)) : Math.max(min, Math.min(now[1], end));
          lean(index ? [now[0], raw] : [raw, now[1]]);
        }
      };
    }, undefined, (cancelled, last) => {
      // Released or cancelled between stops: settle onto the committed ones. A cancel that
      // moved the value restores it just after this, and the springs follow it there too.
      if (leaning) {
        leaning = false;
        glide();
        follow();
      }
      if (cancelled) stretch.reset();
      else stretch.release();
      if (!cancelled && last?.pointerType === 'mouse' && row.matches(':hover')) onAim(last);
      else highlight(null);
    });
    paints.push(() => {
      const [a, b] = value as VectorValue;
      follow();
      coverDots();
      digits.data = format(a, axis) + '–' + format(b, axis);
    });
    // As on a slider, a handle fades out of the way over the label, the lock icon or the value.
    const name = row.querySelector('.dialkit-value-label')?.firstChild;
    dodge = createHandleDodge(row, name ? [name as Text, out] : [out], RANGE_HANDLE_CLEARANCE, () => {
      paintDodge();
      coverDots();
    });
    let rowWidth = 0;
    const paintDodge = () => {
      const pair = value as VectorValue;
      const [left, right] = handles.map((_, index) => rangeHandle(pair, index, min, max));
      if (rowWidth) row.toggleAttribute('data-narrow', right.px(rowWidth) - left.px(rowWidth) < 20);
      handles.forEach((handle, index) => {
        // Parked at either end it fades too, like the slider's handle.
        const atEnd = index ? pair[1] >= max : pair[0] <= min;
        const dodged = atEnd || dodge!.covers(index ? right : left);
        if (handle.hasAttribute('data-dodge') !== dodged) handle.toggleAttribute('data-dodge', dodged);
      });
    };
    paints.push(paintDodge);
    stops.push(
      observeSize(row, width => {
        rowWidth = width;
        hoverRect = null;
        drawDots(width);
        paintDodge();
      }),
      () => dodge?.stop(),
    );
  } else if (spec.type === 'vector') {
    let linked = spec.linked ?? false;
    const axes = spec.default.map((_, i) => bounds(spec, i));
    if (spec.linked !== undefined) {
      const link = action('', ICON_LINK, () => { linked = !linked; paintLink(); });
      link.classList.add('dialkit-axis-link');
      function paintLink() {
        link.setAttribute('aria-pressed', String(linked));
        link.setAttribute('aria-label', link.title = `${linked ? 'Unlink' : 'Link'} ${label} axes`);
      }
      paintLink();
      row.append(link);
    }
    axes.forEach((axis, i) => {
      const key = vectorLabel(spec, i);
      field(`${label} ${key}`, axis, () => (value as VectorValue)[i], (v, base) => {
        const values = base as VectorValue;
        if (!linked) {
          const next: VectorValue = [...values];
          next[i] = v;
          change(next);
          return;
        }
        // Clamp one shared factor before rounding individual axes. For a zero
        // origin use a shared offset, since a scale factor is undefined.
        const additive = values[i] === 0;
        let factor = additive ? v : v / values[i];
        values.forEach((n, j) => {
          if (!additive && n === 0) return;
          const { min, max } = axes[j];
          const low = additive ? min - n : Math.min(min / n, max / n);
          const high = additive ? max - n : Math.max(min / n, max / n);
          factor = Math.max(low, Math.min(high, factor));
        });
        change(values.map(n => additive ? n + factor : n * factor) as VectorValue);
      }, vectorUnit(spec, i), key);
    });
  } else if (spec.type === 'angle') {
    const axis = bounds(spec);
    const cell = field(label, axis, () => value as number, change, '°');
    const dial = element('span', 'dialkit-angle-knob');
    dial.setAttribute('aria-hidden', 'true');
    row.append(dial);
    drag(dial, down => {
      cell.focus({ preventScroll: true });
      const rect = dial.getBoundingClientRect();
      const turn = (e: PointerEvent) => {
        const x = e.clientX - rect.left - rect.width / 2;
        const y = e.clientY - rect.top - rect.height / 2;
        if (Math.hypot(x, y) < 2) return;
        const degrees = Math.atan2(x, -y) * 180 / Math.PI;
        change(e.shiftKey ? Math.round(degrees / 15) * 15 : degrees);
      };
      turn(down);
      return turn;
    });
    paints.push(() => { dial.style.transform = `rotate(${value}deg)`; });
  } else {
    const axis = bounds(spec);
    const nudge = (by: number) => change(sliderKeyValue(by > 0 ? 'ArrowRight' : 'ArrowLeft', value as number, axis.min, axis.max, axis.step)!);
    const minus = action('Decrease ' + label, 'M3 8h10', () => nudge(-1));
    const plus = action('Increase ' + label, ICON_PLUS, () => nudge(1));
    if (spec.type === 'stepper') row.append(minus);
    field(label, axis, () => value as number, change, spec.type === 'stepper' ? spec.unit : '');
    if (spec.type === 'seed') {
      row.append(action('Roll ' + label, DIE, () => {
        // Draw from one fewer slot, skipping the current seed without overflowing a safe integer.
        const slot = axis.min + Math.floor(Math.random() * (axis.max - axis.min));
        change(slot < (value as number) ? slot : slot + 1);
      }));
    } else {
      row.append(plus);
      paints.push(() => {
        minus.disabled = value === axis.min;
        plus.disabled = value === axis.max;
      });
    }
  }

  return {
    paint(next: DialValue | undefined) {
      value = next as typeof value;
      paints.forEach(fn => fn());
    },
    destroy() {
      gesture?.(false);
      stops.forEach(stop => stop());
    },
  };
}

// Progress is a standard percentage slider with the timeline's transport glyph.
function progress(host: HTMLElement, label: string, spec: ProgressConfig, change: Props['onChange']) {
  const row = element('div', 'dialkit-progress-row');
  const play = element('button', 'dialkit-value-button');
  const glyph = createPlayPauseMorph(play, 'play');
  let frame: number | null = null;
  let current = 0, expected = 0;
  function playing(active: boolean) {
    glyph.set(active ? 'pause' : 'play');
    play.setAttribute('aria-label', play.title = (active ? 'Pause ' : 'Play ') + label);
  }
  function pause() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    playing(false);
  }
  const sliderProps = (value: number) => ({
    label, value: Math.round(value * 100), min: 0, max: 100, step: 1, unit: '%',
    onChange(v: number) { pause(); change(v / 100); },
  });
  const slider = mountSlider(row, sliderProps(0));
  row.append(play);
  host.append(row);
  playing(false);
  row.addEventListener('pointerdown', e => {
    if (frame !== null && !play.contains(e.target as Node)) pause();
  }, true);
  play.onclick = () => {
    if (frame !== null) return pause();
    const duration = spec.duration && Number.isFinite(spec.duration) && spec.duration > 0 ? spec.duration : 1;
    const from = current === 1 ? 0 : current;
    let previous = performance.now(), elapsed = 0;
    expected = current;
    const tick = (now: number) => {
      if (host.getAttribute('aria-disabled') === 'true') return pause();
      // Scale only this frame, so changing the global preview rate never seeks.
      elapsed += Math.max(0, now - previous) * TimelineStore.getPlaybackRate();
      previous = Math.max(previous, now);
      const t = from + elapsed / (duration * 1000);
      if (t >= 1 && !spec.loop) { pause(); change(1); return; }
      frame = requestAnimationFrame(tick);
      expected = Math.round((t % 1) * 1000) / 1000;
      change(expected);
    };
    playing(true);
    frame = requestAnimationFrame(tick);
  };
  return {
    paint(next: DialValue | undefined) {
      current = next as number;
      if (frame !== null && current !== expected) pause();
      slider.update(sliderProps(current));
    },
    destroy() {
      if (frame !== null) cancelAnimationFrame(frame);
      slider.destroy();
      glyph.destroy();
    },
  };
}

function anchor(row: HTMLElement, label: string, change: Props['onChange']) {
  const display = element('span', 'dialkit-value-number');
  const grid = element('div', 'dialkit-anchor-grid');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', label);
  row.append(display, grid);
  const buttons = anchors.map((value, i) => {
    const button = element('button');
    button.title = value;
    button.setAttribute('aria-label', label + ' ' + value);
    // Pointer presses are handled by the grid, including the release after Escape.
    button.onclick = event => { if (event.detail === 0) change(value); };
    button.onkeydown = e => {
      const next = e.key === 'ArrowDown' ? (i < 6 ? i + 3 : i)
        : e.key === 'ArrowUp' ? (i >= 3 ? i - 3 : i)
        : e.key === 'ArrowLeft' ? (i % 3 ? i - 1 : i)
        : e.key === 'ArrowRight' ? (i % 3 < 2 ? i + 1 : i)
        : e.key === 'Home' ? 0 : e.key === 'End' ? 8 : undefined;
      if (next === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      buttons[next].focus({ preventScroll: true });
      change(anchors[next]);
    };
    grid.append(button);
    return button;
  });
  let gesture: StopGesture | null = null;
  grid.onpointerdown = event => {
    if (gesture || !event.isPrimary || event.button !== 0) return;
    const rect = grid.getBoundingClientRect();
    const original = buttons.findIndex(button => button.tabIndex === 0);
    let current = original;
    const index = (ratio: number) => Math.max(0, Math.min(2, Math.floor(ratio * 3)));
    const pick = (pointer: PointerEvent) => {
      const x = index((pointer.clientX - rect.left) / rect.width);
      const y = index((pointer.clientY - rect.top) / rect.height);
      const next = y * 3 + x;
      if (current === next) return;
      current = next;
      change(anchors[next]);
    };
    event.preventDefault();
    gesture = startPointerGesture(event, grid, {
      move: pick,
      end(cancelled, last) {
        gesture = null;
        if (!last && !cancelled) return;
        if (cancelled && original >= 0) {
          current = original;
          change(anchors[original]);
        } else if (last) pick(last);
        buttons[current]?.focus({ preventScroll: true });
      },
    });
    pick(event);
  };
  return {
    paint(value: DialValue | undefined) {
      display.textContent = String(value).replace(/^./, c => c.toUpperCase());
      buttons.forEach((button, i) => {
        const selected = value === anchors[i];
        button.setAttribute('aria-pressed', String(selected));
        button.tabIndex = selected ? 0 : -1;
      });
    },
    destroy() { gesture?.(false); },
  };
}

function monitor(row: HTMLElement, getSpec: () => MonitorConfig) {
  const output = element('span', 'dialkit-value-number', '—');
  const chart = svg('svg', { viewBox: '0 0 236 26', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const fill = svg('path', { fill: 'currentColor', opacity: .1 });
  const line = svg('path', { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.25, 'vector-effect': 'non-scaling-stroke' });
  chart.append(fill, line);
  row.append(output, chart);
  const samples: number[] = [];
  const config = getSpec();
  const interval = Number.isFinite(config.interval) ? Math.max(16, config.interval!) : 50;
  const precision = Number.isFinite(config.decimals) ? Math.max(0, Math.min(10, config.decimals!)) : 0;
  function sample() {
    // A disabled monitor holds both the readout and its trace.
    if (row.parentElement?.getAttribute('aria-disabled') === 'true') return;
    let value: number;
    try { value = getSpec().read(); } catch { value = NaN; }
    if (!Number.isFinite(value)) { output.textContent = '—'; return; }
    output.textContent = value.toFixed(precision) + (config.unit ? ' ' + config.unit : '');
    if (samples.length >= 60) samples.shift();
    samples.push(value);
    const min = Number.isFinite(config.min) ? config.min! : Math.min(...samples);
    const max = Number.isFinite(config.max) ? config.max! : Math.max(...samples);
    const x = (60 - samples.length) * 4;
    const d = samples.map((s, i) => {
      const fraction = max > min ? Math.max(0, Math.min(1, (s - min) / (max - min))) : .5;
      return `${i ? 'L' : 'M'}${x + i * 4} ${(24 - 22 * fraction).toFixed(2)}`;
    }).join('');
    line.setAttribute('d', d);
    fill.setAttribute('d', d + `L236 26H${x}Z`);
  }
  let timer: number | undefined;
  let visible = typeof IntersectionObserver === 'undefined';
  let disposed = false;
  const sync = () => {
    clearInterval(timer);
    if (!disposed && visible && !document.hidden) {
      timer = window.setInterval(sample, interval);
      sample();
    }
  };
  const observer = visible ? null : new IntersectionObserver(entries => {
    visible = entries[entries.length - 1].isIntersecting;
    sync();
  });
  observer?.observe(row);
  document.addEventListener('visibilitychange', sync);
  sync();
  return {
    paint(_value: DialValue | undefined) {},
    destroy() {
      disposed = true;
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      clearInterval(timer);
    },
  };
}
