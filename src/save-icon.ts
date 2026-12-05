// The Save changes icon: a page with an arrow that opens into two lines of code
// while saving, which fold into a check once saved. One SVG, three poses. All
// of the motion is CSS (".dialkit-save-icon" in theme.css), keyed off
// data-state on the <svg>; setSaveIconState is the only script.
import { svg } from './vanilla/dom';

export type SaveIconState = 'idle' | 'saving' | 'saved';

// Geometry: viewBox 24, stroke 2, round caps (the library's icon grid).
const PAGE = 'M19 9V18C19 19.6569 17.6569 21 16 21H8C6.34315 21 5 19.6569 5 18V6C5 4.34315 6.34315 3 8 3H13L19 9Z';
const FOLD = 'M13 3V7C13 8.10457 13.8954 9 15 9H19';
/** One mark, drawn as the check (vertex 11,17). The CSS poses it as the arrow and as the two lines. */
const MARK = {
  stem: 'M11 17V11.5',
  short: 'M11 17L8.5 14.5',     // arrowhead's left arm · bottom line · check's short arm
  long: 'M11 17L15 12.5',       // arrowhead's right arm · top line · check's long arm
};

export function createSaveIcon(className: string, state: SaveIconState): SVGSVGElement {
  const root = svg('svg', {
    class: `${className} dialkit-save-icon`,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 2,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    'data-state': state,
  });
  const group = (name: string, ...children: SVGElement[]) => {
    const node = svg('g', { class: `dialkit-save-${name}` });
    node.append(...children);
    return node;
  };
  // pathLength 1: the CSS draws and retracts these with stroke-dashoffset.
  const stroke = (name: keyof typeof MARK) => svg('path', { class: `dialkit-save-${name}`, d: MARK[name], pathLength: 1 });
  root.append(group('pop',
    svg('path', { d: PAGE }),
    svg('path', { d: FOLD }),
    group('dip', group('mark', stroke('stem'), stroke('short'), stroke('long'))),
  ));
  return root;
}

/**
 * Move the icon to a state. Setting data-state is all it takes, except when
 * the "saving" loop is cut off mid-cycle: a stopped CSS animation drops
 * straight to its rest pose, and the transition to the next state would start
 * from there. So whatever is mid-animation is pinned inline across the change,
 * then let go, and the transitions run from wherever the loop had got to.
 */
export function setSaveIconState(icon: SVGSVGElement, state: SaveIconState): void {
  if (icon.dataset.state === state) return;
  const pinned = new Map<SVGElement, string>();
  const running = typeof icon.getAnimations === 'function' ? icon.getAnimations({ subtree: true }) : [];
  for (const animation of running) {
    const target = (animation.effect as KeyframeEffect | null)?.target as SVGElement | null | undefined;
    if (!target || animation.playState !== 'running') continue;
    if (!pinned.has(target)) pinned.set(target, target.style.cssText);
    try { animation.commitStyles(); } catch { /* not rendered: nothing to pin */ }
  }
  icon.dataset.state = state;
  if (!pinned.size) return;
  icon.getBoundingClientRect();   // flush: the pinned values are now what the transitions start from
  pinned.forEach((css, target) => { target.style.cssText = css; });
}
