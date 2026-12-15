import { DialStore, type ControlMeta, type DialValue, type TransitionConfig } from '../store/DialStore';
import { editedPaths, revisionOf } from '../store/changes';
import { mountValueControl } from './value-control';
import type { PanelTools } from './panel-tools';
import { rejectLocked } from './locks';
import { mountColorControl } from '../color-control';
import { mountImageControl } from '../image-control';
import { mountDialPad } from '../dial-pad-control';
import { mountPathControl } from '../path-control';
import type { DialPadValue } from '../dial-pad';
import { mountFolder, mountSlider, mountTextControl, mountToggle } from './controls';
import { mountSelectControl } from './menus';
import { mountTransitionControl, type TransitionControlProps } from './transitions';
import { subscribeShortcut, type ActiveShortcut } from './shortcuts';
import { element, placeNode, type Mounted } from './dom';
export interface ControlRendererProps {
  panelId: string;
  controls: ControlMeta[];
  values: Record<string, DialValue>;
  transitionDuration?: TransitionControlProps['durationControl'];
}

/** One mounted control: its place in the DOM, what it shows, and how to refresh it. */
interface Item {
  key: string;
  control: ControlMeta;
  value: DialValue | undefined;
  /** The control's own nodes in its host: almost always one, so `first === last`. */
  first: Node;
  last: Node;
  /** Sends the control its current props. */
  push(): void;
  destroy(): void;
  /** Folders only. */
  children?: Level;
}

/** The controls that share one host element, in order. */
interface Level {
  host: HTMLElement;
  items: Item[];
}

const keyOf = (control: ControlMeta) => `${control.type}:${control.path}`;

function sameList(a: readonly unknown[] | undefined, b: readonly unknown[] | undefined): boolean {
  if (a === b)
    return true;
  if (!a || !b || a.length !== b.length)
    return false;
  return a.every((item, index) => {
    const other = b[index];
    if (item === other)
      return true;
    return typeof item === 'object' && typeof other === 'object' && item !== null && other !== null
      && (item as { value?: unknown }).value === (other as { value?: unknown }).value
      && (item as { label?: unknown }).label === (other as { label?: unknown }).label;
  });
}

/** Whether two descriptions of the same control would draw the same thing, value aside. */
function sameControl(a: ControlMeta, b: ControlMeta): boolean {
  if (a === b)
    return true;
  return a.spec === b.spec && a.label === b.label && a.min === b.min && a.max === b.max && a.step === b.step
    && a.placeholder === b.placeholder && a.defaultOpen === b.defaultOpen && a.allowGradient === b.allowGradient
    && sameList(a.options, b.options)
    && (a.pad === b.pad || JSON.stringify(a.pad) === JSON.stringify(b.pad))
    && a.pathConfig === b.pathConfig
    && (a.shortcut === b.shortcut || (!!a.shortcut && !!b.shortcut && a.shortcut.key === b.shortcut.key
      && a.shortcut.modifier === b.shortcut.modifier && a.shortcut.mode === b.shortcut.mode && a.shortcut.interaction === b.shortcut.interaction));
}

function sameDuration(a: ControlRendererProps['transitionDuration'], b: ControlRendererProps['transitionDuration']): boolean {
  return a === b || (!!a && !!b && a.value === b.value && a.onChange === b.onChange && a.min === b.min && a.max === b.max && a.step === b.step);
}

/**
 * Renders a control tree. A value change reaches only the control it belongs to;
 * a change of structure keeps every control that is still there, with its DOM,
 * focus, folder state and gesture.
 */
export function mountControlRenderer(host: HTMLElement, initial: ControlRendererProps): Mounted<ControlRendererProps> {
  return renderControls(host, initial);
}

export function renderControls(host: HTMLElement, initial: ControlRendererProps, tools?: PanelTools): Mounted<ControlRendererProps> {
  let props = initial;
  let revision = revisionOf(props.values);
  let active: ActiveShortcut = null;
  // Keep controls as direct children: folder spacing depends on this DOM structure.
  const root: Level = { host, items: [] };
  /** Every control that shows a value, for the per-change walk. */
  let leaves: Item[] = [];
  let byPath = new Map<string, Item>();

  const isActive = (path: string) => active !== null && active.panelId === props.panelId && active.path === path;

  function leaf<P>(target: HTMLElement, control: ControlMeta, factory: (host: HTMLElement, props: P) => Mounted<P>, toProps: (item: Item, change: (value: DialValue) => void) => P): Item {
    const item = { key: keyOf(control), control, value: props.values[control.path] } as Item;
    const change = (value: DialValue) => {
      if (!tools || !rejectLocked(props.panelId, item.control.path))
        DialStore.updateValue(props.panelId, item.control.path, value);
    };
    const mark = target.lastChild;
    // The wrapper is the keyed row, including any auxiliary file inputs.
    // A transition already has a folder header for its own lock.
    const wrapper = tools && control.type !== 'transition' ? element('div', 'dialkit-lock-row') : null;
    if (wrapper) target.append(wrapper);
    const instance = factory(wrapper ?? target, toProps(item, change));
    if (target.lastChild === mark)
      target.append(document.createComment(''));
    item.first = mark ? mark.nextSibling! : target.firstChild!;
    item.last = target.lastChild!;
    item.push = () => instance.update(toProps(item, change));
    item.destroy = () => {
      instance.destroy();
      wrapper?.remove();
    };
    return item;
  }

  function create(target: HTMLElement, control: ControlMeta): Item | null {
    switch (control.type) {
      case 'folder': {
        const folder = mountFolder(target, { title: control.label, defaultOpen: control.defaultOpen });
        const children: Level = { host: folder.body, items: [] };
        const item: Item = {
          key: keyOf(control), control, value: undefined, first: folder.element, last: folder.element, children,
          push: () => folder.update({ title: item.control.label, defaultOpen: item.control.defaultOpen }),
          destroy() {
            children.items.forEach(child => child.destroy());
            folder.destroy();
          },
        };
        reconcile(children, control.children ?? []);
        return item;
      }
      case 'slider':
        return leaf(target, control, mountSlider, ({ control: c, value }, onChange) => ({ label: c.label, value: value as number, min: c.min, max: c.max, step: c.step, onChange, shortcut: c.shortcut, shortcutActive: isActive(c.path) }));
      case 'toggle':
        return leaf(target, control, mountToggle, ({ control: c, value }, onChange) => ({ label: c.label, checked: value as boolean, onChange, shortcut: c.shortcut, shortcutActive: isActive(c.path) }));
      case 'text':
        return leaf(target, control, mountTextControl, ({ control: c, value }, onChange) => ({ label: c.label, value: value as string, placeholder: c.placeholder, onChange }));
      case 'select':
        return leaf(target, control, mountSelectControl, ({ control: c, value }, onChange) => ({ label: c.label, value: value as string, options: c.options ?? [], onChange }));
      case 'color':
        return leaf(target, control, mountColorControl, ({ control: c, value }, onChange) => ({ label: c.label, value: value as string, allowGradient: c.allowGradient, onChange }));
      case 'image':
        return leaf(target, control, mountImageControl, ({ control: c, value }, onChange) => ({ label: c.label, value: value as string, options: c.options, onChange }));
      case 'range': case 'angle': case 'vector': case 'seed': case 'stepper':
      case 'progress': case 'anchor': case 'monitor':
        return leaf(target, control, mountValueControl, ({ control: c, value }, onChange) => ({
          label: c.label, spec: c.spec!, value, onChange,
        }));
      case 'pad':
        return leaf(target, control, mountDialPad, ({ control: c, value }, onChange) => ({ ...c.pad, label: c.label, value: value as DialPadValue, onChange }));
      case 'path':
        return leaf(target, control, mountPathControl, ({ control: c, value }, onChange) => ({
          label: c.label, spec: c.pathConfig ?? { type: 'path' }, value: value as string, onChange,
        }));
      case 'transition':
        return leaf(target, control, mountTransitionControl, ({ control: c, value }, onChange) => ({ panelId: props.panelId, path: c.path, label: c.label, value: value as TransitionConfig, durationControl: props.transitionDuration, onChange }));
      case 'action': {
        const node = element('button', 'dialkit-button', control.label);
        const item: Item = {
          key: keyOf(control), control, value: undefined, first: node, last: node,
          push() {
            node.textContent = item.control.label;
          },
          destroy() {
            node.remove();
          },
        };
        node.addEventListener('click', () => DialStore.triggerAction(props.panelId, item.control.path));
        target.append(node);
        return item;
      }
      default:
        return null;
    }
  }

  /** Brings a kept control up to date with its new description and value. */
  function refresh(item: Item, control: ControlMeta) {
    const previous = item.control;
    item.control = control;
    const changed = !sameControl(previous, control);
    if (item.children) {
      if (changed)
        item.push();
      reconcile(item.children, control.children ?? []);
      return;
    }
    // An action shows no value: only its label can change.
    if (control.type === 'action') {
      if (changed)
        item.push();
      return;
    }
    const value = props.values[control.path];
    if (changed || value !== item.value) {
      item.value = value;
      item.push();
    }
  }

  function reconcile(level: Level, controls: ControlMeta[]) {
    const old = level.items;
    // Same controls in the same order: nothing moves.
    if (old.length === controls.length && old.every((item, index) => item.key === keyOf(controls[index]))) {
      old.forEach((item, index) => refresh(item, controls[index]));
      return;
    }
    const kept = new Map<string, Item>();
    for (const item of old)
      kept.set(item.key, item);
    // Where this level's controls begin among the host's other children.
    const before = old.length ? old[0].first.previousSibling : null;
    const next: Item[] = [];
    for (const control of controls) {
      const key = keyOf(control);
      let item = kept.get(key) ?? null;
      if (item) {
        kept.delete(key);
        refresh(item, control);
      }
      else
        item = create(level.host, control);
      if (item)
        next.push(item);
    }
    kept.forEach(item => item.destroy());
    level.items = next;
    // New controls were appended in order, so only an existing run needs arranging.
    if (!old.length)
      return;
    let cursor = before ? before.nextSibling : level.host.firstChild;
    for (const item of next) {
      if (item.first !== cursor) {
        let node: Node | null = item.first;
        while (node) {
          const following: Node | null = node === item.last ? null : node.nextSibling;
          placeNode(level.host, node, cursor);
          node = following;
        }
      }
      cursor = item.last.nextSibling;
    }
  }

  function index() {
    leaves = [];
    byPath = new Map();
    const walk = (level: Level) => {
      for (const item of level.items) {
        if (item.children)
          walk(item.children);
        else if (item.control.type !== 'action') {
          leaves.push(item);
          byPath.set(item.control.path, item);
        }
      }
    };
    walk(root);
    tools?.index(root.items);
  }

  function clear() {
    root.items.forEach(item => item.destroy());
    root.items = [];
    leaves = [];
    byPath = new Map();
  }

  function refreshValue(item: Item) {
    const value = props.values[item.control.path];
    if (value !== item.value) {
      item.value = value;
      item.push();
    }
  }

  const stopShortcut = subscribeShortcut(next => {
    const previous = active;
    active = next;
    // Only the control that lost the highlight and the one that gained it.
    if (previous?.panelId === props.panelId)
      byPath.get(previous.path)?.push();
    if (next?.panelId === props.panelId)
      byPath.get(next.path)?.push();
  });
  reconcile(root, props.controls);
  index();
  return {
    update(next) {
      const previous = props;
      const before = revision;
      props = next;
      revision = revisionOf(next.values);
      if (next === previous && revision === before)
        return;
      if (next.panelId !== previous.panelId) {
        // Another panel: its controls only look like this one's.
        clear();
        reconcile(root, next.controls);
        index();
        return;
      }
      const durationChanged = !sameDuration(next.transitionDuration, previous.transitionDuration);
      if (next.controls !== previous.controls) {
        // The store hands out a new array only when a panel is registered or
        // updated; an equal copy from anywhere else costs one comparison a control.
        reconcile(root, next.controls);
        index();
      }
      else if (revision !== before) {
        const paths = editedPaths(before, revision);
        if (paths && byPath.size === leaves.length) {
          for (const path of paths) {
            const item = byPath.get(path);
            if (item) refreshValue(item);
          }
        } else leaves.forEach(refreshValue);
        tools?.update(paths);
      }
      if (durationChanged) {
        for (const item of leaves) {
          if (item.control.type === 'transition')
            item.push();
        }
      }
    },
    destroy() {
      stopShortcut();
      clear();
    },
  };
}
