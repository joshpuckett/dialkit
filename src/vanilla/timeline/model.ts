// The timeline dock's model: every number the dock shows, worked out without
// touching the DOM. The view (zoom, pan, lane width), ruler ticks, playhead
// placement, the row list, bar texts, ghost cycles, Alt-drag zoom and popover
// placement all live here, so the dock itself only patches elements.

import { formatLabel } from '../../store/DialStore';
import type { TimelineClipMeta, TimelineClipTrackMeta } from '../../store/TimelineStore';
import { formatSeconds, type TimelineClipLoop, type TimelineClipStatic, type TimelineStepStatic, type TimelineView } from '../../timeline-core';
import { isTimeInView } from '../../timeline/adapter';
import { clamp } from '../../transition-math';
import type { AnchorRect } from '../../dropdown-position';

export const DRAG_THRESHOLD_PX = 3;
export const MAJOR_TICK_TARGET_PX = 140;
export const MILLISECOND_STEP = 0.001;
export const SECOND_TICK_STEPS = [
  0.001, 0.002, 0.005,
  0.01, 0.02, 0.05,
  0.1, 0.2, 0.5,
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600,
];
export const MIN_TIMELINE_MAX_ZOOM = 8;
export const PLAYHEAD_FLAG_WIDTH = 52;
export const PLAYHEAD_FLAG_EDGE_OVERHANG = 1;
export const POPOVER_WIDTH = 280;
export const ZOOM_DRAG_DISTANCE = 180;
export const DEFAULT_DOCK_MAX_HEIGHT = 400;
/** A bar never gets narrower than this, so a zero-length clip can still be grabbed. */
export const MIN_BAR_WIDTH = 14;
/** A bar shows its duration once it is wider than this; a sequence leg, once wider than the second. */
export const BAR_LABEL_MIN_WIDTH = 56;
export const SEGMENT_LABEL_MIN_WIDTH = 52;
const MAX_GHOST_CYCLES = 256;

// ── View ──

/** The visible window onto a timeline, with everything derived from it. */
export type DockView = TimelineView & {
  duration: number;
  laneWidth: number;
  viewEnd: number;
  visibleDuration: number;
  pxPerSecond: number;
  maxZoom: number;
};

export function clampViewStart(start: number, duration: number, visibleDuration: number): number {
  return clamp(start, 0, Math.max(0, duration - visibleDuration));
}

/** Far enough in that a major tick is ten milliseconds, and never less than 8x. */
export function maxTimelineZoom(duration: number, laneWidth: number): number {
  const millisecondReadableZoom = laneWidth > 0 && duration > 0
    ? (MAJOR_TICK_TARGET_PX * duration) / (MILLISECOND_STEP * 10 * laneWidth)
    : MIN_TIMELINE_MAX_ZOOM;
  return Math.max(MIN_TIMELINE_MAX_ZOOM, millisecondReadableZoom);
}

/** Clamps a requested zoom and pan to the timeline and derives the rest of the view. */
export function resolveDockView(zoom: number, viewStart: number, duration: number, laneWidth: number): DockView {
  const maxZoom = maxTimelineZoom(duration, laneWidth);
  const safeZoom = clamp(zoom, 1, maxZoom);
  const visibleDuration = duration > 0 ? duration / safeZoom : duration;
  const safeViewStart = clampViewStart(viewStart, duration, visibleDuration);
  return {
    zoom: safeZoom,
    viewStart: safeViewStart,
    duration,
    laneWidth,
    viewEnd: safeViewStart + visibleDuration,
    visibleDuration,
    pxPerSecond: visibleDuration > 0 && laneWidth > 0 ? laneWidth / visibleDuration : 0,
    maxZoom,
  };
}

export function sameDockView(a: DockView, b: DockView): boolean {
  return a.zoom === b.zoom && a.viewStart === b.viewStart && a.duration === b.duration && a.laneWidth === b.laneWidth;
}

/** The pan that centres a time. Null at 1x: the whole timeline is already in view. */
export function centeredViewStart(time: number, view: Pick<DockView, 'zoom' | 'duration'>): number | null {
  if (view.zoom <= 1 || view.duration <= 0) return null;
  const windowDuration = view.duration / view.zoom;
  return clampViewStart(time - windowDuration / 2, view.duration, windowDuration);
}

/** The time under a pointer on a span of `duration` seconds starting at `start`. */
export function timeAtPointer(clientX: number, rect: { left: number; width: number }, start: number, duration: number): number {
  return clamp(start + ((clientX - rect.left) / rect.width) * duration, start, start + duration);
}

export type DragZoomAnchor = { zoom: number; viewStart: number; ratio: number; time: number };

/** Where an Alt-drag starts: the time under the pointer stays under it while the zoom changes. */
export function dragZoomAnchor(clientX: number, rect: { left: number; width: number }, view: DockView): DragZoomAnchor {
  const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
  return { zoom: view.zoom, viewStart: view.viewStart, ratio, time: view.viewStart + ratio * view.visibleDuration };
}

/** Alt-drag zoom: 180px of travel zooms by a factor of e, right to zoom in. */
export function zoomTimelineFromDrag(dx: number, anchor: DragZoomAnchor, duration: number, maxZoom: number): TimelineView {
  const zoom = clamp(anchor.zoom * Math.exp(dx / ZOOM_DRAG_DISTANCE), 1, maxZoom);
  const visibleDuration = duration / zoom;
  return { zoom, viewStart: clampViewStart(anchor.time - anchor.ratio * visibleDuration, duration, visibleDuration) };
}

// ── Ruler ──

export type TimelineTicks = { majorStep: number; major: number[]; medium: number[]; fine: number[] };

/** Ruler ticks for a view: majors about 140px apart, each split in ten. */
export function computeTimelineTicks(view: Pick<DockView, 'zoom' | 'viewStart' | 'viewEnd' | 'duration' | 'pxPerSecond'>): TimelineTicks {
  const { zoom, viewStart, viewEnd, duration, pxPerSecond } = view;
  const rawStep = pxPerSecond > 0 ? MAJOR_TICK_TARGET_PX / pxPerSecond : 1;
  const adaptiveMajorStep = SECOND_TICK_STEPS.find((step) => step >= rawStep) ?? SECOND_TICK_STEPS[SECOND_TICK_STEPS.length - 1];
  // Unzoomed, a timeline of a second or more counts in whole seconds.
  const majorStep = zoom < 1.5 && duration >= 1 ? Math.max(1, adaptiveMajorStep) : adaptiveMajorStep;
  const fineTickStep = majorStep / 10;
  const major: number[] = [];
  const medium: number[] = [];
  const fine: number[] = [];
  // The epsilons keep a tick that sits exactly on either edge of the view.
  const firstMajorTick = Math.ceil((viewStart - 1e-6) / majorStep) * majorStep;
  for (let t = firstMajorTick; t <= viewEnd + 1e-6; t += majorStep) {
    major.push(Number(t.toFixed(4)));
  }
  const firstFineIndex = Math.ceil((viewStart - 1e-6) / fineTickStep);
  const lastFineIndex = Math.floor((viewEnd + 1e-6) / fineTickStep);
  for (let index = firstFineIndex; index <= lastFineIndex; index++) {
    if (index % 10 === 0) continue;
    const tick = Number((index * fineTickStep).toFixed(6));
    if (index % 5 === 0) medium.push(tick);
    else fine.push(tick);
  }
  return { majorStep, major, medium, fine };
}

// ── Playhead ──

export type PlayheadEdge = 'start' | 'center' | 'end';

/** Whether the playhead has a place on screen: in view, on a lane that has a width. */
export function isPlayheadInView(time: number, view: DockView): boolean {
  return view.pxPerSecond > 0 && view.laneWidth > 0 && isTimeInView(time, view.viewStart, view.viewEnd, view.pxPerSecond);
}

export function playheadX(time: number, view: DockView): number {
  return clamp((time - view.viewStart) * view.pxPerSecond, 0, view.laneWidth);
}

/** How far the flag slides off the stem to stay inside the lane (a pixel of overhang allowed). */
export function playheadFlagOffset(x: number, laneWidth: number): number {
  const flagCenter = clamp(
    x,
    PLAYHEAD_FLAG_WIDTH / 2 - PLAYHEAD_FLAG_EDGE_OVERHANG,
    laneWidth - PLAYHEAD_FLAG_WIDTH / 2 + PLAYHEAD_FLAG_EDGE_OVERHANG
  );
  return flagCenter - x;
}

export function playheadEdge(flagOffset: number): PlayheadEdge {
  return flagOffset > 0.5 ? 'start' : flagOffset < -0.5 ? 'end' : 'center';
}

// ── Rows ──

/** What a bar shows that zoom and pan don't change. */
export type BarModel = {
  clip: TimelineClipMeta;
  at: number;
  duration: number;
  loop: TimelineClipLoop;
  /** Set for sequences: one segment per leg. */
  steps?: TimelineStepStatic[];
  fixedDuration: boolean;
  /** Read-only composite bar of a props clip: no handles, no editor. */
  composite: boolean;
  /** Track rows: position = baseAt + delay; dragging edits the delay. */
  baseAt: number;
  delayMode: boolean;
};

export type RowModel = {
  key: string;
  kind: 'group' | 'clip' | 'track';
  label: string;
  grouped: boolean;
  /** Layer headers: the group they collapse. */
  group?: string;
  /** Clip and track rows: the config clip they draw from, and its resolved timing. */
  source?: TimelineClipMeta;
  stat?: TimelineClipStatic;
  /** A layer header collapses its clips; a props clip expands into its tracks. */
  disclosure?: { open: boolean; title: string };
  bar?: BarModel;
};

export function clipBarModel(clip: TimelineClipMeta, stat: TimelineClipStatic): BarModel {
  const composite = Boolean(clip.tracks?.length);
  return {
    clip,
    at: stat.at,
    duration: stat.duration,
    loop: stat.loop,
    steps: clip.stepKeys?.length ? stat.tracks[0]?.steps : undefined,
    fixedDuration: composite ? true : stat.isPhysics,
    composite,
    baseAt: 0,
    delayMode: false,
  };
}

/** A property track as a clip of its own. Null when the clip's values hold no such track. */
export function trackBarModel(clip: TimelineClipMeta, trackRef: TimelineClipTrackMeta, stat: TimelineClipStatic): BarModel | null {
  const track = stat.tracks.find((candidate) => candidate.prop === trackRef.prop);
  if (!track) return null;
  return {
    clip: {
      key: `${clip.key}.${trackRef.prop}`,
      label: `${clip.label} · ${formatLabel(trackRef.prop)}`,
      color: clip.color,
      loop: clip.loop,
      group: clip.group,
      stepKeys: trackRef.stepKeys,
    },
    at: stat.at + track.delay,
    duration: track.duration,
    loop: stat.loop,
    steps: trackRef.stepKeys?.length ? track.steps : undefined,
    fixedDuration: !trackRef.stepKeys?.length && track.steps[0]?.isPhysics === true,
    composite: false,
    baseAt: stat.at,
    delayMode: true,
  };
}

/**
 * Rows in config order: grouped clips under a collapsible layer header, props
 * clips expandable into one row per property track.
 */
export function buildRowModels(
  clips: readonly TimelineClipMeta[],
  collapsedGroups: ReadonlySet<string>,
  expandedTracks: ReadonlySet<string>,
  statFor: (clip: TimelineClipMeta) => TimelineClipStatic
): RowModel[] {
  const rows: RowModel[] = [];
  let lastGroup: string | undefined;
  for (const clip of clips) {
    if (clip.group !== lastGroup) {
      lastGroup = clip.group;
      if (clip.group) {
        const collapsed = collapsedGroups.has(clip.group);
        rows.push({
          key: `group:${clip.group}`,
          kind: 'group',
          label: formatLabel(clip.group),
          grouped: false,
          group: clip.group,
          disclosure: { open: !collapsed, title: collapsed ? 'Expand layer' : 'Collapse layer' },
        });
      }
    }
    if (clip.group && collapsedGroups.has(clip.group)) continue;

    const stat = statFor(clip);
    const bar = clipBarModel(clip, stat);
    const tracksOpen = bar.composite && expandedTracks.has(clip.key);
    rows.push({
      key: clip.key,
      kind: 'clip',
      label: clip.label,
      grouped: Boolean(clip.group),
      source: clip,
      stat,
      disclosure: bar.composite ? { open: tracksOpen, title: tracksOpen ? 'Collapse properties' : 'Expand properties' } : undefined,
      bar,
    });
    if (!tracksOpen) continue;
    for (const trackRef of clip.tracks ?? []) {
      const trackBar = trackBarModel(clip, trackRef, stat);
      if (!trackBar) continue;
      rows.push({
        key: trackBar.clip.key,
        kind: 'track',
        label: formatLabel(trackRef.prop),
        grouped: Boolean(clip.group),
        source: clip,
        stat,
        bar: trackBar,
      });
    }
  }
  return rows;
}

// ── Bars ──

export type BarTexts = { durationText: string; title: string; looping: boolean; resizable: boolean };

export function barTexts({ clip, at, duration, loop, fixedDuration, composite, delayMode }: BarModel): BarTexts {
  const looping = loop === 'repeat' && duration > 0;
  const durationText = `${fixedDuration && !composite ? '~' : ''}${formatSeconds(duration)}`;
  const title = composite
    ? `${clip.label} — composite of its property tracks${looping ? ' · repeats through timeline' : ''} · click to expand`
    : `${clip.label} — ${formatSeconds(at)} for ${durationText}${fixedDuration ? ' (duration set by spring physics)' : ''}${looping ? ' · repeats through timeline' : ''}${delayMode ? ' · drag to phase-shift' : ''}`;
  return { durationText, title, looping, resizable: duration > 0 && !fixedDuration && !composite };
}

export type GhostCycle = { start: number; duration: number; index: number };

/**
 * The later cycles of a looping clip, drawn as ghosts up to the end of the
 * timeline. Starts at the first cycle that can reach the view and stops past its
 * right edge: the lane clips anything further.
 */
export function computeGhostCycles(at: number, duration: number, view: Pick<DockView, 'viewStart' | 'viewEnd' | 'duration'>): GhostCycle[] {
  const cycles: GhostCycle[] = [];
  if (duration <= 0) return cycles;
  const firstGhostIndex = Math.max(1, Math.floor((view.viewStart - at) / duration));
  for (let offset = 0; offset < MAX_GHOST_CYCLES; offset++) {
    const index = firstGhostIndex + offset;
    const start = at + duration * index;
    if (start >= view.duration - 1e-6 || start > view.viewEnd) break;
    cycles.push({ start, duration: Math.min(duration, view.duration - start), index });
  }
  return cycles;
}

// ── Popover ──

export type PopoverViewport = { width: number; height: number; offsetLeft: number; offsetTop: number };
export type PopoverPlacement = { left: number; top: number; width: number; maxHeight: number; above: boolean };

/**
 * Centres the editor on its bar, above when it fits there (or fits nowhere and
 * there is more room above), 10px off the bar and 12px inside the viewport.
 * `naturalHeight` is 0 until the popover has been measured.
 */
export function placeClipPopover(anchor: AnchorRect, naturalHeight: number, viewport: PopoverViewport): PopoverPlacement {
  const viewportRight = viewport.offsetLeft + viewport.width;
  const viewportBottom = viewport.offsetTop + viewport.height;
  const width = Math.min(POPOVER_WIDTH, Math.max(220, viewport.width - 24));
  const left = clamp(
    anchor.left + anchor.width / 2 - width / 2,
    viewport.offsetLeft + 12,
    Math.max(viewport.offsetLeft + 12, viewportRight - width - 12)
  );
  const spaceAbove = Math.max(0, anchor.top - viewport.offsetTop - 22);
  const spaceBelow = Math.max(0, viewportBottom - anchor.bottom - 22);
  const above = naturalHeight === 0
    ? spaceAbove >= spaceBelow
    : naturalHeight <= spaceAbove || (naturalHeight > spaceBelow && spaceAbove >= spaceBelow);
  const maxHeight = above ? spaceAbove : spaceBelow;
  const renderedHeight = Math.min(naturalHeight || maxHeight, maxHeight);
  const top = clamp(
    above ? anchor.top - 10 - renderedHeight : anchor.bottom + 10,
    viewport.offsetTop + 12,
    Math.max(viewport.offsetTop + 12, viewportBottom - renderedHeight - 12)
  );
  return { left, top, width, maxHeight, above };
}
