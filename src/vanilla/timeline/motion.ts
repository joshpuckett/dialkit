// The dock's two small motions, built on the animation runtime: buttons that
// give under a press, and the play/pause icon swap.

import { createSpringValue, prefersReducedMotion, type SpringOptions } from '../animation';
import { svg } from '../dom';

const PRESS_SCALE = 0.9;
const PRESS_SPRING: SpringOptions = { visualDuration: 0.15, bounce: 0.3 };

/**
 * A button that springs down to 90% while it is pressed, by pointer or Enter,
 * and back on release, keeping its velocity when the two overlap. Returns the cleanup.
 */
export function pressable(node: HTMLElement, scale = PRESS_SCALE, spring: SpringOptions = PRESS_SPRING): () => void {
  const value = createSpringValue(1, (next) => {
    node.style.transform = next === 1 ? '' : `scale(${next})`;
  }, spring, 0.0005);
  let pressed = false;
  const release = () => {
    if (!pressed) return;
    pressed = false;
    window.removeEventListener('pointerup', release);
    window.removeEventListener('pointercancel', release);
    value.set(1);
  };
  const press = () => {
    if (pressed) return;
    pressed = true;
    // On the window: a press that ends outside the button still lets go.
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    value.set(scale);
  };
  const onPointerDown = (event: PointerEvent) => {
    if (event.isPrimary && event.button === 0) press();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.repeat) press();
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.key === 'Enter') release();
  };
  node.addEventListener('pointerdown', onPointerDown);
  node.addEventListener('keydown', onKeyDown);
  node.addEventListener('keyup', onKeyUp);
  node.addEventListener('blur', release);
  return () => {
    release();
    value.stop();
    node.style.transform = '';
    node.removeEventListener('pointerdown', onPointerDown);
    node.removeEventListener('keydown', onKeyDown);
    node.removeEventListener('keyup', onKeyUp);
    node.removeEventListener('blur', release);
  };
}

/** A toolbar glyph: solid paths in the label colour. */
export function filledIcon(paths: string | readonly string[]): SVGSVGElement {
  const node = svg('svg', { viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' });
  for (const d of typeof paths === 'string' ? [paths] : paths) node.append(svg('path', { d, fill: 'currentColor' }));
  return node;
}

const SWAP_HIDDEN: Keyframe = { opacity: 0, transform: 'scale(0.8)' };
const SWAP_SHOWN: Keyframe = { opacity: 1, transform: 'scale(1)' };
const SWAP_TIMING: KeyframeAnimationOptions = { duration: 80, easing: 'cubic-bezier(0, 0, 0.58, 1)' };

export interface IconSwap<K extends string> {
  set(key: K): void;
  destroy(): void;
}

/**
 * One icon at a time in a fixed 16px slot. Changing it shrinks and fades the old
 * one out (80ms), then brings the new one in the same way. Changing back
 * mid-swap turns the icon on screen around from wherever it had got to.
 */
export function createIconSwap<K extends string>(host: HTMLElement, icons: Record<K, string | readonly string[]>, initial: K): IconSwap<K> {
  const slot = document.createElement('span');
  Object.assign(slot.style, { position: 'relative', width: '16px', height: '16px' });
  host.append(slot);
  const render = (key: K) => {
    const node = filledIcon(icons[key]);
    Object.assign(node.style, { position: 'absolute', inset: '0', width: '16px', height: '16px', color: 'var(--dial-text-label)' });
    slot.replaceChildren(node);
    return node;
  };
  let shown = initial;
  let wanted = initial;
  let node = render(initial);
  let running: Animation | undefined;
  let leaving = false;
  let destroyed = false;

  const animate = (to: Keyframe, done: (animation: Animation) => void) => {
    // Mid-flight, start from where the icon is; at rest, from the other end.
    const style = running ? getComputedStyle(node) : null;
    const from = style ? { opacity: style.opacity, transform: style.transform } : to === SWAP_HIDDEN ? SWAP_SHOWN : SWAP_HIDDEN;
    running?.cancel();
    const animation = node.animate([from, to], { ...SWAP_TIMING, fill: 'forwards' });
    running = animation;
    animation.finished.then(() => {
      if (running !== animation || destroyed) return;
      running = undefined;
      done(animation);
    }, () => {});
  };
  const enter = () => {
    leaving = false;
    // Landed: the icon's own style is the shown state, so the animation can go.
    animate(SWAP_SHOWN, (animation) => animation.cancel());
  };
  const leave = () => {
    leaving = true;
    animate(SWAP_HIDDEN, () => {
      shown = wanted;
      node = render(shown);
      enter();
    });
  };

  return {
    set(key) {
      if (destroyed || key === wanted) return;
      wanted = key;
      if (typeof node.animate !== 'function' || prefersReducedMotion()) {
        running?.cancel();
        running = undefined;
        leaving = false;
        shown = key;
        node = render(key);
        return;
      }
      // Already leaving: the swap picks up the latest icon when it lands, unless
      // that is the one on its way out, which comes back instead.
      if (leaving) {
        if (wanted === shown) enter();
        return;
      }
      leave();
    },
    destroy() {
      destroyed = true;
      running?.cancel();
      running = undefined;
      slot.remove();
    },
  };
}
