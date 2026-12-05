// The toolbar button that shows and hides the dock.

import { ICON_TIMELINE } from '../../icons';
import { TimelineUiStore } from '../../store/TimelineUiStore';
import { element } from '../dom';
import { filledIcon, pressable } from './motion';

/** Mounts the dock's show/hide button into `host` (a panel toolbar). Returns the cleanup. */
export function mountTimelineToggleButton(host: HTMLElement): { element: HTMLButtonElement; destroy(): void } {
  const node = element('button', 'dialkit-toolbar-add dialkit-timeline-toolbar-toggle');
  node.append(filledIcon(ICON_TIMELINE));
  node.addEventListener('click', () => TimelineUiStore.toggle());
  const stopPress = pressable(node);
  let shown: boolean | undefined;
  const render = () => {
    const visible = TimelineUiStore.getVisible();
    if (visible === shown) return;
    shown = visible;
    const label = visible ? 'Hide timeline' : 'Show timeline';
    if (visible) node.dataset.active = '';
    else delete node.dataset.active;
    node.setAttribute('aria-pressed', String(visible));
    node.setAttribute('aria-label', label);
    node.title = label;
  };
  const stop = TimelineUiStore.subscribe(render);
  render();
  host.append(node);
  return {
    element: node,
    destroy() {
      stop();
      stopPress();
      node.remove();
    },
  };
}
