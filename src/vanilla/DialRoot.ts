import { DialStore, type ControlMeta, type PanelConfig } from '../store/DialStore';
import { currentRevision } from '../store/store';
import type { ValueRevision } from '../store/changes';
import { TimelineStore } from '../store/TimelineStore';
import { TimelineUiStore } from '../store/TimelineUiStore';
import { blockPanelDragClick, clampPanelOffset, getPanelCorner, getPanelDragHandle, getPanelDragOffset, getPanelDragStart, getPanelOriginX, getPanelOriginY, hasPanelDragMoved, type PanelDragOffset } from '../panel-drag';
import { startPointerGesture, type StopGesture } from '../pointer-gesture';
import { renderControls } from './ControlRenderer';
import { mountPanelTools, type PanelTools } from './panel-tools';
import { mountSpeedButton } from './panel-buttons';
import { addFloatingPanel, floatingPanelsChanged } from './floating-panels';
import { mountFolder } from './folder';
import { mountShortcutListener } from './shortcuts';
import { mountTimelineToggleButton } from './timeline/toggle';
import { element, placeNode } from './dom';
import { mountVersionGallery, warnVersionsMenu, type DialVersions } from '../versions/gallery';
import { mountSourceActions } from '../source-actions';
import { DEFAULT_THEME, type DialTheme } from '../theme';
export type { DialTheme };
export type DialPosition = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
export type DialMode = 'popover' | 'inline';
export interface DialRootOptions {
  /** Where the root goes. Popover roots default to `document.body`; an inline root fills this element. */
  target?: HTMLElement;
  position?: DialPosition;
  defaultOpen?: boolean;
  mode?: DialMode;
  theme?: DialTheme;
  /** Plain HTML has no build-mode detection; enabled by default. */
  productionEnabled?: boolean;
  /** @deprecated Ignored: panels always show the version gallery. */
  versions?: DialVersions;
  /** The declaring call named by Save changes and Copy prompt. Framework wrappers pass their own, e.g. `useDialKit`. */
  hookName?: string;
  onOpenChange?: (open: boolean) => void;
}
const DEFAULT_HOOK_NAME = 'createDialKit';
/**
 * The panel toolbar's Save changes (while dialkit/vite is connected) and Copy prompt.
 * `versions` is ignored: panels always show the version gallery.
 */
export function mountPanelToolbar(host: HTMLElement, id: string, hookName = DEFAULT_HOOK_NAME, versions?: DialVersions) {
  void versions;
  const actionsHost = element('span', 'dialkit-actions-host');
  host.append(actionsHost);
  const actions = mountSourceActions(actionsHost, { panelId: id, hookName });
  return {
    update(nextHookName = DEFAULT_HOOK_NAME) {
      actions.update({ panelId: id, hookName: nextHookName });
    },
    destroy() {
      actions.destroy();
      actionsHost.remove();
    }
  };
}

type Folder = ReturnType<typeof mountFolder>;

/** One registered panel. Its body, controls and gallery outlive the folder around them. */
interface PanelView {
  id: string;
  role: 'root' | 'section' | null;
  host: HTMLElement | null;
  folder: Folder | null;
  body: HTMLElement | null;
  toolbar: ReturnType<typeof mountPanelToolbar> | null;
  renderer: ReturnType<typeof renderControls> | null;
  tools: PanelTools | null;
  gallery: ReturnType<typeof mountVersionGallery> | null;
  // What was last rendered, so a store notification that changes none of it writes nothing.
  name: string;
  open: boolean | undefined;
  controls: ControlMeta[] | null;
  revision: ValueRevision | null;
  stop(): void;
}

/**
 * The panel: every registered DialKit panel in one draggable, collapsible card.
 * `update` changes any option in place; a key left out keeps its value and a key
 * set to undefined returns to its default.
 */
export function createDialRoot(initial: DialRootOptions = {}) {
  let options = initial;
  const root = element('div', 'dialkit-root');
  const shell = element('div', 'dialkit-panel');
  const wrapper = element('div', 'dialkit-panel-wrapper');
  shell.append(wrapper);
  root.append(shell);

  const isInline = () => options.mode === 'inline';
  const enabled = () => options.productionEnabled !== false;
  const hookName = () => options.hookName ?? DEFAULT_HOOK_NAME;
  const corner = () => options.position ?? 'top-right';
  // An inline root has no bubble to collapse into, so it always shows its content.
  const defaultOpen = () => isInline() || (options.defaultOpen ?? true);

  // Kept across every update, and while the root is switched off.
  let inline = isInline();
  let activePosition: string = corner();
  let offset: PanelDragOffset | null = null;
  let lastDragOffset: PanelDragOffset | null = null;
  let shellOpen = options.defaultOpen ?? true;
  let wasOpen: boolean | null = null;
  let reported: boolean | null = null;
  let layout: { count: number; open: boolean } | null = null;

  let mounted = false;
  let destroyed = false;
  let stopDrag: StopGesture | null = null;
  let stopStores: (() => void)[] = [];
  let panels: PanelConfig[] = [];
  let timelineCount = 0;
  const views = new Map<string, PanelView>();
  let shellFolder: Folder | undefined;
  let speed: ReturnType<typeof mountSpeedButton> | undefined;
  let placeholder: HTMLElement | undefined;
  let timelineToggle: { node: HTMLElement; stop(): void } | undefined;

  const setOffset = (next: PanelDragOffset | null) => {
    offset = next;
    if (inline) {
      delete shell.dataset.position;
      delete shell.dataset.originX;
      delete shell.dataset.originY;
      Object.assign(shell.style, { left: '', top: '', right: '', bottom: '' });
      return;
    }
    if (offset) {
      delete shell.dataset.position;
      Object.assign(shell.style, { left: `${offset.x}px`, top: `${offset.y}px`, right: 'auto', bottom: 'auto' });
    }
    else {
      shell.dataset.position = activePosition;
      Object.assign(shell.style, { left: '', top: '', right: '', bottom: '' });
    }
    shell.dataset.originX = getPanelOriginX(activePosition, offset);
    shell.dataset.originY = getPanelOriginY(activePosition, offset);
    floatingPanelsChanged();
  };
  const applyMode = () => {
    root.dataset.mode = shell.dataset.mode = inline ? 'inline' : 'popover';
    setOffset(offset);
  };
  root.dataset.theme = options.theme ?? DEFAULT_THEME;
  applyMode();

  const isVisible = () => panels.length > 0 || timelineCount > 0;
  // One home per layout: a lone panel is its own root, everything else is the shell.
  const rootOpen = () => inline || (panels.length === 1 ? DialStore.getPanelOpen(panels[0].id) ?? defaultOpen() : shellOpen);
  // Runs before views mount, so a carried state beats a panel's own default.
  function carryOpenAcrossLayouts() {
    if (!isVisible() || !layout || layout.count === panels.length || layout.open === rootOpen())
      return;
    if (panels.length !== 1)
      shellOpen = layout.open;
    else if (layout.count > 1)
      DialStore.setPanelOpen(panels[0].id, layout.open);
    else if (DialStore.getPanelOpen(panels[0].id) === undefined)
      DialStore.initPanelOpen(panels[0].id, layout.open);
  }
  function settleOpen() {
    if (!mounted || !isVisible())
      return;
    const open = rootOpen();
    if (layout) {
      layout.count = panels.length;
      layout.open = open;
    }
    else
      layout = { count: panels.length, open };
    // Snap to a corner on open, and restore the dragged position on close.
    if (wasOpen !== null && wasOpen !== open && !inline) {
      if (open) {
        lastDragOffset = offset ?? lastDragOffset;
        activePosition = offset ? getPanelCorner(corner(), offset) : corner();
        setOffset(null);
      }
      else if (offset)
        lastDragOffset = offset;
      else if (lastDragOffset)
        setOffset(lastDragOffset);
    }
    wasOpen = open;
    const changed = reported !== null && reported !== open;
    reported = open;
    if (changed)
      options.onOpenChange?.(open);
  }

  const shellProps = () => ({ title: 'DialKit', open: inline || shellOpen, isRoot: true, inline, onOpenChange: setShellOpen });
  function setShellOpen(open: boolean) {
    shellOpen = open;
    shellFolder?.update(shellProps());
    settleOpen();
  }

  const folderProps = (view: PanelView) => ({
    title: view.name,
    open: view.open,
    isRoot: view.role === 'root',
    isSection: view.role === 'section',
    inline: view.role === 'root' && inline,
    onOpenChange: (open: boolean) => DialStore.setPanelOpen(view.id, open),
  });
  const openOf = (view: PanelView) => view.role === 'root' && inline ? true : DialStore.getPanelOpen(view.id);

  /** A store notification for one panel: forward only what changed. */
  function syncView(view: PanelView) {
    const panel = DialStore.getPanel(view.id);
    if (!panel || !view.folder)
      return;
    const revision = currentRevision(view.id);
    if (panel.controls !== view.controls || revision !== view.revision) {
      view.controls = panel.controls;
      view.revision = revision;
      view.renderer?.update({ panelId: view.id, controls: panel.controls, values: revision.values });
    }
    const open = openOf(view);
    if (panel.name !== view.name || open !== view.open) {
      view.name = panel.name;
      view.open = open;
      view.folder.update(folderProps(view));
      view.tools?.attach(view.folder.header, panel.name);
    }
    if (view.role === 'root')
      settleOpen();
  }

  /** Gives a panel its folder for the current layout. A panel that changes role keeps its body. */
  function attachView(panel: PanelConfig, role: 'root' | 'section', host: HTMLElement, rebuild: boolean) {
    let view = views.get(panel.id);
    if (!view) {
      const created: PanelView = {
        id: panel.id, role: null, host: null, folder: null, body: null, toolbar: null, renderer: null, gallery: null, tools: null,
        name: panel.name, open: undefined, controls: null, revision: null,
        stop: DialStore.subscribe(panel.id, () => syncView(created)),
      };
      views.set(panel.id, view = created);
    }
    if (view.role === role && view.host === host && !rebuild)
      return view;
    DialStore.initPanelOpen(panel.id, role === 'root' ? defaultOpen() : true);
    const previous = view.folder;
    view.role = role;
    view.host = host;
    view.name = DialStore.getPanel(panel.id)?.name ?? panel.name;
    view.open = openOf(view);
    view.toolbar?.destroy();
    view.folder = mountFolder(host, folderProps(view), view.body ? { body: view.body } : {});
    view.folder.folder.classList.add('dialkit-panel-controls');
    view.folder.toolbar.classList.add('dialkit-panel-actions');
    view.toolbar = mountPanelToolbar(view.folder.toolbar, panel.id, hookName());
    view.tools ??= mountPanelTools(panel.id, view.folder.body);
    view.tools.attach(view.folder.header, view.name);
    if (view.gallery) placeNode(view.folder.toolbar, view.gallery.element);
    previous?.destroy();
    if (!view.body) {
      view.body = view.folder.body;
      view.controls = DialStore.getPanel(panel.id)?.controls ?? panel.controls;
      view.revision = currentRevision(panel.id);
      view.renderer = renderControls(view.body, { panelId: panel.id, controls: view.controls, values: view.revision.values }, view.tools);
      view.gallery = mountVersionGallery(view.folder.toolbar, { panelId: panel.id, theme: options.theme });
    }
    return view;
  }
  function destroyView(view: PanelView) {
    view.stop();
    view.toolbar?.destroy();
    view.gallery?.destroy();
    view.tools?.destroy();
    view.renderer?.destroy();
    view.folder?.destroy();
    views.delete(view.id);
  }

  /** The timeline toggle sits in whichever toolbar belongs to the root. */
  function syncTimelineToggle(host: HTMLElement | undefined) {
    if (host) {
      speed ??= mountSpeedButton();
      if (speed.element.parentElement !== host) host.prepend(speed.element);
    } else {
      speed?.destroy();
      speed = undefined;
    }
    if (!host || !timelineCount) {
      timelineToggle?.stop();
      timelineToggle?.node.remove();
      timelineToggle = undefined;
      return;
    }
    if (!timelineToggle) {
      // One toggle everywhere: label, pressed state and press spring live with the dock.
      const toggle = mountTimelineToggleButton(host);
      timelineToggle = { node: toggle.element, stop: toggle.destroy };
    }
    if (timelineToggle.node.parentNode !== host || timelineToggle.node.nextSibling)
      placeNode(host, timelineToggle.node);
  }

  /**
   * Brings the DOM in line with the registered panels. Panels are matched by id:
   * one that stays keeps its controls, focus and folder state, whatever arrives
   * or leaves around it. `rebuild` replaces the folders themselves (a mode change).
   */
  function render(rebuild = false) {
    if (!mounted)
      return;
    panels = DialStore.getPanels('panel');
    // Timeline panels render in the dock, so they only add a toggle while one is mounted.
    timelineCount = TimelineUiStore.hasDock() ? TimelineStore.getTimelines().length : 0;
    carryOpenAcrossLayouts();
    const visible = isVisible();
    root.style.display = visible ? '' : 'none';
    shell.dataset.multiple = String(panels.length > 1);
    for (const view of [...views.values()]) {
      if (!panels.some(panel => panel.id === view.id))
        destroyView(view);
    }
    if (visible && panels.length !== 1) {
      if (!shellFolder || rebuild) {
        const previous = shellFolder;
        shellFolder = mountFolder(wrapper, shellProps(), previous ? { body: previous.body } : {});
        previous?.destroy();
      }
      const body = shellFolder.body;
      if (!panels.length && !placeholder)
        body.append(placeholder = element('div', 'dialkit-timeline-toolkit-only', 'Timeline'));
      else if (panels.length && placeholder) {
        placeholder.remove();
        placeholder = undefined;
      }
      // Sections follow the store's panel order; one already in place is not touched.
      let cursor: ChildNode | null = null;
      for (let index = panels.length - 1; index >= 0; index--) {
        const node = attachView(panels[index], 'section', body, false).folder!.element;
        placeNode(body, node, cursor);
        cursor = node;
      }
      syncTimelineToggle(shellFolder.toolbar);
    }
    else {
      const view = visible ? attachView(panels[0], 'root', wrapper, rebuild) : undefined;
      shellFolder?.destroy();
      shellFolder = undefined;
      placeholder = undefined;
      syncTimelineToggle(view?.folder?.toolbar);
    }
    settleOpen();
    floatingPanelsChanged();
  }

  const onResize = () => {
    if (inline)
      return;
    if (offset)
      setOffset(clampPanelOffset(offset, shell.getBoundingClientRect().width));
    if (lastDragOffset)
      lastDragOffset = clampPanelOffset(lastDragOffset);
  };
  shell.addEventListener('pointerdown', event => {
    if (inline)
      return;
    const handle = getPanelDragHandle(event.target, shell);
    if (!handle || stopDrag)
      return;
    const start = getPanelDragStart(event.clientX, event.clientY, shell);
    const startOffset = offset;
    let moved = false;
    stopDrag = startPointerGesture(event, handle, {
      move(next) {
        if (!moved && !hasPanelDragMoved(start, next.clientX, next.clientY))
          return;
        moved = true;
        setOffset(getPanelDragOffset(start, next.clientX, next.clientY));
      },
      end(cancelled) {
        stopDrag = null;
        if (!moved)
          return;
        if (cancelled)
          setOffset(startOffset);
        // A drag must not also count as a click that toggles the panel.
        else
          blockPanelDragClick(handle);
      },
    });
  });

  // Off means off: nothing is in the document, nothing subscribes and nothing fires.
  function mount() {
    if (mounted || destroyed)
      return;
    mounted = true;
    (options.target ?? document.body).append(root);
    const shortcuts = mountShortcutListener();
    window.addEventListener('resize', onResize);
    const update = () => render();
    stopStores = [
      DialStore.subscribeGlobal(update),
      TimelineStore.subscribeGlobal(update),
      TimelineUiStore.subscribe(update),
      // Requests to open a panel also reveal the shell it sits in.
      DialStore.subscribePanelOpen((id, open) => {
        if (open && panels.length > 1 && panels.some(panel => panel.id === id))
          setShellOpen(true);
      }),
      () => window.removeEventListener('resize', onResize),
      () => shortcuts.destroy(),
      addFloatingPanel(shell, () => mounted && isVisible() && rootOpen()),
    ];
    render();
  }
  function unmount() {
    if (!mounted)
      return;
    mounted = false;
    stopDrag?.(false);
    stopStores.forEach(stop => stop());
    stopStores = [];
    syncTimelineToggle(undefined);
    [...views.values()].forEach(destroyView);
    shellFolder?.destroy();
    shellFolder = undefined;
    placeholder = undefined;
    panels = [];
    timelineCount = 0;
    // The next mount starts a new run of open-state reports.
    reported = null;
    root.remove();
  }

  if (enabled()) {
    warnVersionsMenu(options.versions);
    mount();
  }
  return {
    element: root,
    /** Changes options in place: the panel keeps its DOM, its dragged position and its open state. */
    update(next: DialRootOptions = {}) {
      if (destroyed)
        return;
      const previous = options;
      options = { ...previous, ...next };
      if (enabled())
        warnVersionsMenu(options.versions);
      const theme = options.theme ?? DEFAULT_THEME;
      if (root.dataset.theme !== theme) {
        root.dataset.theme = theme;
        views.forEach(view => view.gallery?.update({ panelId: view.id, theme: options.theme }));
      }
      if (options.hookName !== previous.hookName)
        views.forEach(view => view.toolbar?.update(hookName()));
      // A panel that was dragged stays where it was put; otherwise it follows its corner.
      if (options.position !== previous.position && !offset && !lastDragOffset) {
        activePosition = corner();
        setOffset(null);
      }
      const modeChanged = isInline() !== inline;
      if (modeChanged) {
        stopDrag?.(true);
        inline = isInline();
        applyMode();
      }
      if (!enabled()) {
        unmount();
        return;
      }
      if (!mounted) {
        mount();
        return;
      }
      if (options.target !== previous.target)
        placeNode(options.target ?? document.body, root);
      if (modeChanged)
        render(true);
    },
    destroy() {
      if (destroyed)
        return;
      unmount();
      destroyed = true;
      root.remove();
    }
  };
}
export const DialRoot = createDialRoot;
