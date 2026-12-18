// Where a slider's or range's handle stands for a value: the one rule behind the handle
// itself, the slider's step dots, the default-value ticks and the handle's text dodge.

/** A handle's centre along its track, as CSS for placing elements and as px for measuring. */
export interface HandlePlace {
  /** The centre as a CSS length from the track's left edge. */
  readonly css: string;
  /** The same point in px, on a track `width` px wide. */
  px(width: number): number;
}

/** The handle's centre sits this far (px) inside the fill's (or the range band's) edge. */
const KNOB_INSET = 7.5;
// A slider handle's centre never comes closer than this (px) to the track's start.
const MIN_CENTRE = 6;

/**
 * How far (px) a slider fill's edge runs past its value so the handle sits on the value:
 * none at the ends, where the fill is empty or full, and the whole inset at the middle.
 */
function knobShift(percent: number): number {
  return 2 * KNOB_INSET * Math.min(percent, 100 - percent) / 100;
}

/** A slider fill's right edge at a value's percentage, as a CSS length. */
export function sliderFillEdge(percent: number): string {
  return `calc(${percent}% + ${knobShift(percent)}px)`;
}

/** A slider handle at a value's percentage: inside the fill's edge, on the value's dot. */
export function sliderHandle(percent: number): HandlePlace {
  const offset = knobShift(percent) - KNOB_INSET;
  return {
    css: `max(${MIN_CENTRE}px, calc(${percent}% + ${offset}px))`,
    px: width => Math.max(MIN_CENTRE, width * percent / 100 + offset),
  };
}

// Let the pills straddle a collapsed value, keeping both clear of the track edges.
const PAIR_GAP = 4;

export function rangeHandle(pair: readonly number[], index: number, min: number, max: number): HandlePlace {
  const at = (pair[index] - min) / (max - min) * 100;
  const span = (pair[1] - pair[0]) / (max - min) * 100;
  const low = 3 + index * PAIR_GAP, high = 3 + (1 - index) * PAIR_GAP;
  const inset = `min(${KNOB_INSET}px, ${span / 4}% - ${PAIR_GAP / 2}px)`;
  return {
    css: `clamp(${low}px, ${at}% ${index ? '-' : '+'} ${inset}, 100% - ${high}px)`,
    px(width) {
      const shift = Math.min(KNOB_INSET, width * span / 400 - PAIR_GAP / 2);
      return Math.max(low, Math.min(width - high, width * at / 100 + (index ? -shift : shift)));
    },
  };
}

export function rangeHit(pair: readonly number[], min: number, max: number, width: number, x: number) {
  const left = rangeHandle(pair, 0, min, max).px(width);
  const right = rangeHandle(pair, 1, min, max).px(width);
  const index = x < (left + right) / 2 ? 0 : 1;
  const scale = (max - min) / width;
  const at = min + x * scale;
  const edge = Math.abs(pair[index] - at) <= scale * 10 || Math.abs(x - (index ? right : left)) <= 7;
  return { index, edge, inside: at > pair[0] && at < pair[1], scale, at };
}

/** A range with one end moved to `to`; the other stays put unless the two would cross. */
export function withRangeEnd(pair: readonly number[], index: number, to: number): [number, number] {
  return index ? [Math.min(pair[0], to), to] : [to, Math.max(pair[1], to)];
}
