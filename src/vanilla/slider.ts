import { handleSliderKey, sliderKeyDirection } from '../control-keyboard';
import { decimalsForStep, roundValue, snapToDecile, formatSliderShortcut } from '../shortcut-utils';
import { startPointerGesture, type StopGesture } from '../pointer-gesture';
import { syncTruncatedTitle } from '../truncated-title';
import type { ShortcutConfig } from '../store/DialStore';
import { element, observeSize, type Mounted } from './dom';
import { createSpringValue, prefersReducedMotion } from './animation';
import { createShortcutPill } from './shortcuts';
import { springFromRest } from './springs';
import { createRubberBand, DEAD_ZONE } from './rubber-band';
import { createAim, onGlide } from './glide';
import { sliderFillEdge, sliderHandle, type HandlePlace } from './handle-geometry';
import { createHandleDodge } from './handle-dodge';

export interface SliderProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  shortcut?: ShortcutConfig;
  shortcutActive?: boolean;
}

const CLICK_THRESHOLD = 3;
// The handle fades out of the way when its centre comes this close (px) to the label's
// text, the value's text or the lock icon while it shows.
const SLIDER_HANDLE_CLEARANCE = 4;
// The closest (px) that neighbouring steps may sit on the track and still get a dot each.
export const MIN_STEP_SPACING = 40;
// A step dot hides when it comes this close (px) to the label's or the value's text.
export const DOT_TEXT_CLEARANCE = 14;
const VALUE_EDIT_DELAY = 800;

// The fill's one spring, for drags, clicks and keys: overdamped and snappy, so it
// glides between values without overshoot (the same spring as mikkmartin.co's slider).
export const FILL_SPRING = { stiffness: 2000, damping: 40, mass: 0.01 };
// While dragging a stepped slider, the fill sits this far from its stop toward the pointer.
export const SNAP_PULL = 1 / 3;
const MAX_DISCRETE_STEPS = 10;
const HANDLE_HEIGHT_SPRING = { visualDuration: 0.2, bounce: 0.1 };
const HANDLE_FADE = 'opacity 150ms ease-out';
const POINTER_FOCUS: FocusOptions & { focusVisible: boolean } = { preventScroll: true, focusVisible: false };

/** How many steps fit the range, without the float error of e.g. 0.9 / 0.3. */
function stepCount(min: number, max: number, step: number): number {
  return Math.round((max - min) / step * 1e9) / 1e9;
}

/** Few enough stops to mark each one, snap a click to it, and pull a drag toward it. */
export function isDiscrete(min: number, max: number, step: number): boolean {
  return stepCount(min, max, step) <= MAX_DISCRETE_STEPS;
}

export function mountSlider(host: HTMLElement, initial: SliderProps): Mounted<SliderProps> {
  let props = initial;
  const wrapper = element('div', 'dialkit-slider-wrapper');
  const track = element('div', 'dialkit-slider');
  track.tabIndex = 0;
  track.setAttribute('role', 'slider');
  const hashes = element('div', 'dialkit-slider-hashmarks');
  const fill = element('div', 'dialkit-slider-fill');
  const handle = element('div', 'dialkit-slider-handle');
  const label = element('span', 'dialkit-slider-label');
  const labelText = element('span', 'dialkit-slider-label-text');
  const labelNode = document.createTextNode('');
  labelText.append(labelNode);
  label.append(labelText);
  const display = element('span', 'dialkit-slider-value');
  const valueNode = document.createTextNode('');
  display.append(valueNode);
  display.style.cursor = 'default';
  const input = element('input', 'dialkit-slider-input');
  input.type = 'text';
  input.inputMode = 'decimal';
  input.style.display = 'none';
  track.append(hashes, fill, handle, label, display, input);
  wrapper.append(track);
  host.append(wrapper);
  const pill = createShortcutPill(label, formatSliderShortcut);
  const aim = createAim(track);
  let glideNext = false;
  let glideExpiry: ReturnType<typeof setTimeout> | undefined;
  const stopGlide = onGlide(wrapper, () => {
    glideNext = true;
    // The request is for the value about to arrive; if none does, it lapses.
    clearTimeout(glideExpiry);
    glideExpiry = setTimeout(() => { glideNext = false; }, 500);
  });

  // What is on screen. `update` compares against these, so an unchanged render writes nothing.
  let min = NaN, max = NaN, step = NaN, decimals = 0;
  let value = NaN;
  let valueText = '';
  let unit: string | undefined;
  let percent = 0;
  let editing = false, hovered = false, editable = false;
  let interacting = false, dragging = false;
  // Focus from the keyboard shows the handle, which carries the focus ring.
  let keyboardFocus = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopGesture: StopGesture | null = null;
  let wrapperRect: DOMRect | null = null;
  // The track's width arrives from the browser's layout pass.
  let trackWidth = 0;

  const percentOf = (next: number) => max > min ? Math.max(0, Math.min(100, (next - min) / (max - min) * 100)) : 0;

  // The fill leads the value during a drag and during a click's spring.
  let springTarget: number | null = null;
  // Where the fill is drawn now, which the handle follows.
  let paintedPercent = 0;
  const paintFill = (next: number) => {
    paintedPercent = next;
    fill.style.width = sliderFillEdge(next);
    handle.style.left = sliderHandle(next).css;
    // The handle fades as it moves under text, so check where it is now.
    if (handleReady)
      syncHandle();
  };
  // The dot for the current value is hidden: the handle stands there instead. So are
  // dots too close to the label's or the value's text.
  let dots: { mark: HTMLElement; stop: number; place: HandlePlace; covered: boolean }[] = [];
  const coverDots = () => {
    const current = Math.round((value - min) / step);
    for (const dot of dots) {
      const covered = dot.stop === current || !!dodge?.nearText(dot.place, DOT_TEXT_CLEARANCE);
      if (covered !== dot.covered)
        dot.mark.toggleAttribute('data-covered', dot.covered = covered);
    }
  };
  let handleReady = false;
  let dodge: ReturnType<typeof createHandleDodge> | null = null;
  const fillPercent = createSpringValue(0, paintFill, FILL_SPRING, 0.02);
  paintFill(0);
  const syncFill = () => {
    if (interacting)
      return;
    // A click's spring keeps running only while the value is the one it is heading to.
    if (fillPercent.isAnimating() && springTarget === percent)
      return;
    if (fillPercent.isAnimating() || fillPercent.get() !== percent)
      fillPercent.jump(percent);
  };
  /** Commits a value from a key or the typed input, with the fill springing there as on a click. */
  const glideTo = (next: number) => {
    // Set the target first: committing syncs the fill, which keeps a spring only toward the new value.
    springTarget = percentOf(next);
    fillPercent.set(springTarget);
    commit(next);
  };

  const stretch = createRubberBand(track);
  // Where a click at this x lands: coarse steps snap to the nearest step, fine ones to a
  // tenth when close to one.
  const clickValue = (clientX: number) => {
    const raw = positionToValue(clientX);
    // Snap to the step wherever its dots show, so a click lands on the dot it is nearest.
    const snapped = isDiscrete(min, max, step) || dotsShown
      ? Math.max(min, Math.min(max, min + Math.round((raw - min) / step) * step))
      : snapToDecile(raw, min, max);
    return roundValue(snapped, step, min, max);
  };
  const positionToValue = (clientX: number) => {
    if (!wrapperRect)
      return value;
    // The rect is the wrapper as drawn, so this holds inside a scaled ancestor too.
    const position = Math.max(0, Math.min(1, (clientX - wrapperRect.left) / (wrapperRect.width || 1)));
    return min + position * (max - min);
  };

  // Handle: hidden at rest, a full bar on hover, brighter while dragging.
  let shownActive = false, shownOpacity = 0, shownHeight = 1;
  const paintHandle = () => {
    // Centred on its place: `left` is where its centre stands.
    handle.style.transform = `translate(-50%, -50%) scaleY(${handleHeight.get()})`;
  };
  const handleHeight = createSpringValue(shownHeight, paintHandle, HANDLE_HEIGHT_SPRING, 0.0005);
  handle.style.opacity = '0';
  paintHandle();
  // The handle fades out of the way over the label's text, the value's text or the lock icon.
  dodge = createHandleDodge(wrapper, [labelNode, valueNode], SLIDER_HANDLE_CLEARANCE, () => {
    syncHandle();
    coverDots();
  });
  const dodges = () => {
    // Parked at either end the handle sits against the row's edge, beside the label or
    // the value: fade it there on both ends alike, however wide the text is.
    if (paintedPercent <= 0.01 || paintedPercent >= 99.99)
      return true;
    return dodge!.covers(sliderHandle(paintedPercent));
  };
  const syncHandle = () => {
    const active = hovered || interacting || keyboardFocus;
    if (active !== shownActive) {
      shownActive = active;
      track.classList.toggle('dialkit-slider-active', active);
    }
    // Faint at rest, as when it dodges text; shown while hovered and brighter while dragged.
    const dodge = dodges();
    const opacity = !active || dodge ? 0.1 : dragging ? 0.9 : 0.5;
    const height = dodge ? 0.75 : 1;
    if (opacity !== shownOpacity) {
      shownOpacity = opacity;
      handle.style.transition = prefersReducedMotion() ? 'none' : HANDLE_FADE;
      handle.style.opacity = String(opacity);
    }
    if (height !== shownHeight)
      springFromRest(handleHeight, shownHeight = height);
  };
  handleReady = true;

  const showValue = (next: number) => {
    value = next;
    const text = typeof next === 'number' ? next.toFixed(decimals) : '';
    if (text !== valueText)
      valueNode.data = valueText = text;
    track.setAttribute('aria-valuenow', String(next));
    track.setAttribute('aria-valuetext', unit ? `${text} ${unit}` : text);
    percent = percentOf(next);
    coverDots();
    syncFill();
    syncHandle();
  };
  const commit = (next: number) => {
    if (next === value)
      return;
    showValue(next);
    props.onChange(next);
  };

  // A dot at each stop inside the range, only while the stops sit at least
  // MIN_STEP_SPACING apart on the track; denser steps get none.
  let dotsShown: boolean | null = null;
  const drawHashmarks = (force = false) => {
    const count = stepCount(min, max, step);
    const show = trackWidth > 0 && count >= 2 && trackWidth / count >= MIN_STEP_SPACING;
    if (!force && show === dotsShown)
      return;
    dotsShown = show;
    dots = [];
    for (let i = 1; show && i < count; i++) {
      const mark = element('div', 'dialkit-slider-hashmark');
      // Where the handle's centre lands at this stop.
      const at = i / count * 100;
      const place = sliderHandle(at);
      mark.style.left = place.css;
      dots.push({ mark, stop: i, place, covered: false });
    }
    hashes.replaceChildren(...dots.map(dot => dot.mark));
    coverDots();
  };

  function apply(next: SliderProps, first: boolean) {
    const previous = props;
    props = next;
    if (!first && next === previous)
      return;
    const nextMin = next.min ?? 0, nextMax = next.max ?? 1, nextStep = next.step ?? 0.01;
    const rangeChanged = nextMin !== min || nextMax !== max || nextStep !== step;
    if (rangeChanged) {
      min = nextMin;
      max = nextMax;
      step = nextStep;
      decimals = decimalsForStep(step, min, max);
      track.setAttribute('aria-valuemin', String(min));
      track.setAttribute('aria-valuemax', String(max));
      drawHashmarks(true);
    }
    if (first || next.label !== previous.label) {
      labelNode.data = next.label;
      track.setAttribute('aria-label', next.label);
      input.setAttribute('aria-label', `${next.label} value`);
    }
    pill.sync(next.shortcut, next.shortcutActive);
    const unitChanged = next.unit !== unit;
    unit = next.unit;
    if (first || rangeChanged || unitChanged || next.value !== value) {
      if (glideNext && !first && !rangeChanged && next.value !== value) {
        // Asked to spring to this value: aim the fill before showing it, as a key press does.
        glideNext = false;
        springTarget = percentOf(next.value);
        fillPercent.set(springTarget);
      }
      showValue(next.value);
    }
  }

  function edit() {
    editing = true;
    input.value = valueText;
    input.style.width = display.offsetWidth + 'px';
    input.style.display = '';
    display.style.display = 'none';
    track.tabIndex = -1;
    input.focus();
    input.select();
  }
  function setEditable(next: boolean) {
    clearTimeout(timer);
    if (editable === next)
      return;
    editable = next;
    display.classList.toggle('dialkit-slider-value-editable', next);
    display.style.cursor = next ? 'text' : 'default';
  }
  function finishEdit(cancel = false) {
    if (!editing)
      return;
    editing = false;
    const typed = parseFloat(input.value);
    input.style.display = 'none';
    display.style.display = '';
    track.tabIndex = 0;
    setEditable(false);
    if (!cancel && !Number.isNaN(typed)) {
      glideTo(roundValue(Math.max(min, Math.min(max, typed)), step, min, max));
    }
  }

  track.addEventListener('keydown', event => {
    handleSliderKey(event, value, min, max, step, next => {
      // A key that would pass min or max bumps the track instead.
      const direction = sliderKeyDirection(event.key);
      if (next === value && direction && (direction > 0 ? value >= max : value <= min))
        stretch.bump(direction);
      glideTo(next);
    }, edit);
  });
  track.addEventListener('pointerdown', event => {
    if (editing || stopGesture)
      return;
    const startValue = value;
    const startX = event.clientX, startY = event.clientY;
    let isClick = true;
    aim(null);
    stopGesture = startPointerGesture(event, track, {
      move(next) {
        if (isClick && Math.hypot(next.clientX - startX, next.clientY - startY) > CLICK_THRESHOLD) {
          isClick = false;
          dragging = true;
        }
        if (isClick)
          return;
        stretch.pull(next.clientX);
        const raw = positionToValue(next.clientX);
        const rounded = roundValue(raw, step, min, max);
        if (isDiscrete(min, max, step)) {
          // The fill leans toward the pointer but stays near its stop, and glides when the stop changes.
          const stop = percentOf(rounded);
          fillPercent.set(stop + (percentOf(raw) - stop) * SNAP_PULL);
        }
        else
          fillPercent.jump(percentOf(raw));
        commit(rounded);
        syncHandle();
      },
      end(cancelled, last) {
        stopGesture = null;
        if (cancelled) {
          stretch.reset();
          if (!isClick)
            commit(startValue);
        }
        else {
          if (isClick && last) {
            const committed = clickValue(last.clientX);
            springTarget = percentOf(committed);
            // A second click mid-flight carries the first one's momentum.
            fillPercent.set(springTarget);
            commit(committed);
          }
          else if (!isClick && isDiscrete(min, max, step)) {
            // Released between stops: settle onto the committed one.
            springTarget = percent;
            fillPercent.set(springTarget);
          }
          stretch.release();
        }
        interacting = false;
        dragging = false;
        syncFill();
        syncHandle();
      },
    });
    if (!stopGesture)
      return;
    event.preventDefault();
    // A press takes focus so the arrow keys follow on, without the keyboard's focus ring.
    track.focus(POINTER_FOCUS);
    interacting = true;
    // One measurement per press; every move is read against it.
    wrapperRect = wrapper.getBoundingClientRect();
    // A stepped slider's snap already gives slack at the ends, so it stretches from the edge.
    stretch.press(wrapperRect, isDiscrete(min, max, step) ? 0 : DEAD_ZONE);
    syncHandle();
  });
  track.addEventListener('focus', () => {
    keyboardFocus = track.matches(':focus-visible');
    syncHandle();
  });
  track.addEventListener('blur', () => {
    keyboardFocus = false;
    syncHandle();
  });
  track.addEventListener('mouseenter', () => {
    hovered = true;
    syncHandle();
  });
  // Tells the row which value a click here would land on, so the default marker can light
  // up while the pointer is over its spot.
  // The label and value sit over the track, so this listens on the whole wrapper.
  // The rect is measured once per hover, not on every move; a resize drops it.
  wrapper.addEventListener('mouseenter', () => { wrapperRect = null; });
  wrapper.addEventListener('mousemove', event => {
    if (editing || stopGesture)
      return aim(null);
    wrapperRect ??= wrapper.getBoundingClientRect();
    aim({ end: 0, value: clickValue(event.clientX) });
  });
  wrapper.addEventListener('mouseleave', () => aim(null));
  track.addEventListener('mouseleave', () => {
    hovered = false;
    syncHandle();
  });
  labelText.addEventListener('mouseenter', () => syncTruncatedTitle(labelText, props.label));
  // Resting on the value makes it editable; a click then swaps in the input.
  display.addEventListener('mouseenter', () => {
    clearTimeout(timer);
    timer = setTimeout(() => setEditable(true), VALUE_EDIT_DELAY);
  });
  display.addEventListener('mouseleave', () => setEditable(false));
  display.addEventListener('pointerdown', event => {
    if (editable)
      event.stopPropagation();
  });
  display.addEventListener('click', event => {
    if (!editable)
      return;
    event.stopPropagation();
    event.preventDefault();
    edit();
  });
  input.addEventListener('pointerdown', event => event.stopPropagation());
  input.addEventListener('click', event => event.stopPropagation());
  input.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key !== 'Enter' && event.key !== 'Escape')
      return;
    event.preventDefault();
    finishEdit(event.key === 'Escape');
    track.focus({ preventScroll: true });
  });
  input.addEventListener('blur', () => finishEdit());

  const stopSizes = [
    observeSize(wrapper, width => { trackWidth = width; wrapperRect = null; drawHashmarks(); }),
    () => dodge?.stop(),
  ];
  apply(initial, true);
  return {
    update(next) {
      apply(next, false);
    },
    destroy() {
      clearTimeout(timer);
      stopGesture?.(false);
      fillPercent.stop();
      stretch.stop();
      handleHeight.stop();
      stopSizes.forEach(stop => stop());
      stopGlide();
      clearTimeout(glideExpiry);
      wrapper.remove();
    },
  };
}
