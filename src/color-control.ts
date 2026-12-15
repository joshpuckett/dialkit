import { clamp, colorFormat, colorToRgb, fitGamut, formatColor, maxChroma, parseColor, type Color } from './color';
import { applyDropdownPosition, getDialKitPortalRoot, getDropdownPosition, observeDropdownPosition } from './dropdown-position';
import { startPointerGesture, type StopGesture } from './pointer-gesture';
import { eventWithin, getActiveElement, onFocusOutside } from './dom-root';
import { element } from './vanilla/dom';
import { gradientCSS, parseGradient, type Gradient, type GradientKind } from './gradient';
import { mountGradientEditor } from './vanilla/gradient';
import { mountSegmentedControl, type SegmentedControlProps } from './vanilla/segmented';

export type ColorControlProps = { label: string; value: string; allowGradient?: boolean; onChange: (value: string) => void };

type FillMode = 'solid' | GradientKind;
const modes: { value: FillMode; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'linear', label: 'Linear' },
  { value: 'radial', label: 'Radial' },
  { value: 'conic', label: 'Angular' },
];
const colorFormats = [
  { value: 'hex' as const, label: 'Hex' },
  { value: 'oklch' as const, label: 'OKLCH' },
  { value: 'p3' as const, label: 'Display P3' },
];

/** The same field, tracks and format controls edit a solid fill or the selected stop. */
export function mountColorControl(host: HTMLElement, initial: ColorControlProps, presentation: 'popover' | 'inline' = 'popover') {
  return mountColorEditor(host, initial, presentation);
}

// The interactive picker coalesces paints in display P3. A frame renderer needs
// the same pixels in sRGB before it can hand a seek back to its compositor.
export function mountColorEditor(host: HTMLElement, initial: ColorControlProps, presentation: 'popover' | 'inline', frameRender = false) {
  const inline = presentation === 'inline';
  let props = initial;
  let gradient = parseGradient(initial.value);
  let selected = 0;
  const currentColor = () => gradient?.stops[selected].color ?? props.value;
  let color: Color = parseColor(currentColor()) ?? { l: 0, c: 0, h: 0, a: 1 };
  let format = colorFormat(currentColor());
  let previousGradient: Gradient | undefined;
  // A round trip through another mode should not dirty an authored shorthand.
  let original: { css: string; value: string } | undefined;
  function rememberGradient(value: string) {
    original = gradient ? { css: gradientCSS(gradient), value } : undefined;
  }
  let popup: HTMLDivElement | undefined;
  let destroyPicker = () => {};
  let stopPosition: (() => void) | undefined;
  let paintFrame = 0;
  let updatePicker = () => {};
  let stopGesture: StopGesture | null = null;
  // The props last drawn, so an update that changes nothing writes nothing.
  let drawn: { label?: string; value?: string } = {};
  const row = element('div', 'dialkit-color-control');
  const label = element('span', 'dialkit-color-label');
  const inputs = element('div', 'dialkit-color-inputs');
  const field = element('label', 'dialkit-color-field');
  const valueInput = element('input', 'dialkit-color-value');
  valueInput.type = 'text';
  valueInput.spellcheck = false;
  valueInput.autocomplete = 'off';
  const swatch = element('button', 'dialkit-color-swatch');
  swatch.setAttribute('aria-haspopup', 'dialog');
  swatch.setAttribute('aria-expanded', 'false');
  field.append(valueInput);
  inputs.append(field, swatch);
  row.append(label, inputs);
  host.append(row);
  if (inline) row.style.display = 'none';

  const render = () => {
    if (drawn.label !== props.label) {
      label.textContent = props.label;
      valueInput.setAttribute('aria-label', `${props.label} color value`);
      swatch.setAttribute('aria-label', `Pick ${props.label.toLowerCase()} color`);
    }
    if (getActiveElement(valueInput) !== valueInput && valueInput.value !== props.value) valueInput.value = props.value;
    if (drawn.value !== props.value) {
      valueInput.title = props.value;
      row.dataset.fill = gradient ? 'gradient' : 'solid';
      swatch.title = props.value;
      swatch.style.setProperty('--dial-color', props.value);
    }
    drawn = { label: props.label, value: props.value };
    updatePicker();
  };
  function readColor(value: string) {
    const parsed = parseColor(value);
    if (parsed) color = { ...parsed, h: parsed.c < 1e-7 ? color.h : parsed.h };
    format = colorFormat(value);
  }
  function publish(value: string) {
    if (original?.css === value) value = original.value;
    const changed = value !== props.value;
    props = { ...props, value };
    render();
    if (changed) props.onChange(value);
  }
  function writeColor(value: string) {
    if (gradient) gradient.stops[selected].color = value;
    publish(gradient ? gradientCSS(gradient) : value);
  }
  function switchMode(mode: FillMode) {
    if (mode === (gradient?.kind ?? 'solid')) return;
    stopGesture?.(false);
    if (mode === 'solid') {
      previousGradient = gradient;
      const value = currentColor();
      gradient = undefined;
      publish(value);
      return;
    }
    if (gradient) {
      gradient.kind = mode;
      publish(gradientCSS(gradient));
      return;
    }
    const solid = parseColor(props.value) ? props.value : formatColor(color, format);
    if (previousGradient) {
      gradient = previousGradient;
      gradient.kind = mode;
    } else {
      selected = 0;
      gradient = { kind: mode, angle: mode === 'conic' ? 0 : 90, shape: 'ellipse', center: [50, 50], stops: [
        { color: solid, position: 0 },
        { color: formatColor({ ...color, a: color.a ? 0 : 1 }, format), position: 100 },
      ] };
    }
    writeColor(solid);
  }
  const commit = (next: Color, nextFormat = format) => {
    format = nextFormat;
    // Hex and P3 are bounded output spaces. Keep the handle on the emitted color.
    color = format === 'oklch' ? next : fitGamut(next, format === 'p3' ? 'p3' : 'srgb');
    writeColor(formatColor(color, format));
  };
  const acceptText = (input: HTMLInputElement) => {
    const value = input.value.trim();
    const next = props.allowGradient === false ? undefined : parseGradient(value);
    if (!next && !parseColor(value)) {
      input.setAttribute('aria-invalid', 'true');
      input.title = 'Enter a CSS color' + (props.allowGradient === false ? '' : ' or gradient');
      return false;
    }
    input.removeAttribute('aria-invalid');
    if (next || input === valueInput) {
      gradient = next;
      previousGradient = undefined;
      rememberGradient(value);
      selected = 0;
      readColor(next?.stops[0].color ?? value);
      publish(value);
    } else {
      readColor(value);
      writeColor(value);
    }
    input.value = input === valueInput ? props.value : currentColor();
    input.title = input.value;
    return true;
  };
  valueInput.addEventListener('change', () => acceptText(valueInput));
  valueInput.addEventListener('focus', () => { if (gradient) valueInput.select(); });
  valueInput.addEventListener('blur', () => {
    valueInput.value = valueInput.title = props.value;
    valueInput.removeAttribute('aria-invalid');
  });
  valueInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { if (acceptText(valueInput)) valueInput.blur(); }
    if (e.key === 'Escape') { e.preventDefault(); valueInput.value = props.value; valueInput.removeAttribute('aria-invalid'); valueInput.blur(); }
    e.stopPropagation();
  });

  const close = (restoreFocus = false) => {
    stopGesture?.(false);
    destroyPicker();
    destroyPicker = () => {};
    previousGradient = undefined;
    if (!gradient) selected = 0;
    stopPosition?.();
    stopPosition = undefined;
    cancelAnimationFrame(paintFrame);
    popup?.remove();
    popup = undefined;
    updatePicker = () => {};
    delete row.dataset.open;
    swatch.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside);
    stopFocus?.();
    stopFocus = undefined;
    if (restoreFocus) swatch.focus({ preventScroll: true });
  };
  let stopFocus: (() => void) | undefined;
  const outside = (e: PointerEvent) => {
    if (!eventWithin(e, popup, row)) close();
  };

  const open = () => {
    if (popup) { if (!inline) close(); return; }
    rememberGradient(props.value);
    const root = inline ? host : getDialKitPortalRoot(host) ?? host;
    popup = element('div', 'dialkit-color-popover');
    popup.dataset.presentation = presentation;
    popup.style.position = inline ? 'static' : 'fixed';
    popup.setAttribute('role', inline ? 'group' : 'dialog');
    popup.setAttribute('aria-label', `${props.label} color picker`);
    const plane = element('div', 'dialkit-color-plane');
    plane.setAttribute('role', 'group');
    plane.setAttribute('aria-label', 'Color field; use arrow keys to adjust saturation and lightness');
    plane.tabIndex = 0;
    const canvas = element('canvas', 'dialkit-color-canvas');
    canvas.width = 252;
    canvas.height = 160;
    canvas.setAttribute('aria-hidden', 'true');
    const marker = element('span', 'dialkit-color-marker');
    marker.setAttribute('aria-hidden', 'true');
    plane.append(canvas, marker);
    const tracks = element('div', 'dialkit-color-tracks');
    function track(name: string, max: number, step: number, className: string) {
      const line = element('label', 'dialkit-color-track-row');
      const nameEl = element('span', '', name);
      const input = element('input', `dialkit-color-track ${className}`);
      input.type = 'range'; input.min = '0'; input.max = String(max); input.step = String(step);
      input.setAttribute('aria-label', name);
      line.append(nameEl, input); tracks.append(line);
      return input;
    }
    const hue = track('Hue', 360, 0.1, 'dialkit-color-hue');
    const opacity = track('Opacity', 100, 1, 'dialkit-color-opacity');
    hue.addEventListener('input', () => {
      const h = Number(hue.value);
      // Hue changes keep the field handle in place and match the strip preview.
      commit({ ...color, h, c: saturation * maxChroma(color.l, h, planeSpace()) });
    });
    opacity.addEventListener('input', () => commit({ ...color, a: Number(opacity.value) / 100 }));

    const modeRow = element('div', 'dialkit-labeled-control dialkit-color-mode-row');
    const modeProps = (): SegmentedControlProps<FillMode> => ({ options: modes, value: gradient?.kind ?? 'solid', onChange: switchMode });
    const mode = mountSegmentedControl(modeRow, modeProps());
    modeRow.querySelector('[role="radiogroup"]')!.setAttribute('aria-label', 'Fill type');
    const ramp = element('div', 'dialkit-color-ramp');
    let editor: ReturnType<typeof mountGradientEditor> | undefined;
    function selectStop(index: number) {
      if (selected === index) return;
      stopGesture?.(false);
      selected = index;
      readColor(currentColor());
      updatePicker();
    }
    function editRamp(next: Gradient, index: number, value: string) {
      gradient = next;
      selected = index;
      readColor(currentColor());
      publish(value);
    }
    const formatRow = element('div', 'dialkit-labeled-control dialkit-color-format-row');
    const formatProps = () => ({
      options: colorFormats, value: format, onChange: (f: typeof format) => commit(color, f),
    });
    const formats = mountSegmentedControl(formatRow, formatProps());
    formatRow.querySelector('[role="radiogroup"]')!.setAttribute('aria-label', 'Color format');
    destroyPicker = () => {
      mode.destroy();
      editor?.destroy();
      formats.destroy();
    };
    const outputRow = element('label', 'dialkit-color-css-row');
    const output = element('input', 'dialkit-color-css-input');
    outputRow.append(output);
    output.type = 'text'; output.spellcheck = false;
    output.setAttribute('aria-label', 'CSS color');
    output.addEventListener('change', () => acceptText(output));
    output.addEventListener('blur', () => {
      output.value = output.title = currentColor();
      output.removeAttribute('aria-invalid');
    });
    output.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); acceptText(output); } });
    let lastHue = -1;
    let lastSpace = '';
    let lastHueTrack = '';
    let saturation = 0;
    const planeSpace = () => format === 'hex' ? 'srgb' : 'p3';
    const ctx = canvas.getContext('2d', frameRender ? { colorSpace: 'srgb', willReadFrequently: true } : { colorSpace: 'display-p3' });
    const canvasSpace = ctx?.getContextAttributes?.().colorSpace === 'display-p3' ? 'p3' : 'srgb';
    const paint = () => {
      if (!ctx) return;
      const space = planeSpace();
      if (lastHue === color.h && lastSpace === space) return;
      lastHue = color.h; lastSpace = space;
      const pixels = ctx.createImageData(canvas.width, canvas.height);
      for (let y = 0; y < canvas.height; y++) {
        const l = 1 - y / (canvas.height - 1);
        // Normalize each row to its available chroma: the whole field is usable,
        // from neutral on the left to the richest color on the right.
        const max = maxChroma(l, color.h, space);
        for (let x = 0; x < canvas.width; x++) {
          const sample = { l, c: x / (canvas.width - 1) * max, h: color.h, a: 1 };
          const rgb = colorToRgb(sample, canvasSpace);
          const index = (y * canvas.width + x) * 4;
          rgb.forEach((n, i) => { pixels.data[index + i] = Math.round(clamp(n) * 255); });
          pixels.data[index + 3] = 255;
        }
      }
      ctx.putImageData(pixels, 0, 0);
    };
    updatePicker = () => {
      popup?.setAttribute('aria-label', `${props.label} color picker`);
      modeRow.hidden = props.allowGradient === false;
      mode.update(modeProps());
      ramp.hidden = !gradient;
      if (gradient) {
        const state = { gradient, selected, label: props.label, value: props.value };
        if (editor) editor.update(state);
        else editor = mountGradientEditor(ramp, state, selectStop, editRamp);
      } else if (editor) {
        editor.destroy();
        editor = undefined;
      }
      formats.update(formatProps());
      const max = maxChroma(color.l, color.h, planeSpace());
      // Keep the horizontal position at white and black, where chroma is zero.
      if (max > 0) saturation = clamp(color.c / max);
      marker.style.left = `${saturation * 100}%`;
      marker.style.top = `${(1 - color.l) * 100}%`;
      marker.style.background = formatColor({ ...color, a: 1 }, 'oklch');
      hue.value = String(color.h);
      opacity.value = String(color.a * 100);
      hue.setAttribute('aria-valuetext', `${Math.round(color.h)} degrees`);
      opacity.setAttribute('aria-valuetext', `${Math.round(color.a * 100)} percent`);
      const hueTrackKey = `${color.l.toFixed(5)}:${saturation.toFixed(5)}:${planeSpace()}`;
      if (hueTrackKey !== lastHueTrack) {
        lastHueTrack = hueTrackKey;
        const stops = Array.from({ length: 73 }, (_, i) => {
          const h = i * 5;
          return formatColor({ l: color.l, c: saturation * maxChroma(color.l, h, planeSpace()), h, a: 1 }, 'oklch');
        });
        hue.style.setProperty('--dial-color-track-bg', `linear-gradient(to right in oklab, ${stops.join(', ')})`);
      }
      // Fill the entire thumb independently of the shorter track beneath it.
      hue.style.setProperty('--dial-color-thumb', formatColor({ ...color, a: 1 }, 'oklch'));
      opacity.style.setProperty('--dial-color-thumb', formatColor(color, 'oklch'));
      opacity.style.setProperty('--dial-color-opaque', formatColor({ ...color, a: 1 }, 'oklch'));
      if (getActiveElement(output) !== output) {
        output.value = currentColor();
        output.removeAttribute('aria-invalid');
      }
      output.title = currentColor();
      cancelAnimationFrame(paintFrame);
      if (frameRender) paint();
      else paintFrame = requestAnimationFrame(paint);
    };
    const move = (e: PointerEvent) => {
      const rect = plane.getBoundingClientRect();
      const l = 1 - clamp((e.clientY - rect.top) / rect.height);
      saturation = clamp((e.clientX - rect.left) / rect.width);
      commit({ ...color, l, c: saturation * maxChroma(l, color.h, planeSpace()) });
    };
    plane.addEventListener('pointerdown', e => {
      if (e.button !== 0 || stopGesture) return;
      e.preventDefault();
      plane.focus({ preventScroll: true });
      const started = { color, format, saturation, value: props.value, stop: currentColor() };
      // Escape and a cancelled pointer put the starting colour back, as it was written.
      stopGesture = startPointerGesture(e, plane, {
        move,
        end(cancelled) {
          stopGesture = null;
          if (!cancelled || props.value === started.value) return;
          ({ color, format, saturation } = started);
          if (gradient) gradient.stops[selected].color = started.stop;
          publish(started.value);
        },
      });
      if (stopGesture) move(e);
    });
    // Capture taken away mid-drag: keep what was reached.
    plane.addEventListener('lostpointercapture', () => stopGesture?.(false));
    plane.addEventListener('keydown', e => {
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      const step = e.shiftKey ? 0.1 : 0.01;
      const l = clamp(color.l + (e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0));
      saturation = clamp(saturation + (e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0));
      commit({ ...color, l, c: saturation * maxChroma(l, color.h, planeSpace()) });
    });
    const firstControl = () => modeRow.hidden ? plane : modeRow.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    popup.addEventListener('keydown', e => {
      if (inline) return;
      if (e.key === 'Escape') { e.preventDefault(); close(true); }
      if (e.key === 'Tab') {
        const first = firstControl();
        const active = getActiveElement(output);
        if ((e.shiftKey && active === first) || (!e.shiftKey && active === output)) {
          swatch.focus({ preventScroll: true });
          close();
        }
      }
      e.stopPropagation();
    });
    popup.append(modeRow, ramp, plane, formatRow, tracks, outputRow);
    root.append(popup);
    // Position for the tallest mode so the switch stays put when geometry rows change.
    const maxHeight = 480;
    const updatePosition = () => {
      if (!popup) return;
      if (!host.isConnected || row.getClientRects().length === 0) { close(); return; }
      const dropdownHeight = modeRow.hidden ? popup.scrollHeight + 2 : maxHeight;
      applyDropdownPosition(popup, getDropdownPosition(row, root, { dropdownHeight, width: 280, maxHeight, preferSide: true, fixed: true, gap: 8 }), true);
    };
    updatePicker();
    if (inline) return;
    stopPosition = observeDropdownPosition(row, updatePosition, () => popup);
    row.dataset.open = 'true';
    swatch.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside);
    stopFocus = onFocusOutside([popup, row], () => close());
    firstControl()?.focus({ preventScroll: true });
  };
  swatch.addEventListener('click', open);
  row.addEventListener('click', event => {
    if (gradient && (event.target === row || event.target === label || event.target === inputs)) open();
  });
  render();
  if (inline) open();
  return {
    update(next: ColorControlProps) {
      // Called on every render of whatever wraps this: an unchanged value and label need no work.
      const changed = next.value !== props.value || next.label !== props.label || next.allowGradient !== props.allowGradient;
      if (next.value !== props.value) {
        stopGesture?.(false);
        previousGradient = undefined;
        gradient = parseGradient(next.value);
        rememberGradient(next.value);
        selected = gradient ? Math.min(selected, gradient.stops.length - 1) : 0;
        readColor(gradient?.stops[selected].color ?? next.value);
      }
      props = next;
      if (changed) render();
    },
    destroy() { close(); row.remove(); },
  };
}
