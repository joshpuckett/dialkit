// The toolbar button that shows and hides the dock.

import { ICON_STROKE, ICON_TIMELINE, ICON_VIEWBOX } from '../../icons';
import { TimelineUiStore } from '../../store/TimelineUiStore';
import { element, svg } from '../dom';
import { pressable } from './motion';

/**
 * Two faces in one cell: the outlined tray, and the filled one CSS reveals from
 * the bottom up while the dock is shown (aria-pressed).
 */
function timelineIcon(): HTMLElement {
  const face = element('span', 'dialkit-icon-fill');
  // The solid face is the outline with its tray filled: same strokes, so the shape never changes.
  const layer = (className: string, trayFill: string) => {
    const node = svg('svg', { class: `dialkit-glyph ${className}`, viewBox: ICON_VIEWBOX, fill: 'none', stroke: 'currentColor', 'stroke-width': ICON_STROKE, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
    node.append(svg('path', { d: ICON_TIMELINE.lines }), svg('path', { d: ICON_TIMELINE.tray, fill: trayFill }));
    return node;
  };
  face.append(layer('dialkit-icon-line', 'none'), layer('dialkit-icon-solid', 'currentColor'));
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
