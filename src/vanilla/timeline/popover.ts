// The clip editor: a popover anchored to a clip bar (or one leg of a sequence)
// that reuses the panel's controls. It mounts beside the dock, not inside it:
// the dock's backdrop-filter would become the containing block of a fixed popover.

import { eventOrigin, eventWithin } from '../../dom-root';
import { isFloatingControlTarget, type AnchorRect } from '../../dropdown-position';
import { ICON_CLOSE } from '../../icons';
import { mountControlRenderer, type ControlRendererProps } from '../ControlRenderer';
import { element, icon } from '../dom';
import type { DialTheme } from '../DialRoot';
import { placeClipPopover, type PopoverViewport } from './model';

export type ClipPopoverOptions = {
  container: HTMLElement | ShadowRoot;
  theme: DialTheme;
  title: string;
  anchor: AnchorRect;
  /** Read from the store on every update: the clip's controls can change while this is open. */
  props(): ControlRendererProps;
  /** Where the bar is now, or null once it is off screen. */
  locate(): AnchorRect | null;
  /** A press outside. Focus stays where the press put it. */
  onClose(): void;
  /** Escape or the close button. Focus goes back to the bar. */
  onDismiss(): void;
};

export type ClipPopover = {
  element: HTMLElement;
  /** Values or controls changed. Does not move the popover: an edit made inside it must not shift the slider under the pointer. */
  update(): void;
  /** The bar moved: zoom, pan, scroll or resize. */
  follow(): void;
  setTheme(theme: DialTheme): void;
  destroy(): void;
};

function readViewport(): PopoverViewport {
  const visual = window.visualViewport;
  return {
    width: visual?.width ?? window.innerWidth,
    height: visual?.height ?? window.innerHeight,
    offsetLeft: visual?.offsetLeft ?? 0,
    offsetTop: visual?.offsetTop ?? 0,
  };
}

export function mountClipPopover(options: ClipPopoverOptions): ClipPopover {
  const root = element('div', 'dialkit-root');
  root.dataset.theme = options.theme;
  const popup = element('div', 'dialkit-timeline-popover');
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', `Edit ${options.title}`);
  const header = element('div', 'dialkit-timeline-popover-header');
  const close = element('button', 'dialkit-timeline-popover-close');
  close.title = 'Close editor';
  close.setAttribute('aria-label', close.title);
  close.append(icon(ICON_CLOSE));
  close.addEventListener('click', options.onDismiss);
  header.append(element('span', 'dialkit-timeline-popover-title', options.title), close);
  const body = element('div', 'dialkit-timeline-popover-body');
  popup.append(header, body);
  root.append(popup);
  options.container.append(root);

  const renderer = mountControlRenderer(body, options.props());
  let anchor = options.anchor;
  let naturalHeight = 0;
  let destroyed = false;

  const place = () => {
    const placement = placeClipPopover(anchor, naturalHeight, readViewport());
    popup.style.left = `${placement.left}px`;
    popup.style.top = `${placement.top}px`;
    popup.style.width = `${placement.width}px`;
    popup.style.maxHeight = `${placement.maxHeight}px`;
    // Hidden until it has a height to be placed by.
    popup.style.visibility = naturalHeight > 0 ? 'visible' : 'hidden';
    popup.dataset.placement = placement.above ? 'above' : 'below';
  };
  const measure = () => {
    if (destroyed) return;
    naturalHeight = popup.scrollHeight + 2;
    place();
  };
  const follow = () => {
    const next = options.locate();
    if (!next) return;
    anchor = next;
    place();
  };

  place();
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(body);

  const onPointerDown = (event: PointerEvent) => {
    const target = eventOrigin(event);
    if (eventWithin(event, popup) || isFloatingControlTarget(target)) return;
    // Clips and labels handle their own toggle or switch.
    if (target?.closest('.dialkit-timeline-clip, .dialkit-timeline-label')) return;
    options.onClose();
  };
  // A colour or select popup opened from here closes on Escape first and
  // prevents the default: that Escape is not ours.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented) options.onDismiss();
  };
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('scroll', follow, true);
  window.addEventListener('resize', follow);
  window.visualViewport?.addEventListener('resize', place);
  window.visualViewport?.addEventListener('scroll', place);
  // Focus moves in once it has a height: until then it's hidden, and can't take focus.
  close.focus({ preventScroll: true });

  return {
    element: popup,
    follow,
    update() {
      const next = options.props();
      popup.style.display = next.controls.length ? '' : 'none';
      renderer.update(next);
    },
    setTheme(theme) {
      root.dataset.theme = theme;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      observer.disconnect();
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
      window.visualViewport?.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('scroll', place);
      renderer.destroy();
      root.remove();
    },
  };
}
