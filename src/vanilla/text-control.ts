import { observeTextSize } from '../text-autosize';
import { element, type Mounted } from './dom';

export interface TextControlProps {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}

export function mountTextControl(host: HTMLElement, initial: TextControlProps): Mounted<TextControlProps> {
  let props = initial;
  const row = element('label', 'dialkit-text-control');
  const label = element('span', 'dialkit-text-label');
  const labelNode = document.createTextNode(props.label);
  label.append(labelNode);
  const input = element('textarea', 'dialkit-text-input');
  input.rows = 1;
  input.value = props.value ?? '';
  input.placeholder = props.placeholder ?? '';
  row.append(label, input);
  host.append(row);
  // Measures once here, then on typing (it listens itself), on a new width and when fonts load.
  const size = observeTextSize(input);
  const onInput = () => props.onChange(input.value);
  input.addEventListener('input', onInput);
  return {
    update(next) {
      const previous = props;
      props = next;
      if (next === previous)
        return;
      if (next.label !== previous.label)
        labelNode.data = next.label;
      const value = next.value ?? '';
      const placeholder = next.placeholder ?? '';
      // Compared with the field itself: what was typed is already there.
      const changed = input.value !== value || input.placeholder !== placeholder;
      if (!changed)
        return;
      if (input.value !== value)
        input.value = value;
      if (input.placeholder !== placeholder)
        input.placeholder = placeholder;
      size.update();
    },
    destroy() {
      input.removeEventListener('input', onInput);
      size.destroy();
      row.remove();
    },
  };
}
