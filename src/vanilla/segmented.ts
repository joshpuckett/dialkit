import { handleSegmentKey, labelSegmentedControl } from '../control-keyboard';
import { formatToggleShortcut } from '../shortcut-utils';
import { getActiveElement } from '../dom-root';
import type { ShortcutConfig } from '../store/DialStore';
import { element, observeSize, type Mounted } from './dom';
import { prefersReducedMotion } from './animation';
import { createShortcutPill } from './shortcuts';

export interface SegmentedControlProps<T extends string = string> {
  options: {
    value: T;
    label: string;
  }[];
  value: T;
  onChange: (value: T) => void;
}

const PILL_SLIDE = 'left 0.2s cubic-bezier(0.25, 1, 0.5, 1), width 0.2s cubic-bezier(0.25, 1, 0.5, 1)';

export function mountSegmentedControl<T extends string>(host: HTMLElement, initial: SegmentedControlProps<T>): Mounted<SegmentedControlProps<T>> {
  let props = initial;
  const group = element('div', 'dialkit-segmented');
  group.setAttribute('role', 'radiogroup');
  group.addEventListener('keydown', handleSegmentKey);
  const pill = element('div', 'dialkit-segmented-pill');
  pill.setAttribute('aria-hidden', 'true');
  group.append(pill);
  host.append(group);
  labelSegmentedControl(group);

  let buttons: HTMLButtonElement[] = [];
  let shown: SegmentedControlProps<T>['options'] = [];
  let activeIndex = -1;
  // Where each button sits, measured when the group is laid out, so a change of value reads nothing.
  let spans: { left: number; width: number }[] = [];
  let pillLeft = NaN, pillWidth = NaN;

  const measure = () => {
    spans = buttons.map(button => ({ left: button.offsetLeft, width: button.offsetWidth }));
  };
  const placePill = (slide: boolean) => {
    const span = spans[activeIndex];
    if (!span || span.width === 0 || (span.left === pillLeft && span.width === pillWidth))
      return;
    // The pill appears in place the first time and after a resize; only a new value slides it.
    pill.style.transition = slide && !Number.isNaN(pillLeft) && !prefersReducedMotion() ? PILL_SLIDE : 'none';
    pill.style.left = `${pillLeft = span.left}px`;
    pill.style.width = `${pillWidth = span.width}px`;
  };
  const mark = (index: number, active: boolean) => {
    const button = buttons[index];
    if (!button)
      return;
    button.dataset.active = String(active);
    button.setAttribute('aria-checked', String(active));
    button.tabIndex = active ? 0 : -1;
  };
  const sameOptions = (next: SegmentedControlProps<T>['options']) =>
    next === shown || (next.length === shown.length && next.every((option, index) => option.value === shown[index].value && option.label === shown[index].label));

  function apply(next: SegmentedControlProps<T>, first: boolean) {
    const previous = props;
    props = next;
    if (!first && next === previous)
      return;
    let rebuilt = false;
    if (first || !sameOptions(next.options)) {
      const active = getActiveElement(group);
      const focused = buttons.indexOf(active as HTMLButtonElement);
      const focusedValue = focused >= 0 ? shown[focused]?.value : undefined;
      buttons.forEach(button => button.remove());
      buttons = next.options.map((option, index) => {
        const button = element('button', 'dialkit-segmented-button', option.label);
        button.setAttribute('role', 'radio');
        button.addEventListener('click', () => props.onChange(props.options[index].value));
        group.append(button);
        return button;
      });
      shown = next.options;
      activeIndex = -1;
      buttons.forEach((_, index) => mark(index, false));
      if (focusedValue !== undefined)
        buttons[next.options.findIndex(option => option.value === focusedValue)]?.focus({ preventScroll: true });
      rebuilt = true;
    }
    else
      shown = next.options;
    const index = next.options.findIndex(option => option.value === next.value);
    if (rebuilt || index !== activeIndex) {
      mark(activeIndex, false);
      mark(activeIndex = index, true);
      // A canvas tool can be dismissed, leaving both choices inactive.
      pill.hidden = index < 0;
      if (index < 0 && buttons.length) buttons[0].tabIndex = 0;
      else if (index > 0) buttons[0].tabIndex = -1;
      if (rebuilt && !first)
        measure();
      placePill(!rebuilt);
    }
  }

  const stopSize = observeSize(group, () => {
    measure();
    placePill(false);
  });
  apply(initial, true);
  return {
    update(next) {
      apply(next, false);
    },
    destroy() {
      stopSize();
      group.remove();
    },
  };
}

export interface ToggleProps {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  shortcut?: ShortcutConfig;
  shortcutActive?: boolean;
}

const TOGGLE_OPTIONS: SegmentedControlProps<'off' | 'on'>['options'] = [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }];

export function mountToggle(host: HTMLElement, initial: ToggleProps): Mounted<ToggleProps> {
  let props = initial;
  const row = element('div', 'dialkit-labeled-control');
  const label = element('span', 'dialkit-labeled-control-label');
  const labelNode = document.createTextNode(props.label);
  label.append(labelNode);
  row.append(label);
  host.append(row);
  const pill = createShortcutPill(label, formatToggleShortcut);
  pill.sync(props.shortcut, props.shortcutActive);
  const onChange = (value: 'off' | 'on') => props.onChange(value === 'on');
  const segmented = mountSegmentedControl(row, { options: TOGGLE_OPTIONS, value: props.checked ? 'on' : 'off', onChange });
  return {
    update(next) {
      const previous = props;
      props = next;
      if (next === previous)
        return;
      if (next.label !== previous.label)
        labelNode.data = next.label;
      pill.sync(next.shortcut, next.shortcutActive);
      if (next.checked !== previous.checked)
        segmented.update({ options: TOGGLE_OPTIONS, value: next.checked ? 'on' : 'off', onChange });
    },
    destroy() {
      segmented.destroy();
      row.remove();
    },
  };
}
