import { DialStore, type Preset, type ShortcutConfig } from '../store/DialStore';
import { connectDropdownKeyboard, type DropdownKind } from '../dropdown-keyboard';
import { openDropdownOnKey } from '../control-keyboard';
import { applyDropdownPosition, getDialKitPortalRoot, getDropdownPosition, observeDropdownPosition } from '../dropdown-position';
import { findControl, formatToggleShortcut } from '../shortcut-utils';
import { ICON_CHEVRON, ICON_TRASH, ICON_PLUS, ICON_CHECK } from '../icons';
import { deleteVersion } from '../versions/controller';
import { eventWithin, getPopupContainer } from '../dom-root';
import { element, icon, type Mounted } from './dom';
import { createPresence, createSpringValue, springEasing, type Presence, type SpringOptions } from './animation';

// The motion of every menu. Popups spring in and out on the same curve; the
// chevron and the pressed trigger are springs that can be turned round mid-flight.
const POPUP_SPRING: SpringOptions = { visualDuration: 0.15, bounce: 0 };
const CHEVRON_SPRING: SpringOptions = { visualDuration: 0.2, bounce: 0.15 };
const PRESS_SPRING: SpringOptions = { visualDuration: 0.15, bounce: 0.3 };
/** Preset and shortcut menus rise 4px into place wherever they open. */
const MENU_HIDDEN: Keyframe = { opacity: 0, transform: 'translateY(4px) scale(0.97)' };

/**
 * A new animation waits for the next frame and shows no progress on it, so a
 * popup would answer its click a frame late. Timing it from the frame the
 * click arrived in puts that first frame a step in instead.
 */
function startWithoutDelay(node: HTMLElement) {
  const now = node.ownerDocument.timeline?.currentTime;
  if (now == null || typeof node.getAnimations !== 'function')
    return;
  for (const animation of node.getAnimations()) {
    if (animation.pending && animation.startTime === null)
      animation.startTime = now;
  }
}
function setText(node: Node, text: string) {
  if (node.textContent !== text)
    node.textContent = text;
}
function setData(node: HTMLElement, key: string, value: string) {
  if (node.dataset[key] !== value)
    node.dataset[key] = value;
}

/** The trigger's chevron: points up while its menu is open. */
function mountChevron(trigger: HTMLElement) {
  const chevron = icon(ICON_CHEVRON, 'dialkit-select-chevron');
  chevron.setAttribute('stroke-width', '2.5');
  const rotation = createSpringValue(0, degrees => {
    chevron.style.transform = degrees ? `rotate(${degrees}deg)` : '';
  }, CHEVRON_SPRING);
  trigger.append(chevron);
  return { element: chevron, setOpen: (open: boolean) => rotation.set(open ? 180 : 0), destroy: () => rotation.stop() };
}

/** Shrinks a button a little while it is held, by pointer or with Enter. */
function mountPressScale(button: HTMLElement, pressed = 0.9) {
  const scale = createSpringValue(1, value => {
    button.style.transform = value === 1 ? '' : `scale(${value})`;
  }, PRESS_SPRING, 0.0005);
  let held = false;
  const release = () => {
    if (!held)
      return;
    held = false;
    window.removeEventListener('pointerup', release);
    window.removeEventListener('pointercancel', release);
    scale.set(1);
  };
  const press = () => {
    if (held)
      return;
    held = true;
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    scale.set(pressed);
  };
  const pointerdown = (event: PointerEvent) => {
    if (event.button === 0 && event.isPrimary)
      press();
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.repeat)
      press();
  };
  const keyup = (event: KeyboardEvent) => {
    if (event.key === 'Enter')
      release();
  };
  button.addEventListener('pointerdown', pointerdown);
  button.addEventListener('keydown', keydown);
  button.addEventListener('keyup', keyup);
  button.addEventListener('blur', release);
  return () => {
    release();
    scale.stop();
    button.removeEventListener('pointerdown', pointerdown);
    button.removeEventListener('keydown', keydown);
    button.removeEventListener('keyup', keyup);
    button.removeEventListener('blur', release);
  };
}

export interface PopupMenuOptions {
  className: string;
  kind: DropdownKind;
  /**
   * Brings the contents up to date. Runs on opening and on `refresh()` while
   * open, so it should leave unchanged contents alone. Returns true when it
   * rebuilt them, which is when the popup may need placing again.
   */
  populate: (popup: HTMLElement) => boolean;
  /** How the popup looks before it enters and after it leaves. `above` is true when it opens upwards. */
  hidden: Keyframe | ((above: boolean) => Keyframe);
  /** Defaults to the trigger's width. */
  width?: number;
  /** Scale from the edge that touches the trigger. */
  anchorOrigin?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * A popup anchored to a trigger button: placed against it, kept there while the
 * page moves, keyboard-driven, and animated in and out. Closing starts the exit
 * and the popup leaves the document when that ends; opening again meanwhile
 * turns the exit round.
 */
export function popupMenu(trigger: HTMLButtonElement, options: PopupMenuOptions) {
  // In the document from opening until the exit animation has finished.
  let popup: HTMLDivElement | undefined;
  let open = false;
  let above = false;
  let presence: Presence | undefined;
  let presenceAbove = false;
  let exitTiming: { duration: number; easing: string } | undefined;
  let stopKeyboard: (() => void) | undefined, stopPosition: (() => void) | undefined;
  const outside = (event: Event) => {
    if (!eventWithin(event, trigger, popup))
      close();
  };
  // The hidden keyframe depends on which way the popup opened.
  const currentPresence = (node: HTMLDivElement) => {
    if (!presence || presenceAbove !== above) {
      presence?.cancel();
      presenceAbove = above;
      exitTiming ??= springEasing(POPUP_SPRING);
      presence = createPresence(node, { hidden: typeof options.hidden === 'function' ? options.hidden(above) : options.hidden, spring: POPUP_SPRING, exit: exitTiming });
    }
    return presence;
  };
  const place = () => {
    if (!popup || !open)
      return;
    if (!trigger.isConnected || !trigger.getClientRects().length) {
      close();
      return;
    }
    const position = getDropdownPosition(trigger, popup, { fixed: true, dropdownHeight: popup.scrollHeight + 2, width: options.width });
    above = position.above;
    applyDropdownPosition(popup, position, options.anchorOrigin);
  };
  const stopObserving = () => {
    stopKeyboard?.();
    stopPosition?.();
    stopKeyboard = stopPosition = undefined;
    document.removeEventListener('pointerdown', outside);
  };
  const remove = () => {
    presence?.cancel();
    presence = undefined;
    popup?.remove();
    popup = undefined;
  };
  const setOpen = (next: boolean) => {
    open = next;
    trigger.dataset.open = String(next);
    trigger.setAttribute('aria-expanded', String(next));
    options.onOpenChange?.(next);
  };
  function close() {
    if (!open)
      return;
    stopObserving();
    setOpen(false);
    const leaving = popup;
    if (!leaving)
      return;
    const exit = currentPresence(leaving).exit();
    startWithoutDelay(leaving);
    exit.then(finished => {
      if (finished && !open && popup === leaving)
        remove();
    });
  }
  function show() {
    if (open || trigger.disabled)
      return;
    if (!popup) {
      popup = element('div', options.className);
      popup.style.position = 'fixed';
      // Beside the trigger's own root so the popup keeps its theme; a trigger
      // mounted on its own still gets the default one.
      const root = getDialKitPortalRoot(trigger);
      if (!root)
        popup.classList.add('dialkit-root');
      (root ?? getPopupContainer(trigger)).append(popup);
    }
    const node = popup;
    options.populate(node);
    setOpen(true);
    // Places the popup at once, so the enter animation knows which way it opened.
    // Either observer can find the trigger unusable and close the menu again.
    const position = observeDropdownPosition(trigger, place, () => popup);
    const keyboard = open ? connectDropdownKeyboard(trigger, node, close, options.kind) : undefined;
    if (!open) {
      position();
      keyboard?.();
      return;
    }
    stopPosition = position;
    stopKeyboard = keyboard;
    document.addEventListener('pointerdown', outside);
    currentPresence(node).enter();
    startWithoutDelay(node);
  }
  const click = () => {
    if (open)
      close();
    else
      show();
  };
  const key = (e: KeyboardEvent) => openDropdownOnKey(e, show);
  trigger.setAttribute('aria-haspopup', options.kind === 'select' ? 'listbox' : options.kind === 'presets' ? 'menu' : 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.addEventListener('click', click);
  trigger.addEventListener('keydown', key);
  return {
    isOpen: () => open,
    close,
    /** Call after the contents' inputs change. Does nothing while closed. */
    refresh() {
      if (popup && open && options.populate(popup))
        place();
    },
    destroy() {
      stopObserving();
      if (open)
        setOpen(false);
      remove();
      trigger.removeEventListener('click', click);
      trigger.removeEventListener('keydown', key);
    }
  };
}

export type SelectOption = string | {
  value: string;
  label: string;
};
/** A bare string is its own value and is shown title-cased. */
export function normalizeOptions(options: SelectOption[]): { value: string; label: string }[] {
  return options.map(option => typeof option === 'string' ? { value: option, label: option.replace(/\b\w/g, c => c.toUpperCase()) } : option);
}
export interface SelectControlProps {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
}
export function mountSelectControl(host: HTMLElement, initial: SelectControlProps): Mounted<SelectControlProps> {
  let props = initial;
  let options = normalizeOptions(props.options);
  const row = element('div', 'dialkit-select-row');
  const trigger = element('button', 'dialkit-select-trigger');
  const label = element('span', 'dialkit-select-label');
  const right = element('div', 'dialkit-select-right');
  const value = element('span', 'dialkit-select-value');
  right.append(value);
  trigger.append(label, right);
  const chevron = mountChevron(right);
  row.append(trigger);
  host.append(row);
  // The option buttons in the popup, and the options they were built from.
  let buttons: HTMLButtonElement[] = [];
  let built: typeof options | undefined;
  const menu = popupMenu(trigger, {
    className: 'dialkit-select-dropdown',
    kind: 'select',
    anchorOrigin: true,
    hidden: above => ({ opacity: 0, transform: `translateY(${above ? 8 : -8}px) scale(0.95)` }),
    onOpenChange: chevron.setOpen,
    populate(popup) {
      const rebuild = built !== options || buttons[0]?.parentElement !== popup;
      if (rebuild) {
        built = options;
        buttons = options.map(option => {
          const b = element('button', 'dialkit-select-option', option.label);
          b.addEventListener('click', () => {
            props.onChange(option.value);
            menu.close();
          });
          return b;
        });
        popup.replaceChildren(...buttons);
      }
      buttons.forEach((b, i) => setData(b, 'selected', String(options[i].value === props.value)));
      return rebuild;
    },
  });
  function render() {
    setText(label, props.label);
    setText(value, options.find(o => o.value === props.value)?.label ?? props.value);
    const disabled = !options.length;
    if (trigger.disabled !== disabled)
      trigger.disabled = disabled;
    menu.refresh();
  }
  render();
  return {
    update(next) {
      if (next.options !== props.options) {
        const normalized = normalizeOptions(next.options);
        if (normalized.length !== options.length || normalized.some((o, i) => o.value !== options[i].value || o.label !== options[i].label))
          options = normalized;
      }
      props = next;
      render();
    }, destroy() {
      menu.destroy();
      chevron.destroy();
      row.remove();
    }
  };
}
export interface PresetManagerProps {
  panelId: string;
  presets: Preset[];
  activePresetId: string | null;
  onAdd?: () => void;
}
export function mountPresetManager(host: HTMLElement, initial: PresetManagerProps): Mounted<PresetManagerProps> {
  let props = initial;
  const row = element('div', 'dialkit-preset-manager');
  const trigger = element('button', 'dialkit-preset-trigger');
  const label = element('span', 'dialkit-preset-label');
  trigger.setAttribute('aria-label', 'Versions');
  trigger.append(label);
  const chevron = mountChevron(trigger);
  row.append(trigger);
  host.append(row);
  // What the popup's rows were built from, so an unchanged list is left alone.
  let built = '';
  let builtIn: HTMLElement | undefined;
  const menu = popupMenu(trigger, {
    className: 'dialkit-preset-dropdown',
    kind: 'presets',
    hidden: MENU_HIDDEN,
    onOpenChange: chevron.setOpen,
    populate(popup) {
      const versions = [{ id: null, name: DialStore.getBaseName(props.panelId) }, ...props.presets];
      const signature = JSON.stringify([props.activePresetId, versions.map(version => [version.id, version.name])]);
      if (built === signature && builtIn === popup)
        return false;
      built = signature;
      builtIn = popup;
      popup.replaceChildren(...versions.map(preset => {
        const active = preset.id === props.activePresetId;
        const item = element('div', 'dialkit-preset-item');
        item.dataset.active = String(active);
        const name = element('button', 'dialkit-preset-name', preset.name);
        item.addEventListener('click', () => {
          if (preset.id)
            DialStore.loadPreset(props.panelId, preset.id);
          else
            DialStore.clearActivePreset(props.panelId);
          menu.close();
        });
        const check = icon(active ? ICON_CHECK : [], 'dialkit-preset-check');
        check.removeAttribute('stroke-linejoin');
        item.append(check, name);
        if (preset.id) {
          const del = element('button', 'dialkit-preset-delete');
          del.title = `Delete ${preset.name}`;
          del.setAttribute('aria-label', del.title);
          del.append(icon(ICON_TRASH));
          del.addEventListener('click', (event) => { event.stopPropagation(); deleteVersion(props.panelId, preset.id!); });
          item.append(del);
        }
        return item;
      }));
      const divider = element('div', 'dialkit-preset-divider');
      divider.setAttribute('role', 'separator');
      const create = element('button', 'dialkit-preset-create');
      const plus = icon(ICON_PLUS[0], 'dialkit-preset-check');
      plus.setAttribute('stroke-width', '2.5');
      plus.removeAttribute('stroke-linejoin');
      create.append(plus, document.createTextNode('New version'));
      create.addEventListener('click', () => {
        if (props.onAdd) props.onAdd(); else DialStore.saveNewPreset(props.panelId);
        menu.close();
        trigger.focus();
      });
      popup.append(divider, create);
      return true;
    },
  });
  function render() {
    const active = props.presets.find(p => p.id === props.activePresetId);
    setText(label, active?.name ?? DialStore.getBaseName(props.panelId));
    setData(trigger, 'hasPreset', String(!!active));
    menu.refresh();
  }
  render();
  return {
    update(next) {
      props = next;
      render();
    }, destroy() {
      menu.destroy();
      chevron.destroy();
      row.remove();
    }
  };
}

// What the shortcuts menu shows for each shortcut. A shortcut without a key
// works by hovering its control, so it has no key to name.
function shortcutKeyLabel(shortcut: ShortcutConfig): string {
  return shortcut.key ? formatToggleShortcut(shortcut) : '—';
}
function shortcutModeLabel(shortcut: ShortcutConfig): string {
  const interaction = shortcut.interaction ?? 'scroll';
  if (interaction === 'scroll-only' || (interaction === 'scroll' && !shortcut.key))
    return 'scroll';
  return `key+${interaction}`;
}
export interface ShortcutsMenuProps {
  panelId: string;
}
export function mountShortcutsMenu(host: HTMLElement, initial: ShortcutsMenuProps): Mounted<ShortcutsMenuProps> {
  let props = initial;
  const trigger = element('button', 'dialkit-shortcuts-trigger');
  trigger.title = 'Keyboard shortcuts';
  trigger.setAttribute('aria-label', trigger.title);
  trigger.append(icon(['M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z', 'M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8']));
  host.append(trigger);
  const stopPress = mountPressScale(trigger);
  let built = '';
  let builtIn: HTMLElement | undefined;
  const menu = popupMenu(trigger, {
    className: 'dialkit-shortcuts-dropdown',
    kind: 'help',
    hidden: MENU_HIDDEN,
    width: 280,
    populate(popup) {
      const panel = DialStore.getPanel(props.panelId);
      const rows = Object.entries(panel?.shortcuts ?? {}).map(([path, shortcut]) =>
        [shortcutKeyLabel(shortcut), findControl(panel!.controls, path)?.label ?? path, shortcutModeLabel(shortcut)]);
      const signature = JSON.stringify(rows);
      if (built === signature && builtIn === popup)
        return false;
      built = signature;
      builtIn = popup;
      const list = element('div', 'dialkit-shortcuts-list');
      for (const [key, label, mode] of rows) {
        const row = element('div', 'dialkit-shortcuts-row');
        row.append(element('span', 'dialkit-shortcuts-row-key', key), element('span', 'dialkit-shortcuts-row-label', label), element('span', 'dialkit-shortcuts-row-mode', mode));
        list.append(row);
      }
      popup.replaceChildren(element('div', 'dialkit-shortcuts-title', 'Keyboard Shortcuts'), list, element('div', 'dialkit-shortcuts-hint', 'See pill badges on controls for keys'));
      return true;
    },
  });
  let shown: boolean | undefined;
  const render = () => {
    const any = Object.keys(DialStore.getPanel(props.panelId)?.shortcuts ?? {}).length > 0;
    if (shown !== any) {
      shown = any;
      trigger.style.display = any ? '' : 'none';
      if (!any)
        menu.close();
    }
    menu.refresh();
  };
  const stop = DialStore.subscribeGlobal(render);
  render();
  return {
    update(next) {
      props = next;
      render();
    }, destroy() {
      stop();
      stopPress();
      menu.destroy();
      trigger.remove();
    }
  };
}
