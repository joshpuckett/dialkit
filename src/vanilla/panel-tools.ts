import { DialStore, type ControlMeta, type DialValue } from '../store/DialStore';
import { sameDialValue } from '../store/values';
import { bounds } from '../value-controls';
import { ICON_RESET } from '../icons';
import { element } from './dom';
import { installLocks } from './locks';
import { AIM_EVENT, glideNextChange, type Aim } from './glide';
import { springEasing } from './animation';
import { FILL_SPRING } from './slider';
import { rangeHandle, sliderHandle, withRangeEnd } from './handle-geometry';
import { dice, die, tool } from './panel-buttons';
import { randomValue } from './randomize';

interface Row {
  control: ControlMeta;
  first: Node;
  children?: { items: Row[] };
}
type Group = { controls: ControlMeta[]; reset: HTMLButtonElement; dirty: number };
// A slider has one default-value tick, a range one per end.
type Field = { groups: Group[]; control: ControlMeta; dirty: boolean; ticks?: HTMLButtonElement[]; original?: DialValue };

// Bind to the renderer's keyed rows. Each leaf knows which group counters
// to adjust, so dragging a slider never reads the rest of its folder.
export function mountPanelTools(id: string, body: HTMLElement) {
  const fields = new Map<string, Field>();
  const cleanup: (() => void)[] = [];
  const locks = installLocks(id, body, path => update([path]));
  let header: HTMLElement;
  let title: string;
  let rows: Row[] = [];
  const overflow = new ResizeObserver(showOverflow);
  function showOverflow() {
    const viewport = body.parentElement;
    viewport?.toggleAttribute('data-more-above', body.scrollTop > 0.5);
    viewport?.toggleAttribute('data-more-below', body.scrollHeight - body.clientHeight - body.scrollTop > 1);
  }
  body.addEventListener('scroll', showOverflow);

  function group(host: HTMLElement, label: string, root: boolean): Group {
    const controls: ControlMeta[] = [];
    function edit(randomize: boolean) {
      const values = DialStore.getPanel(id)?.values;
      const original = DialStore.getDefaults(id);
      if (!values || !original) return;
      const next: Record<string, DialValue> = Object.create(null);
      for (const c of controls) {
        if (locks.protects(c.path)) continue;
        const value = randomize ? randomValue(c, values[c.path]) : original[c.path];
        if (value !== undefined) next[c.path] = value;
      }
      DialStore.updateValues(id, next);
    }
    const bar = element('span', 'dialkit-tools');
    const reset = tool('Reset ' + label + ' to original values', ICON_RESET, () => edit(false));
    reset.disabled = true;
    bar.append(reset);
    if (!root) {
      const roll = tool('Randomize ' + label, dice, () => edit(true));
      cleanup.push(die(roll));
      bar.append(roll);
    }
    host.firstElementChild!.after(bar);
    cleanup.push(() => bar.remove());
    return { controls, reset, dirty: 0 };
  }

  function bind(items: Row[], groups: Group[]) {
    for (const { control, first, children } of items) {
      if (!(first instanceof HTMLElement) || control.type === 'action') continue;
      if (children) {
        const heading = first.querySelector<HTMLElement>(':scope > .dialkit-folder-header')!;
        bind(children.items, [...groups, group(heading, control.label, false)]);
        continue;
      }
      locks.add(first, control);
      if (control.type === 'monitor') continue;
      for (const group of groups) group.controls.push(control);
      const field: Field = { groups, control, dirty: false };
      fields.set(control.path, field);
      if (control.type === 'slider' || control.type === 'range') {
        const ticks = Array.from({ length: control.type === 'range' ? 2 : 1 }, (_, i) => {
          // A button, so the keyboard reaches it too; inert until it shows.
          const tick = element('button', 'dialkit-tick');
          tick.type = 'button';
          tick.inert = true;
          tick.title = 'Back to default';
          const end = control.type === 'range' ? (i ? ' end' : ' start') : '';
          tick.setAttribute('aria-label', `Reset ${control.label}${end} to default`);
          // It comes and goes with the slider fill's snappy spring.
          const { duration, easing } = springEasing(FILL_SPRING);
          tick.style.setProperty('--tick-duration', `${duration}ms`);
          tick.style.setProperty('--tick-easing', easing);
          // A press here is not the start of a drag on the row underneath.
          tick.addEventListener('pointerdown', event => {
            event.stopPropagation();
            event.preventDefault();
          });
          tick.addEventListener('click', event => {
            event.stopPropagation();
            // The tick hides once restored, so focus moves to the value it restored.
            if (document.activeElement === tick)
              first.querySelectorAll<HTMLElement>('[role="slider"]')[i]?.focus({ preventScroll: true });
            restore(control.path, i);
          });
          return tick;
        });
        first.firstElementChild!.append(...ticks);
        field.ticks = ticks;
        // Lit while the pointer is anywhere a click would land on the default, not only over
        // the marker itself.
        const onAim = (event: Event) => {
          const target = (event as CustomEvent<Aim>).detail;
          const original = DialStore.getDefaults(id)?.[control.path];
          const defaults = typeof original === 'number' ? [original] : Array.isArray(original) ? original as number[] : [];
          ticks.forEach((tick, i) => {
            const aimed = !!target && target.end === i && defaults[i] !== undefined
              && Math.abs(target.value - defaults[i]) <= 1e-9 * Math.max(1, Math.abs(defaults[i]));
            if (tick.hasAttribute('data-aimed') !== aimed) tick.toggleAttribute('data-aimed', aimed);
          });
        };
        first.addEventListener(AIM_EVENT, onAim);
        cleanup.push(() => first.removeEventListener(AIM_EVENT, onAim));
        cleanup.push(() => ticks.forEach(tick => tick.remove()));
      }
      if (control.type === 'seed') {
        const button = first.querySelector<HTMLElement>('.dialkit-seed-row button[aria-label^="Roll"]');
        if (button) cleanup.push(die(button));
      }
    }
  }

  /** Moves a slider, or one end of a range, back to its default. */
  function restore(path: string, end: number) {
    const value = DialStore.getPanel(id)?.values[path];
    const original = DialStore.getDefaults(id)?.[path];
    if (original === undefined || locks.protects(path)) return;
    let next = original;
    if (Array.isArray(value) && Array.isArray(original))
      next = withRangeEnd(value as number[], end, (original as number[])[end]);
    // Already there: no change will arrive for the control to spring to.
    if (value !== undefined && sameDialValue(value, next)) return;
    const row = fields.get(path)?.ticks?.[0]?.parentElement?.closest('.dialkit-lock-row');
    if (row) glideNextChange(row);
    DialStore.updateValues(id, { [path]: next });
  }

  function update(paths?: readonly string[]) {
    const values = DialStore.getPanel(id)?.values;
    const defaults = DialStore.getDefaults(id);
    if (!values || !defaults) return;
    for (const path of paths ?? fields.keys()) {
      const field = fields.get(path);
      if (!field) continue;
      const original = defaults[path];
      const changed = original !== undefined && !sameDialValue(values[path], original);
      const { ticks, control } = field;
      if (ticks) {
        // One default per tick: a slider's number, or each end of a range's pair.
        const ends = typeof original === 'number' ? [original] : Array.isArray(original) ? original as number[] : [];
        const current = values[path];
        const now = typeof current === 'number' ? [current] : Array.isArray(current) ? current as number[] : [];
        const { min, max } = control.type === 'range' && control.spec?.type === 'range' ? bounds(control.spec) : { min: control.min ?? 0, max: control.max ?? 1 };
        ticks.forEach((tick, i) => {
          // A range shows the tick only for the end that moved.
          const shown = changed && !(ticks.length > 1 && now[i] === ends[i]);
          if (tick.hasAttribute('data-shown') !== shown) {
            tick.toggleAttribute('data-shown', shown);
            tick.inert = !shown;
          }
        });
        if (control.type === 'range' && ends.length === 2 && now.length === 2) {
          ticks.forEach((tick, i) => {
            tick.style.left = `clamp(3.5px, ${rangeHandle(withRangeEnd(now, i, ends[i]), i, min, max).css}, calc(100% - 3.5px))`;
          });
        }
        else if (field.original !== original && ends.length === ticks.length) {
          ticks.forEach((tick, i) => {
            // Under where the handle (and step dot) stands at that value.
            tick.style.left = `clamp(3.5px, ${sliderHandle(100 * (ends[i] - min) / (max - min)).css}, calc(100% - 3.5px))`;
          });
          field.original = original;
        }
      }
      const dirty = changed && !locks.protects(path);
      if (field.dirty === dirty) continue;
      field.dirty = dirty;
      for (const group of field.groups) {
        group.dirty += dirty ? 1 : -1;
        const disabled = group.dirty === 0;
        if (group.reset.disabled !== disabled) group.reset.disabled = disabled;
      }
    }
  }

  function clear() {
    overflow.disconnect();
    locks.clear();
    fields.clear();
    for (const remove of cleanup.splice(0)) remove();
  }
  function index(items: Row[]) {
    clear();
    rows = items;
    bind(items, [group(header, title, true)]);
    overflow.observe(body);
    for (const row of body.children) overflow.observe(row);
    update();
  }

  return {
    attach(next: HTMLElement, name: string) {
      const changed = header !== next || name !== title;
      header = next;
      title = name;
      if (changed && rows.length) index(rows);
    },
    index, update,
    destroy() {
      clear();
      locks.destroy();
      body.removeEventListener('scroll', showOverflow);
    },
  };
}
export type PanelTools = ReturnType<typeof mountPanelTools>;
