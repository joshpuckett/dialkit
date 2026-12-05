import { getActiveElement } from '../dom-root';

export interface Mounted<P> {
  /** Cheap and idempotent: call it on every framework render. */
  update(props: P): void;
  /** Cancels every animation, timer, observer, listener and gesture, then removes the DOM. */
  destroy(): void;
}
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined)
    node.textContent = text;
  if (tag === 'button')
    (node as HTMLButtonElement).type = 'button';
  return node;
}
export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs))
    node.setAttribute(key, String(value));
  return node;
}
export function icon(paths: string | readonly string[], className = '', viewBox = '0 0 24 24') {
  const node = svg('svg', { class: className, viewBox, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  for (const d of typeof paths === 'string' ? [paths] : paths)
    node.append(svg('path', { d }));
  return node;
}
export function button(title: string, paths: string | readonly string[], onClick: () => void) {
  const node = element('button', 'dialkit-toolbar-add');
  node.title = title;
  node.setAttribute('aria-label', title);
  node.append(icon(paths));
  node.addEventListener('click', onClick);
  return node;
}

type SizeListener = (width: number, height: number) => void;
const sizeListeners = new WeakMap<Element, SizeListener>();
let sizeObserver: ResizeObserver | undefined;

/**
 * Reports a node's border-box size once it is laid out and whenever it changes.
 * The size comes from the browser's own layout pass, so listening never forces
 * one; every caller shares a single observer.
 */
export function observeSize(node: Element, listener: SizeListener): () => void {
  if (typeof ResizeObserver === 'undefined')
    return () => {};
  sizeObserver ??= new ResizeObserver(entries => {
    for (const entry of entries) {
      const box = entry.borderBoxSize?.[0];
      sizeListeners.get(entry.target)?.(box ? box.inlineSize : entry.contentRect.width, box ? box.blockSize : entry.contentRect.height);
    }
  });
  sizeListeners.set(node, listener);
  sizeObserver.observe(node);
  return () => {
    sizeListeners.delete(node);
    sizeObserver?.unobserve(node);
  };
}

type MovableParent = Node & { moveBefore?: (node: Node, before: Node | null) => void };

/**
 * Puts `node` before `before` (or last) in `parent`. A node that is already in
 * the document keeps its focus, and where the browser can move without
 * reinserting it also keeps its animations and scroll position.
 */
export function placeNode(parent: Node, node: Node, before: Node | null = null): void {
  if (node.parentNode === parent && node.nextSibling === before)
    return;
  const movable = parent as MovableParent;
  if (typeof movable.moveBefore === 'function' && node.isConnected && parent.isConnected) {
    try {
      movable.moveBefore(node, before);
      return;
    }
    catch { /* another document or shadow tree: insert it instead */ }
  }
  const active = node.isConnected ? getActiveElement(node) : null;
  const focused = active instanceof HTMLElement && node.contains(active) ? active : null;
  parent.insertBefore(node, before);
  if (focused && getActiveElement(node) !== focused)
    focused.focus({ preventScroll: true });
}
