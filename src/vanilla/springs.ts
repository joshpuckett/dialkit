import type { SpringValue } from './animation';

/**
 * Sends a spring that is described by a duration (`visualDuration`, `bounce`)
 * to a new target. Such a spring starts every move from rest: it is tuned as "this
 * long, this bouncy", and momentum carried over from an interrupted move would
 * change both. A spring described by physics (`stiffness`, `damping`, `mass`)
 * keeps its momentum instead: call its own `set`.
 */
export function springFromRest(value: SpringValue, target: number): void {
  if (value.target() === target && (value.isAnimating() || value.get() === target))
    return;
  value.stop();
  value.set(target);
}
