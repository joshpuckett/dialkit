// Shared SVG icon geometry — single source of truth across all framework adapters.
//
// One house style on a 16 grid: 1.25 strokes, round caps and joins, corners
// softened to the same radius family. Corners are continuous ("smooth"): each is
// one cubic reaching 1.5x its radius along both edges, anchors on the quarter
// grid, so curvature eases in from the straight sides. Draw with ICON_VIEWBOX and ICON_STROKE
// (icon() in vanilla/dom.ts does). The save icon keeps its own 24 grid (save-icon.ts).

export const ICON_VIEWBOX = '0 0 16 16';
export const ICON_STROKE = 1.25;

export const ICON_CHEVRON = 'M4 6L8 10L12 6';

export const ICON_CLOSE = 'M4 4L12 12M12 4L4 12';

export const ICON_CHECK = 'M3 8.5L6.5 12L13 4.5';

export const ICON_PLUS = 'M8 3V13M3 8H13';

// A can that narrows to a round base, a lid line, an arched handle, two ribs leaning in.
// The can is 10 wide at the lid and 8 at the base, 10 tall; the lid 12, the handle 4.
export const ICON_TRASH = [
  'M3 4L3.75 11.5C3.8881 12.8807 4.8146 14 8 14C11.1854 14 12.1119 12.8807 12.25 11.5L13 4Z',
  'M2 4H14',
  'M6 4A2 2 0 0 1 10 4',
  'M6.25 7L6.5 11M9.75 7L9.5 11',
];

// Copy prompt: a 10 by 12 clipboard, a 4 by 3 clip centred on its top edge, two lines of text.
export const ICON_CLIPBOARD = [
  'M6 2.5C3.5621 2.5 3 3.0621 3 5.5V11.5C3 13.9379 3.5621 14.5 6 14.5H10C12.4379 14.5 13 13.9379 13 11.5V5.5C13 3.0621 12.4379 2.5 10 2.5',
  'M7.5 1H8.5C9.719 1 10 1.281 10 2.5C10 3.719 9.719 4 8.5 4H7.5C6.281 4 6 3.719 6 2.5C6 1.281 6.281 1 7.5 1Z',
  'M6 8H10M6 10.5H8.5',
];

// Replay: an open loop round (8, 8), 10 across like the plus and the check, its
// arrowhead at the top left. Radius 5 is a 3-4-5 hypotenuse, so the loop's open
// end lands on the grid at (4, 5).
export const ICON_REPLAY = [
  'M3 8A5 5 0 1 0 4 5',
  'M4 3V5H6',
];

/**
 * Play and pause as two four-point shapes each, matched point for point so one
 * morphs into the other. Drawn filled and stroked ICON_PLAY_STROKE wide with
 * round joins, which rounds every corner by half that (1.5), as round as the
 * filled bars and triangle picked for them. So each pause bar is a hairline the
 * stroke fattens into a 3-wide capsule.
 */
export type IconQuad = readonly (readonly [number, number])[];
// The triangle is 5 by 7 (8 by 10 once stroked), as tall as the bars, split on the grid at x = 8.5.
export const ICON_PLAY_SHAPES: readonly IconQuad[] = [
  [[6, 4.5], [8.5, 6.25], [8.5, 9.75], [6, 11.5]],
  [[8.5, 6.25], [11, 8], [11, 8], [8.5, 9.75]],
];
export const ICON_PAUSE_SHAPES: readonly IconQuad[] = [
  [[4.99, 4.5], [5.01, 4.5], [5.01, 11.5], [4.99, 11.5]],
  [[10.99, 4.5], [11.01, 4.5], [11.01, 11.5], [10.99, 11.5]],
];
export const ICON_PLAY_STROKE = 3;

// The timeline toggle: two lines over a tray. Outlined at rest; while the dock
// is shown the same tray is filled in, its outline unchanged.
export const ICON_TIMELINE = {
  // Lines 6 and 8 wide; the tray 10 across the top, 8 across the bottom, 6 tall.
  lines: 'M5 2.5H11M4 5H12',
  tray: 'M3.25 9C3.0794 7.9763 3.3096 7.5 5 7.5L11 7.5C12.6904 7.5 12.9206 7.9763 12.75 9L12.25 12C12.0794 13.0237 11.6904 13.5 10 13.5L6 13.5C4.3096 13.5 3.9206 13.0237 3.75 12Z',
};

// Versions: two 8 by 10 cards fanned, the back one tilted about its centre and cut away (with a gap) where the front one sits.
export const ICON_VERSIONS = {
  back: 'M8 2H10C12.4379 2 13 2.5621 13 5V9C13 11.4379 12.4379 12 10 12H8C5.5621 12 5 11.4379 5 9V5C5 2.5621 5.5621 2 8 2Z',
  backTransform: 'rotate(12 9 7)',
  front: 'M5 4.5H7C9.4379 4.5 10 5.0621 10 7.5V11.5C10 13.9379 9.4379 14.5 7 14.5H5C2.5621 14.5 2 13.9379 2 11.5V7.5C2 5.0621 2.5621 4.5 5 4.5Z',
};

// Image placeholder: a rounded frame, a hill swooping to its bottom edge, a sun.
export const ICON_IMAGE = [
  'M6.25 2H9.75C13.2688 2 14 2.7312 14 6.25V9.75C14 13.2688 13.2688 14 9.75 14H6.25C2.7312 14 2 13.2688 2 9.75V6.25C2 2.7312 2.7312 2 6.25 2Z',
  'M2 10.25C5 8.5 8.25 9.5 10.75 14',
  'M8.75 6a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0 -2.5 0Z',
];

// Upload: an 8-tall arrow rising out of a 10 by 4 tray.
export const ICON_UPLOAD = [
  'M8 10.5V2.5M5 5.5L8 2.5L11 5.5',
  'M3 9.5V10.5C3 12.9379 3.5621 13.5 6 13.5H10C12.4379 13.5 13 12.9379 13 10.5V9.5',
];

// The closed panel: three slider bars (0.75 thick, round ends) each stopping on a
// radius-3 circle round its knob, and the knobs, exactly at (10.5, 3.5), (6, 8), (9.5, 12.5).
export const ICON_PANEL = {
  path: 'M7.5953 2.75A3 3 0 0 0 7.5953 4.25H2A0.75 0.75 0 0 1 2 2.75ZM13.4047 2.75H14A0.75 0.75 0 0 1 14 4.25H13.4047A3 3 0 0 0 13.4047 2.75ZM3.0953 7.25A3 3 0 0 0 3.0953 8.75H2A0.75 0.75 0 0 1 2 7.25ZM8.9047 7.25H14A0.75 0.75 0 0 1 14 8.75H8.9047A3 3 0 0 0 8.9047 7.25ZM6.5953 11.75A3 3 0 0 0 6.5953 13.25H2A0.75 0.75 0 0 1 2 11.75ZM12.4047 11.75H14A0.75 0.75 0 0 1 14 13.25H12.4047A3 3 0 0 0 12.4047 11.75Z',
  circles: [
    { cx: '6', cy: '8', r: '1' },
    { cx: '10.5', cy: '3.5', r: '1' },
    { cx: '9.5', cy: '12.5', r: '1' },
  ],
};

// Save changes (apply to source), static: a page with an arrow writing into it.
// The live button uses save-icon.ts, which poses the same mark.
export const ICON_APPLY_SOURCE = [
  'M13 6V11C13 13.4379 12.4379 14 10 14H6C3.5621 14 3 13.4379 3 11V5C3 2.5621 3.5621 2 6 2H9L13 6Z',
  'M9 2V4C9 5.6253 9.3747 6 11 6H13',
  'M8 7.667V11.333',
  'M6.333 9.667L8 11.333L9.667 9.667',
];
