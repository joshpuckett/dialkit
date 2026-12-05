// Keeps the dock out from under the open floating panels. A panel that reaches down
// into the dock's rows takes that side of the page, and the dock's edge stops
// short of it. A panel that ends above the dock leaves it at full width.

import { getFloatingPanels, subscribeFloatingPanels } from '../floating-panels';

/** Space left between the dock and a panel beside it. */
const GAP = 8;
/** Below this the dock stays full width and the panel sits over it, as on a phone. */
const MIN_DOCK_WIDTH = 480;

export interface DockInsets {
  left: number | null;
  right: number | null;
}

type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>;

/** The dock edges to pull in, in pixels from each side of the page; null leaves an edge where the stylesheet put it. */
export function getDockInsets(dock: Box, panels: Iterable<Box>, pageWidth: number, margins: { left: number; right: number }): DockInsets {
  let { left, right } = margins;
  for (const panel of panels) {
    if (!panel.width || !panel.height) continue;
    if (panel.bottom <= dock.top || panel.top >= dock.bottom) continue;
    const onLeft = panel.left + panel.width / 2 < pageWidth / 2;
    const nextLeft = onLeft ? Math.max(left, panel.right + GAP) : left;
    const nextRight = onLeft ? right : Math.max(right, pageWidth - panel.left + GAP);
    // A panel that would squeeze the dock too far is left sitting over it.
    if (pageWidth - nextLeft - nextRight < MIN_DOCK_WIDTH) continue;
    left = nextLeft;
    right = nextRight;
  }
  return { left: left > margins.left ? Math.round(left) : null, right: right > margins.right ? Math.round(right) : null };
}

/** Watches the panels and the dock, and moves the dock's edges as they change. Returns the way to stop. */
export function keepDockClearOfPanels(root: HTMLElement): () => void {
  let frame = 0;
  let stopped = false;
  const watched = new Set<HTMLElement>();
  const margins = { left: 0, right: 0 };
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => schedule());

  function measure() {
    frame = 0;
    if (stopped) return;
    const panels = getFloatingPanels();
    for (const panel of panels.keys()) {
      if (watched.has(panel)) continue;
      watched.add(panel);
      observer?.observe(panel);
    }
    for (const panel of watched) {
      if (panels.has(panel)) continue;
      watched.delete(panel);
      observer?.unobserve(panel);
    }
    const dock = root.getBoundingClientRect();
    if (!dock.height) {
      apply({ left: null, right: null });
      return;
    }
    // An edge the dock has not moved is still where the stylesheet put it.
    const style = getComputedStyle(root);
    if (!root.style.left) margins.left = parseFloat(style.left) || 0;
    if (!root.style.right) margins.right = parseFloat(style.right) || 0;
    const floating = [...panels]
      .filter(([panel, open]) => panel.isConnected && panel.dataset.mode !== 'inline' && open())
      .map(([panel]) => panel.getBoundingClientRect());
    apply(getDockInsets(dock, floating, document.documentElement.clientWidth, margins));
  }

  function apply(insets: DockInsets) {
    const left = insets.left === null ? '' : `${insets.left}px`;
    const right = insets.right === null ? '' : `${insets.right}px`;
    if (root.style.left !== left) root.style.left = left;
    if (root.style.right !== right) root.style.right = right;
  }

  // One measurement a frame, after whatever moved has finished moving.
  function schedule() {
    if (stopped || frame) return;
    frame = requestAnimationFrame(measure);
  }

  observer?.observe(root);
  const stopPanels = subscribeFloatingPanels(schedule);
  window.addEventListener('resize', schedule);
  schedule();

  return () => {
    stopped = true;
    if (frame) cancelAnimationFrame(frame);
    observer?.disconnect();
    stopPanels();
    window.removeEventListener('resize', schedule);
    watched.clear();
    apply({ left: null, right: null });
  };
}
