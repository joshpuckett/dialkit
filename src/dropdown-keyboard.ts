import { getDialKitPortalRoot, getDropdownPosition, observeDropdownPosition } from './dropdown-position';
import { adjacentTabStop, optionKeyIndex } from './control-keyboard';
import { getActiveElement, onFocusOutside } from './dom-root';

export type DropdownKind = 'select' | 'presets' | 'help';

let dropdownId = 0;

const ITEMS: Record<DropdownKind, string> = {
  select: '.dialkit-select-option',
  presets: '.dialkit-preset-name, .dialkit-preset-delete, .dialkit-preset-create',
  // A help popup has nothing to choose: it takes focus itself.
  help: '.dialkit-preset-name, .dialkit-preset-delete, .dialkit-preset-create',
};

/**
 * Roles, roving focus, typeahead and dismissal for a popup that is in the
 * document. The caller owns the contents and where the popup sits. Stopping
 * hands focus back to the trigger if the popup still holds it, and leaves the
 * popup inert so it can animate out untouched.
 */
export function connectDropdownKeyboard(trigger: HTMLElement, popup: HTMLElement, close: () => void, kind: DropdownKind = 'select'): () => void {
  popup.inert = false;
  popup.removeAttribute('aria-hidden');
  popup.id ||= `dialkit-dropdown-${++dropdownId}`;
  popup.setAttribute('role', kind === 'select' ? 'listbox' : kind === 'presets' ? 'menu' : 'dialog');
  popup.setAttribute('aria-label', trigger.getAttribute('aria-label') || trigger.querySelector('.dialkit-select-label')?.textContent?.trim() || trigger.getAttribute('title') || trigger.textContent?.trim() || 'Options');
  popup.tabIndex = -1;
  trigger.setAttribute('aria-controls', popup.id);

  const selector = ITEMS[kind];
  let active: HTMLElement | undefined;
  let activeIndex = 0;
  let query = '';
  let typedAt = 0;
  let leaving = false;
  const items = () => Array.from(popup.querySelectorAll<HTMLElement>(selector)).filter(el => !el.hasAttribute('disabled'));
  const focusItem = (index: number) => {
    const options = items();
    activeIndex = Math.max(0, Math.min(options.length - 1, index));
    active = options[activeIndex];
    (active ?? popup).focus({ preventScroll: true });
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const refresh = () => {
    if (trigger.matches(':disabled')) {
      leaving = true;
      const previous = adjacentTabStop(trigger, true);
      close();
      queueMicrotask(() => previous?.focus());
      return;
    }
    const options = items();
    options.forEach(el => {
      el.tabIndex = -1;
      el.setAttribute('role', kind === 'select' ? 'option' : !el.classList.contains('dialkit-preset-name') ? 'menuitem' : 'menuitemradio');
      if (kind === 'select') el.setAttribute('aria-selected', el.dataset.selected ?? 'false');
      else if (el.classList.contains('dialkit-preset-name')) el.setAttribute('aria-checked', el.parentElement?.dataset.active ?? 'false');
    });
    if (active && !active.isConnected && !leaving) focusItem(activeIndex);
  };
  refresh();
  const observer = new MutationObserver(refresh);
  observer.observe(popup, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-active', 'data-selected'] });

  const restore = () => { leaving = true; trigger.focus({ preventScroll: true }); };
  const keydown = (event: KeyboardEvent) => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
    if (event.key === 'Tab') {
      // Resume the normal document tab order at the owning control, not at its portal.
      const next = adjacentTabStop(trigger, event.shiftKey);
      restore(); close();
      if (next) { event.preventDefault(); event.stopPropagation(); queueMicrotask(() => next.focus()); }
      return;
    }
    if (event.key === 'Escape') {
      // Prevented as well as stopped: a popover this one sits in checks defaultPrevented.
      event.preventDefault(); event.stopPropagation(); restore(); close(); return;
    }
    const options = items();
    const index = options.indexOf(getActiveElement(popup) as HTMLElement);
    const next = optionKeyIndex(event.key, Math.max(0, index), options.length);
    if (next !== undefined) {
      event.preventDefault(); event.stopPropagation(); focusItem(next); return;
    }
    if (['Enter', ' '].includes(event.key) && index >= 0) {
      event.preventDefault(); event.stopPropagation(); options[index].click(); return;
    }
    if (event.key.length === 1 && event.key !== ' ') {
      const now = Date.now();
      query = now - typedAt < 700 ? query + event.key.toLocaleLowerCase() : event.key.toLocaleLowerCase();
      typedAt = now;
      const search = [...query].every(c => c === query[0]) ? query[0] : query;
      for (let offset = search.length > 1 ? 0 : 1; offset <= options.length; offset++) {
        const candidate = (Math.max(0, index) + offset) % options.length;
        if (options[candidate]?.textContent?.trim().toLocaleLowerCase().startsWith(search)) {
          focusItem(candidate); break;
        }
      }
      event.preventDefault(); event.stopPropagation();
    }
  };
  const click = (event: MouseEvent) => {
    const target = (event.target as HTMLElement).closest(selector);
    if (target && !target.classList.contains('dialkit-preset-delete')) restore();
  };
  const stopFocus = onFocusOutside([popup, trigger], () => {
    if (!leaving) { leaving = true; close(); }
  });
  popup.addEventListener('keydown', keydown);
  popup.addEventListener('click', click, true);

  const selected = items().findIndex(el => el.dataset.selected === 'true' || (el.classList.contains('dialkit-preset-name') && el.parentElement?.dataset.active === 'true'));
  focusItem(Math.max(0, selected));
  return () => {
    leaving = true;
    if (popup.contains(getActiveElement(popup))) trigger.focus({ preventScroll: true });
    popup.inert = true;
    popup.setAttribute('aria-hidden', 'true');
    observer.disconnect();
    popup.removeEventListener('keydown', keydown);
    popup.removeEventListener('click', click, true);
    stopFocus();
    trigger.removeAttribute('aria-controls');
  };
}

/**
 * For the framework adapters, which render the popup a frame after opening and
 * portal preset and help popups to the page: waits for the popup, then gives
 * those two the owner's theme and a position. The plain renderer places its own
 * popups and uses `connectDropdownKeyboard` directly.
 */
export function observeDropdownKeyboard(trigger: HTMLElement, getPopup: () => HTMLElement | null | undefined, close: () => void, kind: DropdownKind = 'select'): () => void {
  let frame = 0;
  let dispose: (() => void) | undefined;
  let stopped = false;
  const connect = () => {
    if (stopped) return;
    const popup = getPopup();
    if (!popup?.isConnected) { frame = requestAnimationFrame(connect); return; }
    const stopKeyboard = connectDropdownKeyboard(trigger, popup, close, kind);
    let stopPosition: (() => void) | undefined;
    if (kind !== 'select') {
      const root = getDialKitPortalRoot(trigger);
      if (root) {
        popup.dataset.theme = root.dataset.theme ?? 'dark';
        const styles = getComputedStyle(root);
        for (const property of Array.from(styles)) {
          if (property.startsWith('--dial-')) popup.style.setProperty(property, styles.getPropertyValue(property));
        }
      }
      const position = () => {
        const pos = getDropdownPosition(trigger, root ?? document.body, { fixed: true, dropdownHeight: popup.scrollHeight + 2, width: kind === 'help' ? 280 : trigger.getBoundingClientRect().width });
        Object.assign(popup.style, { position: 'fixed', top: `${pos.top}px`, left: `${pos.left}px`, right: 'auto', width: `${pos.width}px`, minWidth: '0', maxHeight: `${pos.maxHeight}px` });
      };
      stopPosition = observeDropdownPosition(trigger, position, () => popup);
    }
    dispose = () => { stopKeyboard(); stopPosition?.(); };
  };
  frame = requestAnimationFrame(connect);
  return () => { stopped = true; cancelAnimationFrame(frame); dispose?.(); };
}
