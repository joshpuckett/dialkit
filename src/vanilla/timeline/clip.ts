// One clip bar in a lane, with its loop ghosts. A bar is patched in place for as
// long as its row lives: it holds pointer capture during a drag, and that drag
// edits the very values that redraw it.

import type { TimelineClipMeta } from '../../store/TimelineStore';
import { formatSeconds, type TimelineStepStatic } from '../../timeline-core';
import type { StopGesture } from '../../pointer-gesture';
import { pressClipFromKey, startClipDrag } from '../../timeline/adapter';
import { element } from '../dom';
import { BAR_LABEL_MIN_WIDTH, MIN_BAR_WIDTH, SEGMENT_LABEL_MIN_WIDTH, barTexts, computeGhostCycles, type BarModel, type BarTexts, type DockView } from './model';

export type ClipBarHost = {
  /** Read live: a hot update can move the timeline to a new id mid-gesture. */
  timelineId(): string;
  view(): DockView;
  /** A click or key press on the bar, or on one leg of a sequence. */
  onPress(clip: TimelineClipMeta, anchor: HTMLElement, stepKey?: string): void;
  onDragStart(): void;
};

export type ClipBar = {
  /** New timing, labels or shape. Lays the bar out again. */
  setModel(model: BarModel): void;
  /** Zoom, pan or lane width changed. */
  layout(): void;
  setSelected(selected: boolean, stepKey?: string): void;
  destroy(): void;
};

function setFlag(node: HTMLElement, name: string, on: boolean) {
  if (on) node.dataset[name] = '';
  else delete node.dataset[name];
}

const px = (value: number) => `${value}px`;

export function mountClipBar(lane: HTMLElement, host: ClipBarHost): ClipBar {
  const node = element('div', 'dialkit-timeline-clip');
  node.tabIndex = 0;
  node.setAttribute('role', 'button');
  lane.append(node);
  const infinity = element('span', 'dialkit-timeline-loop-infinity', '∞');
  infinity.setAttribute('aria-hidden', 'true');
  infinity.title = 'Repeats indefinitely';

  let model!: BarModel;
  let texts!: BarTexts;
  let stop: StopGesture | null = null;
  let gone = false;
  let shape = '';
  let selected = false;
  let selectedStep: string | undefined;
  let segments: { node: HTMLElement; label: HTMLElement }[] = [];
  let boundaries: (HTMLElement | undefined)[] = [];
  let durationLabel: HTMLElement | undefined;
  const ghosts: HTMLElement[] = [];

  const edge = (side: 'start' | 'end') => {
    const handle = element('div', 'dialkit-timeline-clip-handle');
    handle.dataset.edge = side;
    node.append(handle);
  };

  // Children are rebuilt only when the bar's shape changes, so a press keeps its target.
  function buildShape(steps: TimelineStepStatic[] | undefined) {
    const next = `${model.composite}|${texts.resizable}|${steps?.map((step) => `${step.key}:${step.isPhysics}`).join(',') ?? ''}`;
    if (next === shape) return;
    shape = next;
    node.replaceChildren();
    segments = [];
    boundaries = [];
    durationLabel = undefined;
    if (steps?.length && !model.composite) {
      segments = steps.map((step) => {
        const segment = element('div', 'dialkit-timeline-clip-segment');
        if (step.key !== null) segment.dataset.step = step.key;
        const label = element('span', 'dialkit-timeline-clip-duration');
        segment.append(label);
        node.append(segment);
        return { node: segment, label };
      });
      // A boundary sits at each leg's right edge; the last one is the end of the bar.
      boundaries = steps.map((step, index) => {
        if (step.isPhysics) return undefined;
        const handle = element('div', 'dialkit-timeline-clip-handle');
        handle.dataset.boundary = String(index);
        node.append(handle);
        return handle;
      });
      if (!steps[0].isPhysics) edge('start');
      return;
    }
    if (texts.resizable) edge('start');
    durationLabel = element('span', 'dialkit-timeline-clip-duration');
    node.append(durationLabel);
    if (texts.resizable) edge('end');
  }

  function layoutGhosts(view: DockView) {
    const { at, duration, steps, clip } = model;
    const cycles = texts.looping ? computeGhostCycles(at, duration, view) : [];
    cycles.forEach((cycle, index) => {
      let ghost = ghosts[index];
      if (!ghost) {
        ghost = element('div', 'dialkit-timeline-clip-ghost');
        ghost.setAttribute('aria-hidden', 'true');
        lane.insertBefore(ghost, node);
        ghosts.push(ghost);
      }
      ghost.style.left = px((cycle.start - view.viewStart) * view.pxPerSecond + 1);
      ghost.style.width = px(Math.max(1, cycle.duration * view.pxPerSecond - 2));
      ghost.style.background = clip.color;
      setFlag(ghost, 'steps', Boolean(steps?.length));
      while (ghost.children.length > (steps?.length ?? 0)) ghost.lastElementChild!.remove();
      steps?.forEach((step, stepIndex) => {
        const segment = (ghost.children[stepIndex] ?? ghost.appendChild(element('span', 'dialkit-timeline-clip-ghost-segment'))) as HTMLElement;
        segment.style.width = px(step.duration * view.pxPerSecond);
      });
    });
    ghosts.splice(cycles.length).forEach((ghost) => ghost.remove());
  }

  function layout() {
    const view = host.view();
    const { at, duration, steps } = model;
    const width = Math.max(duration * view.pxPerSecond, MIN_BAR_WIDTH);
    layoutGhosts(view);
    node.style.left = px((at - view.viewStart) * view.pxPerSecond);
    node.style.width = px(width);
    let offset = 0;
    segments.forEach((segment, index) => {
      const step = steps![index];
      const segmentWidth = step.duration * view.pxPerSecond;
      segment.node.style.width = px(segmentWidth);
      segment.label.style.display = segmentWidth > SEGMENT_LABEL_MIN_WIDTH ? '' : 'none';
      offset += step.duration;
      const boundary = boundaries[index];
      if (boundary) boundary.style.left = px(offset * view.pxPerSecond - 4);
    });
    if (durationLabel) durationLabel.style.display = width > BAR_LABEL_MIN_WIDTH ? '' : 'none';
  }

  function markSelected() {
    setFlag(node, 'selected', selected);
    segments.forEach((segment, index) => setFlag(segment.node, 'selected', selected && selectedStep === model.steps?.[index]?.key));
  }

  node.addEventListener('keydown', (event) => pressClipFromKey(event, () => host.onPress(model.clip, node)));
  node.addEventListener('pointerdown', (event) => {
    // Shift-press belongs to the track behind: it resets the zoom and scrubs.
    if (event.shiftKey) return;
    event.stopPropagation();
    if (stop) return;
    stop = startClipDrag(event, node, {
      timelineId: host.timelineId,
      clipKey: model.clip.key,
      at: model.at,
      duration: model.duration,
      steps: model.steps,
      fixedDuration: model.fixedDuration,
      baseAt: model.baseAt,
      delayMode: model.delayMode,
      getScale: () => {
        const view = host.view();
        return { pxPerSecond: view.pxPerSecond, timelineDuration: view.duration };
      },
      onDragStart() {
        setFlag(node, 'dragging', true);
        host.onDragStart();
      },
      onClick(stepKey, anchor) {
        // A release after the bar's row has gone is not a click.
        if (!gone) host.onPress(model.clip, anchor, stepKey);
      },
      onEnd() {
        stop = null;
        setFlag(node, 'dragging', false);
      },
    });
  });

  return {
    setModel(next) {
      const previous = model as BarModel | undefined;
      model = next;
      texts = barTexts(next);
      const { clip, steps, composite } = next;
      if (previous?.clip.key !== clip.key) node.dataset.clipKey = clip.key;
      if (previous?.clip.label !== clip.label) node.setAttribute('aria-label', `Edit ${clip.label}`);
      if (node.title !== texts.title) node.title = texts.title;
      if (previous?.clip.color !== clip.color || previous.composite !== composite) node.style.background = composite ? `${clip.color}80` : clip.color;
      setFlag(node, 'steps', Boolean(steps?.length));
      setFlag(node, 'composite', composite);
      buildShape(steps);
      segments.forEach((segment, index) => {
        const text = formatSeconds(steps![index].duration);
        if (segment.label.textContent !== text) segment.label.textContent = text;
      });
      if (durationLabel && durationLabel.textContent !== texts.durationText) durationLabel.textContent = texts.durationText;
      if (!texts.looping) infinity.remove();
      else if (!infinity.isConnected) lane.append(infinity);
      layout();
      markSelected();
    },
    layout,
    setSelected(next, stepKey) {
      if (selected === next && selectedStep === stepKey) return;
      selected = next;
      selectedStep = stepKey;
      markSelected();
    },
    destroy() {
      gone = true;
      stop?.(false);
      ghosts.forEach((ghost) => ghost.remove());
      infinity.remove();
      node.remove();
    },
  };
}
