// One timeline in the dock: header, ruler, rows, playhead and clip editor.
//
// Nothing here re-renders wholesale. Each kind of change patches only what it
// can affect:
//   transport tick   the playhead (or the collapsed overview), when its output changed
//   value edit       the rows of the clips whose values changed
//   zoom, pan, width ruler ticks and bar geometry, from cached clip timing
//   meta change      the row list, keyed, so untouched rows keep their elements
// The section's state (zoom, pan, collapsed rows, open editor) lives as long as
// the section, which the dock keeps through a hot update of its timeline.

import { DialStore, type ControlMeta, type DialValue } from '../../store/DialStore';
import { hasChanges } from '../../store/changes';
import { currentRevision } from '../../store/store';
import { TimelineStore, type TimelineClipMeta, type TimelineMeta } from '../../store/TimelineStore';
import {
  changedClipKeys,
  compiledClipFor,
  computeClipStaticFromValues,
  formatRulerSeconds,
  formatStepLabel,
  normalizeTimelineValuesForCopy,
  TIMELINE_MIN_CLIP_DURATION,
  timelinePopoverDisplayValues,
  type TimelineClipStatic,
} from '../../timeline-core';
import { findControl } from '../../shortcut-utils';
import { getPopupContainer } from '../../dom-root';
import { clipAnchorRect, returnFocusToClip } from '../../dropdown-position';
import { startPointerGesture, type StopGesture } from '../../pointer-gesture';
import { seekFromKey, startScrubGesture, wheelTimeline } from '../../timeline/adapter';
import { ICON_CHEVRON, ICON_RESET, ICON_REWIND } from '../../icons';
import { mountSourceActions } from '../../source-actions';
import type { ControlRendererProps } from '../ControlRenderer';
import { mountPresetManager } from '../menus';
import { element, icon } from '../dom';
import type { DialTheme } from '../DialRoot';
import { mountClipBar, type ClipBar, type ClipBarHost } from './clip';
import { createPlayPauseMorph, pressable } from './motion';
import { mountClipPopover, type ClipPopover } from './popover';
import {
  DRAG_THRESHOLD_PX,
  buildRowModels,
  centeredViewStart,
  computeTimelineTicks,
  dragZoomAnchor,
  isPlayheadInView,
  playheadEdge,
  playheadFlagOffset,
  playheadX,
  resolveDockView,
  sameDockView,
  timeAtPointer,
  zoomTimelineFromDrag,
  type DockView,
  type PlayheadEdge,
  type RowModel,
} from './model';

export type TimelineSectionHost = {
  theme(): DialTheme;
  /** The declaring call named in the Copy prompt: createDialTimeline, useDialTimeline. */
  hookName(): string;
  /** One editor at a time across the dock. */
  onEditorOpen(section: TimelineSection): void;
};

export type TimelineSection = {
  element: HTMLElement;
  /** New meta from the store: a rename, a new length, added or removed clips. */
  setMeta(meta: TimelineMeta): void;
  /** The timeline's state moved to a new id (a hot update): follow it there. */
  rebind(id: string): void;
  /** Theme or hook name changed. */
  refreshOptions(): void;
  /** The dock was hidden or shown. A hidden dock closes its editor and stops painting. */
  setHidden(hidden: boolean): void;
  closeEditor(): void;
  destroy(): void;
};

type Editor = { clip: TimelineClipMeta; stepKey?: string; source: string; popover: ClipPopover };
type Row = { root: HTMLElement; kind: RowModel['kind']; model(): RowModel | undefined; bar(): ClipBar | undefined; update(model: RowModel): void; destroy(): void };

function setFlag(node: HTMLElement, name: string, on: boolean) {
  if (on) node.dataset[name] = '';
  else delete node.dataset[name];
}



function controlAt(panelId: string, path: string): ControlMeta | null {
  const panel = DialStore.getPanel(panelId);
  return panel ? findControl(panel.controls, path) : null;
}

// A clip-level editor hides its step folders (each leg has its own editor) and
// its track folders (each track is its own row).
function editorExclusions(clip: TimelineClipMeta): Set<string> {
  return new Set([...(clip.stepKeys ?? []), ...(clip.tracks?.map((track) => track.prop) ?? [])]);
}

// A target's non-timing controls. The bars own clip and segment timing, so
// start and duration stay out of the editor.
function editorControls(panelId: string, path: string, exclude?: Set<string>): ControlMeta[] {
  return controlAt(panelId, path)?.children?.filter((control) => {
    const childKey = control.path.slice(path.length + 1);
    return childKey !== 'at' && childKey !== 'duration' && !exclude?.has(childKey);
  }) ?? [];
}

const NO_CLIPS: Set<string> = new Set();

export function mountTimelineSection(dock: HTMLElement, initial: TimelineMeta, defaultOpen: boolean, host: TimelineSectionHost): TimelineSection {
  let meta = initial;
  let id = meta.id;
  let open = defaultOpen;
  let hidden = false;
  let destroyed = false;
  // The requested view. `view` is the same thing clamped to the timeline, with pixels.
  let zoom = 1;
  let viewStart = 0;
  let laneWidth = 0;
  let view: DockView = resolveDockView(zoom, viewStart, meta.duration, laneWidth);
  /** The view the open body was last drawn with: a collapsed section draws nothing. */
  let drawnView: DockView | null = null;
  const collapsedGroups = new Set<string>();
  const expandedTracks = new Set<string>();
  let revision = currentRevision(id);
  let panel = DialStore.getPanel(id);
  // Resolved clip timing for a timeline this code did not compile (see `statFor`),
  // kept until that clip's values or meta change.
  const stats = new Map<string, { clip: TimelineClipMeta; stat: TimelineClipStatic }>();
  const rows = new Map<string, Row>();
  let editor: Editor | null = null;
  let selectedKey: string | undefined;

  // ── Elements ──

  const section = element('div', 'dialkit-timeline-section');
  const header = element('div', 'dialkit-timeline-header');
  const identity = element('div', 'dialkit-timeline-identity');
  const title = element('span', 'dialkit-timeline-title', meta.name);
  identity.append(title);

  const overview = element('div', 'dialkit-timeline-overview');
  overview.title = 'Drag to scrub the full timeline';
  const overviewViewport = element('div', 'dialkit-timeline-overview-viewport');
  const overviewProgress = element('div', 'dialkit-timeline-overview-progress');
  const overviewPlayhead = element('div', 'dialkit-timeline-overview-playhead');
  overview.append(overviewViewport, overviewProgress, overviewPlayhead);

  const actions = element('div', 'dialkit-timeline-actions');
  let playing = TimelineStore.getTransport(id).playing;
  let time = TimelineStore.getTransport(id).time;
  const play = element('button', 'dialkit-toolbar-add');
  const playIcon = createPlayPauseMorph(play, playing ? 'pause' : 'play');
  play.addEventListener('click', () => (playing ? TimelineStore.pause(id) : TimelineStore.play(id)));
  const rewind = element('button', 'dialkit-toolbar-add');
  rewind.title = 'Rewind to start';
  rewind.setAttribute('aria-label', 'Rewind');
  const rewindIcon = icon(ICON_REWIND);
  rewindIcon.setAttribute('fill', 'currentColor');
  rewindIcon.setAttribute('stroke-width', '2');
  rewind.append(rewindIcon);
  rewind.addEventListener('click', () => {
    setView(zoom, 0);
    TimelineStore.seek(id, 0);
  });
  actions.append(play, rewind);

  let presetSignature = '';
  const presetProps = () => ({ panelId: id, presets: DialStore.getPresets(id), activePresetId: DialStore.getActivePresetId(id) });
  const presets = mountPresetManager(actions, presetProps());
  // Save changes (while dialkit/vite is connected) and Copy prompt.
  const sourceActionsHost = element('span', 'dialkit-actions-host');
  actions.append(sourceActionsHost);
  const sourceActionsProps = () => ({
    panelId: id,
    hookName: host.hookName(),
    normalizeCopy: (stored: Record<string, DialValue>) => normalizeTimelineValuesForCopy(stored, meta.clips),
    layout: 'dock' as const,
  });
  const sourceActions = mountSourceActions(sourceActionsHost, sourceActionsProps());
  const reset = element('button', 'dialkit-timeline-reset');
  reset.title = 'Reset timeline to original values';
  reset.setAttribute('aria-label', 'Reset timeline');
  const resetIcon = icon(ICON_RESET, 'dialkit-reset-icon');
  reset.append(resetIcon);
  let turns = 0;
  reset.addEventListener('click', () => {
    const defaults = DialStore.getDefaults(id);
    if (!defaults) return;
    resetIcon.style.transform = `rotate(${--turns * 360}deg)`;
    // Reset this version in place. resetValues would also switch to the base version.
    DialStore.updateValues(id, defaults);
  });
  const stopPresses = [pressable(play), pressable(rewind), pressable(reset)];
  actions.append(reset);
  const collapse = element('button', 'dialkit-timeline-chevron');
  collapse.append(icon(ICON_CHEVRON));
  collapse.addEventListener('click', () => setOpen(!open));
  actions.append(collapse);
  header.append(identity, overview, actions);

  const body = element('div', 'dialkit-timeline-body');
  const grid = element('div', 'dialkit-timeline-grid');
  const rulerRow = element('div', 'dialkit-timeline-row dialkit-timeline-ruler-row');
  const ruler = element('div', 'dialkit-timeline-ruler');
  ruler.title = 'Drag to seek · Option-drag or Cmd-scroll to zoom · Shift-drag to reset zoom';
  rulerRow.append(element('div', 'dialkit-timeline-label'), ruler);

  // The playhead stays mounted and is hidden while out of view, so it keeps
  // its place in the tab order and its focus through a view change.
  const playhead = element('div', 'dialkit-timeline-playhead-control');
  playhead.style.display = 'none';
  playhead.tabIndex = 0;
  playhead.setAttribute('role', 'slider');
  playhead.setAttribute('aria-label', 'Timeline current time');
  playhead.setAttribute('aria-valuemin', '0');
  playhead.setAttribute('aria-valuemax', String(meta.duration));
  playhead.title = 'Drag to scrub the timeline';
  const flag = element('div', 'dialkit-timeline-playhead-flag');
  const flagText = document.createTextNode('');
  flag.append(flagText);
  const flagAnchor = element('div', 'dialkit-timeline-playhead-anchor');
  flagAnchor.append(flag);
  playhead.append(element('div', 'dialkit-timeline-playhead-stem'), flagAnchor);
  grid.append(rulerRow, playhead);

  const scrollRow = element('div', 'dialkit-timeline-scroll-row');
  scrollRow.style.display = 'none';
  const scroller = element('div', 'dialkit-timeline-horizontal-scroll');
  scroller.setAttribute('aria-label', 'Timeline horizontal scroll');
  const scrollSpacer = element('div');
  scroller.append(scrollSpacer);
  scrollRow.append(element('div', 'dialkit-timeline-label'), scroller);
  body.append(grid, scrollRow);
  section.append(header, body);
  dock.append(section);

  // ── Transport: the only per-frame work ──

  let holdPaint = false;
  let playheadShown = false;
  let paintedX = NaN;
  let paintedFlagOffset = NaN;
  let paintedEdge: PlayheadEdge | '' = '';
  let paintedClock = '';
  let paintedTime = NaN;
  let paintedPercent = NaN;

  function paintPlayhead() {
    const visible = isPlayheadInView(time, view);
    if (visible !== playheadShown) {
      playheadShown = visible;
      playhead.style.display = visible ? '' : 'none';
    }
    if (!visible) return;
    const x = playheadX(time, view);
    if (x !== paintedX) {
      paintedX = x;
      playhead.style.left = `calc(var(--dial-timeline-label-w) + ${x}px)`;
    }
    // The flag only leaves the stem near the ends of the lane.
    const flagOffset = playheadFlagOffset(x, view.laneWidth);
    if (flagOffset !== paintedFlagOffset) {
      paintedFlagOffset = flagOffset;
      playhead.style.setProperty('--dial-timeline-playhead-flag-offset', `${flagOffset}px`);
      const edge = playheadEdge(flagOffset);
      if (edge !== paintedEdge) playhead.dataset.edge = paintedEdge = edge;
    }
    const clock = time.toFixed(2);
    if (clock !== paintedClock) flagText.data = paintedClock = clock;
    if (time !== paintedTime) {
      paintedTime = time;
      playhead.setAttribute('aria-valuenow', String(time));
    }
  }

  function paintOverview() {
    const percent = meta.duration > 0 ? (time / meta.duration) * 100 : 0;
    if (percent === paintedPercent) return;
    paintedPercent = percent;
    overviewProgress.style.width = overviewPlayhead.style.left = `${percent}%`;
  }

  function paintTime() {
    if (hidden || holdPaint) return;
    if (open) paintPlayhead();
    else paintOverview();
  }

  function renderPlaying() {
    const label = playing ? 'Pause' : 'Play';
    play.title = label;
    play.setAttribute('aria-label', label);
    playIcon.set(playing ? 'pause' : 'play');
  }

  function onTransport() {
    // Between an unregister and the register that follows it there is no transport to show.
    if (destroyed || !TimelineStore.getTimeline(id)) return;
    const transport = TimelineStore.getTransport(id);
    if (transport.playing !== playing) {
      playing = transport.playing;
      renderPlaying();
    }
    if (transport.time !== time) {
      time = transport.time;
      paintTime();
    }
  }

  // ── View: zoom, pan, lane width ──

  // Ticks are pooled in three runs, fine then medium then major, so a major's
  // label sits over the finer ticks beside it. A run grows and shrinks at its
  // own end: no tick that stays is touched beyond its position.
  type Tick = { node: HTMLElement; left: number; label?: HTMLElement; text?: string };
  const tickPool = { fine: [] as Tick[], medium: [] as Tick[], major: [] as Tick[] };

  function placeTicks(pool: Tick[], times: number[], create: () => Tick, next: () => Node | null) {
    while (pool.length > times.length) pool.pop()!.node.remove();
    while (pool.length < times.length) {
      const tick = create();
      ruler.insertBefore(tick.node, next());
      pool.push(tick);
    }
    times.forEach((time, index) => {
      const tick = pool[index];
      const left = (time - view.viewStart) * view.pxPerSecond;
      if (left !== tick.left) tick.node.style.left = `${(tick.left = left)}px`;
    });
  }

  function renderTicks() {
    const ticks = computeTimelineTicks(view);
    const minor = (className: string) => () => ({ node: element('div', `dialkit-timeline-tick ${className}`), left: NaN });
    placeTicks(tickPool.fine, ticks.fine, minor('dialkit-timeline-tick-fine'), () => tickPool.medium[0]?.node ?? tickPool.major[0]?.node ?? null);
    placeTicks(tickPool.medium, ticks.medium, minor('dialkit-timeline-tick-medium'), () => tickPool.major[0]?.node ?? null);
    placeTicks(tickPool.major, ticks.major, () => {
      const node = element('div', 'dialkit-timeline-tick');
      const label = element('span', 'dialkit-timeline-tick-label');
      node.append(label);
      return { node, label, left: NaN, text: '' };
    }, () => null);
    ticks.major.forEach((time, index) => {
      const tick = tickPool.major[index];
      const text = formatRulerSeconds(time, ticks.majorStep);
      if (text !== tick.text) tick.label!.textContent = tick.text = text;
    });
  }

  // The scrollbar mirrors the view. Scroll events arrive a frame after the
  // position is written, and a pointer move can have set a newer view by then:
  // an event that only reports the position last written here is not a new view.
  let syncedScrollLeft = 0;
  let spacerWidth = NaN;
  let scrollRowShown = false;

  function renderScroller() {
    const zoomed = view.zoom > 1;
    if (zoomed !== scrollRowShown) {
      scrollRowShown = zoomed;
      scrollRow.style.display = zoomed ? '' : 'none';
    }
    const width = view.laneWidth * view.zoom;
    if (width !== spacerWidth) {
      spacerWidth = width;
      scrollSpacer.style.width = `${width}px`;
    }
    if (!zoomed || view.pxPerSecond <= 0) return;
    const scrollLeft = view.viewStart * view.pxPerSecond;
    if (Math.abs(scroller.scrollLeft - scrollLeft) > 0.5) scroller.scrollLeft = scrollLeft;
    syncedScrollLeft = scroller.scrollLeft;
  }

  function renderOverviewViewport() {
    const left = view.duration > 0 ? (view.viewStart / view.duration) * 100 : 0;
    const width = view.duration > 0 ? ((view.viewEnd - view.viewStart) / view.duration) * 100 : 100;
    overviewViewport.style.left = `${left}%`;
    overviewViewport.style.width = `${width}%`;
    setFlag(overviewViewport, 'zoomed', width < 99.999);
  }

  /** Draws the current view. The open body is only drawn while it is open. */
  function renderView() {
    if (!open) {
      renderOverviewViewport();
      paintTime();
      return;
    }
    if (drawnView && sameDockView(drawnView, view)) return;
    drawnView = view;
    renderTicks();
    rows.forEach((row) => row.bar()?.layout());
    renderScroller();
    paintTime();
    // The editor follows its bar through zoom and pan.
    editor?.popover.follow();
  }

  /** Requests a zoom and pan; redraws if the clamped view differs from the one on screen. */
  function setView(nextZoom: number, nextViewStart: number) {
    const next = resolveDockView(nextZoom, nextViewStart, meta.duration, laneWidth);
    // Clamping sticks, as it would if the user had zoomed there.
    zoom = next.zoom;
    viewStart = next.viewStart;
    if (sameDockView(next, view)) return;
    view = next;
    renderView();
  }

  const centerViewAt = (target: number) => {
    const start = centeredViewStart(target, view);
    if (start !== null) setView(zoom, start);
  };
  const resetView = () => setView(1, 0);

  function setLaneWidth(width: number) {
    // No width means the ruler is not laid out (collapsed, or the dock is
    // hidden), not that the lane shrank: keep the last one, and the zoom with it.
    if (width <= 0 || width === laneWidth) return;
    laneWidth = width;
    setView(zoom, viewStart);
  }

  const laneObserver = new ResizeObserver((entries) => {
    if (open) setLaneWidth(entries[entries.length - 1].contentRect.width);
  });
  laneObserver.observe(ruler);

  // ── Rows ──

  const barHost: ClipBarHost = {
    timelineId: () => id,
    view: () => view,
    onPress: handleBarPress,
    onDragStart: closeEditor,
  };

  function statFor(clip: TimelineClipMeta): TimelineClipStatic {
    // The clip as the timeline's own hook compiled it: one compilation per edit,
    // and a clip keeps its object until its values change.
    const compiled = compiledClipFor(meta.clips, revision.values, clip);
    if (compiled) return compiled;
    const cached = stats.get(clip.key);
    if (cached?.clip === clip) return cached.stat;
    const stat = computeClipStaticFromValues(revision.values, clip, meta.duration);
    stats.set(clip.key, { clip, stat });
    return stat;
  }

  function mountRow(kind: RowModel['kind']): Row {
    const root = element('div', kind === 'group' ? 'dialkit-timeline-row dialkit-timeline-group-row' : kind === 'track' ? 'dialkit-timeline-row dialkit-timeline-track-row' : 'dialkit-timeline-row');
    const caption = element('div', 'dialkit-timeline-label');
    const text = document.createTextNode('');
    if (kind === 'group') {
      const name = element('span');
      name.append(text);
      caption.append(name);
    }
    else caption.append(text);
    const lane = element('div', 'dialkit-timeline-lane');
    root.append(caption, lane);
    let model: RowModel | undefined;
    let toggle: HTMLButtonElement | undefined;
    let bar: ClipBar | undefined;
    return {
      root,
      kind,
      model: () => model,
      bar: () => bar,
      update(next) {
        const previous = model;
        model = next;
        if (previous?.grouped !== next.grouped) setFlag(root, 'grouped', next.grouped);
        if (previous?.label !== next.label) text.data = next.label;
        if (next.disclosure) {
          if (!toggle) {
            toggle = element('button', 'dialkit-timeline-group-toggle');
            toggle.append(icon(ICON_CHEVRON));
            toggle.addEventListener('click', (event) => {
              event.stopPropagation();
              if (model?.group) toggleGroup(model.group);
              else if (model?.source) toggleTracks(model.source.key);
            });
            caption.prepend(toggle);
          }
          if (previous?.disclosure?.title !== next.disclosure.title) {
            toggle.title = next.disclosure.title;
            toggle.setAttribute('aria-label', next.disclosure.title);
          }
          if (previous?.disclosure?.open !== next.disclosure.open) {
            toggle.setAttribute('aria-expanded', String(next.disclosure.open));
            toggle.dataset.open = String(next.disclosure.open);
          }
        }
        else if (toggle) {
          toggle.remove();
          toggle = undefined;
        }
        if (next.bar) {
          const fresh = !bar;
          bar ??= mountClipBar(lane, barHost);
          // Same clip, same resolved timing: nothing on the bar can have changed.
          if (fresh || previous?.stat !== next.stat || previous?.source !== next.source) bar.setModel(next.bar);
        }
        else if (bar) {
          bar.destroy();
          bar = undefined;
        }
      },
      destroy() {
        bar?.destroy();
        root.remove();
      },
    };
  }

  // Value edits can't add or remove rows. Update just the visible clips and
  // their expanded property tracks, without walking or reordering the grid.
  function updateRows(changed: Set<string>) {
    for (const key of changed) {
      const clip = rows.get(key)?.model()?.source;
      if (!clip) continue;
      for (const model of buildRowModels([clip], collapsedGroups, expandedTracks, statFor)) {
        if (model.source) rows.get(model.key)?.update(model);
      }
    }
  }

  // Rows are keyed and patched in place: adding or removing a clip leaves the
  // other rows' elements, focus and gestures alone.
  function syncRows() {
    const rowModels = buildRowModels(meta.clips, collapsedGroups, expandedTracks, statFor);
    const kinds = new Map(rowModels.map((model) => [model.key, model.kind]));
    for (const [key, row] of rows) {
      if (kinds.get(key) === row.kind) continue;
      row.destroy();
      rows.delete(key);
    }
    let cursor: Element = rulerRow;
    for (const model of rowModels) {
      let row = rows.get(model.key);
      if (!row) {
        row = mountRow(model.kind);
        rows.set(model.key, row);
      }
      row.update(model);
      if (cursor.nextElementSibling !== row.root) grid.insertBefore(row.root, cursor.nextElementSibling);
      cursor = row.root;
    }
    if (stats.size > meta.clips.length) {
      const live = new Set(meta.clips.map((clip) => clip.key));
      for (const key of stats.keys()) if (!live.has(key)) stats.delete(key);
    }
    // The editor closes when its bar is gone: a removed clip, a collapsed row.
    if (editor && !editorBar()) closeEditor();
    markSelection();
  }

  function toggleTracks(clipKey: string) {
    if (!expandedTracks.delete(clipKey)) expandedTracks.add(clipKey);
    syncRows();
  }

  function toggleGroup(group: string) {
    if (!collapsedGroups.delete(group)) collapsedGroups.add(group);
    syncRows();
  }

  // ── Clip editor ──

  function editorBar(): RowModel | undefined {
    if (!editor || !open) return undefined;
    const { clip, stepKey } = editor;
    const model = rows.get(clip.key)?.model();
    if (!model?.bar) return undefined;
    return !stepKey || model.bar.steps?.some((step) => step.key === stepKey) ? model : undefined;
  }

  function markSelection() {
    const key = editor?.clip.key;
    if (selectedKey !== undefined && selectedKey !== key) rows.get(selectedKey)?.bar()?.setSelected(false);
    selectedKey = key;
    if (key !== undefined) rows.get(key)?.bar()?.setSelected(true, editor!.stepKey);
  }

  function closeEditor() {
    if (!editor) return;
    editor.popover.destroy();
    editor = null;
    markSelection();
  }

  // Escape and the close button hand focus back to the bar. Other closes leave it where the press put it.
  function dismissEditor() {
    if (editor) returnFocusToClip(section, editor.clip.key);
    closeEditor();
  }

  // The editor needs only its own leaves plus timing for the effective curve.
  // Rebuild the list when the panel is reconfigured, not on every drag event.
  function editorFields(clip: TimelineClipMeta, stepKey: string | undefined) {
    const path = stepKey ? `${clip.key}.${stepKey}` : clip.key;
    let controls = editorControls(id, path, stepKey ? undefined : editorExclusions(clip));
    // The first leg starts from the clip's `from`: show it where the leg is edited, just above its targets.
    const from = stepKey && stepKey === clip.stepKeys?.[0] ? controlAt(id, `${clip.key}.from`) : null;
    if (from) {
      const toIndex = controls.findIndex((control) => control.path === `${path}.to`);
      controls = toIndex >= 0 ? [...controls.slice(0, toIndex), from, ...controls.slice(toIndex)] : [...controls, from];
    }
    const duration = controlAt(id, `${path}.duration`);
    const paths: string[] = [];
    function collect(items: ControlMeta[]) {
      for (const item of items) {
        if (item.children) collect(item.children);
        else paths.push(item.path);
      }
    }
    collect(controls);
    if (duration) paths.push(duration.path);
    if (!stepKey && clip.stepKeys) {
      for (const key of clip.stepKeys) paths.push(`${clip.key}.${key}.duration`);
    }
    return { panel: DialStore.getPanel(id), controls, duration, paths };
  }

  function editorProps(clip: TimelineClipMeta, stepKey: string | undefined): () => ControlRendererProps {
    let fields = editorFields(clip, stepKey);
    const setDuration = (value: number) => {
      if (fields.duration) DialStore.updateValue(id, fields.duration.path, value);
    };
    return () => {
      if (fields.panel !== DialStore.getPanel(id)) fields = editorFields(clip, stepKey);
      const { controls, paths, duration } = fields;
      const stored = currentRevision(id).values;
      const visible: Record<string, DialValue> = {};
      for (const path of paths) visible[path] = stored[path];
      const value = duration && stored[duration.path];
      return {
        panelId: id,
        controls,
        values: timelinePopoverDisplayValues(visible, clip.key, clip.stepKeys, stepKey),
        transitionDuration: duration?.type === 'slider' && typeof value === 'number'
          ? {
              value, onChange: setDuration,
              min: Math.max(TIMELINE_MIN_CLIP_DURATION, duration.min ?? 0),
              max: duration.max,
              step: duration.step,
            }
          : undefined,
      };
    };
  }

  function openEditor(clip: TimelineClipMeta, anchor: HTMLElement, stepKey?: string) {
    const path = stepKey ? `${clip.key}.${stepKey}` : clip.key;
    // Guard clips whose folder has not registered yet.
    if (!editorControls(id, path, stepKey ? undefined : editorExclusions(clip)).length) return;
    const same = editor?.clip.key === clip.key && editor.stepKey === stepKey;
    closeEditor();
    if (same) return;
    host.onEditorOpen(api);
    const { left, top, right, bottom, width, height } = anchor.getBoundingClientRect();
    const source = rows.get(clip.key)?.model()?.source?.key ?? clip.key;
    editor = {
      clip,
      stepKey,
      source,
      popover: mountClipPopover({
        container: getPopupContainer(section),
        theme: host.theme(),
        title: stepKey ? `${clip.label} · ${formatStepLabel(stepKey)}` : clip.label,
        anchor: { left, top, right, bottom, width, height },
        props: editorProps(clip, stepKey),
        locate: () => clipAnchorRect(section, clip.key, stepKey),
        onClose: closeEditor,
        onDismiss: dismissEditor,
      }),
    };
    markSelection();
  }

  // A props clip's bar is a read-only composite: pressing it expands its tracks.
  function handleBarPress(clip: TimelineClipMeta, anchor: HTMLElement, stepKey?: string) {
    if (!stepKey && clip.tracks?.length) toggleTracks(clip.key);
    else openEditor(clip, anchor, stepKey);
  }

  // ── Values ──

  function syncPresets() {
    const defaults = DialStore.getDefaults(id);
    const disabled = !defaults || !hasChanges(currentRevision(id), defaults);
    if (reset.disabled !== disabled) reset.disabled = disabled;
    const props = presetProps();
    let signature = `${props.activePresetId}|${DialStore.getBaseName(id)}`;
    for (const preset of props.presets) signature += `|${preset.id}:${preset.name}`;
    if (signature === presetSignature) return;
    presetSignature = signature;
    presets.update(props);
  }

  /** Takes the store's current values and drops the cached timing of every clip they changed. */
  function takeValues(): Set<string> {
    const next = currentRevision(id);
    if (next === revision || !DialStore.getPanel(id)) return NO_CLIPS;
    const changed = changedClipKeys(meta.clips, revision, next);
    revision = next;
    changed.forEach((key) => stats.delete(key));
    return changed;
  }

  function onValues() {
    // Unregistered for the moment (a hot update): the next registration notifies again.
    const nextPanel = DialStore.getPanel(id);
    if (destroyed || !nextPanel) return;
    const controlsChanged = nextPanel !== panel;
    panel = nextPanel;
    const changed = takeValues();
    updateRows(changed);
    syncPresets();
    if (editor && (controlsChanged || changed.has(editor.source))) editor.popover.update();
  }

  // ── Gestures ──

  // Scrubbing, the same from every surface: one gesture per surface at a time.
  function scrubber() {
    let stop: StopGesture | null = null;
    return {
      start(event: PointerEvent, handle: Element | null, seek: (clientX: number) => void) {
        if (stop) return false;
        stop = startScrubGesture(id, event, handle, seek, () => {
          stop = null;
        });
        return stop !== null;
      },
      stop() {
        stop?.(false);
      },
    };
  }
  const scrubs = { playhead: scrubber(), overview: scrubber(), ruler: scrubber(), track: scrubber() };
  let stopZoom: StopGesture | null = null;

  /** A press that scrubs across the lane. Shift first restores the full 1x range. */
  function scrubLane(event: PointerEvent, scrub: ReturnType<typeof scrubber>, handle: Element | null): boolean {
    const rect = ruler.getBoundingClientRect();
    if (rect.width <= 0) return false;
    const shouldReset = event.shiftKey;
    const start = shouldReset ? 0 : view.viewStart;
    const span = shouldReset ? meta.duration : view.visibleDuration;
    const started = scrub.start(event, handle, (clientX) => TimelineStore.seek(id, timeAtPointer(clientX, rect, start, span)));
    if (started && shouldReset) resetView();
    return started;
  }

  playhead.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
    // No capture: the playhead leaves the layout whenever it is out of view.
    scrubLane(event, scrubs.playhead, null);
  });
  playhead.addEventListener('keydown', (event) => {
    // One paint for the new view and the new time: drawn apart, the playhead
    // would be out of view for a moment, and lose focus with it.
    holdPaint = true;
    try {
      seekFromKey(id, event, { start: view.viewStart, end: view.viewEnd, pxPerSecond: view.pxPerSecond, reveal: centerViewAt });
    }
    finally {
      holdPaint = false;
    }
    paintTime();
  });

  overview.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    const rect = overview.getBoundingClientRect();
    const duration = meta.duration;
    scrubs.overview.start(event, overview, (clientX) => {
      if (rect.width <= 0 || duration <= 0) return;
      const target = timeAtPointer(clientX, rect, 0, duration);
      TimelineStore.seek(id, target);
      centerViewAt(target);
    });
  });

  // Dragging the ruler scrubs. Option/Alt-drag zooms around the starting point.
  ruler.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!event.altKey) {
      scrubLane(event, scrubs.ruler, ruler);
      return;
    }
    const rect = ruler.getBoundingClientRect();
    if (rect.width <= 0 || stopZoom) return;
    const pointerX = event.clientX;
    const anchor = dragZoomAnchor(pointerX, rect, view);
    let moved = false;
    stopZoom = startPointerGesture(event, ruler, {
      move(next) {
        if (meta.duration <= 0) return;
        const dx = next.clientX - pointerX;
        if (!moved && Math.abs(dx) <= DRAG_THRESHOLD_PX) return;
        moved = true;
        const target = zoomTimelineFromDrag(dx, anchor, meta.duration, view.maxZoom);
        setView(target.zoom, target.viewStart);
      },
      end(cancelled) {
        stopZoom = null;
        if (cancelled && moved) setView(anchor.zoom, anchor.viewStart);
      },
    });
  });

  // A press on the tracks scrubs too, and closes the editor.
  body.addEventListener('pointerdown', (event) => {
    const target = event.target as HTMLElement;
    if (target.closest('.dialkit-timeline-label, .dialkit-timeline-scroll-row, button')) return;
    if (!event.shiftKey && target.closest('.dialkit-timeline-clip')) return;
    event.preventDefault();
    if (scrubLane(event, scrubs.track, body)) closeEditor();
  });

  scroller.addEventListener('scroll', () => {
    if (view.pxPerSecond <= 0) return;
    const { scrollLeft } = scroller;
    if (Math.abs(scrollLeft - syncedScrollLeft) <= 0.5) return;
    syncedScrollLeft = scrollLeft;
    setView(zoom, scrollLeft / view.pxPerSecond);
  });

  // Not passive: Cmd/Ctrl-scroll zoom has to keep the page and the track list still.
  body.addEventListener('wheel', (event) => {
    wheelTimeline(event, {
      zoom: view.zoom,
      viewStart: view.viewStart,
      duration: meta.duration,
      maxZoom: view.maxZoom,
      lane: ruler,
      scroller: view.zoom > 1 ? scroller : null,
      setView: (next) => setView(next.zoom, next.viewStart),
    });
  }, { passive: false });

  // ── Open and collapsed ──

  function renderOpen() {
    body.style.display = open ? '' : 'none';
    overview.style.display = open ? 'none' : '';
    setFlag(header, 'open', open);
    collapse.dataset.open = String(open);
    collapse.setAttribute('aria-expanded', String(open));
    collapse.title = open ? 'Collapse timeline' : 'Expand timeline';
    collapse.setAttribute('aria-label', collapse.title);
  }

  /** Draws the body from scratch: it was not being drawn while collapsed or hidden. */
  function redraw() {
    drawnView = null;
    renderView();
    paintTime();
  }

  function setOpen(next: boolean) {
    if (open === next) return;
    open = next;
    renderOpen();
    if (!open) closeEditor();
    // The lane is measured as it opens, so the first frame is already to scale.
    else setLaneWidth(ruler.getBoundingClientRect().width);
    redraw();
  }

  // ── Store subscriptions ──

  let stopValues = DialStore.subscribe(id, onValues);
  let stopTransport = TimelineStore.subscribe(id, onTransport);

  const api: TimelineSection = {
    element: section,
    setMeta(next) {
      if (destroyed) return;
      const previous = meta;
      meta = next;
      if (next.id !== id) api.rebind(next.id);
      if (previous.name !== next.name) title.textContent = next.name;
      if (previous.duration !== next.duration) {
        playhead.setAttribute('aria-valuemax', String(next.duration));
        paintedPercent = NaN;
      }
      // The timeline's own binding hears a value edit first and pushes the meta
      // from there, so the values behind this meta may not have been taken yet.
      const changed = takeValues();
      if (previous.clips !== next.clips) syncRows();
      else updateRows(changed);
      if (editor && changed.has(editor.source)) editor.popover.update();
      setView(zoom, viewStart);
      onTransport();
      paintTime();
    },
    rebind(next) {
      if (destroyed || next === id) return;
      stopValues();
      stopTransport();
      id = next;
      stopValues = DialStore.subscribe(id, onValues);
      stopTransport = TimelineStore.subscribe(id, onTransport);
      presetSignature = '';
      syncPresets();
      sourceActions.update(sourceActionsProps());
      panel = DialStore.getPanel(id);
      editor?.popover.update();
    },
    refreshOptions() {
      if (destroyed) return;
      editor?.popover.setTheme(host.theme());
      sourceActions.update(sourceActionsProps());
    },
    setHidden(next) {
      if (hidden === next) return;
      hidden = next;
      if (hidden) closeEditor();
      else redraw();
    },
    closeEditor,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopValues();
      stopTransport();
      laneObserver.disconnect();
      Object.values(scrubs).forEach((scrub) => scrub.stop());
      stopZoom?.(false);
      closeEditor();
      rows.forEach((row) => row.destroy());
      rows.clear();
      stats.clear();
      stopPresses.forEach((stop) => stop());
      playIcon.destroy();
      sourceActions.destroy();
      presets.destroy();
      section.remove();
    },
  };

  renderPlaying();
  renderOpen();
  syncPresets();
  syncRows();
  if (open) setLaneWidth(ruler.getBoundingClientRect().width);
  renderView();
  return api;
}
