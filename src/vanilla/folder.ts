import { activateOnKey } from '../control-keyboard';
import { createPanelSectionTransition, observePanelHeader } from '../panel-size';
import { COLLAPSED_PANEL_SIZE, PANEL_WIDTH } from '../panel-drag';
import { startPointerGesture, type StopGesture } from '../pointer-gesture';
import { ICON_CLOSE, ICON_CHEVRON, ICON_PANEL, iconStroke } from '../icons';
import { element, icon, placeNode, svg } from './dom';
import { createSpringValue } from './animation';
import { springFromRest } from './springs';
import { createPanelMorph } from './panel-morph';

export interface FolderProps {
  title: string;
  defaultOpen?: boolean;
  /** Controls the folder. Leave undefined to let it keep its own state. */
  open?: boolean;
  /** The panel itself: a draggable card that collapses to a bubble. Fixed at mount. */
  isRoot?: boolean;
  /** A registered panel inside a multi-panel root. Fixed at mount. */
  isSection?: boolean;
  /** A root that fills its host and never collapses. Fixed at mount. */
  inline?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** Lets a new folder take over the body of the one it replaces, so what is inside keeps its DOM and state. */
export interface FolderAdoption {
  body?: HTMLElement;
  /**
   * The host becomes the folder element instead of holding it, so folders a framework
   * renders side by side are true siblings and share dividers. Not for the root panel.
   */
  host?: boolean;
}

const FOLD_SPRING = { visualDuration: 0.35, bounce: 0.1 };
const CHEVRON_SPRING = { visualDuration: 0.35, bounce: 0.15 };
const PRESS_SPRING = { visualDuration: 0.15, bounce: 0.3 };
const PRESS_SCALE = 0.9;

const OPEN_PANEL = { width: `${PANEL_WIDTH}px`, height: 'auto', maxHeight: 'calc(100dvh - 32px)', borderRadius: '14px', boxShadow: 'var(--dial-shadow)', overflowX: 'hidden', overflowY: 'auto', cursor: '' };
const COLLAPSED_PANEL = { width: `${COLLAPSED_PANEL_SIZE}px`, height: `${COLLAPSED_PANEL_SIZE}px`, maxHeight: `${COLLAPSED_PANEL_SIZE}px`, borderRadius: '50%', boxShadow: 'var(--dial-shadow-collapsed)', overflowX: 'hidden', overflowY: 'hidden', cursor: 'pointer' };

export function mountFolder(host: HTMLElement, initial: FolderProps, adopt: FolderAdoption = {}) {
  let props = initial;
  const isRoot = !!props.isRoot;
  const isSection = !isRoot && !!props.isSection;
  const inline = isRoot && !!props.inline;
  let open = props.open ?? props.defaultOpen ?? true;

  const folderClass = `dialkit-folder${isRoot ? ' dialkit-folder-root' : isSection ? ' dialkit-folder-section' : ''}`;
  // What an adopted host looked like, to hand it back unchanged.
  const adopted = adopt.host && !isRoot ? { className: host.className, style: host.getAttribute('style') } : null;
  const folder = adopted ? host : element('div', folderClass);
  if (adopted)
    host.classList.add(...folderClass.split(' '));
  const header = element('div', `dialkit-folder-header${isRoot ? ' dialkit-panel-header' : ''}`);
  const top = element('div', 'dialkit-folder-header-top');
  const titleRow = element('div', 'dialkit-folder-title-row');
  const title = element('span', `dialkit-folder-title${isRoot ? ' dialkit-folder-title-root' : ''}`);
  const titleNode = document.createTextNode(props.title);
  title.append(titleNode);
  titleRow.append(title);
  top.append(titleRow);
  top.setAttribute('aria-label', props.title);
  if (!inline) {
    top.setAttribute('role', 'button');
    top.tabIndex = 0;
  }
  const glyph = icon(isRoot ? [] : ICON_CHEVRON, isRoot ? 'dialkit-panel-icon' : 'dialkit-folder-icon');
  if (!inline)
    top.append(glyph);
  const toolbar = element('div', isRoot ? 'dialkit-panel-toolbar' : 'dialkit-panel-section-toolbar');
  header.append(top);
  if (isSection) {
    const toolbarClip = element('div', 'dialkit-panel-section-toolbar-clip');
    toolbarClip.append(toolbar);
    header.append(toolbarClip);
  }
  else if (isRoot)
    header.append(toolbar);
  const content = element('div', 'dialkit-folder-content');
  const body = adopt.body ?? element('div', 'dialkit-folder-inner');
  if (!adopt.body)
    content.append(body);
  folder.append(header, content);
  const node = isRoot ? element('div', `dialkit-panel-inner${inline ? ' dialkit-panel-inline' : ''}`) : folder;
  if (isRoot) {
    node.tabIndex = -1;
    node.append(folder);
  }
  if (!adopted)
    host.append(node);
  // Adopted once this folder is in the document, so the move can keep focus inside the body.
  if (adopt.body)
    placeNode(content, body);

  // A plain folder springs its height; closed, it leaves layout and the tab order.
  let priming = false;
  const finishFold = () => {
    delete content.dataset.folding;
    content.style.height = '';
    content.style.display = open ? '' : 'none';
  };
  const height = createSpringValue(0, next => {
    if (priming || height.isAnimating())
      content.style.height = `${Math.max(0, next)}px`;
    else
      finishFold();
  }, FOLD_SPRING, 0.5);
  const fold = () => {
    content.dataset.folding = 'true';
    content.inert = !open;
    if (!height.isAnimating()) {
      // Start from where the content is: nothing when closed, its full height when open.
      const from = open ? 0 : content.offsetHeight;
      content.style.display = '';
      priming = true;
      height.jump(from);
      priming = false;
    }
    springFromRest(height, open ? body.offsetHeight : 0);
    if (!height.isAnimating())
      finishFold();
  };

  const rotation = createSpringValue(open ? 180 : 0, degrees => {
    glyph.style.transform = degrees === 0 ? '' : `rotate(${degrees}deg)`;
  }, CHEVRON_SPRING, 0.2);

  // The collapsed bubble gives under the pointer, and springs back as the panel opens.
  let stopPress: StopGesture | null = null;
  const press = createSpringValue(1, scale => {
    node.style.transform = scale === 1 ? '' : `scale(${scale})`;
  }, PRESS_SPRING, 0.001);

  const drawPanelIcon = (target: SVGElement, expanded: boolean) => {
    // Open: the close icon. Closed: the panel, its tracks filled and its knobs filled and stroked.
    target.setAttribute('stroke-width', String(iconStroke(expanded ? ICON_CLOSE : [])));
    target.replaceChildren(...(expanded
      ? [svg('path', { d: ICON_CLOSE })]
      : [svg('path', { d: ICON_PANEL.path, fill: 'currentColor', stroke: 'none' }), ...ICON_PANEL.circles.map(circle => svg('circle', { ...circle, fill: 'currentColor' }))]));
  };

  // data-collapsed is the requested state. The bubble layout only takes
  // over once the shared surface has contracted around its icon.
  const layout = (expanded: boolean) => {
    drawPanelIcon(glyph, expanded);
    titleRow.style.display = toolbar.style.display = content.style.display = expanded ? '' : 'none';
    node.toggleAttribute('data-bubble', !expanded);
    if (!inline) Object.assign(node.style, expanded ? OPEN_PANEL : COLLAPSED_PANEL);
  };
  let morph: ReturnType<typeof createPanelMorph> | undefined;
  if (isRoot && !inline) {
    const badge = icon([], 'dialkit-morph-badge');
    drawPanelIcon(badge, false);
    morph = createPanelMorph(node, folder, badge, open, layout);
  }

  let sectionTransition: ReturnType<typeof createPanelSectionTransition> | undefined;
  /** Shows the current `open`. `animate` is false for the first paint. */
  const showOpen = (animate: boolean) => {
    folder.dataset.open = String(open);
    top.setAttribute('aria-expanded', String(open));
    if (isRoot) {
      content.inert = toolbar.inert = !open;
      if (animate && morph) {
        press.stop();
        morph.change(open);
      } else layout(open);
      node.dataset.collapsed = String(!open);
      return;
    }
    if (animate)
      springFromRest(rotation, open ? 180 : 0);
    else
      rotation.jump(open ? 180 : 0);
    if (isSection)
      sectionTransition?.setOpen(open);
    else if (animate)
      fold();
    else {
      content.inert = !open;
      finishFold();
    }
  };

  const toggle = () => {
    if (inline)
      return;
    const next = !open;
    // A folder given `open` is its owner's: it asks, and shows what `update` brings back.
    if (props.open === undefined) {
      open = next;
      showOpen(true);
    }
    props.onOpenChange?.(next);
  };
  header.addEventListener('click', event => {
    // Deleting a version detaches its button before the click bubbles here.
    // The original event path still identifies the toolbar.
    if (event.composedPath().includes(toolbar))
      return;
    // The collapsed bubble's own click handler must not toggle a second time.
    event.stopPropagation();
    toggle();
  });
  top.addEventListener('keydown', event => activateOnKey(event, toggle));
  if (isRoot && !inline) {
    node.addEventListener('click', () => {
      if (!open)
        toggle();
    });
    node.addEventListener('pointerdown', event => {
      if (open || stopPress || node.hasAttribute('data-morphing'))
        return;
      stopPress = startPointerGesture(event, null, {
        end() {
          stopPress = null;
          springFromRest(press, 1);
        },
      });
      if (stopPress)
        springFromRest(press, PRESS_SCALE);
    });
  }

  showOpen(false);
  if (isSection)
    sectionTransition = createPanelSectionTransition(folder, open);
  const stopHeader = isRoot ? observePanelHeader(folder) : undefined;
  return {
    element: node,
    folder,
    header,
    /** Where the folder's children go. */
    body,
    toolbar,
    update(next: FolderProps) {
      const previous = props;
      props = next;
      if (next === previous)
        return;
      if (next.title !== previous.title) {
        titleNode.data = next.title;
        top.setAttribute('aria-label', next.title);
      }
      const nextOpen = next.open ?? open;
      if (nextOpen !== open) {
        open = nextOpen;
        showOpen(true);
      }
    },
    destroy() {
      stopPress?.(false);
      height.stop();
      rotation.stop();
      press.stop();
      morph?.finish();
      stopHeader?.();
      sectionTransition?.destroy();
      if (!adopted) {
        node.remove();
        return;
      }
      header.remove();
      content.remove();
      host.className = adopted.className;
      if (adopted.style === null)
        host.removeAttribute('style');
      else
        host.setAttribute('style', adopted.style);
      delete host.dataset.open;
    },
  };
}
