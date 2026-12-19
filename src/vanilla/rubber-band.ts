import { createSpringValue } from './animation';

/** The most a track stretches past its end, in px. The panel's scroller keeps this much room (theme.css). */
export const MAX_STRETCH = 8;
/** How far past the end (px) the pointer travels before the stretch starts, on a track that follows the pointer 1:1. */
export const DEAD_ZONE = 32;
// Pointer travel past the edge (px) over which the remaining stretch shrinks by a factor of e.
const STRETCH_DECAY = 80;
// The stretch scales about a point this far (px) beyond the far end, as mikkmartin.co's slider does.
const ORIGIN_OUTSIDE = 100;
// Snappy and a little bouncy (the snap-back spring of mikkmartin.co's slider).
const STRETCH_SPRING = { stiffness: 2000, damping: 40, mass: 1 };
// A bump's push (px/s), and the most that held-down keys can build up.
const BUMP_VELOCITY = 300;
const MAX_BUMP_VELOCITY = 450;

export interface RubberBand {
  /** Measures the track and its corners for a new press. `deadZone` is the slack before stretching. */
  press(rect: DOMRect, deadZone: number): void;
  /** Stretches toward a pointer past either end of the pressed rect. */
  pull(clientX: number): void;
  /** Stretches by an overshoot in px: negative past the start, positive past the end. */
  overshoot(px: number): void;
  /** Springs back. */
  release(): void;
  /** A nudge past an end with nowhere to go, as from a key at min or max: out a little and back. */
  bump(direction: 1 | -1): void;
  /** Snaps back at once, as for a cancelled gesture. */
  reset(): void;
  stop(): void;
}

function radii(node: Element): number[] {
  const style = getComputedStyle(node);
  return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius]
    .map(v => parseFloat(v) || 0);
}

/**
 * Lets a track stretch past its ends while dragged, easing toward MAX_STRETCH with
 * exponential decay. While stretched the track carries `data-stretching`, which lifts
 * the row clips around it (theme.css), and the corners it shares with neighbouring rows
 * round in step with the stretch.
 */
export function createRubberBand(track: HTMLElement): RubberBand {
  let rect: DOMRect | null = null;
  let deadZone = 0;
  // The corners the track shows at rest (top-left, top-right, bottom-right, bottom-left)
  // and the radius a free-standing one has; measured once per press.
  let restCorners = [0, 0, 0, 0], fullRadius = 0, restWidth = 0;
  const measureCorners = () => {
    // A transition editor's sliders are rows of its fields, without a lock row.
    const row = track.closest('.dialkit-lock-row, .dialkit-transition-fields > .dialkit-slider-wrapper');
    const group = row?.parentElement;
    const own = row ? radii(row) : radii(track);
    // A row inside a joined group takes the group's corners at the group's ends.
    const outer = group ? radii(group) : [0, 0, 0, 0];
    const first = row?.previousElementSibling === null, last = row?.nextElementSibling === null;
    restCorners = own.map((radius, i) => Math.max(radius, (i < 2 ? first : last) ? outer[i] : 0));
    fullRadius = parseFloat(getComputedStyle(track).getPropertyValue('--dial-radius')) || Math.max(...restCorners);
    restWidth = track.offsetWidth;
  };
  // The end being pulled: 1 for the right, -1 for the left. The stretch grows that end;
  // a bounce past rest squashes it back from the same end.
  let side: 1 | -1 = 1;
  const stretch = createSpringValue(0, px => {
    // Scaled, not resized, so it moves in sub-pixel steps without a layout per frame: about a
    // point ORIGIN_OUTSIDE beyond the far end, so the pulled end moves the full `px` and the
    // far end a little way after it. The contents that must not squash (text, handles, dots)
    // undo the scale through --dial-unstretch (theme.css).
    const s = (restWidth + ORIGIN_OUTSIDE + px) / (restWidth + ORIGIN_OUTSIDE);
    track.style.scale = px ? `${s} 1` : '';
    track.style.transformOrigin = px ? `${side > 0 ? -ORIGIN_OUTSIDE : restWidth + ORIGIN_OUTSIDE}px 50%` : '';
    track.style.setProperty('--dial-unstretch', px ? String(1 / s) : '');
    track.toggleAttribute('data-stretching', px !== 0);
    // The pulled end's corners round in step with the stretch, easing it out of its group;
    // the far end keeps its own (top-left, top-right, bottom-right, bottom-left). Each is an
    // ellipse narrowed by the scale, so it draws round.
    const amount = Math.min(1, Math.max(0, px) / MAX_STRETCH);
    const pulled = side > 0 ? [1, 2] : [0, 3];
    const corners = restCorners.map((radius, i) => pulled.includes(i) ? Math.max(radius, fullRadius * amount) : radius);
    track.style.borderRadius = px
      ? `${corners.map(r => `${r / s}px`).join(' ')} / ${corners.map(r => `${r}px`).join(' ')}`
      : '';
  }, STRETCH_SPRING, 0.05);
  const overshoot = (px: number) => {
    // Exponential decay toward the limit: always giving a little, never a hard stop.
    const past = Math.max(0, Math.abs(px) - deadZone);
    if (px)
      side = px < 0 ? -1 : 1;
    stretch.jump(MAX_STRETCH * (1 - Math.exp(-past / STRETCH_DECAY)));
  };

  return {
    press(next, slack) {
      rect = next;
      deadZone = slack;
      measureCorners();
    },
    pull(clientX) {
      if (!rect)
        return;
      overshoot(clientX < rect.left ? clientX - rect.left : clientX > rect.right ? clientX - rect.right : 0);
    },
    overshoot,
    bump(direction) {
      measureCorners();
      // A bump at the other end starts over; at the same end it adds to the last one's momentum.
      if (direction !== side)
        stretch.jump(0);
      side = direction;
      stretch.set(0);
      stretch.kick(BUMP_VELOCITY, MAX_BUMP_VELOCITY);
    },
    release() {
      stretch.set(0);
    },
    reset() {
      stretch.jump(0);
    },
    stop() {
      stretch.stop();
    },
  };
}
