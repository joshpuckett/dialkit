// The dock's two small motions, built on the animation runtime: buttons that
// give under a press, and the play/pause morph.

import { createSpringValue, prefersReducedMotion, type SpringOptions } from '../animation';
import { ICON_PAUSE_SHAPES, ICON_PLAY_SHAPES, ICON_PLAY_STROKE, ICON_VIEWBOX } from '../../icons';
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

const MORPH_SPRING: SpringOptions = { visualDuration: 0.3, bounce: 0.15 };

export interface PlayPauseMorph {
  set(key: 'play' | 'pause'): void;
  destroy(): void;
}

/**
 * The play/pause glyph: two filled shapes that morph point for point between the
 * triangle and the two bars on a spring, turning around mid-way if asked to.
 */
export function createPlayPauseMorph(host: HTMLElement, initial: 'play' | 'pause'): PlayPauseMorph {
  const node = svg('svg', { class: 'dialkit-glyph', viewBox: ICON_VIEWBOX, fill: 'currentColor', stroke: 'currentColor', 'stroke-width': ICON_PLAY_STROKE, 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  const paths = ICON_PLAY_SHAPES.map(() => svg('path'));
  node.append(...paths);
  host.append(node);
  // 0 is pause, 1 is play; a spring's overshoot carries the points a little past either.
  const draw = (t: number) => paths.forEach((path, i) => {
    const d = ICON_PAUSE_SHAPES[i].map(([x, y], j) => {
      const [px, py] = ICON_PLAY_SHAPES[i][j];
      return `${j ? 'L' : 'M'}${+(x + (px - x) * t).toFixed(3)} ${+(y + (py - y) * t).toFixed(3)}`;
    }).join('') + 'Z';
    path.setAttribute('d', d);
  });
  const value = createSpringValue(initial === 'play' ? 1 : 0, draw, MORPH_SPRING, 0.001);
  draw(value.get());
  return {
    set(key) {
      value.set(key === 'play' ? 1 : 0);
    },
    destroy() {
      value.stop();
      node.remove();
    },
  };
}
