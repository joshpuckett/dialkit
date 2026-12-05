// The timeline dock: one fixed shell at the bottom of the page with a section
// per registered timeline. This is the dock every adapter mounts.

import { DialStore } from '../../store/DialStore';
import { TimelineStore, type TimelineMeta } from '../../store/TimelineStore';
import { TimelineUiStore } from '../../store/TimelineUiStore';
import { startPointerGesture, type StopGesture } from '../../pointer-gesture';
import { clampDockHeight, resizeDockFromKey } from '../../timeline/adapter';
import { element } from '../dom';
import type { DialTheme } from '../DialRoot';
import { keepDockClearOfPanels } from './clearance';
import { DEFAULT_DOCK_MAX_HEIGHT } from './model';
import { mountTimelineSection, type TimelineSection, type TimelineSectionHost } from './section';

export interface DialTimelineOptions {
  /** Where the dock mounts. Defaults to `document.body`. */
  target?: HTMLElement;
  theme?: DialTheme;
  /** Initial dock visibility. Expansion is controlled separately by defaultOpen. */
  defaultVisible?: boolean;
  /** Controlled dock visibility. */
  visible?: boolean;
  onVisibilityChange?: (visible: boolean) => void;
  /** Whether timeline sections start expanded. Applies to sections mounted from then on. */
  defaultOpen?: boolean;
  /** Off means off: no subscriptions, no visibility controller, nothing mounted. */
  productionEnabled?: boolean;
  /** The declaring call named in the Copy prompt. Adapters pass their own, e.g. `useDialTimeline`. */
  hookName?: string;
}
export type DialTimelineProps = DialTimelineOptions;

export interface DialTimelineHandle {
  element: HTMLElement;
  setVisible(visible: boolean): void;
  /** Changes any option in place. A key set to undefined goes back to its default. */
  update(next: Partial<DialTimelineOptions>): void;
  destroy(): void;
}

type ActiveDock = { refreshOptions(): void; stop(): void };

/** Mount the timeline dock independently of the parameter panel. */
export function createDialTimelineRoot(initial: DialTimelineOptions = {}): DialTimelineHandle {
  let options = initial;
  let destroyed = false;
  let active: ActiveDock | null = null;
  const root = element('div', 'dialkit-root dialkit-timeline');
  root.dataset.theme = options.theme ?? 'system';
  root.hidden = true;
  const visibilityId = Symbol('dialkit-timeline-visibility');
  const controller = () => ({ visible: options.visible, defaultVisible: options.defaultVisible ?? true, onVisibilityChange: options.onVisibilityChange });

  function start(): ActiveDock {
    const resize = element('div', 'dialkit-timeline-resize-handle');
    resize.tabIndex = 0;
    resize.setAttribute('role', 'separator');
    resize.setAttribute('aria-label', 'Resize timeline height');
    resize.setAttribute('aria-orientation', 'horizontal');
    resize.title = 'Drag to resize timeline';
    const dock = element('div', 'dialkit-timeline-dock');
    root.append(resize, dock);

    const setHeight = (height: number) => {
      dock.style.maxHeight = `min(${height}px, calc(100vh - 24px))`;
    };
    setHeight(DEFAULT_DOCK_MAX_HEIGHT);
    let stopResize: StopGesture | null = null;
    resize.addEventListener('pointerdown', (event) => {
      if (stopResize) return;
      event.preventDefault();
      event.stopPropagation();
      const pointerY = event.clientY;
      const startHeight = dock.getBoundingClientRect().height;
      stopResize = startPointerGesture(event, resize, {
        move(next) {
          setHeight(clampDockHeight(startHeight + pointerY - next.clientY));
        },
        end() {
          stopResize = null;
        },
      });
    });
    resize.addEventListener('keydown', (event) => resizeDockFromKey(dock, event, setHeight));

    // Keyed by timeline id. A section outlives its timeline until the end of
    // the task that unregistered it, so a hot update (unregister, then register
    // again, under the same id or a new one) keeps its zoom, pan, collapsed
    // rows and open editor.
    const sections = new Map<string, TimelineSection>();
    const leaving = new Set<string>();
    const sectionHost: TimelineSectionHost = {
      theme: () => options.theme ?? 'system',
      hookName: () => options.hookName ?? 'createDialTimeline',
      onEditorOpen(opened) {
        sections.forEach((section) => {
          if (section !== opened) section.closeEditor();
        });
      },
    };
    const metas = new Map<string, TimelineMeta>();
    let stopped = false;

    function purge() {
      if (stopped) return;
      for (const id of leaving) {
        if (TimelineStore.getTimeline(id)) continue;
        sections.get(id)?.destroy();
        sections.delete(id);
        metas.delete(id);
      }
      leaving.clear();
      renderVisibility();
    }

    function renderVisibility() {
      const hidden = sections.size === 0 || !TimelineUiStore.getVisible();
      if (root.hidden !== hidden) root.hidden = hidden;
      sections.forEach((section) => section.setHidden(hidden));
    }

    function render() {
      const timelines = TimelineStore.getTimelines();
      for (const id of sections.keys()) {
        if (leaving.has(id) || TimelineStore.getTimeline(id)) continue;
        if (!leaving.size) queueMicrotask(purge);
        leaving.add(id);
      }
      let previous: Element | null = null;
      for (const meta of timelines) {
        leaving.delete(meta.id);
        let section = sections.get(meta.id);
        if (!section) {
          // A new section goes in store order, after the one before it. A section
          // already in the dock never moves: a hot update re-registers its timeline
          // at the end of the store, and moving it would drop its focus and any drag.
          section = mountTimelineSection(dock, meta, options.defaultOpen ?? true, sectionHost);
          sections.set(meta.id, section);
          dock.insertBefore(section.element, previous ? previous.nextElementSibling : dock.firstElementChild);
        }
        // The store keeps a meta's identity until it changes: an edit to one timeline leaves the others alone.
        else if (metas.get(meta.id) !== meta) section.setMeta(meta);
        metas.set(meta.id, meta);
        previous = section.element;
      }
      renderVisibility();
    }

    const stopClearance = keepDockClearOfPanels(root);
    const stopController = TimelineUiStore.registerController(visibilityId, controller());
    const stopTimelines = TimelineStore.subscribeGlobal(render);
    const stopVisibility = TimelineUiStore.subscribe(renderVisibility);
    // A hot update can hand a timeline's state to a new generated id: its section follows.
    const stopMoves = DialStore.subscribePanelMoves((from, to) => {
      const section = sections.get(from);
      if (!section || sections.has(to)) return;
      sections.delete(from);
      metas.delete(from);
      sections.set(to, section);
      if (leaving.delete(from)) leaving.add(to);
      section.rebind(to);
    });
    render();

    return {
      refreshOptions() {
        sections.forEach((section) => section.refreshOptions());
      },
      stop() {
        stopped = true;
        stopResize?.(false);
        stopController();
        stopTimelines();
        stopVisibility();
        stopMoves();
        stopClearance();
        leaving.clear();
        sections.forEach((section) => section.destroy());
        sections.clear();
        metas.clear();
        root.replaceChildren();
        root.hidden = true;
      },
    };
  }

  function sync(previous?: DialTimelineOptions) {
    root.dataset.theme = options.theme ?? 'system';
    if (options.productionEnabled === false) {
      active?.stop();
      active = null;
      root.remove();
      return;
    }
    const target = options.target ?? document.body;
    if (root.parentNode !== target) target.append(root);
    if (!active) {
      active = start();
      return;
    }
    TimelineUiStore.updateController(visibilityId, controller());
    if (previous?.theme !== options.theme || previous?.hookName !== options.hookName) active.refreshOptions();
  }
  sync();

  return {
    element: root,
    setVisible(visible) {
      if (!destroyed && active) TimelineUiStore.requestVisible(visible);
    },
    update(next) {
      if (destroyed) return;
      const previous = options;
      options = { ...options, ...next };
      sync(previous);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      active?.stop();
      active = null;
      root.remove();
    },
  };
}
export const DialTimeline = createDialTimelineRoot;
