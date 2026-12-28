// Framework-agnostic timeline logic: config parsing, value interpolation,
// and per-frame clip-state derivation. Every adapter's hook reaches it through
// the binding in timeline/binding.ts.
//
// The work is split in three so the 60Hz clock stays cheap:
//   parseTimelineConfig    a config into dials and rows
//                          (runs when the config changes)
//   computeStaticTimeline  everything derivable from stored values alone, one
//                          clip at a time (an edit recompiles the clips it touched)
//   computeClipState       the time-dependent fields for one clip
//                          (runs per frame, sampling cached curve params)
//
// Internally every animating clip is a sequence of steps: a from/to clip is
// one implicit step, a `steps` clip is several chained ones, and a `props`
// clip holds one step-list per property track (each with its own cycle and
// phase offset). Untouched properties hold their prior value through a step.

import { editedPaths, overwritten, revisionOf, type ValueRevision } from './store/changes';
import { cloneDialValue, formatLabel, inferStep, isHexColor, resolveDialValues } from './store/DialStore';
import type { DialConfig, DialValue, ResolvedValues, TransitionConfig } from './store/DialStore';
import {
  clamp,
  cubicBezierProgress,
  DEFAULT_CLIP_BOUNCE,
  isPhysicsSpring,
  isTransitionConfig,
  resolveClipTransition,
  round2,
  springParams,
  springProgress,
  springSettleDuration,
} from './transition-math';
import type { SpringParams } from './transition-math';
import { TIMELINE_CLIP_COLORS } from './store/TimelineStore';
import type { TimelineClipMeta, TimelineClipTrackMeta } from './store/TimelineStore';

// ── Public config types ──

// A clip is a named span on the timeline — one row each: when it starts, how
// long it runs, and (optionally) the values it animates between plus the
// curve it animates with. `from`/`to` accept any normal DialKit leaf values
// (numbers, colors, etc.). Everything is editable by clicking the clip in
// the dock. Clips with from/to get a default spring transition when none is
// specified.
//
// A looping clip repeats its cycle from `at` until the timeline ends: the
// bar is one cycle, so dragging it longer slows the loop. A loop that should
// return to where it started (a bob, a pulse) is written as a sequence whose
// last step lands back on the starting values — there is no mirror mode.
export type TimelineClipLoop = 'off' | 'repeat';

// One leg of a sequence. Only the properties named in `to` animate; every
// other property holds its value from the previous leg (or `from`).
// The index allows `undefined` because TypeScript synthesizes `prop?:
// undefined` union arms for legs that touch different property sets.
export type TimelineStepValues = {
  [key: string]: DialConfig[string] | undefined;
};

export type TimelineStepConfig = {
  duration?: number;
  to?: TimelineStepValues;
  transition?: TransitionConfig;
};

// Independent per-property tracks. When one object's properties animate
// with different timing, each property is a full track: its own values,
// duration, curve, and a `delay` offset from the clip's `at` (a phase shift
// for looping clips). The clip row becomes a read-only composite of its
// tracks; editing happens on the tracks. Properties that share timing
// belong in a plain from/to/steps clip instead.
export type TimelinePropStepConfig = {
  duration?: number;
  to?: number | string;
  transition?: TransitionConfig;
};

export type TimelinePropConfig = {
  from?: number | string;
  to?: number | string;
  duration?: number;
  /** Offset from the clip's `at` in seconds. */
  delay?: number;
  transition?: TransitionConfig;
  steps?: TimelinePropStepConfig[];
};

type TimelineClipBase = {
  at: number;
  duration?: number;
  transition?: TransitionConfig;
  loop?: boolean | TimelineClipLoop;
};

// The three clip shapes are mutually exclusive, encoded with optional-never
// fields so TypeScript rejects ambiguous combinations (`steps` + `to`,
// `props` + `from`, …) at the call site. Parse warns for untyped consumers.
export type TimelineClipConfig = TimelineClipBase &
  (
    | {
        from?: DialConfig;
        to?: DialConfig;
        steps?: never;
        props?: never;
      }
    | {
        from?: DialConfig;
        to?: never;
        /** Sequential legs on one row — a segmented bar; boundaries retime legs. */
        steps: TimelineStepConfig[];
        props?: never;
      }
    | {
        from?: never;
        to?: never;
        steps?: never;
        /** Independent per-property tracks — mutually exclusive with from/to/steps. */
        props: { [prop: string]: TimelinePropConfig };
      }
  );

/** Nested keys group clips into a collapsible layer — purely presentational. */
export type TimelineGroupConfig = {
  [key: string]: TimelineClipConfig;
};

export type TimelineConfig = {
  /** Total timeline length in seconds. Inferred from the last clip when omitted. */
  duration?: number;
} & {
  [key: string]: TimelineClipConfig | TimelineGroupConfig | number | undefined;
};

/** CSS-friendly output for consumers not using Motion — spread into a style. */
export type TimelineClipCss = {
  transitionDuration: string;
  transitionTimingFunction: string;
};

export type TimelineClipValues<C extends TimelineClipConfig = TimelineClipConfig> = {
  at: number;
  duration: number;
  /** Effective code-defined loop mode. */
  loop: TimelineClipLoop;
  /** Playhead is at or past the clip start. */
  started: boolean;
  /** Playhead is inside the clip — for looping clips, inside any cycle. */
  active: boolean;
  /** Playhead is past the clip end (for looping clips, past the timeline end). */
  done: boolean;
  /**
   * 0–1 position of the playhead within the clip — cycle progress (a
   * sawtooth) for looping clips, sequence progress for steps clips.
   */
  progress: number;
  /** Index of the leg under the playhead, for sequence clips. */
  step: C['steps'] extends TimelineStepConfig[] ? number : undefined;
  from: C['props'] extends Record<string, TimelinePropConfig>
    ? { [K in keyof C['props']]: number | string }
    : C['from'] extends DialConfig
      ? ResolvedValues<C['from']>
      : undefined;
  to: C['props'] extends Record<string, TimelinePropConfig>
    ? { [K in keyof C['props']]: number | string }
    : C['steps'] extends TimelineStepConfig[]
      ? C['from'] extends DialConfig
        ? ResolvedValues<C['from']>
        : Record<string, number | string>
      : C['to'] extends DialConfig
        ? ResolvedValues<C['to']>
        : undefined;
  /** `to` once the clip has started, `from` before — hand it to Motion's animate.
   * For sequences this is the final merged state; for props clips, per-track
   * endpoint records. */
  animate: C['props'] extends Record<string, TimelinePropConfig>
    ? { [K in keyof C['props']]: number | string }
    : C['steps'] extends TimelineStepConfig[]
      ? C['from'] extends DialConfig
        ? ResolvedValues<C['from']>
        : Record<string, number | string> | undefined
      : C['to'] extends DialConfig
        ? C['from'] extends DialConfig
          ? ResolvedValues<C['from']> | ResolvedValues<C['to']>
          : ResolvedValues<C['to']> | undefined
        : undefined;
  /** The clip's editable curve — single-curve clips only. */
  transition: C['props'] extends Record<string, TimelinePropConfig>
    ? undefined
    : C['steps'] extends TimelineStepConfig[]
      ? undefined
      : C extends { transition: TransitionConfig } | { from: DialConfig } | { to: DialConfig }
        ? TransitionConfig
        : undefined;
  /** Duration + timing-function for native CSS transitions — single-curve clips only. */
  css: C['props'] extends Record<string, TimelinePropConfig>
    ? undefined
    : C['steps'] extends TimelineStepConfig[]
      ? undefined
      : C extends { transition: TransitionConfig } | { from: DialConfig } | { to: DialConfig }
        ? TimelineClipCss
        : undefined;
  /**
   * Values interpolated through the clip's curves at the current playhead —
   * bind to style for true scrubbing: the element is exactly at this point
   * in time whether playing, paused, or scrubbing. Sequence clips report the
   * merged state of all legs (declare every animated property in `from`);
   * props clips report every track's value.
   */
  current: C['props'] extends Record<string, TimelinePropConfig>
    ? { [K in keyof C['props']]: number | string }
    : C['steps'] extends TimelineStepConfig[]
      ? C['from'] extends DialConfig
        ? ResolvedValues<C['from']>
        : Record<string, number | string>
      : C['to'] extends DialConfig
        ? C['from'] extends DialConfig
          ? ResolvedValues<C['from']> | ResolvedValues<C['to']>
          : undefined
        : undefined;
};

export type TimelineGroupValues<G extends TimelineGroupConfig> = {
  [K in keyof G as G[K] extends TimelineClipConfig ? K : never]: TimelineClipValues<
    Extract<G[K], TimelineClipConfig>
  >;
};

export type DialTimelineValues<T extends TimelineConfig> = {
  time: number;
  playing: boolean;
  duration: number;
  play: () => void;
  pause: () => void;
  replay: () => void;
  seek: (time: number) => void;
} & {
  [K in keyof T as T[K] extends TimelineClipConfig ? K : never]: TimelineClipValues<
    Extract<T[K], TimelineClipConfig>
  >;
} & {
  [K in keyof T as T[K] extends TimelineClipConfig
    ? never
    : T[K] extends TimelineGroupConfig
      ? K
      : never]: TimelineGroupValues<Extract<T[K], TimelineGroupConfig>>;
};

export const CLIP_VALUE_STEP = 0.01;
export const TIMELINE_MIN_CLIP_DURATION = 0.05;
const DEFAULT_STEP_DURATION = 0.3;
const DEFAULT_CLIP_TRANSITION: TransitionConfig = { type: 'spring', bounce: DEFAULT_CLIP_BOUNCE };
const RESERVED_KEYS = new Set(['time', 'playing', 'duration', 'play', 'pause', 'replay', 'seek']);

// ── Config parsing ──

export type ParsedTimeline = {
  duration: number;
  dialConfig: DialConfig;
  clips: TimelineClipMeta[];
};

function isClipConfig(value: unknown): value is TimelineClipConfig {
  return isPlainObject(value) && Number.isFinite((value as TimelineClipConfig).at);
}

// A group is a plain object (no `at`) with at least one clip entry — nested
// one level. Non-clip children are skipped individually (with a warning)
// rather than invalidating the whole group.
function isGroupConfig(value: unknown): value is TimelineGroupConfig {
  if (!isPlainObject(value) || 'at' in value) return false;
  const entries = Object.values(value);
  return entries.length > 0 && entries.some(isClipConfig);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonNegativeFinite(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, value)
    : fallback;
}

function animatedDuration(value: unknown, fallback = DEFAULT_STEP_DURATION): number {
  return Math.max(TIMELINE_MIN_CLIP_DURATION, nonNegativeFinite(value, fallback));
}

function transitionDefaultDuration(transition: TransitionConfig): number {
  if (transition.type === 'easing') return animatedDuration(transition.duration);
  // Motion gives physics parameters precedence over time parameters when a
  // mixed config reaches it, so duration inference must make the same choice.
  if (isPhysicsSpring(transition)) {
    return animatedDuration(springSettleDuration(springParams(transition)));
  }
  if (transition.visualDuration !== undefined) return animatedDuration(transition.visualDuration);
  return animatedDuration(springSettleDuration(springParams(transition)));
}

// Bar length defaults: physics always owns its emergent duration. Time-based
// curves use an explicit bar duration first, then their own duration, then the
// standard step duration. `inheritedTransition` matters for physics because a
// step/track can inherit an advanced spring from its parent.
function defaultStepDuration(
  step: { duration?: number; transition?: TransitionConfig },
  inheritedTransition?: TransitionConfig
): number {
  const curve = step.transition ?? inheritedTransition;
  if (curve && isPhysicsSpring(curve)) return transitionDefaultDuration(curve);
  if (step.duration !== undefined) return animatedDuration(step.duration);
  if (step.transition) return transitionDefaultDuration(step.transition);
  return DEFAULT_STEP_DURATION;
}

// The stored duration value (the dial) of a single-curve segment. Under a
// physics spring the bar is the spring's settle time and the stored duration
// is dormant: it is what the bar becomes if the curve switches to a time-based
// one. It mirrors an authored `duration` then, exactly as the source does, so
// saving and reloading agree; without one it is the derived bar length.
function storedSegmentDuration(
  authored: unknown,
  curve: TransitionConfig | undefined,
  bar: number
): number {
  return curve && isPhysicsSpring(curve) && typeof authored === 'number' && Number.isFinite(authored)
    ? animatedDuration(authored)
    : bar;
}

function defaultTrackDuration(
  track: TimelinePropConfig,
  inheritedTransition?: TransitionConfig
): number {
  const curve = track.transition ?? inheritedTransition;
  if (track.steps?.length) {
    return track.steps.reduce((sum, step) => sum + defaultStepDuration(step, curve), 0);
  }
  if (curve && isPhysicsSpring(curve)) return transitionDefaultDuration(curve);
  if (track.duration !== undefined) return animatedDuration(track.duration);
  if (track.transition) return transitionDefaultDuration(track.transition);
  return DEFAULT_STEP_DURATION;
}

function defaultClipDuration(clip: TimelineClipConfig): number {
  const defaultCurve = isTransitionConfig(clip.transition)
    ? clip.transition
    : DEFAULT_CLIP_TRANSITION;
  if (clip.props) {
    return Object.values(clip.props).reduce(
      (max, track) => Math.max(
        max,
        nonNegativeFinite(track.delay) + defaultTrackDuration(track, defaultCurve)
      ),
      0
    );
  }
  if (clip.steps?.length) {
    return clip.steps.reduce((sum, step) => sum + defaultStepDuration(step, defaultCurve), 0);
  }

  const animating = Boolean(clip.transition || clip.from || clip.to);
  // Marker windows are allowed to be zero-length; actual animations are not.
  if (!animating) return nonNegativeFinite(clip.duration);
  if (isPhysicsSpring(defaultCurve)) return transitionDefaultDuration(defaultCurve);
  if (clip.duration !== undefined) return animatedDuration(clip.duration);
  if (isTransitionConfig(clip.transition)) return transitionDefaultDuration(clip.transition);
  // A from/to clip with neither duration nor transition animates with the
  // default spring, so its bar defaults to that spring's settle time instead
  // of collapsing to the minimum bar length. Markers stay zero-length.
  return clip.from || clip.to ? transitionDefaultDuration(DEFAULT_CLIP_TRANSITION) : 0;
}

export function normalizeLoopMode(value: unknown): TimelineClipLoop {
  // `mirror` no longer exists — sequences whose last step returns home
  // replaced it. Legacy values fold into `repeat`.
  if (value === true || value === 'mirror' || value === 'repeat') return 'repeat';
  return 'off';
}

// The bar owns the duration, so stored transitions carry only their shape:
// bounce for time springs, physics params as-is, and easings keep their
// (structural) duration field pinned to the clip length.
function normalizeStoredTransition(transition: TransitionConfig, clipDuration: number): TransitionConfig {
  if (transition.type === 'easing') {
    return { ...transition, duration: clipDuration };
  }
  if (isPhysicsSpring(transition)) {
    return transition;
  }
  return { type: 'spring', bounce: transition.bounce ?? DEFAULT_CLIP_BOUNCE };
}

type ClipParseEntry = {
  path: string;
  childKey: string;
  group?: string;
  clip: TimelineClipConfig;
};

function collectClipEntries(config: TimelineConfig): ClipParseEntry[] {
  const entries: ClipParseEntry[] = [];
  for (const [key, value] of Object.entries(config)) {
    if (key === 'duration') continue;
    if (RESERVED_KEYS.has(key)) {
      console.warn(`[dialkit] Timeline key "${key}" collides with a reserved key and was skipped.`);
      continue;
    }
    if (isClipConfig(value)) {
      entries.push({ path: key, childKey: key, clip: value });
    } else if (isGroupConfig(value)) {
      for (const [childKey, childClip] of Object.entries(value)) {
        if (isClipConfig(childClip)) {
          entries.push({ path: `${key}.${childKey}`, childKey, group: key, clip: childClip });
        } else {
          console.warn(
            `[dialkit] Timeline clip "${key}.${childKey}" is missing a numeric "at" and was skipped.`
          );
        }
      }
    } else {
      console.warn(
        `[dialkit] Timeline entry "${key}" is neither a clip (needs a numeric "at") nor a group of clips and was skipped.`
      );
    }
  }
  return entries;
}

/** Strips explicit-undefined leaves so step targets are safe to merge/range. */
function definedValues(values: TimelineStepValues | undefined): DialConfig | undefined {
  if (!values) return undefined;
  const result: DialConfig = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function setDialPath(dialConfig: DialConfig, path: string, value: DialConfig): void {
  const segments = path.split('.');
  let node = dialConfig;
  for (const segment of segments.slice(0, -1)) {
    node = (node[segment] ??= {}) as DialConfig;
  }
  node[segments[segments.length - 1]] = value;
}

export function parseTimelineConfig(config: TimelineConfig): ParsedTimeline {
  const entries = collectClipEntries(config);
  const totals = entries.map(({ clip }) => defaultClipDuration(clip));

  let maxEnd = 0;
  entries.forEach(({ clip }, index) => {
    maxEnd = Math.max(maxEnd, nonNegativeFinite(clip.at) + totals[index]);
  });

  // Exact fit: the window ends when the content does, so a looping timeline
  // plays one full pass and wraps with no dead tail. Ceil (never round) to
  // 2dp — undershooting the content end would clip loops and drift their
  // phase every wrap. Set `duration` in config for slack to drag clips later.
  const duration =
    typeof config.duration === 'number' && Number.isFinite(config.duration) && config.duration > 0
      ? config.duration
      : maxEnd > 0
        ? Math.ceil(maxEnd * 100 - 1e-4) / 100
        : 1;

  const dialConfig: DialConfig = {};
  const clips: TimelineClipMeta[] = [];
  // A timing dial spans the window, and also anything authored past it: such
  // content grows the timeline instead of being clamped back into it.
  const timingDial = (value: number): [number, number, number, number] =>
    [value, 0, Math.max(duration, value), CLIP_VALUE_STEP];

  entries.forEach(({ path, childKey, group, clip }, index) => {
    // These combinations are untypeable (optional-never fields) but reachable
    // from plain JS — warn and pick a deterministic winner.
    const raw = clip as TimelineClipBase & {
      from?: DialConfig;
      to?: DialConfig;
      steps?: TimelineStepConfig[];
      props?: Record<string, TimelinePropConfig>;
    };
    if (raw.props && (raw.steps?.length || raw.from || raw.to)) {
      console.warn(
        `[dialkit] Timeline clip "${path}": "props" is mutually exclusive with from/to/steps — using "props".`
      );
    } else if (raw.steps?.length && raw.to) {
      console.warn(
        `[dialkit] Timeline clip "${path}": "to" is ignored when "steps" is present — each leg's "to" defines its targets.`
      );
    }

    const hasSteps = Boolean(clip.steps?.length) && !clip.props;
    const hasProps = Boolean(clip.props);
    const single = isTransitionConfig(clip.transition) ? clip.transition : undefined;
    const total = totals[index];
    const defaultCurve = single ?? DEFAULT_CLIP_TRANSITION;
    const clipAt = nonNegativeFinite(clip.at);

    const clipDial: DialConfig = {
      at: timingDial(clipAt),
    };
    // Sequence and props clips derive their length from their parts — no
    // duration dial.
    if (!hasSteps && !hasProps) {
      const animating = Boolean(clip.transition || clip.from || clip.to);
      clipDial.duration = timingDial(animating ? storedSegmentDuration(clip.duration, defaultCurve, total) : total);
    }

    // Every animating single-curve clip gets an editable curve; the bar
    // drives its duration.
    if (!hasSteps && !hasProps && (clip.transition || clip.from || clip.to)) {
      clipDial.transition = normalizeStoredTransition(defaultCurve, total);
    }

    // Independent property tracks: each is a full mini-clip folder — delay
    // (bar position), from/to or steps, and its own curve. The parent row
    // is a read-only composite.
    let tracks: TimelineClipTrackMeta[] | undefined;
    if (clip.props) {
      tracks = [];
      for (const [prop, track] of Object.entries(clip.props)) {
        if (TRACK_RESERVED.has(prop) || /^step\d+$/.test(prop)) {
          console.warn(`[dialkit] Timeline property "${prop}" collides with a clip field and was skipped.`);
          continue;
        }
        const trackDuration = defaultTrackDuration(track, defaultCurve);
        const trackCurve = track.transition ?? defaultCurve;
        const hasTrackSteps = Boolean(track.steps?.length);
        const trackDial: DialConfig = {
          delay: timingDial(nonNegativeFinite(track.delay)),
        };
        if (!hasTrackSteps) {
          trackDial.duration = timingDial(storedSegmentDuration(track.duration, trackCurve, trackDuration));
          trackDial.transition = normalizeStoredTransition(trackCurve, trackDuration);
        }
        const fromValue = track.from ?? (hasTrackSteps ? undefined : track.to);
        if (hasTrackSteps && fromValue === undefined) {
          console.warn(
            `[dialkit] Timeline clip "${path}": track "${prop}" has steps but no "from" — declare its starting value.`
          );
        }
        if (fromValue !== undefined) {
          trackDial.from = scalarDial(prop, fromValue, hasTrackSteps ? track.steps![0]?.to : track.to);
        }
        if (!hasTrackSteps && track.to !== undefined) {
          trackDial.to = scalarDial(prop, track.to, fromValue);
        }
        let trackStepKeys: string[] | undefined;
        if (hasTrackSteps) {
          trackStepKeys = [];
          let previous = fromValue;
          track.steps!.forEach((step, stepIndex) => {
            const stepKey = `step${stepIndex + 1}`;
            trackStepKeys!.push(stepKey);
            const stepDuration = defaultStepDuration(step, trackCurve);
            const stepDial: DialConfig = {
              duration: timingDial(storedSegmentDuration(step.duration, step.transition ?? trackCurve, stepDuration)),
              transition: normalizeStoredTransition(step.transition ?? trackCurve, stepDuration),
            };
            if (step.to !== undefined) {
              stepDial.to = scalarDial(prop, step.to, previous);
              previous = step.to;
            }
            trackDial[stepKey] = stepDial;
          });
        }
        clipDial[prop] = trackDial;
        tracks.push({ prop, stepKeys: trackStepKeys });
      }
    }

    if (clip.from && !hasProps) {
      clipDial.from = withFromToRanges(
        clip.from,
        hasSteps ? definedValues(clip.steps![0]?.to) : clip.to
      );
    }
    if (!hasSteps && !hasProps && clip.to) {
      clipDial.to = withFromToRanges(clip.to, clip.from);
    }

    // One folder per leg: duration (the segment), target values, curve.
    // Untouched properties hold — the running state feeds slider ranges.
    let stepKeys: string[] | undefined;
    if (hasSteps) {
      stepKeys = [];
      let running: DialConfig | undefined = clip.from;
      clip.steps!.forEach((step, stepIndex) => {
        const stepKey = `step${stepIndex + 1}`;
        stepKeys!.push(stepKey);
        const stepDuration = defaultStepDuration(step, defaultCurve);
        const stepDial: DialConfig = {
          duration: timingDial(storedSegmentDuration(step.duration, step.transition ?? defaultCurve, stepDuration)),
          transition: normalizeStoredTransition(step.transition ?? defaultCurve, stepDuration),
        };
        const stepTo = definedValues(step.to);
        if (stepTo) {
          // The hold rule needs a starting value: a property first animated
          // mid-sequence has nothing to interpolate from and jumps instead.
          for (const prop of Object.keys(stepTo)) {
            if (!running || !(prop in running)) {
              console.warn(
                `[dialkit] Timeline clip "${path}": property "${prop}" first animates in step ${stepIndex + 1} with no starting value — declare it in "from".`
              );
            }
          }
          stepDial.to = withFromToRanges(stepTo, running);
        }
        clipDial[stepKey] = stepDial;
        running = { ...(running ?? {}), ...(stepTo ?? {}) };
      });
    }

    setDialPath(dialConfig, path, clipDial);

    clips.push({
      key: path,
      label: formatLabel(childKey),
      color: TIMELINE_CLIP_COLORS[index % TIMELINE_CLIP_COLORS.length],
      loop: normalizeLoopMode(clip.loop),
      group,
      stepKeys,
      tracks,
    });
  });

  return { duration, dialConfig, clips };
}

const TRACK_RESERVED = new Set(['at', 'duration', 'loop', 'from', 'to', 'transition', 'delay']);

// A scalar track value as a dial — wraps it in a single-key record so
// tracks and clips share exactly one range-inference policy.
function scalarDial(prop: string, value: number | string, counterpart: number | string | undefined): DialConfig[string] {
  const record = withFromToRanges(
    { [prop]: value } as DialConfig,
    counterpart === undefined ? undefined : ({ [prop]: counterpart } as DialConfig)
  );
  return record[prop];
}

// ── from/to slider ranges ──

// Bare numbers in from/to get property-aware slider ranges (the generic
// DialKit inference is value-based, which turns `y: 0` into a 0–1 slider).
// Ranges expand to include the actual from/to endpoints when they fall outside.
const FROM_TO_RANGE_PRESETS: [RegExp, { min: number; max: number; step: number }][] = [
  [/^(x|y|z|tx|ty|offsetx|offsety|translatex|translatey)$/i, { min: -100, max: 100, step: 1 }],
  [/rotat|angle|skew/i, { min: -180, max: 180, step: 1 }],
  [/^scale/i, { min: 0, max: 2, step: 0.01 }],
  [/opacity|alpha/i, { min: 0, max: 1, step: 0.01 }],
  [/blur|radius|spread/i, { min: 0, max: 100, step: 1 }],
];

function inferFromToRange(key: string, value: number, counterpart: number | undefined): [number, number, number, number] {
  const lo = Math.min(value, counterpart ?? value);
  const hi = Math.max(value, counterpart ?? value);

  const preset = FROM_TO_RANGE_PRESETS.find(([pattern]) => pattern.test(key))?.[1];
  if (preset) {
    return [value, Math.min(preset.min, lo), Math.max(preset.max, hi), preset.step];
  }

  // Generic fallback: unit-ish values get 0–1, everything else a range
  // spanning both endpoints with room to overshoot.
  if (lo >= 0 && hi <= 1) {
    return [value, 0, 1, 0.01];
  }
  const extent = Math.max(Math.abs(lo), Math.abs(hi), 1);
  const min = lo < 0 ? -extent * 2 : 0;
  const max = Math.max(extent * 2, hi);
  return [value, min, max, inferStep(min, max)];
}

// Rewrites bare-number leaves in a from/to config as explicit range tuples,
// using the matching key in the counterpart config to size the range.
function withFromToRanges(config: DialConfig, counterpart: DialConfig | undefined): DialConfig {
  const result: DialConfig = {};
  for (const [key, value] of Object.entries(config)) {
    const other = counterpart?.[key];
    if (typeof value === 'number') {
      result[key] = inferFromToRange(key, value, typeof other === 'number' ? other : undefined);
    } else if (isPlainObject(value) && !('type' in value)) {
      result[key] = withFromToRanges(
        value as DialConfig,
        isPlainObject(other) && !('type' in other) ? (other as DialConfig) : undefined
      );
    } else {
      result[key] = value as DialConfig[string];
    }
  }
  return result;
}

// ── Static clip data (edit-time) ──

// A curve ready to sample: cached spring params or bezier points, plus the
// duration easings normalize against.
type CurveStatic = {
  duration: number;
  spring?: SpringParams;
  settle?: number;
  ease?: [number, number, number, number];
};

function curveStatic(transition: TransitionConfig | undefined, duration: number): CurveStatic {
  if (!transition) return { duration };
  if (transition.type === 'easing') return { duration, ease: transition.ease };
  const spring = springParams(transition);
  return { duration, spring, settle: springSettleDuration(spring) };
}

function sampleCurve(curve: CurveStatic, elapsed: number): number {
  if (elapsed <= 0) return 0;
  if (curve.spring) {
    // Snap to done once settled so late samples are exactly 1
    if (curve.settle !== undefined && elapsed >= curve.settle) return 1;
    return springProgress(elapsed, curve.spring);
  }
  if (curve.ease) {
    return cubicBezierProgress(clamp(curve.duration > 0 ? elapsed / curve.duration : 1, 0, 1), curve.ease);
  }
  return curve.duration > 0 ? Math.min(1, elapsed / curve.duration) : 1;
}

export type TimelineStepStatic = {
  key: string | null; // null for the implicit single step of a from/to clip
  offset: number; // seconds from clip/track start
  duration: number; // effective — physics-resolved
  isPhysics: boolean;
  /** Full property state at step start — the hold rule made concrete. */
  start: Record<string, unknown>;
  /** Targets this step animates; untouched properties hold `start`. */
  to: Record<string, unknown>;
  curve: CurveStatic;
};

/**
 * One track: a step chain with its own cycle length and phase offset from
 * the clip's `at`. This is the unified runtime model — a shared-timing clip
 * is exactly one track (prop unset, delay 0) whose steps carry the full
 * property record; a props clip is one single-property track per entry.
 */
export type TimelineTrackStatic = {
  /** Set for a props clip's single-property tracks; unset for the shared track. */
  prop?: string;
  delay: number;
  duration: number;
  steps: TimelineStepStatic[];
};

export type TimelineClipStatic = {
  key: string;
  childKey: string;
  group?: string;
  at: number;
  /** Effective total duration — the bar length (one cycle for looping clips;
   * the widest track extent for props clips). */
  duration: number;
  loop: TimelineClipLoop;
  /** Where the clip stops affecting values: at + duration, or the timeline end when looping. */
  end: number;
  isPhysics: boolean;
  /** Motion-ready transition, its duration injected from the bar — single-curve clips only. */
  transition?: TransitionConfig;
  css?: TimelineClipCss;
  from?: Record<string, unknown>;
  /** Final merged state (the last leg's landing values for sequences). */
  to?: Record<string, unknown>;
  /** Every animating clip is tracks; empty for markers. */
  tracks: TimelineTrackStatic[];
  explicitSteps: boolean;
  /** Union of every property the clip touches. */
  props?: string[];
};

function resolvedAtPath(resolved: Record<string, unknown>, path: string): Record<string, unknown> {
  let node: unknown = resolved;
  for (const segment of path.split('.')) {
    node = isPlainObject(node) ? node[segment] : undefined;
  }
  return isPlainObject(node) ? node : {};
}

/** What a parsed timeline compiled to, for the values it was last compiled with. */
type Compilation = {
  parsed: ParsedTimeline;
  revision: ValueRevision;
  built: TimelineClipStatic[];
  timeline: TimelineStaticState;
};

// One compilation per parsed config, kept under its clip list: the list is what
// a timeline's meta carries, so the dock, which holds only the meta, reaches the
// clips the hook compiled. Both ask with the same value snapshot, and whoever
// asks second gets what the first built. A WeakMap of this module: a second
// copy of the code on the page finds nothing here and compiles for itself.
const compilations = new WeakMap<readonly TimelineClipMeta[], Compilation>();

// A parsed clip list is stable across edits. The compiler and dock use the
// same index for path lookups and to find a row in the compiled array.
const indexes = new WeakMap<readonly TimelineClipMeta[], Map<string, number>>();

function clipIndex(clips: readonly TimelineClipMeta[]): Map<string, number> {
  let index = indexes.get(clips);
  if (!index) {
    index = new Map(clips.map((clip, i) => [clip.key, i]));
    indexes.set(clips, index);
  }
  return index;
}

/** Find clip prefixes at path boundaries, including clips inside a group.
 * A full diff (reset, version switch) also visits each changed path once. */
export function changedClipKeys(
  clips: readonly TimelineClipMeta[],
  previous: ValueRevision,
  next: ValueRevision
): Set<string> {
  const changed = new Set<string>();
  const index = clipIndex(clips);
  function mark(path: string) {
    for (let dot = path.indexOf('.'); dot >= 0; dot = path.indexOf('.', dot + 1)) {
      const key = path.slice(0, dot);
      if (index.has(key)) changed.add(key);
    }
  }
  const paths = editedPaths(previous, next);
  if (paths) {
    for (const path of paths) mark(path);
  } else if (overwritten(previous)) {
    // A missed edit changed the live record. There is no old flat copy to diff.
    return new Set(index.keys());
  } else if (previous.values !== next.values) {
    const before = previous.values, after = next.values;
    for (const path in after) if (before[path] !== after[path]) mark(path);
    for (const path in before) if (!(path in after)) mark(path);
  }
  return changed;
}

/** The dial config narrowed to the folder at `path`, so one clip resolves without the rest. */
function dialConfigAt(dialConfig: DialConfig, path: string): DialConfig {
  const narrowed: DialConfig = {};
  const segments = path.split('.');
  let source: unknown = dialConfig;
  let target = narrowed;
  segments.forEach((segment, index) => {
    source = isPlainObject(source) ? source[segment] : undefined;
    if (index === segments.length - 1) {
      if (source !== undefined) target[segment] = source as DialConfig[string];
    } else {
      target = (target[segment] = {}) as DialConfig;
    }
  });
  return narrowed;
}

function compile(parsed: ParsedTimeline, values: Record<string, DialValue>): Compilation {
  const kept = compilations.get(parsed.clips);
  const previous = kept?.parsed === parsed ? kept : undefined;
  const revision = revisionOf(values);
  if (previous?.revision === revision) return previous;

  // Only the clips whose values changed are built again. The rest keep their
  // objects, which is how the frame pass and the dock know they are untouched.
  const changed = previous && changedClipKeys(parsed.clips, previous.revision, revision);
  if (previous && changed!.size === 0) {
    previous.revision = revision;
    return previous;
  }
  // The first compilation, or an edit to most clips at once (a version loaded,
  // a reset), resolves the whole config in one walk.
  const everything = previous && changed!.size * 2 <= parsed.clips.length
    ? undefined
    : (resolveDialValues(parsed.dialConfig, values) as Record<string, unknown>);
  const built = parsed.clips.map((clip, index) => {
    if (previous && !changed!.has(clip.key)) return previous.built[index];
    const resolved = everything
      ?? (resolveDialValues(dialConfigAt(parsed.dialConfig, clip.key), values) as Record<string, unknown>);
    return buildClipStatic(resolvedAtPath(resolved, clip.key), clip, parsed.duration);
  });

  // Live values can put content past the authored window (most often a physics
  // spring, whose length follows its stiffness and damping): the timeline grows
  // to hold it. The parsed duration stays the minimum, so shortening a clip
  // never removes the original editing room.
  const maxEnd = built.reduce((end, clip) => Math.max(end, clip.at + clip.duration), parsed.duration);
  const duration = maxEnd > parsed.duration
    ? Math.ceil(maxEnd * 100 - 1e-4) / 100
    : parsed.duration;

  const clips = built.map((clip, index) => {
    if (duration === parsed.duration || clip.loop !== 'repeat') return clip;
    const before = previous?.timeline.clips[index];
    return previous?.built[index] === clip && before?.end === duration
      ? before
      : { ...clip, end: duration };
  });

  const compilation: Compilation = {
    parsed,
    revision,
    built,
    timeline: { duration, clips },
  };
  compilations.set(parsed.clips, compilation);
  return compilation;
}

export function computeStaticClips(
  parsed: ParsedTimeline,
  flatValues: Record<string, DialValue>
): TimelineClipStatic[] {
  return compile(parsed, flatValues).built;
}

export type TimelineStaticState = {
  duration: number;
  clips: TimelineClipStatic[];
};

/**
 * The compiled timeline: every clip resolved from its stored values, and the
 * one duration everything else reads, which is the authored window grown to
 * hold whatever the values put past it. The same object comes back until a
 * clip's values change, and a clip keeps its object until its own values do.
 */
export function computeStaticTimeline(
  parsed: ParsedTimeline,
  flatValues: Record<string, DialValue>
): TimelineStaticState {
  return compile(parsed, flatValues).timeline;
}

/**
 * A registered timeline's clip as its hook compiled it, found from the clip
 * list its meta carries. Undefined when this copy of the code never compiled
 * that list (a meta registered by hand, or by another copy of DialKit).
 */
export function compiledClipFor(
  clips: readonly TimelineClipMeta[],
  values: Record<string, DialValue>,
  clip: TimelineClipMeta
): TimelineClipStatic | undefined {
  const parsed = compilations.get(clips)?.parsed;
  if (!parsed) return undefined;
  const index = clipIndex(clips).get(clip.key);
  if (index === undefined) return undefined;
  return compile(parsed, values).timeline.clips[clips[index] === clip ? index : clips.indexOf(clip)];
}

/** One clip resolved from flat stored values and its row alone, for a timeline
 * whose config this code never parsed (see `compiledClipFor`). */
export function computeClipStaticFromValues(
  values: Record<string, DialValue>,
  clip: TimelineClipMeta,
  timelineDuration: number
): TimelineClipStatic {
  return buildClipStatic(unflattenClipValues(values, clip.key), clip, timelineDuration);
}

function buildClipStatic(
  clipResolved: Record<string, unknown>,
  clip: TimelineClipMeta,
  timelineDuration: number
): TimelineClipStatic {
  {
    const at = typeof clipResolved.at === 'number' ? clipResolved.at : 0;
    const from = isPlainObject(clipResolved.from) ? clipResolved.from : undefined;
    const single = isTransitionConfig(clipResolved.transition) ? clipResolved.transition : undefined;

    const staticClip: TimelineClipStatic = {
      key: clip.key,
      childKey: clip.group ? clip.key.slice(clip.group.length + 1) : clip.key,
      group: clip.group,
      at,
      duration: 0,
      loop: 'off',
      end: 0,
      isPhysics: false,
      from,
      tracks: [],
      explicitSteps: Boolean(clip.stepKeys?.length),
    };

    if (clip.tracks?.length) {
      // Independent property tracks: each chains its own scalar steps and
      // carries its own cycle length and phase offset.
      const tracks: (TimelineTrackStatic & { prop: string })[] = clip.tracks.map(({ prop, stepKeys }) => {
        const trackResolved = isPlainObject(clipResolved[prop])
          ? (clipResolved[prop] as Record<string, unknown>)
          : {};
        const delay = typeof trackResolved.delay === 'number' ? trackResolved.delay : 0;
        const fromValue = trackResolved.from;
        let steps: TimelineStepStatic[];
        let trackDuration = 0;

        if (stepKeys?.length) {
          let running = fromValue;
          steps = stepKeys.map((stepKey) => {
            const stepResolved = isPlainObject(trackResolved[stepKey])
              ? (trackResolved[stepKey] as Record<string, unknown>)
              : {};
            const storedDuration =
              typeof stepResolved.duration === 'number' ? stepResolved.duration : 0;
            const raw = isTransitionConfig(stepResolved.transition) ? stepResolved.transition : undefined;
            const effective = raw
              ? resolveClipTransition(raw, storedDuration)
              : { transition: undefined, duration: storedDuration, isPhysics: false };
            const toValue = stepResolved.to;
            const step: TimelineStepStatic = {
              key: stepKey,
              offset: trackDuration,
              duration: effective.duration,
              isPhysics: effective.isPhysics,
              start: running === undefined ? {} : { [prop]: running },
              to: toValue === undefined ? {} : { [prop]: toValue },
              curve: curveStatic(effective.transition, effective.duration),
            };
            if (toValue !== undefined) running = toValue;
            trackDuration += effective.duration;
            return step;
          });
        } else {
          const storedDuration =
            typeof trackResolved.duration === 'number' ? trackResolved.duration : 0;
          const raw = isTransitionConfig(trackResolved.transition) ? trackResolved.transition : undefined;
          const effective = raw
            ? resolveClipTransition(raw, storedDuration)
            : { transition: undefined, duration: storedDuration, isPhysics: false };
          const toValue = trackResolved.to;
          trackDuration = effective.duration;
          steps = [
            {
              key: null,
              offset: 0,
              duration: effective.duration,
              isPhysics: effective.isPhysics,
              start: fromValue === undefined ? {} : { [prop]: fromValue },
              to: toValue === undefined ? {} : { [prop]: toValue },
              curve: curveStatic(effective.transition, effective.duration),
            },
          ];
        }

        return { prop, delay, duration: trackDuration, steps };
      });

      staticClip.tracks = tracks;
      staticClip.props = tracks.map((track) => track.prop);
      staticClip.duration = tracks.reduce((max, track) => Math.max(max, track.delay + track.duration), 0);
      staticClip.from = Object.fromEntries(
        tracks.map((track) => [track.prop, track.steps[0].start[track.prop]])
      );
      staticClip.to = Object.fromEntries(
        tracks.map((track) => {
          const last = track.steps[track.steps.length - 1];
          return [track.prop, last.to[track.prop] ?? last.start[track.prop]];
        })
      );

      staticClip.loop = staticClip.duration > 0 ? clip.loop : 'off';
      staticClip.end = staticClip.loop === 'off' ? staticClip.at + staticClip.duration : timelineDuration;
      return staticClip;
    }

    if (clip.stepKeys?.length) {
      // Sequence: chain the legs, threading the running state through so
      // untouched properties hold their prior value.
      let running: Record<string, unknown> = { ...(from ?? {}) };
      let offset = 0;
      const steps: TimelineStepStatic[] = clip.stepKeys.map((stepKey) => {
        const stepResolved = isPlainObject(clipResolved[stepKey])
          ? (clipResolved[stepKey] as Record<string, unknown>)
          : {};
        const storedDuration =
          typeof stepResolved.duration === 'number' ? stepResolved.duration : 0;
        const raw = isTransitionConfig(stepResolved.transition) ? stepResolved.transition : undefined;
        const effective = raw
          ? resolveClipTransition(raw, storedDuration)
          : { transition: undefined, duration: storedDuration, isPhysics: false };
        const to = isPlainObject(stepResolved.to) ? stepResolved.to : {};
        const step: TimelineStepStatic = {
          key: stepKey,
          offset,
          duration: effective.duration,
          isPhysics: effective.isPhysics,
          start: running,
          to,
          curve: curveStatic(effective.transition, effective.duration),
        };
        running = { ...running, ...to };
        offset += effective.duration;
        return step;
      });

      staticClip.tracks = [{ delay: 0, duration: offset, steps }];
      staticClip.duration = offset;
      staticClip.to = running;
    } else {
      const storedDuration = typeof clipResolved.duration === 'number' ? clipResolved.duration : 0;
      const to = isPlainObject(clipResolved.to) ? clipResolved.to : undefined;

      if (single) {
        const effective = resolveClipTransition(single, storedDuration);
        staticClip.duration = effective.duration;
        staticClip.isPhysics = effective.isPhysics;
        staticClip.transition = effective.transition;
        staticClip.css = transitionToCss(effective.transition);
        staticClip.to = to;
        if (from && to) {
          staticClip.tracks = [
            {
              delay: 0,
              duration: effective.duration,
              steps: [
                {
                  key: null,
                  offset: 0,
                  duration: effective.duration,
                  isPhysics: effective.isPhysics,
                  start: from,
                  to,
                  curve: curveStatic(effective.transition, effective.duration),
                },
              ],
            },
          ];
        }
      } else {
        // Curveless clip (markers, or defensive fallback): the bar is the
        // stored duration; from/to animate with the default spring.
        staticClip.duration = storedDuration;
        staticClip.to = to;
        if (from && to) {
          const base = resolveClipTransition(DEFAULT_CLIP_TRANSITION, storedDuration);
          staticClip.duration = base.duration;
          staticClip.tracks = [
            {
              delay: 0,
              duration: base.duration,
              steps: [
                {
                  key: null,
                  offset: 0,
                  duration: base.duration,
                  isPhysics: false,
                  start: from,
                  to,
                  curve: curveStatic(base.transition, base.duration),
                },
              ],
            },
          ];
        }
      }
    }

    if (staticClip.tracks.length) {
      const props = new Set<string>(Object.keys(from ?? {}));
      for (const track of staticClip.tracks) {
        for (const step of track.steps) {
          for (const prop of Object.keys(step.to)) props.add(prop);
        }
      }
      staticClip.props = Array.from(props);
    }

    staticClip.loop = staticClip.duration > 0 ? clip.loop : 'off';
    staticClip.end = staticClip.loop === 'off' ? staticClip.at + staticClip.duration : timelineDuration;

    return staticClip;
  }
}

// ── Per-frame clip state ──

/** Steps are ordered, with a boundary belonging to the following step.
 * Past the last one, keep sampling its spring tail. */
function stepIndexAt(steps: TimelineStepStatic[], pos: number): number {
  let low = 0;
  let high = steps.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const step = steps[mid];
    if (pos < step.offset + step.duration) high = mid;
    else low = mid + 1;
  }
  return low;
}

/**
 * `time` is the playhead (what the dock shows); `cycleTime` is continuous
 * time across timeline wraps (wraps × duration + time). Looping clips fold
 * against `cycleTime`, so a looping timeline never snaps their phase — the
 * window is a viewport onto animations that repeat forever. Scrubbing seeks
 * with cycleTime === time, which is the deterministic first-pass state.
 */
export function computeClipState(
  clip: TimelineClipStatic,
  time: number,
  cycleTime = time
): Record<string, unknown> {
  const total = clip.duration;
  const looping = clip.loop === 'repeat' && total > 0;
  // Once the timeline has wrapped, a looping clip is already running even
  // before its `at` — it has been repeating since the previous pass.
  const started = time >= clip.at || (looping && cycleTime > time);
  const done = time >= clip.end;
  const elapsed = time - clip.at;
  const phaseElapsed = looping ? cycleTime - clip.at : elapsed;

  const position = started ? Math.max(0, phaseElapsed) : 0;
  const basePos = looping ? position % total : position;
  const progress = total > 0 ? clamp(basePos / total, 0, 1) : started ? 1 : 0;

  let current: Record<string, unknown> | undefined;
  let stepIndex = 0;

  if (clip.tracks.length && clip.props?.length) {
    // One loop for every clip kind: each track folds against its own cycle,
    // offset by its delay. The delay applies once, then cycles fold — with
    // equal periods that is a permanent phase shift (Motion's semantics). A
    // shared-timing clip is a single track whose steps carry every property.
    current = {};
    for (const track of clip.tracks) {
      // All properties on a shared track use the same step and eased progress.
      // Resolve those once, including for a sequence with held properties.
      const phase = phaseElapsed - track.delay;
      const waiting = !started || phase <= 0;
      const pos = waiting ? 0 : looping && track.duration > 0 ? phase % track.duration : phase;
      const index = stepIndexAt(track.steps, pos);
      if (track.prop === undefined) stepIndex = index;
      const step = track.steps[index];
      const eased = waiting ? 0 : sampleCurve(step.curve, pos - step.offset);
      const count = track.prop === undefined ? clip.props.length : 1;
      for (let i = 0; i < count; i++) {
        const prop = track.prop ?? clip.props[i];
        const start = step.start[prop];
        const value = !waiting && prop in step.to
          ? interpolateResolved(start, step.to[prop], eased)
          : start;
        if (value !== undefined) current[prop] = value;
      }
    }
  }

  return {
    at: clip.at,
    duration: clip.duration,
    loop: clip.loop,
    started,
    active: started && !done,
    done,
    progress,
    step: clip.explicitSteps ? stepIndex : undefined,
    from: clip.from,
    to: clip.to,
    animate: started ? clip.to : clip.from,
    transition: clip.transition,
    css: clip.css,
    current,
  };
}

// ── Value interpolation ──

// Mixes two resolved from/to value trees at eased progress p.
// Numbers lerp (and can overshoot), hex colors mix in clamped RGB,
// anything else switches at the midpoint.
export function interpolateResolved(from: unknown, to: unknown, p: number): unknown {
  if (typeof from === 'number' && typeof to === 'number') {
    return from + (to - from) * p;
  }
  if (typeof from === 'string' && typeof to === 'string') {
    const mixed = mixHexColors(from, to, p);
    if (mixed) return mixed;
  }
  if (isPlainObject(from) && isPlainObject(to)) {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(from)) {
      result[key] = key in to ? interpolateResolved(from[key], to[key], p) : from[key];
    }
    for (const key of Object.keys(to)) {
      if (!(key in from)) result[key] = to[key];
    }
    return result;
  }
  return p < 0.5 ? from : to;
}

function parseHex(hex: string): [number, number, number, number] | null {
  if (!isHexColor(hex)) return null;
  let h = hex.slice(1);
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
    h.length === 8 ? parseInt(h.slice(6, 8), 16) : 255,
  ];
}

function mixHexColors(a: string, b: string, p: number): string | null {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return null;
  const t = clamp(p, 0, 1);
  const mixed = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  const rgb = `#${hex(mixed[0])}${hex(mixed[1])}${hex(mixed[2])}`;
  return mixed[3] === 255 ? rgb : `${rgb}${hex(mixed[3])}`;
}

// ── CSS output ──

// Approximates the clip's transition as CSS transition properties so
// non-Motion consumers can use native CSS. Easing configs map exactly;
// springs are approximated with an overshoot bezier scaled by bounce.
export function transitionToCss(transition: TransitionConfig | undefined): TimelineClipCss | undefined {
  if (!transition) return undefined;

  if (transition.type === 'easing') {
    return {
      transitionDuration: `${round2(transition.duration)}s`,
      transitionTimingFunction: `cubic-bezier(${transition.ease.map((v) => round2(v)).join(', ')})`,
    };
  }

  const params = springParams(transition);
  const dampingRatio = params.damping / (2 * Math.sqrt(params.stiffness * params.mass));
  const duration = transition.visualDuration ?? springSettleDuration(params);
  const bounce = transition.bounce ?? Math.max(0, round2(1 - dampingRatio));

  return {
    transitionDuration: `${round2(duration)}s`,
    transitionTimingFunction:
      bounce > 0.05
      ? `cubic-bezier(0.34, ${round2(1.2 + bounce)}, 0.64, 1)`
      : 'cubic-bezier(0.25, 0.6, 0.35, 1)',
  };
}

// ── Dock helpers ──

/** Popover display values: swap stored shape-only transitions for their
 * effective configs (duration injected from the bar/segment) so the curve
 * editor shows the transition as it actually runs. */
export function timelinePopoverDisplayValues(
  values: Record<string, DialValue>,
  clipKey: string,
  stepKeys?: string[],
  stepKey?: string
): Record<string, DialValue> {
  const display = { ...values };
  const swap = (path: string, duration: number) => {
    const raw = display[path];
    if (isTransitionConfig(raw)) display[path] = resolveClipTransition(raw, duration).transition;
  };

  if (stepKey) {
    swap(`${clipKey}.${stepKey}.transition`, numberValue(values[`${clipKey}.${stepKey}.duration`]));
    return display;
  }

  const cycle = stepKeys?.length
    ? stepKeys.reduce((sum, sk) => sum + numberValue(values[`${clipKey}.${sk}.duration`]), 0)
    : numberValue(values[`${clipKey}.duration`]);

  swap(`${clipKey}.transition`, cycle);
  return display;
}

function numberValue(value: unknown): number {
  return typeof value === 'number' ? value : 0;
}

// ── Property lanes ──

/** Rebuilds the nested resolved shape for one clip from flat stored values —
 * the dock's inverse of the panel's path flattening. */
function unflattenClipValues(
  values: Record<string, DialValue>,
  clipKey: string
): Record<string, unknown> {
  const prefix = `${clipKey}.`;
  const result: Record<string, unknown> = {};
  const entries = Object.entries(values)
    .filter(([path]) => path.startsWith(prefix))
    .map(([path, value]) => ({ segments: path.slice(prefix.length).split('.'), value }))
    .sort((a, b) => a.segments.length - b.segments.length);

  for (const { segments, value } of entries) {
    let node = result;
    for (let i = 0; i < segments.length - 1; i++) {
      const existing = node[segments[i]];
      node = (isPlainObject(existing) ? existing : (node[segments[i]] = {})) as Record<string, unknown>;
    }
    node[segments[segments.length - 1]] = cloneDialValue(value);
  }
  return result;
}

/** Dragging a track bar edits the property's phase offset. */
export function clampTrackDelay(
  delay: number,
  at: number,
  trackDuration: number,
  timelineDuration: number
): number {
  return clamp(round2(delay), 0, Math.max(0, round2(timelineDuration - at - trackDuration)));
}

/** Pixels of wheel travel that zoom the timeline by a factor of e. */
export const TIMELINE_WHEEL_ZOOM_DISTANCE = 240;
const WHEEL_LINE_HEIGHT_PX = 16;

export type TimelineView = { zoom: number; viewStart: number };

/** Cmd+scroll on macOS; Ctrl+scroll elsewhere and for trackpad pinches. */
export function isTimelineWheelZoom(event: Pick<WheelEvent, 'metaKey' | 'ctrlKey'>): boolean {
  return event.metaKey || event.ctrlKey;
}

/**
 * Zooms around the time under the pointer. Scrolling down zooms in. Returns
 * null when the wheel event carries no usable delta or the view can't change.
 */
export function zoomTimelineFromWheel(
  event: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'clientX'>,
  lane: { left: number; width: number },
  view: TimelineView & { duration: number; maxZoom: number }
): TimelineView | null {
  const { duration, maxZoom, zoom, viewStart } = view;
  if (duration <= 0 || lane.width <= 0) return null;
  const rawDelta = event.deltaY !== 0 ? event.deltaY : event.deltaX;
  const delta = event.deltaMode === 1 ? rawDelta * WHEEL_LINE_HEIGHT_PX : rawDelta;
  if (delta === 0) return null;

  const visibleDuration = duration / zoom;
  const ratio = clamp((event.clientX - lane.left) / lane.width, 0, 1);
  const anchorTime = viewStart + ratio * visibleDuration;
  const nextZoom = clamp(zoom * Math.exp(delta / TIMELINE_WHEEL_ZOOM_DISTANCE), 1, Math.max(1, maxZoom));
  const nextVisibleDuration = duration / nextZoom;
  const nextViewStart = clamp(anchorTime - ratio * nextVisibleDuration, 0, Math.max(0, duration - nextVisibleDuration));
  if (nextZoom === zoom && nextViewStart === viewStart) return null;
  return { zoom: nextZoom, viewStart: nextViewStart };
}

// Clip-edit clamp policy — one place, shared by every gesture/consumer.
export function clampClipMove(at: number, duration: number, timelineDuration: number): number {
  return clamp(round2(at), 0, Math.max(0, timelineDuration - duration));
}

export function clampClipResizeEnd(duration: number, at: number, timelineDuration: number): number {
  return clamp(round2(duration), TIMELINE_MIN_CLIP_DURATION, Math.max(TIMELINE_MIN_CLIP_DURATION, timelineDuration - at));
}

export function clampClipResizeStart(
  newAt: number,
  at: number,
  duration: number
): { at: number; duration: number } {
  const clampedAt = clamp(round2(newAt), 0, Math.max(0, at + duration - TIMELINE_MIN_CLIP_DURATION));
  return { at: clampedAt, duration: Math.max(TIMELINE_MIN_CLIP_DURATION, round2(at + duration - clampedAt)) };
}

/** Resizing one leg of a sequence: the other legs keep their length, the
 * whole bar must still fit the timeline. */
export function clampStepResize(
  duration: number,
  at: number,
  otherStepsTotal: number,
  timelineDuration: number
): number {
  const max = Math.max(TIMELINE_MIN_CLIP_DURATION, timelineDuration - at - otherStepsTotal);
  return clamp(round2(duration), TIMELINE_MIN_CLIP_DURATION, max);
}

/** Copy-for-agent export: strip editor-only state, normalize shape-only
 * transitions, resolve physics durations, and drop zero-value defaults. */
export function normalizeTimelineValuesForCopy(
  values: Record<string, DialValue>,
  clips: TimelineClipMeta[]
): Record<string, DialValue> {
  const normalized: Record<string, DialValue> = { ...values };

  const normalizeTransitionAt = (transitionPath: string, durationPath: string) => {
    const raw = normalized[transitionPath];
    if (!isTransitionConfig(raw)) return;
    if (isPhysicsSpring(raw)) {
      // A mode switch can leave the previous time-based bar duration stored.
      // Export the spring's actual derived length so the copied config exactly
      // matches the timeline the author just tuned.
      normalized[durationPath] = transitionDefaultDuration(raw);
    }
    normalized[transitionPath] = normalizeStoredTransition(
      raw,
      numberValue(normalized[durationPath])
    );
  };

  for (const clip of clips) {
    for (const stepKey of clip.stepKeys ?? []) {
      normalizeTransitionAt(
        `${clip.key}.${stepKey}.transition`,
        `${clip.key}.${stepKey}.duration`
      );
    }

    normalizeTransitionAt(`${clip.key}.transition`, `${clip.key}.duration`);

    // Property tracks: normalize each track's transitions against its own
    // durations, drop zero delays (the config default).
    for (const track of clip.tracks ?? []) {
      const trackKey = `${clip.key}.${track.prop}`;
      for (const stepKey of track.stepKeys ?? []) {
        normalizeTransitionAt(
          `${trackKey}.${stepKey}.transition`,
          `${trackKey}.${stepKey}.duration`
        );
      }
      normalizeTransitionAt(`${trackKey}.transition`, `${trackKey}.duration`);
      if (normalized[`${trackKey}.delay`] === 0) {
        delete normalized[`${trackKey}.delay`];
      }
    }

    delete normalized[`${clip.key}.loop`];
  }
  return normalized;
}

// ── Formatting ──

export function formatClock(time: number, tenths = false): string {
  const safe = Math.max(0, time);
  let minutes = Math.floor(safe / 60);
  let seconds = safe - minutes * 60;
  if (tenths && seconds.toFixed(1) === '60.0') {
    minutes += 1;
    seconds = 0;
  }
  const secondsText = tenths
    ? seconds.toFixed(1).padStart(4, '0')
    : String(Math.floor(seconds)).padStart(2, '0');
  return `${String(minutes).padStart(2, '0')}:${secondsText}`;
}

export function formatRulerSeconds(time: number, step: number): string {
  if (step >= 1 && Number.isInteger(time)) return formatClock(time);
  const decimals = Math.min(3, Math.max(1, Math.ceil(-Math.log10(step))));
  return `${time.toFixed(decimals)}s`;
}

export function formatSeconds(value: number): string {
  return `${round2(value)}s`;
}

export function formatStepLabel(stepKey: string): string {
  const match = /^step(\d+)$/.exec(stepKey);
  return match ? `Step ${match[1]}` : formatLabel(stepKey);
}
