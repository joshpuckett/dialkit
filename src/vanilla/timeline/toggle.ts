// The toolbar button that shows and hides the dock.

import { ICON_TIMELINE } from '../../icons';
import { TimelineUiStore } from '../../store/TimelineUiStore';
import { element, icon } from '../dom';
import { pressable } from './motion';

/**
 * Two faces in one cell: the outlined tray, and the filled one CSS reveals from
 * the bottom up while the dock is shown (aria-pressed).
 */
function timelineIcon(): HTMLElement {
  const face = element('span', 'dialkit-icon-fill');
  // The solid face is the outline with its tray filled: same strokes, so the shape never changes.
  const solid = icon([ICON_TIMELINE.lines, ICON_TIMELINE.tray], 'dialkit-icon-solid');
  solid.lastElementChild?.setAttribute('fill', 'currentColor');
  face.append(icon([ICON_TIMELINE.lines, ICON_TIMELINE.tray], 'dialkit-icon-line'), solid);
  return face;
}

/** Mounts the dock's show/hide button into `host` (a panel toolbar). Returns the cleanup. */
export function mountTimelineToggleButton(host: HTMLElement): { element: HTMLButtonElement; destroy(): void } {
  const node = element('button', 'dialkit-toolbar-add dialkit-timeline-toolbar-toggle');
  node.append(timelineIcon());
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
