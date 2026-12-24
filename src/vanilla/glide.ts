// Lets a caller that sets a control's value from outside (a restored default) ask the
// control to spring to it instead of jumping. Controls register under their root element.
const gliders = new WeakMap<Element, () => void>();

export function onGlide(element: Element, glide: () => void): () => void {
  gliders.set(element, glide);
  return () => gliders.delete(element);
}

/** The next value the slider or range inside `host` receives, it springs to. */
export function glideNextChange(host: Element): void {
  for (const element of host.querySelectorAll('.dialkit-slider-wrapper, .dialkit-range-row'))
    gliders.get(element)?.();
}

/** Where a click on a slider's track would land: an end (0, or 1 for a range's upper end) and its value. */
export type Aim = { end: number; value: number } | null;
export const AIM_EVENT = 'dialkit-aim';

/**
 * Announces, bubbling from `from`, the value a click at the pointer would land on. The
 * returned function dispatches only when that value changes, not on every pointer move.
 */
export function createAim(from: Element): (detail: Aim) => void {
  let last: Aim = null;
  return detail => {
    if (detail === last || (detail && last && detail.end === last.end && detail.value === last.value))
      return;
    last = detail;
    from.dispatchEvent(new CustomEvent<Aim>(AIM_EVENT, { bubbles: true, detail }));
  };
}
