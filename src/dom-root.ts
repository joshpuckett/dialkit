// Focus and click checks that still hold when DialKit renders inside a shadow root, where
// document.activeElement and a document listener's event.target both point at the host.

/** The focused element, looked up from `from`'s own tree and followed down through open shadow roots. */
export function getActiveElement(from?: Node | null): Element | null {
  const root = from?.getRootNode();
  let active = root instanceof ShadowRoot ? root.activeElement : document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

/** Whether the event started inside any of `nodes`, seen through open shadow roots. */
export function eventWithin(event: Event, ...nodes: Array<Node | null | undefined>): boolean {
  const path = event.composedPath();
  return nodes.some(node => node != null && path.includes(node));
}

/** The element the event really started on, rather than the shadow host it was retargeted to. */
export function eventOrigin(event: Event): Element | null {
  const origin = event.composedPath()[0] ?? event.target;
  return origin instanceof Element ? origin : null;
}

/** Calls `outside` when focus lands outside `nodes`. Focus moving within one shadow root never
 * reaches document, so this also listens on every shadow root enclosing them. */
export function onFocusOutside(nodes: Array<Node | null | undefined>, outside: () => void): () => void {
  const roots = new Set<Document | ShadowRoot>([document]);
  for (const node of nodes) {
    let root = node?.getRootNode();
    while (root instanceof ShadowRoot) {
      roots.add(root);
      root = root.host.getRootNode();
    }
  }
  const focusin = (event: Event) => {
    if (!eventWithin(event, ...nodes)) outside();
  };
  roots.forEach(root => root.addEventListener('focusin', focusin));
  return () => roots.forEach(root => root.removeEventListener('focusin', focusin));
}

/** Where a page-level popup mounts: the trigger's shadow root, so it keeps that root's styles, else body. */
export function getPopupContainer(trigger: Node | null | undefined): HTMLElement | ShadowRoot {
  const root = trigger?.getRootNode();
  return root instanceof ShadowRoot ? root : document.body;
}
