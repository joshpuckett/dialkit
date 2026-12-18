import { springParams, springProgress, type SpringParams } from '../transition-math';
import type { SpringConfig } from '../store/DialStore';

// DialKit's own animation runtime: no animation library. Three tools cover every
// motion in the UI, all driven by the spring math the curve preview and timeline use:
//   animateSpring      a one-shot spring on an element (runs in the browser's animation engine)
//   createSpringValue  a number that springs to targets and can be retargeted mid-flight
//   createPresence     enter and exit for things that mount and unmount (menus, popovers)
// Everything settles at once when the user asks for reduced motion.

export type SpringOptions = Omit<SpringConfig, 'type'>;

const DEFAULT_SPRING: SpringOptions = { visualDuration: 0.35, bounce: 0.1 };

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * How long a spring takes to come to rest, by the thresholds Motion uses for values
 * on a 0-1 scale (within 0.005 of the target and slower than 0.01 a second). The
 * tail is invisible but it is what an exit waits for, so popups stay as long as they did.
 */
function restDuration({ stiffness, damping, mass }: SpringParams): number {
  const w0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const decay = zeta >= 1 ? zeta * w0 - w0 * Math.sqrt(Math.max(0, zeta * zeta - 1)) : zeta * w0;
  const seconds = Math.log(Math.max(1 / 0.005, w0 / 0.01)) / Math.max(decay, 1e-6);
  return Math.min(10, Math.max(0.05, seconds));
}

function sampleSpring(spring: SpringOptions): { params: SpringParams; duration: number; count: number } {
  const params = springParams({ type: 'spring', ...spring });
  const duration = restDuration(params);
  return { params, duration, count: Math.max(2, Math.ceil(duration * 60)) };
}

/**
 * A new animation waits for the next frame and shows no progress on it, so the
 * element would answer its click a frame late. Timing it from the frame the click
 * arrived in puts that first frame a step in instead.
 */
function startNow(node: HTMLElement, animation: Animation): Animation {
  const now = node.ownerDocument.timeline?.currentTime;
  if (now != null && animation.pending && animation.startTime === null)
    animation.startTime = now;
  return animation;
}

/**
 * Plays a spring on an element. `frame` maps spring progress (0 to 1, past 1 on
 * overshoot) to a keyframe. Set the element's final style first: the animation
 * only covers the way there.
 */
export function animateSpring(node: HTMLElement, frame: (progress: number) => Keyframe, spring: SpringOptions = DEFAULT_SPRING): Animation | undefined {
  if (typeof node.animate !== 'function' || prefersReducedMotion())
    return;
  const { params, duration, count } = sampleSpring(spring);
  const frames = Array.from({ length: count + 1 }, (_, index) => frame(index === count ? 1 : springProgress(index / count * duration, params)));
  return startNow(node, node.animate(frames, { duration: duration * 1000, easing: 'linear' }));
}

let linearEasingSupport: boolean | undefined;

/**
 * A spring as a CSS timing function, for transitions and two-keyframe animations:
 * `transition: transform ${duration}ms ${easing}`. Browsers without `linear()` get a plain ease-out.
 */
export function springEasing(spring: SpringOptions = DEFAULT_SPRING): { duration: number; easing: string } {
  const { params, duration, count } = sampleSpring(spring);
  linearEasingSupport ??= typeof CSS !== 'undefined' && typeof CSS.supports === 'function' &&
    CSS.supports('transition-timing-function', 'linear(0, 1)');
  if (!linearEasingSupport)
    return { duration: duration * 1000, easing: 'ease-out' };
  const points = Array.from({ length: count + 1 }, (_, index) =>
    index === count ? '1' : String(Math.round(springProgress(index / count * duration, params) * 10000) / 10000));
  return { duration: duration * 1000, easing: `linear(${points.join(', ')})` };
}

export interface SpringValue {
  get(): number;
  /** Where the value is heading; equal to `get()` at rest. */
  target(): number;
  /** Moves at once, ending any spring. */
  jump(value: number): void;
  /** Springs to a target from the current position and velocity. */
  set(target: number, spring?: SpringOptions): void;
  /** Adds velocity (units per second), up to `limit` either way, and lets the spring carry it out and back to the target. */
  kick(velocity: number, limit?: number): void;
  isAnimating(): boolean;
  stop(): void;
}

/**
 * A number that springs toward its target on animation frames and keeps its
 * velocity when retargeted mid-flight. `onChange` receives every new value;
 * `precision` is how close (in the value's own units) counts as arrived.
 */
export function createSpringValue(initial: number, onChange: (value: number) => void, defaults: SpringOptions = DEFAULT_SPRING, precision = 0.01): SpringValue {
  let value = initial;
  let goal = initial;
  let velocity = 0;
  let params = springParams({ type: 'spring', ...defaults });
  // 1/480s, or shorter for a spring so stiff or heavily damped (a small mass) that
  // such a step would overshoot and diverge: half the spring's fastest time scale.
  const stepFor = ({ stiffness, damping, mass }: SpringParams) =>
    Math.min(1 / 480, 0.5 / Math.max(damping / mass, Math.sqrt(stiffness / mass)));
  let maxStep = stepFor(params);
  let frame: number | null = null;
  let last = 0;
  const halt = () => {
    if (frame !== null)
      cancelAnimationFrame(frame);
    frame = null;
    velocity = 0;
  };
  const tick = (now: number) => {
    // Small steps keep stiff springs stable; a long frame is capped so a
    // background tab does not explode the integration.
    let remaining = Math.min(0.064, Math.max(0, (now - last) / 1000));
    last = now;
    while (remaining > 0) {
      const dt = Math.min(remaining, maxStep);
      const acceleration = (-params.stiffness * (value - goal) - params.damping * velocity) / params.mass;
      velocity += acceleration * dt;
      value += velocity * dt;
      remaining -= dt;
    }
    if (Math.abs(value - goal) < precision && Math.abs(velocity) < precision * 10) {
      value = goal;
      frame = null;
      velocity = 0;
    }
    else
      frame = requestAnimationFrame(tick);
    onChange(value);
  };
  return {
    get: () => value,
    target: () => goal,
    isAnimating: () => frame !== null,
    jump(next) {
      halt();
      value = goal = next;
      onChange(value);
    },
    set(next, spring) {
      goal = next;
      if (spring) {
        params = springParams({ type: 'spring', ...spring });
        maxStep = stepFor(params);
      }
      if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
        halt();
        value = goal;
        onChange(value);
        return;
      }
      if (frame === null && value !== goal) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    },
    kick(push, limit = Infinity) {
      if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function')
        return;
      velocity = Math.max(-limit, Math.min(limit, velocity + push));
      if (frame === null) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    },
    stop: halt,
  };
}

export interface PresenceOptions {
  /** How the element looks when it is not there, e.g. `{ opacity: 0, transform: 'scale(0.96)' }`. */
  hidden: Keyframe;
  /** The spring it enters with. */
  spring?: SpringOptions;
  /** Leaving is a short ease, not a spring. */
  exit?: { duration: number; easing?: string };
}

export interface Presence {
  /** Animates in from `hidden`, or from wherever an interrupted exit had got to. */
  enter(): void;
  /** Animates out and resolves true when done; false if `enter` interrupted it. The caller removes the element. */
  exit(): Promise<boolean>;
  cancel(): void;
}

/** Enter and exit animation for an element the caller mounts and unmounts. */
export function createPresence(node: HTMLElement, options: PresenceOptions): Presence {
  let running: Animation | undefined;
  const properties = Object.keys(options.hidden).filter(key => key !== 'offset' && key !== 'easing' && key !== 'composite');
  const current = (): Keyframe => {
    const style = getComputedStyle(node);
    return Object.fromEntries(properties.map(key => [key, style[key as keyof CSSStyleDeclaration] as string]));
  };
  const cancel = () => {
    running?.cancel();
    running = undefined;
  };
  const animatable = () => typeof node.animate === 'function' && !prefersReducedMotion();
  return {
    cancel,
    enter() {
      const from = running ? current() : options.hidden;
      cancel();
      if (!animatable())
        return;
      const { duration, easing } = springEasing(options.spring);
      // A single keyframe animates from it to the element's own style.
      const animation = startNow(node, node.animate([from, {}], { duration, easing }));
      running = animation;
      animation.finished.then(() => { if (running === animation) running = undefined; }, () => {});
    },
    exit() {
      const from = running ? current() : {};
      cancel();
      if (!animatable())
        return Promise.resolve(true);
      const animation = startNow(node, node.animate([from, options.hidden], { duration: options.exit?.duration ?? 120, easing: options.exit?.easing ?? 'ease-in', fill: 'forwards' }));
      running = animation;
      return animation.finished.then(() => true, () => false);
    },
  };
}
