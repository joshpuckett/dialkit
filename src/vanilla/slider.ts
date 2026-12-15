import { handleSliderKey } from '../control-keyboard';
import { decimalsForStep, roundValue, snapToDecile, formatSliderShortcut } from '../shortcut-utils';
import { startPointerGesture, type StopGesture } from '../pointer-gesture';
import { syncTruncatedTitle } from '../truncated-title';
import type { ShortcutConfig } from '../store/DialStore';
import { element, observeSize, type Mounted } from './dom';
import { createSpringValue, prefersReducedMotion } from './animation';
import { createShortcutPill } from './shortcuts';
import { springFromRest } from './springs';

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
const DEAD_ZONE = 32;
const MAX_CURSOR_RANGE = 200;
const MAX_STRETCH = 8;
// The handle fades out of the way when it would sit under the label or the value.
const HANDLE_BUFFER = 8;
const LABEL_CSS_LEFT = 10;
const VALUE_CSS_RIGHT = 12;
const UNMEASURED_LEFT = 30;
const UNMEASURED_RIGHT = 78;
const VALUE_EDIT_DELAY = 800;

const CLICK_SPRING = { stiffness: 300, damping: 25, mass: 0.8 };
const STRETCH_SPRING = { visualDuration: 0.35, bounce: 0.15 };
const HANDLE_WIDTH_SPRING = { visualDuration: 0.25, bounce: 0.15 };
const HANDLE_HEIGHT_SPRING = { visualDuration: 0.2, bounce: 0.1 };
const HANDLE_FADE = 'opacity 150ms ease-out';
const POINTER_FOCUS: FocusOptions & { focusVisible: boolean } = { preventScroll: true, focusVisible: false };

/** How many steps fit the range, without the float error of e.g. 0.9 / 0.3. */
function stepCount(min: number, max: number, step: number): number {
  return Math.round((max - min) / step * 1e9) / 1e9;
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

  // What is on screen. `update` compares against these, so an unchanged render writes nothing.
  let min = NaN, max = NaN, step = NaN, decimals = 0;
  let value = NaN;
  let valueText = '';
  let unit: string | undefined;
  let percent = 0;
  let editing = false, hovered = false, editable = false;
  let interacting = false, dragging = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopGesture: StopGesture | null = null;
  let wrapperRect: DOMRect | null = null;
  // Sizes arrive from the browser's layout pass; nothing here measures.
  let trackWidth = 0, labelWidth = 0, valueWidth = 0;

  const percentOf = (next: number) => max > min ? Math.max(0, Math.min(100, (next - min) / (max - min) * 100)) : 0;

  // The fill leads the value during a drag and during a click's spring.
  let springTarget: number | null = null;
  const paintFill = (next: number) => {
    fill.style.width = `${next}%`;
    handle.style.left = `max(5px, calc(${next}% - 9px))`;
  };
  const fillPercent = createSpringValue(0, paintFill, CLICK_SPRING, 0.02);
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
  /** Ends a click's spring: a key press or a typed value lands at once. */
  const snapFill = () => {
    fillPercent.stop();
    syncFill();
  };

  const stretch = createSpringValue(0, px => {
    track.style.width = px ? `calc(100% + ${Math.abs(px)}px)` : '';
    track.style.transform = px < 0 ? `translateX(${px}px)` : '';
  }, STRETCH_SPRING, 0.05);
  const rubberStretch = (clientX: number) => {
    if (!wrapperRect)
      return 0;
    const sign = clientX < wrapperRect.left ? -1 : clientX > wrapperRect.right ? 1 : 0;
    const past = sign < 0 ? wrapperRect.left - clientX : clientX - wrapperRect.right;
    return sign * MAX_STRETCH * Math.sqrt(Math.min(Math.max(0, past - DEAD_ZONE) / MAX_CURSOR_RANGE, 1));
  };
  const positionToValue = (clientX: number) => {
    if (!wrapperRect)
      return value;
    // The rect is the wrapper as drawn, so this holds inside a scaled ancestor too.
    const position = Math.max(0, Math.min(1, (clientX - wrapperRect.left) / (wrapperRect.width || 1)));
    return min + position * (max - min);
  };

  // Handle: hidden at rest, a full bar on hover, brighter while dragging.
  let shownActive = false, shownOpacity = 0, shownWidth = 0.25, shownHeight = 1;
  const paintHandle = () => {
    handle.style.transform = `translateY(-50%) scaleX(${handleWidth.get()}) scaleY(${handleHeight.get()})`;
  };
  const handleWidth = createSpringValue(shownWidth, paintHandle, HANDLE_WIDTH_SPRING, 0.0005);
  const handleHeight = createSpringValue(shownHeight, paintHandle, HANDLE_HEIGHT_SPRING, 0.0005);
  handle.style.opacity = '0';
  paintHandle();
  const dodges = () => {
    let left = UNMEASURED_LEFT, right = UNMEASURED_RIGHT;
    if (trackWidth > 0) {
      if (labelWidth > 0)
        left = (LABEL_CSS_LEFT + labelWidth + HANDLE_BUFFER) / trackWidth * 100;
      if (valueWidth > 0)
        right = (trackWidth - VALUE_CSS_RIGHT - valueWidth - HANDLE_BUFFER) / trackWidth * 100;
    }
    return percent < left || percent > right;
  };
  const syncHandle = () => {
    const active = hovered || interacting;
    if (active !== shownActive) {
      shownActive = active;
      track.classList.toggle('dialkit-slider-active', active);
    }
    const dodge = active && dodges();
    const opacity = !active ? 0 : dodge ? 0.1 : dragging ? 0.9 : 0.5;
    const width = active ? 1 : 0.25;
    const height = dodge ? 0.75 : 1;
    if (opacity !== shownOpacity) {
      shownOpacity = opacity;
      handle.style.transition = prefersReducedMotion() ? 'none' : HANDLE_FADE;
      handle.style.opacity = String(opacity);
    }
    if (width !== shownWidth)
      springFromRest(handleWidth, shownWidth = width);
    if (height !== shownHeight)
      springFromRest(handleHeight, shownHeight = height);
  };

  const showValue = (next: number) => {
    value = next;
    const text = typeof next === 'number' ? next.toFixed(decimals) : '';
    if (text !== valueText)
      valueNode.data = valueText = text;
    track.setAttribute('aria-valuenow', String(next));
    track.setAttribute('aria-valuetext', unit ? `${text} ${unit}` : text);
    percent = percentOf(next);
    syncFill();
    if (shownActive)
      syncHandle();
  };
  const commit = (next: number) => {
    if (next === value)
      return;
    showValue(next);
    props.onChange(next);
  };

  const drawHashmarks = () => {
    const count = stepCount(min, max, step);
    const marks: HTMLElement[] = [];
    // A mark for every stop inside the range when there are few, else one per tenth.
    const discrete = count <= 10;
    for (let i = 1; i < (discrete ? count : 10); i++) {
      const mark = element('div', 'dialkit-slider-hashmark');
      mark.style.left = `${discrete ? i / count * 100 : i * 10}%`;
      marks.push(mark);
    }
    hashes.replaceChildren(...marks);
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
      drawHashmarks();
    }
    if (first || next.label !== previous.label) {
      labelNode.data = next.label;
      track.setAttribute('aria-label', next.label);
      input.setAttribute('aria-label', `${next.label} value`);
    }
    pill.sync(next.shortcut, next.shortcutActive);
    const unitChanged = next.unit !== unit;
    unit = next.unit;
    if (first || rangeChanged || unitChanged || next.value !== value)
      showValue(next.value);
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
      commit(roundValue(Math.max(min, Math.min(max, typed)), step, min, max));
      snapFill();
    }
  }

  track.addEventListener('keydown', event => {
    handleSliderKey(event, value, min, max, step, next => {
      commit(next);
      snapFill();
    }, edit);
  });
  track.addEventListener('pointerdown', event => {
    if (editing || stopGesture)
      return;
    const startValue = value;
    const startX = event.clientX, startY = event.clientY;
    let isClick = true;
    stopGesture = startPointerGesture(event, track, {
      move(next) {
        if (isClick && Math.hypot(next.clientX - startX, next.clientY - startY) > CLICK_THRESHOLD) {
          isClick = false;
          dragging = true;
        }
        if (isClick)
          return;
        stretch.jump(rubberStretch(next.clientX));
        const raw = positionToValue(next.clientX);
        fillPercent.jump(percentOf(raw));
        commit(roundValue(raw, step, min, max));
        syncHandle();
      },
      end(cancelled, last) {
        stopGesture = null;
        if (cancelled) {
          stretch.jump(0);
          if (!isClick)
            commit(startValue);
        }
        else {
          if (isClick && last) {
            // Coarse steps snap to the nearest step, fine ones to a tenth when close to one.
            const raw = positionToValue(last.clientX);
            const snapped = stepCount(min, max, step) <= 10
              ? Math.max(min, Math.min(max, min + Math.round((raw - min) / step) * step))
              : snapToDecile(raw, min, max);
            const committed = roundValue(snapped, step, min, max);
            springTarget = percentOf(committed);
            // A second click mid-flight carries the first one's momentum.
            fillPercent.set(springTarget);
            commit(committed);
          }
          if (stretch.get() !== 0)
            springFromRest(stretch, 0);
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
    syncHandle();
  });
  track.addEventListener('mouseenter', () => {
    hovered = true;
    syncHandle();
  });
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
    observeSize(wrapper, width => { trackWidth = width; if (shownActive) syncHandle(); }),
    observeSize(label, width => { labelWidth = width; if (shownActive) syncHandle(); }),
    observeSize(display, width => { valueWidth = width; if (shownActive) syncHandle(); }),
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
      handleWidth.stop();
      handleHeight.stop();
      stopSizes.forEach(stop => stop());
      wrapper.remove();
    },
  };
}
