import { DialStore, type ControlMeta, type DialValue } from '../store/DialStore';
import { sameDialValue } from '../store/values';
import { ICON_RESET } from '../icons';
import { element } from './dom';
import { installLocks } from './locks';
import { dice, die, tool } from './panel-buttons';
import { randomValue } from './randomize';

interface Row {
  control: ControlMeta;
  first: Node;
  children?: { items: Row[] };
}
type Group = { controls: ControlMeta[]; reset: HTMLButtonElement; dirty: number };
type Field = { groups: Group[]; control: ControlMeta; dirty: boolean; tick?: HTMLElement; original?: DialValue };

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
      if (control.type === 'slider') {
        const tick = element('i', 'dialkit-tick');
        first.firstElementChild!.append(tick);
        field.tick = tick;
        cleanup.push(() => tick.remove());
      }
      if (control.type === 'seed') {
        const button = first.querySelector<HTMLElement>('.dialkit-seed-row button[aria-label^="Roll"]');
        if (button) cleanup.push(die(button));
      }
    }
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
      const { tick, control } = field;
      if (tick) {
        const hidden = !changed;
        if (tick.hidden !== hidden) tick.hidden = hidden;
        if (field.original !== original && typeof original === 'number') {
          const min = control.min ?? 0;
          const percent = 100 * (original - min) / ((control.max ?? 1) - min);
          tick.style.left = `clamp(0px, ${percent}%, calc(100% - 1px))`;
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
