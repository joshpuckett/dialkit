import { getActiveElement } from './dom-root';

export type DropdownPosition = {
  top: number;
  left: number;
  width: number;
  above: boolean;
  maxHeight: number;
};

export type DropdownPositionOptions = {
  dropdownHeight?: number;
  gap?: number;
  allowAbove?: boolean;
  width?: number;
  minWidth?: number;
  maxHeight?: number;
  preferSide?: boolean;
  fixed?: boolean;
};

export function getDropdownPosition(
  trigger: HTMLElement,
  portalRoot: Element | ShadowRoot,
  options: DropdownPositionOptions = {}
): DropdownPosition {
  const { dropdownHeight = 0, gap = 4, allowAbove = true } = options;
  const triggerRect = trigger.getBoundingClientRect();
  const viewport = window.visualViewport;
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportLeft = viewport?.offsetLeft ?? 0;
  const viewportHeight = viewport?.height ?? window.innerHeight;
  const viewportWidth = viewport?.width ?? window.innerWidth;
  const margin = 8;
  const spaceBelow = Math.max(0, viewportTop + viewportHeight - triggerRect.bottom - gap - margin);
  const spaceAbove = Math.max(0, triggerRect.top - viewportTop - gap - margin);
  const above = allowAbove && spaceBelow < dropdownHeight && spaceAbove > spaceBelow;
  let maxHeight = Math.min(options.maxHeight ?? 320, above ? spaceAbove : spaceBelow);
  const height = Math.min(dropdownHeight, maxHeight);
  const width = Math.min(Math.max(options.minWidth ?? 0, options.width ?? triggerRect.width), Math.max(0, viewportWidth - margin * 2));
  let left = Math.max(viewportLeft + margin, Math.min(triggerRect.left, viewportLeft + viewportWidth - width - margin));
  let top = Math.max(viewportTop + margin, above ? triggerRect.top - height - gap : triggerRect.bottom + gap);

  // Taller editors sit beside the panel so the full control remains visible.
  if (options.preferSide) {
    const sideRect = trigger.closest('.dialkit-panel-inner')?.getBoundingClientRect() ?? triggerRect;
    const before = sideRect.left - width - gap;
    const after = sideRect.right + gap;
    if (before >= viewportLeft + margin) left = before;
    else if (after + width <= viewportLeft + viewportWidth - margin) left = after;
    maxHeight = Math.min(options.maxHeight ?? 480, viewportHeight - margin * 2);
    top = Math.max(viewportTop + margin, Math.min(triggerRect.top - 32, viewportTop + viewportHeight - Math.min(dropdownHeight, maxHeight) - margin));
  }

  // A fixed popup is placed in viewport coordinates, so the portal root is never measured.
  if (!options.fixed && portalRoot instanceof Element) {
    const rootRect = portalRoot.getBoundingClientRect();
    top += portalRoot.scrollTop - rootRect.top - portalRoot.clientTop;
    left += portalRoot.scrollLeft - rootRect.left - portalRoot.clientLeft;
  }
  return { top, left, width, above, maxHeight };
}

/** Writes a position to a fixed popup, touching only the properties that changed. */
export function applyDropdownPosition(popup: HTMLElement, position: DropdownPosition, anchorOrigin = false): void {
  const { style } = popup;
  const next: Record<string, string> = {
    top: `${position.top}px`,
    left: `${position.left}px`,
    width: `${position.width}px`,
    maxHeight: `${position.maxHeight}px`,
  };
  // Grow from the edge that touches the trigger.
  if (anchorOrigin) next.transformOrigin = position.above ? 'center bottom' : 'center top';
  for (const key in next) {
    if (style[key as 'top'] !== next[key]) style[key as 'top'] = next[key];
  }
}

/** Shadow roots enclosing `node`, innermost first. Scroll events stop at each one. */
function enclosingShadowRoots(node: Node): ShadowRoot[] {
  const roots: ShadowRoot[] = [];
  let root = node.getRootNode();
  while (root instanceof ShadowRoot) {
    roots.push(root);
    root = root.host.getRootNode();
  }
  return roots;
}

/**
 * Calls `update` whenever an open popup may need placing again, with no work while
 * nothing moves:
 *  - a scroll anywhere around the trigger (capturing, and inside each shadow root it sits in)
 *  - the window or the visual viewport resizing
 *  - the trigger or the popup changing size, which includes the trigger being hidden
 *  - the trigger moving for any other reason (a layout animation, content changing
 *    above it). An IntersectionObserver cropped to the trigger's box reports the first
 *    movement; animation frames then follow it until it has stopped.
 * `update` runs once straight away. A fixed popup is promoted to the top layer.
 */
export function observeDropdownPosition(trigger: HTMLElement, update: () => void, popup?: () => HTMLElement | null | undefined): () => void {
  let disposed = false;
  let frame = 0;
  let following = false;
  let still = 0;
  let lastRect = '';
  let observed: HTMLElement | null = null;
  let mover: IntersectionObserver | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const rectKey = () => {
    const { left, top, width, height } = trigger.getBoundingClientRect();
    return `${left},${top},${width},${height}`;
  };
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(() => run()) : undefined;
  // Adapters that render the popup after opening hand it over a frame or two late.
  const adopt = () => {
    const floating = popup?.();
    if (!floating?.isConnected) return !popup;
    if (floating.style.position === 'fixed' && typeof floating.showPopover === 'function' && !floating.matches(':popover-open')) {
      floating.setAttribute('popover', 'manual');
      floating.showPopover();
    }
    if (observed !== floating) {
      if (observed) sizes?.unobserve(observed);
      sizes?.observe(floating);
      observed = floating;
    }
    return true;
  };
  const stopWatching = () => {
    clearTimeout(retry);
    mover?.disconnect();
    mover = undefined;
  };
  // The observer's root is cropped to the trigger's box, so the trigger covers
  // `threshold` of it until it moves.
  const watch = (threshold = 1) => {
    stopWatching();
    if (disposed || following || typeof IntersectionObserver !== 'function') return;
    const rect = trigger.getBoundingClientRect();
    // Hidden: the ResizeObserver reports when it has a box again.
    if (!rect.width || !rect.height) return;
    const view = trigger.ownerDocument.documentElement;
    const rootMargin = [rect.top, view.clientWidth - rect.right, view.clientHeight - rect.bottom, rect.left]
      .map(inset => `${-Math.floor(inset)}px`).join(' ');
    let first = true;
    const seen: IntersectionObserverCallback = entries => {
      const ratio = entries[entries.length - 1].intersectionRatio;
      if (ratio !== threshold) {
        if (!first) { follow(); return; }
        // Partly clipped from the start: watch for that share changing instead.
        // Fully clipped triggers have nothing to cross, so look again slowly.
        if (ratio) watch(ratio);
        else retry = setTimeout(() => watch(1e-7), 1000);
        return;
      }
      first = false;
    };
    const init = { rootMargin, threshold: Math.max(0, Math.min(1, threshold)) || 1 };
    try {
      mover = new IntersectionObserver(seen, { ...init, root: trigger.ownerDocument });
    } catch {
      mover = new IntersectionObserver(seen, init);
    }
    mover.observe(trigger);
  };
  // While the trigger is moving, place the popup every frame; stop once it has held still.
  const follow = () => {
    if (disposed || following) return;
    following = true;
    still = 0;
    stopWatching();
    cancelAnimationFrame(frame);
    const step = () => {
      if (disposed) return;
      const next = rectKey();
      if (next !== lastRect) {
        still = 0;
        run();
      } else if (++still >= 3) {
        following = false;
        frame = 0;
        watch();
        return;
      }
      if (!disposed) frame = requestAnimationFrame(step);
    };
    step();
  };
  const run = () => {
    if (disposed) return;
    const adopted = adopt();
    lastRect = rectKey();
    update();
    if (disposed) return;
    if (!adopted) schedule();
    else if (!following) watch();
  };
  // Scroll and resize events arrive in bursts: place once per frame.
  const schedule = () => {
    if (disposed || following || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      run();
    });
  };

  const scrollRoots: Array<Window | ShadowRoot> = [window, ...enclosingShadowRoots(trigger)];
  scrollRoots.forEach(root => root.addEventListener('scroll', schedule, { capture: true, passive: true }));
  window.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('scroll', schedule);
  sizes?.observe(trigger);
  run();
  return () => {
    disposed = true;
    cancelAnimationFrame(frame);
    stopWatching();
    sizes?.disconnect();
    scrollRoots.forEach(root => root.removeEventListener('scroll', schedule, { capture: true }));
    window.removeEventListener('resize', schedule);
    window.visualViewport?.removeEventListener('resize', schedule);
    window.visualViewport?.removeEventListener('scroll', schedule);
  };
}

export function getDialKitPortalRoot(trigger: HTMLElement | null | undefined): HTMLElement | null {
  return (trigger?.closest('.dialkit-root') as HTMLElement | null) ?? null;
}

/** Pickers portal out of the popover that opened them, so containment alone can't
 * tell whether a press landed inside that popover. */
export function isFloatingControlTarget(target: EventTarget | null): boolean {
  return target instanceof Element &&
    target.closest('.dialkit-color-popover, .dialkit-image-popover, .dialkit-select-dropdown') !== null;
}

export type AnchorRect = { left: number; top: number; right: number; bottom: number; width: number; height: number };

function clipBar(section: Element | null, clipKey: string): HTMLElement | null {
  if (!section) return null;
  for (const bar of Array.from(section.querySelectorAll<HTMLElement>('[data-clip-key]'))) {
    if (bar.dataset.clipKey === clipKey) return bar;
  }
  return null;
}

/** Where a clip bar (or one leg of it) is now, or null when it is no longer on screen. */
export function clipAnchorRect(section: Element | null, clipKey: string, stepKey?: string): AnchorRect | null {
  const bar = clipBar(section, clipKey);
  if (!bar) return null;
  const anchor = (stepKey && bar.querySelector(`[data-step="${stepKey}"]`)) || bar;
  const { left, top, right, bottom, width, height } = anchor.getBoundingClientRect();
  return { left, top, right, bottom, width, height };
}

/** Hands focus back to the bar of a dismissed editor, unless focus has already moved on. */
export function returnFocusToClip(section: Element | null, clipKey: string): void {
  const active = getActiveElement(section) ?? getActiveElement();
  if (active && active !== document.body && !active.closest('.dialkit-timeline-popover')) return;
  clipBar(section, clipKey)?.focus({ preventScroll: true });
}
