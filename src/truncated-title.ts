/** Give `node` a native tooltip of `text` only while an ellipsis is cutting it off. */
export function syncTruncatedTitle(node: HTMLElement | null | undefined, text: string) {
  if (!node) return;
  if (node.scrollWidth > node.clientWidth) node.title = text;
  else node.removeAttribute('title');
}
