import type { ControlMeta } from '../store/DialStore';
import { element, icon } from './dom';
import { pageSingleton } from '../store/shared';

// Same 16px grid, continuous corners and stroke as the clipboard. The
// shackle stays attached at its left foot in both positions.
const lock = [
  'M5.375 7.625V5.25C5.375 3.65 6.4 2.625 8 2.625S10.625 3.65 10.625 5.25V7.625',
  'M6.125 7.625H9.875C12.313 7.625 12.875 8.187 12.875 10.625V10.875C12.875 13.313 12.313 13.875 9.875 13.875H6.125C3.687 13.875 3.125 13.313 3.125 10.875V10.625C3.125 8.187 3.687 7.625 6.125 7.625Z',
];

// Roots for the same panel share locks. The last unmount releases all state.
type LockState = {
  paths: Set<string>;
  pins: Map<string, Set<HTMLButtonElement>>;
  listeners: Set<(path: string, owner: string) => void>;
};
const panels = pageSingleton('panelLocks', () => new Map<string, LockState>());

function jiggle(pin: HTMLButtonElement) {
  const glyph = pin.querySelector('svg')!;
  glyph.getAnimations().forEach((a) => a.cancel());
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  glyph.animate(
    reduced
      ? { opacity: [1, 0.4, 1] }
      : {
          transform: [
            'none',
            'translateX(-2px) rotate(-10deg)',
            'translateX(2px) rotate(9deg)',
            'translateX(-1px) rotate(-6deg)',
            'translateX(1px) rotate(3deg)',
            'none',
          ],
        },
    { duration: 275, easing: 'ease-out' },
  );
}

export function isLocked(id: string, path: string) {
  return panels.get(id)?.paths.has(path) ?? false;
}

export function rejectLocked(id: string, path: string) {
  const state = panels.get(id);
  if (!state?.paths.has(path)) return false;
  state.pins.get(path)?.forEach(jiggle);
  return true;
}

const labelSelector = [
  '.dialkit-slider-label',
  '.dialkit-labeled-control-label',
  '.dialkit-color-label',
  '.dialkit-text-label',
  '.dialkit-select-label',
  '.dialkit-image-label',
  '.dialkit-pad-label',
  '.dialkit-folder-title',
].join(',');

export function installLocks(id: string, section: HTMLElement, changed: (path: string) => void) {
  const state: LockState = panels.get(id) ?? { paths: new Set(), pins: new Map(), listeners: new Set() };
  const { paths: locked, pins, listeners } = state;
  panels.set(id, state);
  const refresh = new Map<string, () => void>();
  const parameters = new Map<string, Set<string>>();
  const onLock = (path: string, owner: string) => {
    refresh.get(path)?.();
    changed(owner);
  };
  listeners.add(onLock);
  const cleanup: Array<() => void> = [];
  const events = new AbortController();
  const capture = { capture: true, signal: events.signal };

  // Measure the ink, including shortcut badges. A number of labels flex to
  // fill the column, so their element width alone would put the pin at the far end.
  const positions = new Map<Element, { pin: HTMLButtonElement; host: HTMLElement }>();
  const labels = new ResizeObserver((entries) => {
    const range = document.createRange();
    const measurements = entries.map(({ target }) => {
      const { host, pin } = positions.get(target)!;
      range.selectNodeContents(target);
      const rect = target.querySelector('.dialkit-shortcut-pill')
        ? target.getBoundingClientRect()
        : range.getBoundingClientRect();
      const box = host.getBoundingClientRect();
      const scale = host.offsetWidth && box.width ? box.width / host.offsetWidth : 1;
      return { pin, left: (rect.right - box.left) / scale };
    });
    for (const { pin, left } of measurements) pin.style.setProperty('--label-end', left + 'px');
  });

  // One capture guard for all rows, including any editor that gets mounted
  // later. Tab, disclosure, scrolling and the unlock button remain available.
  function guard(e: Event) {
    if (!locked.size || !(e.target instanceof Element)) return;
    const blocked = e.target.closest<HTMLElement>('[data-dialkit-locked]');
    if (!blocked) return;
    if (e instanceof KeyboardEvent && ['Tab', 'Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes(e.key))
      return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (
      e.type === 'pointerdown' ||
      (e instanceof KeyboardEvent && !e.repeat) ||
      (e.type === 'click' && (e as MouseEvent).detail === 0)
    ) {
      // An entire editor may be locked as well as a field inside it.
      const outer = blocked.parentElement?.closest<HTMLElement>('[data-dialkit-locked]');
      rejectLocked(id, (outer ?? blocked).dataset.dialkitLocked!);
    }
  }
  for (const name of [
    'pointerdown',
    'mousedown',
    'click',
    'dblclick',
    'keydown',
    'beforeinput',
    'paste',
    'drop',
  ])
    section.addEventListener(name, guard, capture);

  function bind(anchor: HTMLElement, caption: Element, controls: HTMLElement[], path: string, label: string, owner = path) {
    const pin = element('button', 'dialkit-tool dialkit-pin');
    pin.append(icon(lock));
    anchor.append(pin);
    let buttons = pins.get(path);
    if (!buttons) pins.set(path, buttons = new Set());
    buttons.add(pin);
    positions.set(caption, { pin, host: anchor });
    labels.observe(caption);
    const sync = () => {
      const on = locked.has(path);
      pin.setAttribute('aria-pressed', String(on));
      pin.title = (on ? 'Unlock ' : 'Lock ') + label;
      pin.setAttribute('aria-label', pin.title);
      for (const control of controls) {
        if (on) {
          control.dataset.dialkitLocked = path;
          control.setAttribute('aria-disabled', 'true');
        } else {
          delete control.dataset.dialkitLocked;
          control.removeAttribute('aria-disabled');
        }
      }
    };
    sync();
    refresh.set(path, sync);
    pin.addEventListener('click', (e) => {
      e.stopPropagation();
      if (locked.has(path)) locked.delete(path);
      else {
        // Pickers live outside the row. Dismiss an open one before locking.
        const open = '[aria-haspopup][aria-expanded="true"]';
        for (const control of controls) {
          const picker = control.matches(open) ? control : control.querySelector<HTMLElement>(open);
          picker?.click();
        }
        locked.add(path);
      }
      for (const notify of listeners) notify(path, owner);
    });
    return () => {
      labels.unobserve(caption);
      positions.delete(caption);
      refresh.delete(path);
      buttons.delete(pin);
      if (!buttons.size) pins.delete(path);
      pin.remove();
      for (const control of controls) {
        delete control.dataset.dialkitLocked;
        control.removeAttribute('aria-disabled');
      }
    };
  }

  // Changing the transition type replaces only its parameter rows.
  function observeEditor(row: HTMLElement, c: ControlMeta) {
    const host = row.querySelector<HTMLElement>(':scope > .dialkit-folder-content > .dialkit-folder-inner > div')!;
    const parts = new Map<HTMLElement, () => void>();
    // Index only the active editor's fields. A dot in a user's control key
    // does not make it a parameter of a different control.
    const fields = new Set<string>();
    parameters.set(c.path, fields);
    function sync() {
      for (const [part, remove] of parts)
        if (!host.contains(part)) {
          remove();
          parts.delete(part);
        }
      for (const part of host.querySelectorAll<HTMLElement>(
        ':scope > :is(.dialkit-slider-wrapper,.dialkit-labeled-control)',
      )) {
        if (parts.has(part)) continue;
        const caption = part.querySelector(labelSelector)!;
        const field = part.querySelector<HTMLElement>(
          '.dialkit-slider,.dialkit-segmented,.dialkit-text-input',
        )!;
        const name = caption.textContent!.trim();
        const curve = name === 'Ease' && host.querySelector<HTMLElement>('.dialkit-easing-viz');
        const key = JSON.stringify([c.path, name]);
        fields.add(key);
        const remove = bind(
          part,
          caption,
          curve ? [field, curve] : [field],
          key,
          c.label + ' ' + name,
          c.path,
        );
        part.classList.add('dialkit-subrow');
        parts.set(part, () => {
          fields.delete(key);
          part.classList.remove('dialkit-subrow');
          remove();
        });
      }
    }
    const observer = new MutationObserver(() => {
      sync();
      if (locked.size) changed(c.path);
    });
    observer.observe(host, { childList: true });
    sync();
    cleanup.push(() => {
      observer.disconnect();
      parameters.delete(c.path);
      for (const remove of parts.values()) remove();
    });
  }

  function add(row: HTMLElement, c: ControlMeta) {
    const { path, label, type } = c;
    if (type === 'action') return;
    if (type === 'transition') {
      const header = row.querySelector<HTMLElement>(':scope > .dialkit-folder-header')!;
      const content = row.querySelector<HTMLElement>(':scope > .dialkit-folder-content')!;
      cleanup.push(bind(header, header.querySelector('.dialkit-folder-title')!, [content], path, label));
    } else {
      const host = row;
      const control = host.firstElementChild as HTMLElement;
      const caption = row.querySelector(labelSelector);
      if (caption) cleanup.push(bind(host, caption, [control], path, label));
    }
    if (type === 'transition') observeEditor(row, c);
  }
  return {
    // A bulk replacement would also overwrite any locked field in the value.
    protects(path: string) {
      if (locked.has(path)) return true;
      const fields = parameters.get(path);
      if (fields) for (const key of fields) if (locked.has(key)) return true;
      return false;
    },
    add,
    clear() {
      for (const remove of cleanup.splice(0)) remove();
    },
    destroy() {
      events.abort();
      labels.disconnect();
      listeners.delete(onLock);
      if (!listeners.size) panels.delete(id);
      cleanup.forEach((fn) => fn());
    },
  };
}
