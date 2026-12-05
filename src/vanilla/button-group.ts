import { element, type Mounted } from './dom';

export interface ButtonGroupProps {
  buttons: {
    label: string;
    onClick: () => void;
  }[];
}

/** Buttons always stack vertically (see `.dialkit-button-group`). */
export function mountButtonGroup(host: HTMLElement, initial: ButtonGroupProps): Mounted<ButtonGroupProps> {
  let props = initial;
  const group = element('div', 'dialkit-button-group');
  host.append(group);
  const buttons: HTMLButtonElement[] = [];
  const labels: string[] = [];
  function apply(next: ButtonGroupProps) {
    props = next;
    const items = next.buttons;
    // Buttons are kept by position, so one that stays keeps its focus.
    while (buttons.length > items.length) {
      buttons.pop()!.remove();
      labels.pop();
    }
    items.forEach((item, index) => {
      if (!buttons[index]) {
        const button = element('button', 'dialkit-button', item.label);
        button.addEventListener('click', () => props.buttons[index]?.onClick());
        group.append(button);
        buttons[index] = button;
        labels[index] = item.label;
      }
      else if (labels[index] !== item.label)
        buttons[index].textContent = labels[index] = item.label;
    });
  }
  apply(initial);
  return {
    update(next) {
      if (next !== props)
        apply(next);
    },
    destroy() {
      group.remove();
    },
  };
}
