// Shared SVG icon geometry — single source of truth across all framework adapters.
//
// One house style on a 16 grid: 1.25 strokes, round caps and joins, corners
// softened to the same radius family. Corners are continuous ("smooth"): each is
// one cubic reaching 1.5x its radius along both edges, anchors on the quarter
// grid, so curvature eases in from the straight sides. Draw with ICON_VIEWBOX and iconStroke()
// (icon() in vanilla/dom.ts does). The save icon keeps its own 24 grid (save-icon.ts).
//
// Pixel-fitted for 16px on a 2x screen, the way a font is hinted: every straight
// horizontal or vertical stretch of a stroke, and every point where a curve runs
// level or upright, was moved by less than a device pixel so the stroke's edges land
// on device pixels; everything between was stretched to follow, so curves keep their
// shape. That is why the numbers are off the quarter grid. A 1.5 stroke (3 device
// pixels) is crisp on both edges; a 1.25 stroke (2.5) can only be crisp on one, so
// it keeps the outer edge. Play, pause and the panel already sit on pixels and are
// as drawn. At other sizes the icons scale as they would have.

export const ICON_VIEWBOX = '0 0 16 16';
export const ICON_STROKE = 1.25;
/** The plain line icons (chevron, close, check, plus, reset) draw heavier, since they have no body to carry them. */
export const ICON_LINE_STROKE = 1.5;

export const ICON_CHEVRON = 'M4 6L8 10L12 6';

export const ICON_CLOSE = 'M4 4L12 12M12 4L4 12';

export const ICON_CHECK = 'M3 8.5L6.5 12L13 4.5';

// 10 across; a 1.5 line can't be crisp on the centre line, so it sits a quarter right and down.
export const ICON_PLUS = 'M8.25 3.25V13.25M3.25 8.25H13.25';

// Speed dial from the icon sheet. The solid needle pivots about (8, 9).
export const ICON_SPEED = [
  'M3.7574 13.2426A6 6 0 1 1 12.2426 13.2426',
  'M8.615 8.8884L8 5.5L7.385 8.8884A.625 .625 0 1 0 8.615 8.8884Z',
];

// Two opposing links and a separate pin. The ends slide along the pin's
// diagonal when the axes separate, keeping the icon centred in either state.
export const ICON_LINK = [
  'M6.875 5.125L8.5 3.5C10.125 1.875 11.125 1.875 12.625 3.375C14.125 4.875 14.125 5.875 12.5 7.5L10.875 9.125',
  'M9.125 10.875L7.5 12.5C5.875 14.125 4.875 14.125 3.375 12.625C1.875 11.125 1.875 10.125 3.5 8.5L5.125 6.875',
  'M5.875 10.125L10.125 5.875',
];

// A can that narrows to a round base, a lid line, an arched handle, two ribs leaning in.
// The can is 10 wide at the lid and 8 at the base, 10 tall; the lid 12, the handle 4.
export const ICON_TRASH = [
  'M3.125 4.125L3.875 11.4375C4.0131 12.7837 4.9396 13.875 8 13.875C11.0604 13.875 11.9869 12.7837 12.125 11.4375L12.875 4.125Z',
  'M2.125 4.125H13.875',
  'M6.125 4.125C6.125 3.0204 6.9645 2.125 8 2.125C9.0355 2.125 9.875 3.0204 9.875 4.125',
  'M6.3594 7.05L6.5938 10.95M9.6406 7.05L9.4063 10.95',
];

// Copy prompt: a 10 by 12 clipboard, a 4 by 3 clip centred on its top edge, two lines of text.
export const ICON_CLIPBOARD = [
  'M6.125 2.625C3.6871 2.625 3.125 3.1871 3.125 5.5313V11.375C3.125 13.8129 3.6871 14.375 6.125 14.375H9.875C12.3129 14.375 12.875 13.8129 12.875 11.375V5.5313C12.875 3.1871 12.3129 2.625 9.875 2.625',
  'M7.5313 1.125H8.4688C9.6116 1.125 9.875 1.406 9.875 2.625C9.875 3.844 9.6116 4.125 8.4688 4.125H7.5313C6.3884 4.125 6.125 3.844 6.125 2.625C6.125 1.406 6.3884 1.125 7.5313 1.125Z',
  'M6.125 7.875H9.875',
  'M6.125 10.375H8.4688',
];

// Two filled, rounded triangles on the same grid as Play.
export const ICON_REWIND = 'M6.25 4.5L1.75 8L6.25 11.5ZM13.5 4.5L9 8L13.5 11.5Z';

// Reset: an open loop round (8, 8), 10 across like the plus and the check, its
// arrowhead at the top left. Drawn as radius 5 ending at (4, 5), a 3-4-5 hypotenuse,
// with arrowhead legs 2.5 long to keep up with the 1.5 line; then fitted.
export const ICON_RESET = [
  'M2.75 7.9375C2.75 10.8715 5.0574 13.25 7.9722 13.25C10.8871 13.25 13.25 10.8715 13.25 7.9375C13.25 5.0035 10.8871 2.75 7.9722 2.75C6.311 2.75 4.7467 3.491 3.75 4.75',
  'M3.75 2.25V4.75H6.3889',
];

/** The stroke an icon's paths draw at: the line icons heavier than the rest. */
const LINE_PATHS = new Set<string>([ICON_CHEVRON, ICON_CLOSE, ICON_CHECK, ICON_PLUS, ...ICON_RESET]);
export function iconStroke(paths: string | readonly string[]): number {
  const list = typeof paths === 'string' ? [paths] : paths;
  return list.length > 0 && list.every(d => LINE_PATHS.has(d)) ? ICON_LINE_STROKE : ICON_STROKE;
}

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
  lines: 'M4.9513 2.625H11.0487M3.935 5.125H12.065',
  tray: 'M3.1728 9.0625C3.0015 8.0815 3.2334 7.625 4.9513 7.625H11.0487C12.7666 7.625 12.9985 8.0815 12.8272 9.0625L12.319 11.9375C12.1457 12.9185 11.7504 13.375 10.0325 13.375H5.9675C4.2496 13.375 3.8543 12.9185 3.681 11.9375Z',
};

// Versions: two 8 by 10 cards fanned, the back one tilted about its centre and cut away (with a gap) where the front one sits.
// The front card is fitted; the tilted back card can't be, and is as drawn.
export const ICON_VERSIONS = {
  back: 'M8 2H10C12.4379 2 13 2.5621 13 5V9C13 11.4379 12.4379 12 10 12H8C5.5621 12 5 11.4379 5 9V5C5 2.5621 5.5621 2 8 2Z',
  backTransform: 'rotate(12 9 7)',
  front: 'M5.0313 4.625H6.9688C9.3305 4.625 9.875 5.173 9.875 7.55V11.45C9.875 13.827 9.3305 14.375 6.9688 14.375H5.0313C2.6695 14.375 2.125 13.827 2.125 11.45V7.55C2.125 5.173 2.6695 4.625 5.0313 4.625Z',
};

// Image placeholder: a rounded frame, a hill swooping to its bottom edge, a sun.
export const ICON_IMAGE = [
  'M6.375 2.125H9.875C13.2103 2.125 13.875 2.7897 13.875 6.125V9.6832C13.875 13.1538 13.2103 13.875 9.875 13.875H6.375C2.8562 13.875 2.125 13.1538 2.125 9.6832V6.125C2.125 2.7897 2.8562 2.125 6.375 2.125Z',
  'M2.125 10.1764C5.125 8.4107 8.375 9.4367 10.875 13.875',
  'M8.875 5.875C8.875 6.5654 9.4346 7.125 10.125 7.125C10.8154 7.125 11.375 6.5654 11.375 5.875C11.375 5.1846 10.8154 4.625 10.125 4.625C9.4346 4.625 8.875 5.1846 8.875 5.875Z',
];

// Upload: an 8-tall arrow rising out of a 10 by 4 tray.
export const ICON_UPLOAD = [
  'M7.875 10.375V2.375M5.025 5.375L7.875 2.375L10.875 5.375',
  'M3.125 9.375V10.375C3.125 12.8129 3.659 13.375 5.975 13.375H9.875C12.3129 13.375 12.875 12.8129 12.875 10.375V9.375',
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
  'M12.875 6.125V10.9688C12.875 13.3305 12.3129 13.875 9.875 13.875H5.975C3.659 13.875 3.125 13.3305 3.125 10.9688V5.125C3.125 2.6871 3.659 2.125 5.975 2.125H8.875Z',
  'M8.875 2.125V4.125C8.875 5.7503 9.2497 6.125 10.875 6.125H12.875',
  'M7.875 7.7399V11.2913',
  'M6.2914 9.6774L7.875 11.2913L9.542 9.6774',
];
