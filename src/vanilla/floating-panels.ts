// The panels floating over the page. The timeline dock reads this list so it
// can keep out from under them; a panel says when it has moved or changed shape.

import { callListeners, pageSingleton } from '../store/shared';

const registry = pageSingleton('floatingPanels', () => ({
  panels: new Map<HTMLElement, () => boolean>(),
  listeners: new Set<() => void>(),
}));

/**
 * Lists a panel for as long as it is in the document. `open` says whether it is
 * showing its controls: a panel collapsed to its bubble is small enough to sit
 * over the dock. Returns the way to take the panel off the list.
 */
export function addFloatingPanel(panel: HTMLElement, open: () => boolean): () => void {
  registry.panels.set(panel, open);
  floatingPanelsChanged();
  return () => {
    registry.panels.delete(panel);
    floatingPanelsChanged();
  };
}

/** A listed panel moved, opened, closed or changed mode. */
export function floatingPanelsChanged(): void {
  callListeners(registry.listeners);
}

/** Every listed panel, with whether it is open right now. */
export function getFloatingPanels(): ReadonlyMap<HTMLElement, () => boolean> {
  return registry.panels;
}

export function subscribeFloatingPanels(listener: () => void): () => void {
  registry.listeners.add(listener);
  return () => {
    registry.listeners.delete(listener);
  };
}
