import type { ShortcutConfig } from '../store/DialStore';
import { element } from './dom';

export { mountShortcutListener, subscribeShortcut } from '../shortcut-utils';
export type { ActiveShortcut } from '../shortcut-utils';

/**
 * The shortcut hint at the end of a control's label. `sync` writes to the DOM
 * only when the shortcut or its active state changes.
 */
export function createShortcutPill(label: HTMLElement, format: (shortcut: ShortcutConfig) => string) {
  let pill: HTMLSpanElement | null = null;
  let shown: ShortcutConfig | undefined;
  let text = '';
  let active = false;
  return {
    sync(shortcut: ShortcutConfig | undefined, isActive = false) {
      if (!shortcut) {
        pill?.remove();
        pill = null;
        shown = undefined;
        return;
      }
      if (!pill) {
        pill = element('span', 'dialkit-shortcut-pill');
        label.append(pill);
        text = '';
        active = false;
        shown = undefined;
      }
      if (shortcut !== shown) {
        shown = shortcut;
        const next = format(shortcut);
        if (next !== text)
          pill.textContent = text = next;
      }
      if (isActive !== active) {
        active = isActive;
        pill.classList.toggle('dialkit-shortcut-pill-active', active);
      }
    },
  };
}
