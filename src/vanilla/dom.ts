import { getActiveElement } from '../dom-root';
import { ICON_STROKE, ICON_VERSIONS, ICON_VIEWBOX, iconStroke } from '../icons';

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
/** Twenty equal time intervals with a taller mark at each quarter. */
export function timeMarksPath(left: number, right: number, height: number, unit = 1): string {
  return Array.from({ length: 21 }, (_, i) =>
    `M${left + (right - left) * i / 20} ${height - 8 * unit}v-${(i % 5 ? 5 : 11) * unit}`
  ).join(' ');
}
/** An outlined icon in the 16-grid house style (icons.ts), drawn at 16px. Class dialkit-glyph gives it the one icon colour. */
export function icon(paths: string | readonly string[], className = '') {
  const node = svg('svg', { class: className ? `dialkit-glyph ${className}` : 'dialkit-glyph', viewBox: ICON_VIEWBOX, fill: 'none', stroke: 'currentColor', 'stroke-width': iconStroke(paths), 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  for (const d of typeof paths === 'string' ? [paths] : paths)
    node.append(svg('path', { d }));
  return node;
}
let versionsIconCount = 0;
/** The versions icon: the back card is masked away, with a gap, where the front card sits. */
export function versionsIcon(className = '') {
  const node = icon([], className);
  const id = `dialkit-versions-cut-${++versionsIconCount}`;
  const mask = svg('mask', { id, maskUnits: 'userSpaceOnUse', x: -2, y: -2, width: 20, height: 20 });
  mask.append(
    svg('rect', { x: -2, y: -2, width: 20, height: 20, fill: 'white' }),
    svg('path', { d: ICON_VERSIONS.front, fill: 'black', stroke: 'black', 'stroke-width': ICON_STROKE * 2 }),
  );
  const back = svg('g', { mask: `url(#${id})` });
  back.append(svg('path', { d: ICON_VERSIONS.back, transform: ICON_VERSIONS.backTransform }));
  node.append(mask, back, svg('path', { d: ICON_VERSIONS.front }));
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
const sizeListeners = new WeakMap<Element, Set<SizeListener>>();
let sizeObserver: ResizeObserver | undefined;

/**
 * Reports a node's border-box size once it is laid out and whenever it changes, to each of its listeners.
 * The size comes from the browser's own layout pass, so listening never forces
 * one; every caller shares a single observer.
 */
export function observeSize(node: Element, listener: SizeListener): () => void {
  if (typeof ResizeObserver === 'undefined')
    return () => {};
  sizeObserver ??= new ResizeObserver(entries => {
    for (const entry of entries) {
      const box = entry.borderBoxSize?.[0];
      const width = box ? box.inlineSize : entry.contentRect.width, height = box ? box.blockSize : entry.contentRect.height;
      sizeListeners.get(entry.target)?.forEach(listener => listener(width, height));
    }
  });
  let listeners = sizeListeners.get(node);
  if (!listeners)
    sizeListeners.set(node, listeners = new Set());
  // A node can have several listeners. Observing it again reports its size to them all,
  // so a listener added later still hears the current size.
  else
    sizeObserver.unobserve(node);
  listeners.add(listener);
  sizeObserver.observe(node);
  return () => {
    // Already removed, or the node has since been observed afresh under a new set.
    if (!listeners.delete(listener) || sizeListeners.get(node) !== listeners)
      return;
    if (listeners.size)
      return;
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
