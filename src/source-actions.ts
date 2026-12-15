// Save changes and Copy prompt, rendered as plain DOM so every adapter mounts the
// same buttons (like the version gallery). Two layouts:
// - 'toolbar': the panel toolbar. With a source writer, a wide labelled Save
//   changes and a square icon-only Copy prompt, mirroring the gallery row's
//   New version and grid buttons below. Without one, Copy prompt fills the row
//   with its label.
// - 'dock': the timeline dock's icon buttons.
// Wording, icons, timing and state come from source-apply.ts.
//
// Save's face changes in place: its icon moves through idle → saving → saved
// (save-icon.ts) and its label morphs, keeping the letters two labels share
// (morph-text.ts). Copy keeps the clipboard mounted through confirmation.
import type { DialValue } from './store/DialStore';
import { COPY_LABEL, FACE_SWAP, SAVE_LABEL, createSourceApplyControl, getSourceWriter, subscribeSourceWriter } from './source-apply';
import type { SourceActionIcon, SourceActionView, SourceApplyControl } from './source-apply';
import { ICON_APPLY_SOURCE, ICON_CHECK, ICON_CLIPBOARD, ICON_CLOSE } from './icons';
import { morphText } from './morph-text';
import { createSaveIcon, setSaveIconState, type SaveIconState } from './save-icon';
import { element, icon, type Mounted } from './vanilla/dom';

export interface SourceActionsProps {
  panelId: string;
  /** The declaring call named in the Copy prompt: useDialKit, createDialTimeline, ... */
  hookName: string;
  /** Shapes values for the Copy prompt (the timeline dock's normalizeTimelineValuesForCopy). */
  normalizeCopy?: (values: Record<string, DialValue>) => Record<string, DialValue>;
  /** 'toolbar' (default): the panel toolbar row. 'dock': icon buttons. */
  layout?: 'toolbar' | 'dock';
}

const ICONS: Record<SourceActionIcon, readonly string[]> = {
  save: ICON_APPLY_SOURCE,
  clipboard: ICON_CLIPBOARD,
  check: [ICON_CHECK],
  close: [ICON_CLOSE],
};

interface Face {
  key: string;
  layer: HTMLElement;
  /** The icon and label that change in place. */
  live?: { icon: SVGSVGElement; label: HTMLElement };
}

interface ActionButton {
  node: HTMLButtonElement;
  stack: HTMLSpanElement;
  /** The face on show, and the one still leaving if a swap is in progress. */
  face: Face | null;
  leaving: HTMLElement | null;
}

// The clipboard's two text lines pivot into a check inside the original outline.
function copyIcon(checked: boolean) {
  const mark = icon(ICON_CLIPBOARD, 'dialkit-action-icon dialkit-copy-icon');
  mark.dataset.checked = String(checked);
  return mark;
}

const LIVE_KEY = 'live';
const isLive = (view: SourceActionView) => view.icon !== 'close';
const saveIconState = (view: SourceActionView): SaveIconState => (view.icon === 'check' ? 'saved' : view.state === 'saving' ? 'saving' : 'idle');

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Mounts the buttons, and a visually hidden status region, into `host` (styled
 * `display: contents`, so the buttons sit in the host's parent row).
 */
export function mountSourceActions(host: HTMLElement, initial: SourceActionsProps): Mounted<SourceActionsProps> {
  let props = initial;
  const wide = (props.layout ?? 'toolbar') === 'toolbar';
  let control: SourceApplyControl = createSourceApplyControl(props.panelId, () => props);
  let destroyed = false;

  const make = (action: 'save' | 'copy', onClick: () => void): ActionButton => {
    const node = element('button', 'dialkit-action');
    node.dataset.action = action;
    // The version gallery disables these while its grid is open.
    if (wide) node.dataset.versionAction = '';
    const stack = element('span', 'dialkit-action-stack');
    node.append(stack);
    node.addEventListener('click', onClick);
    return { node, stack, face: null, leaving: null };
  };

  const copy = make('copy', () => control.copy());
  let save: ActionButton | null = null;
  const status = element('span', 'dialkit-visually-hidden');
  status.setAttribute('role', 'status');
  host.append(copy.node, status);

  const renderFace = (view: SourceActionView, live: boolean, copyAction: boolean): Face => {
    const layer = element('span', 'dialkit-action-face');
    if (!live) {
      layer.append(icon(ICONS[view.icon], 'dialkit-action-icon'));
      layer.append(element('span', 'dialkit-action-label', view.label));
      return { key: `${view.icon}|${view.label}`, layer };
    }
    const mark = copyAction ? copyIcon(view.icon === 'check') : createSaveIcon('dialkit-action-icon', saveIconState(view));
    const label = element('span', 'dialkit-action-label dialkit-morph');
    layer.append(mark);
    morphText(label, view.label);
    layer.append(label);
    return { key: LIVE_KEY, layer, live: { icon: mark, label } };
  };

  /** Labelled buttons fill the row; icon-only ones are square and named by aria-label. */
  const setShape = (button: ActionButton, labelled: boolean, name: string) => {
    button.node.toggleAttribute('data-wide', labelled);
    if (button.node.getAttribute('aria-label') !== name) button.node.setAttribute('aria-label', name);
  };

  /**
   * Save and Copy update in place. Errors swap icon and label as one
   * group: two layers in one grid cell, only opacity, transform and filter move.
   */
  const setFace = (button: ActionButton, view: SourceActionView, animate: boolean) => {
    const copyAction = button === copy;
    const live = isLive(view);
    if (view.label === SAVE_LABEL || view.label === COPY_LABEL) {
      view = { ...view, label: copyAction ? 'Copy' : 'Save' };
    }

    const key = live ? LIVE_KEY : `${view.icon}|${view.label}`;
    if (button.face?.key === key) {
      const parts = button.face.live;
      if (!parts) return;
      if (copyAction) parts.icon.dataset.checked = String(view.icon === 'check');
      else setSaveIconState(parts.icon, saveIconState(view));
      morphText(parts.label, view.label, animate ? undefined : { duration: 0 });
      return;
    }
    const face = renderFace(view, live, copyAction);
    const next = face.layer;
    const prev = button.face?.layer;
    button.face = face;
    if (!prev || !animate || typeof next.animate !== 'function') {
      button.leaving = null;
      button.stack.replaceChildren(next);
      return;
    }
    // Interrupted: the face already leaving goes now, and the current one leaves from where it is.
    button.leaving?.remove();
    button.leaving = prev;
    prev.setAttribute('aria-hidden', 'true');
    prev.dataset.leaving = '';
    const reduce = reducedMotion();
    const { duration, offset, blur, easing } = FACE_SWAP;
    const away = (direction: 1 | -1): Keyframe => (reduce ? { opacity: 0 } : { opacity: 0, transform: `translateY(${offset * direction}px)`, filter: `blur(${blur}px)` });
    const rest: Keyframe = reduce ? { opacity: 1 } : { opacity: 1, transform: 'translateY(0px)', filter: 'blur(0px)' };
    const now = getComputedStyle(prev);
    const from: Keyframe = reduce ? { opacity: now.opacity } : { opacity: now.opacity, transform: now.transform === 'none' ? 'translateY(0px)' : now.transform, filter: now.filter === 'none' ? 'blur(0px)' : now.filter };
    prev.getAnimations().forEach((animation) => animation.cancel());
    const out = prev.animate([from, away(-1)], { duration, easing, fill: 'forwards' });
    const drop = () => {
      if (button.leaving === prev) button.leaving = null;
      prev.remove();
    };
    out.onfinish = drop;
    out.oncancel = drop;
    button.stack.append(next);
    next.animate([away(1), rest], { duration, easing });
  };

  const setFlag = (node: HTMLElement, name: string, on: boolean) => {
    if (on) node.setAttribute(name, 'true');
    else node.removeAttribute(name);
  };
  const setState = (node: HTMLElement, state: string | undefined) => {
    if (state) node.dataset.state = state;
    else delete node.dataset.state;
  };

  let rendered: ReturnType<SourceApplyControl['view']> | undefined;
  const render = (animate = true) => {
    if (destroyed) return;
    const view = control.view();
    // A slider can publish many edits without changing either button. A writer
    // connection change still forces a render to lay out the new set of buttons.
    if (animate && view === rendered) return;
    rendered = view;
    if (save) {
      setShape(save, wide, SAVE_LABEL);
      setFace(save, view.save, animate);
      setFlag(save.node, 'aria-disabled', view.save.disabled);
      setFlag(save.node, 'aria-busy', view.save.busy);
      setState(save.node, view.save.state);
      if (save.node.title !== view.save.title) save.node.title = view.save.title;
    }
    // Copy is labelled only when it fills the toolbar alone. During an offer its name says what a click copies.
    const copyLabelled = wide && !save;
    setShape(copy, copyLabelled, view.copy.primary ? view.copy.title : COPY_LABEL);
    setFace(copy, view.copy, animate);
    setState(copy.node, view.copy.state);
    copy.node.dataset.fill = !save || view.copy.primary ? 'primary' : 'quiet';
    if (copy.node.title !== view.copy.title) copy.node.title = view.copy.title;
    if (status.textContent !== view.announcement) status.textContent = view.announcement;
  };

  // Save shows while a source writer (the dialkit/vite plugin) is connected; Copy is
  // primary when alone and quiet beside Save.
  const syncWriter = () => {
    if (destroyed) return;
    const connected = getSourceWriter() !== null;
    if (connected && !save) {
      save = make('save', () => control.save());
      // Mounted while the version grid is open: disabled like the rest, as the gallery would.
      if (wide && host.closest('.dialkit-folder')?.hasAttribute('data-version-overview')) save.node.disabled = true;
      host.insertBefore(save.node, copy.node);
    } else if (!connected && save) {
      save.node.remove();
      save = null;
    }
    if (save) save.node.dataset.fill = 'primary';
    render(false);
  };

  syncWriter();
  const stopWriter = subscribeSourceWriter(syncWriter);
  let stopControl = control.subscribe(() => render());

  return {
    update(next) {
      const panelChanged = next.panelId !== props.panelId;
      props = { ...next, layout: props.layout };
      if (!panelChanged) return;
      stopControl();
      control = createSourceApplyControl(props.panelId, () => props);
      stopControl = control.subscribe(() => render());
      render(false);
    },
    destroy() {
      destroyed = true;
      stopWriter();
      stopControl();
      save?.node.remove();
      copy.node.remove();
      status.remove();
    },
  };
}
