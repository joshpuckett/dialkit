import { cleanNumber } from './numeric';

export type KeyEvent = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey' | 'target' | 'currentTarget' | 'preventDefault' | 'stopPropagation'>;

/** Which way a slider key moves the value: 1 toward max, -1 toward min, 0 for other keys. */
export function sliderKeyDirection(key: string): 1 | -1 | 0 {
  return ['ArrowRight', 'ArrowUp', 'PageUp', 'End'].includes(key) ? 1
    : ['ArrowLeft', 'ArrowDown', 'PageDown', 'Home'].includes(key) ? -1 : 0;
}

/** The grid starts at min unless the control supplies a different snapping origin. */
export function sliderKeyValue(key: string, value: number, min: number, max: number, step: number, shift = false, origin = min): number | undefined {
  if (key === 'Home') return min;
  if (key === 'End') return max;
  const direction = ['ArrowRight', 'ArrowUp', 'PageUp'].includes(key) ? 1
    : ['ArrowLeft', 'ArrowDown', 'PageDown'].includes(key) ? -1 : 0;
  if (!direction) return undefined;
  if (!(step > 0) || max <= min) return min;
  const amount = (key.startsWith('Page') || shift) ? 10 : 1;
  const position = (value - origin) / step;
  const nextStep = direction > 0 ? Math.floor(position + 1e-9) + amount : Math.ceil(position - 1e-9) - amount;
  const next = origin + nextStep * step;
  return Math.max(min, Math.min(max, cleanNumber(next)));
}

export function handleSliderKey(event: KeyEvent, value: number, min: number, max: number, step: number, change: (value: number) => void, edit: () => void, origin = min): void {
  if (event.target !== event.currentTarget || event.altKey || event.metaKey || event.ctrlKey) return;
  const next = sliderKeyValue(event.key, value, min, max, step, event.shiftKey, origin);
  if (next === undefined && event.key !== 'Enter') return;
  event.preventDefault();
  event.stopPropagation();
  if (next === undefined) edit();
  else change(next);
}

export function activateOnKey(event: KeyEvent, activate: () => void): void {
  if (event.target !== event.currentTarget || !['Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  activate();
}

export function optionKeyIndex(key: string, index: number, count: number, wrap = false): number | undefined {
  if (!count) return undefined;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const delta = ['ArrowRight', 'ArrowDown'].includes(key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(key) ? -1 : 0;
  if (!delta) return undefined;
  return wrap ? (index + delta + count) % count : Math.max(0, Math.min(count - 1, index + delta));
}

export function handleSegmentKey(event: KeyEvent): void {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  const group = event.currentTarget as HTMLElement;
  const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>('.dialkit-segmented-button:not(:disabled)'));
  const next = optionKeyIndex(event.key, buttons.indexOf(event.target as HTMLButtonElement), buttons.length, true);
  if (next === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  buttons[next].focus({ preventScroll: true });
  buttons[next].click();
}

let labelId = 0;
export function labelSegmentedControl(group: HTMLElement): void {
  if (group.hasAttribute('aria-label') || group.hasAttribute('aria-labelledby')) return;
  const label = group.closest('.dialkit-labeled-control')?.querySelector<HTMLElement>('.dialkit-labeled-control-label');
  if (!label) { group.setAttribute('aria-label', 'Options'); return; }
  label.id ||= `dialkit-segment-label-${++labelId}`;
  group.setAttribute('aria-labelledby', label.id);
}

export function openDropdownOnKey(event: KeyEvent, open: () => void): void {
  if (!['ArrowDown', 'ArrowUp'].includes(event.key) || event.altKey || event.metaKey || event.ctrlKey) return;
  event.preventDefault();
  event.stopPropagation();
  open();
}

/** Find the next control in the owner's document order, excluding floating content. */
export function adjacentTabStop(trigger: HTMLElement, backwards = false): HTMLElement | undefined {
  const candidates = Array.from(trigger.ownerDocument.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]'));
  const stops = candidates.filter(el => el === trigger || (
    el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== 'hidden' &&
    !el.closest('[inert], [aria-hidden="true"], .dialkit-select-dropdown, .dialkit-preset-dropdown, .dialkit-color-popover')
  ));
  const index = stops.indexOf(trigger);
  return index < 0 ? undefined : stops[index + (backwards ? -1 : 1)];
}
