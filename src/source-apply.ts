// Save changes and Copy prompt, shared by every adapter's panel toolbar and
// timeline dock. Save sends each value that differs from its source default to
// the dev server's writer, marks what it wrote as the new defaults, and puts
// the rest on the clipboard as the usual Copy prompt. This module also owns
// what both buttons show: words, icons, timing, and the result held across a
// remount or reload. source-actions.ts renders them.
import { DialStore, sameDialValue } from './store/DialStore';
import { hasChanges } from './store/changes';
import { currentRevision } from './store/store';
import { callListeners, pageSingleton } from './store/shared';
import type { ControlMeta, DialValue } from './store/DialStore';
import { buildCopyInstruction, copyText, SAVE_HELPER_HINT } from './copy-instruction';
import { getSourceWriter as getConnectedWriter } from './source-writer';
import type { SourceApplyEdit, SourceApplyRequest, SourceWriter, WireControl } from './source-writer';

export { subscribeSourceWriter } from './source-writer';

/**
 * The connected writer, if this page's store can apply. The store is one per page
 * and shared across DialKit copies, so an older one may lack what Save needs;
 * the writer then counts as absent and Save changes stays hidden.
 */
export function getSourceWriter(): SourceWriter | null {
  const store = DialStore as Partial<typeof DialStore>;
  const capable = typeof store.getDefaults === 'function' && typeof store.markApplied === 'function' && typeof store.hasExplicitId === 'function';
  return capable ? getConnectedWriter() : null;
}

export type SourceApplyStatus =
  | 'applied'   // every value was written
  | 'partial'   // some were written, the rest went to the clipboard (unless `copied` is false)
  | 'copied'    // none were written; the Copy prompt is on the clipboard instead
  | 'failed'    // none were written and the clipboard refused the Copy prompt
  | 'unchanged';// nothing differed from the source

export interface SourceApplySummary {
  status: SourceApplyStatus;
  written: number;
  skipped: Array<{ path: string; reason: string }>;
  /** Whether the skipped values' Copy prompt reached the clipboard. */
  copied: boolean;
  /** The skipped values' Copy prompt when the clipboard refused it, to copy on a later click. */
  copyPrompt?: string;
  /** Where the panel is declared, relative to the project root, when the writer found it. */
  site?: { file: string; line: number };
}

export interface SourceApplyOptions {
  /** The declaring call named in the Copy prompt: useDialKit, createDialTimeline, ... */
  hookName: string;
  /** Shapes values for the Copy prompt, as the timeline dock's Copy does (normalizeTimelineValuesForCopy). */
  normalizeCopy?: (values: Record<string, DialValue>) => Record<string, DialValue>;
}

function sourceEditPaths(panelId: string): string[] {
  const values = DialStore.getValues(panelId);
  const defaults = DialStore.getDefaults(panelId);
  if (!defaults) return [];
  return Object.keys(defaults).filter((path) => path in values && !sameDialValue(values[path], defaults[path]));
}

/** How many values differ from what the source declares; a button disables itself at 0. */
export function countSourceEdits(panelId: string): number {
  return sourceEditPaths(panelId).length;
}

function controlsByPath(controls: ControlMeta[], into = new Map<string, ControlMeta>()): Map<string, ControlMeta> {
  for (const control of controls) {
    into.set(control.path, control);
    if (control.children) controlsByPath(control.children, into);
  }
  return into;
}

function wireControl(control: ControlMeta | undefined): WireControl {
  if (!control) return { type: 'unknown' };
  const { type, min, max, step, options, pad, pathConfig, placeholder, allowGradient } = control;
  const spec = control.spec;
  return { type, min, max, step, options, pad, pathConfig, placeholder, allowGradient, ...(spec && spec.type !== 'monitor' && { spec }) };
}

/** Sends the values as they are now. Save ignores clicks while a request is out (see createSourceApplyControl). */
export async function applyPanelToSource(panelId: string, options: SourceApplyOptions): Promise<SourceApplySummary> {
  const panel = DialStore.getPanel(panelId);
  const defaults = DialStore.getDefaults(panelId);
  const paths = sourceEditPaths(panelId);
  if (!panel || !defaults || !paths.length) return { status: 'unchanged', written: 0, skipped: [], copied: false };

  // Values as sent: what gets marked applied even if the user keeps tuning meanwhile.
  const values = { ...DialStore.getValues(panelId) };
  const version = DialStore.getActivePresetId(panelId);
  const controls = controlsByPath(panel.controls);
  const edits: SourceApplyEdit[] = paths.map((path) => ({
    path,
    value: values[path],
    expected: defaults[path],
    control: wireControl(controls.get(path)),
  }));
  const request: SourceApplyRequest = {
    kind: panel.kind === 'timeline' ? 'timeline' : 'panel',
    name: panel.name,
    ...(DialStore.hasExplicitId(panelId) ? { id: panelId } : {}),
    defaults: { ...defaults },
    edits,
  };

  let written: string[] = [];
  let skipped: SourceApplySummary['skipped'];
  let site: SourceApplySummary['site'];
  const writer = getSourceWriter();
  if (!writer) {
    skipped = paths.map((path) => ({ path, reason: 'no source writer is connected' }));
  } else {
    try {
      const reply = await writer.apply(request);
      const results = new Map((Array.isArray(reply?.results) ? reply.results : []).map((result) => [result.path, result]));
      written = paths.filter((path) => results.get(path)?.status === 'written');
      skipped = paths
        .filter((path) => results.get(path)?.status !== 'written')
        .map((path) => ({ path, reason: results.get(path)?.reason ?? 'nothing to write' }));
      site = reply?.site;
      // Before anything else is awaited: the file's hot update is already on its way,
      // and must find the new defaults in place.
      if (written.length) DialStore.markApplied(panelId, Object.fromEntries(written.map((path) => [path, values[path]])), version);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      skipped = paths.map((path) => ({ path, reason }));
    }
  }

  let copied = false;
  let copyPrompt: string | undefined;
  if (skipped.length) {
    const copyValues = options.normalizeCopy ? options.normalizeCopy(values) : values;
    const prompt = buildCopyInstruction(options.hookName, panel.name, copyValues, skipped.map((entry) => entry.path), values);
    // Safari and Firefox may refuse this, since the click that started the request is
    // long past; Copy prompt then offers the copy on its next click.
    copied = await copyText(prompt);
    if (!copied) copyPrompt = prompt;
    const where = written.length ? `${written.length} saved to source; these were not` : 'Nothing was saved to source';
    const retry = written.length ? 'click Copy prompt to copy them' : 'click Copy prompt to copy all values';
    console.warn(
      `[dialkit] "${panel.name}": ${where}${copied ? ' (copied to the clipboard as a prompt)' : ''}:\n` +
      skipped.map((entry) => `  ${entry.path}: ${entry.reason}`).join('\n') +
      (copied ? '' : `\nThe clipboard refused them; ${retry}, or copy from here:\n\n${prompt}`)
    );
  }

  const status: SourceApplyStatus = written.length
    ? skipped.length ? 'partial' : 'applied'
    : copied ? 'copied' : 'failed';
  return { status, written: written.length, skipped, copied, copyPrompt, site };
}



// ── What the two buttons show ────────────────────────────────────────────────
// Each button reports only its own action: Save never mentions the clipboard.
// When a save puts the values it could not write on the clipboard, Copy prompt
// says so. Every adapter renders these words, icons and timings as they are.

export type SourceActionIcon = 'save' | 'clipboard' | 'check' | 'close';

export const SAVE_LABEL = 'Save changes';
export const SAVE_EMPTY_TITLE = 'No changes to save';
export const SAVING_LABEL = 'Saving…';
export const COPY_LABEL = 'Copy prompt';
/**
 * "Saving…" shows from the click, and for at least this long however quick the
 * write was: time for the icon's arrow to open into two lines (640ms) and for
 * the lines to wipe and retype once (990ms of the 1300ms loop). A slower write
 * keeps the loop going. The motion itself is ".dialkit-save-icon" in theme.css.
 */
export const SAVE_MIN_MS = 1650;
/** Saved, and Copy's Copied after a click. */
export const FEEDBACK_SHORT_MS = 1500;
/** Partly saved, Couldn't save, and Copy's Copied when a save put values on the clipboard. */
export const FEEDBACK_LONG_MS = 2500;
/** How long Copy offers the values the clipboard refused after a save. */
const COPY_OFFER_MS = 10000;
/** The face swap: the old face leaves upwards while the new one arrives from below. */
export const FACE_SWAP = { duration: 180, offset: 4, blur: 2, easing: 'cubic-bezier(0.2, 0, 0, 1)' } as const;

/** A result one button shows for a while before returning to its idle face. */
export interface SourceActionFeedback {
  /** Rendered as the button's data-state. */
  state: 'saved' | 'partial' | 'failed' | 'copied' | 'offer';
  icon: Exclude<SourceActionIcon, 'save'>;
  /** Shown where the button has a label (Save; Copy prompt when it is alone). */
  label: string;
  /** The tooltip; on an icon-only Copy during an offer, also its accessible name. */
  title: string;
  /** In ms. */
  duration: number;
  /**
   * Copy only: the clipboard refused a write after a save, so Copy takes the primary
   * fill and its next click copies `prompt` (the values Save couldn't write) or, with
   * no prompt, the full prompt as a plain click does.
   */
  offer?: { prompt?: string; count: number };
}

/** What a save does to both buttons, and the sentence the status region announces. */
export interface SourceApplyOutcome {
  save: SourceActionFeedback;
  /** Undefined: Copy shows its idle face. */
  copy?: SourceActionFeedback;
  message: string;
}

const countValues = (n: number) => `${n} value${n === 1 ? '' : 's'}`;

export function sourceApplyFeedback(summary: SourceApplySummary): SourceApplyOutcome | null {
  const reasons = summary.skipped.map((entry) => `${entry.path}: ${entry.reason}`).join('\n');
  const into = summary.site ? ` to ${summary.site.file}` : '';
  const skipped = summary.skipped.length;
  const attempted = summary.written + skipped;
  const withReasons = (text: string) => (reasons ? `${text}:\n${reasons}` : text);
  const failed: SourceActionFeedback = { state: 'failed', icon: 'close', label: "Couldn't save", title: withReasons('Nothing could be saved'), duration: FEEDBACK_LONG_MS };
  switch (summary.status) {
    case 'applied': {
      const saved = `Saved ${countValues(summary.written)}${into}`;
      return {
        save: { state: 'saved', icon: 'check', label: 'Saved', title: saved, duration: FEEDBACK_SHORT_MS },
        message: saved,
      };
    }
    case 'partial': {
      const saved = `Saved ${summary.written} of ${countValues(attempted)}${into}`;
      const save: SourceActionFeedback = { state: 'partial', icon: 'check', label: `Saved ${summary.written} of ${attempted}`, title: withReasons(`${saved}. Not saved`), duration: FEEDBACK_LONG_MS };
      if (summary.copyPrompt) {
        const offer = `Copy the ${countValues(skipped)} that couldn't be saved`;
        return {
          save,
          copy: { state: 'offer', icon: 'clipboard', label: `Copy ${skipped}`, title: offer, duration: COPY_OFFER_MS, offer: { prompt: summary.copyPrompt, count: skipped } },
          message: `${saved}. Use Copy prompt to copy the ${countValues(skipped)} that couldn't be saved`,
        };
      }
      const copied = `Copied prompt for ${countValues(skipped)} that couldn't be saved`;
      return {
        save,
        copy: { state: 'partial', icon: 'check', label: `Copied ${skipped}`, title: copied, duration: FEEDBACK_LONG_MS },
        message: `${saved}. ${copied}`,
      };
    }
    case 'copied': {
      const copied = `Copied prompt for ${countValues(skipped)} that couldn't be saved`;
      return {
        save: failed,
        copy: { state: 'copied', icon: 'check', label: 'Copied', title: copied, duration: FEEDBACK_LONG_MS },
        message: `Nothing could be saved. ${copied}`,
      };
    }
    case 'failed':
      return {
        save: failed,
        copy: { state: 'offer', icon: 'clipboard', label: COPY_LABEL, title: 'Nothing could be saved. Copy the prompt', duration: COPY_OFFER_MS, offer: { count: skipped } },
        message: 'Nothing could be saved. Use Copy prompt to copy the values',
      };
    default:
      return null;
  }
}

/** Copy prompt after a plain click. */
export const COPY_DONE_FEEDBACK: SourceActionFeedback = { state: 'copied', icon: 'check', label: 'Copied', title: 'Copied the prompt', duration: FEEDBACK_SHORT_MS };

/** Copy prompt after a click on an offer of the values Save couldn't write. */
export function sourceApplyCopyFeedback(copied: boolean, count: number): SourceActionFeedback {
  return copied
    ? { state: 'copied', icon: 'check', label: `Copied ${count}`, title: `Copied prompt for ${countValues(count)} that couldn't be saved`, duration: FEEDBACK_SHORT_MS }
    : { state: 'failed', icon: 'close', label: "Couldn't copy", title: "The clipboard refused the values; they're in the browser console", duration: FEEDBACK_LONG_MS };
}

// ── Results held per panel ──────────────────────────────────────────────────
// A hot update remounts Solid, Svelte and Vue panels under new generated ids, often
// before the writer's reply arrives, and Lit and plain-JS pages reload outright, so
// the buttons that were clicked may be gone when there is something to show. A
// request's state and both buttons' results are therefore kept per panel name (or
// explicit id), not per button: the buttons that mount next show them, results in
// sessionStorage outlive a reload until they expire, and a Save click while a
// request is out is ignored. Kept once per page, however many copies of DialKit load.
const HELD_KEY = 'dialkit:source-apply-feedback';
type Part = 'save' | 'copy';
type Held = { feedback: SourceActionFeedback; until: number };
type Note = { text: string; until: number };
type Shown = { save?: Held; copy?: Held; message?: Note };
type Request = { busy: boolean; shown: Shown; timers: Partial<Record<keyof Shown, ReturnType<typeof setTimeout>>> };
const held = pageSingleton('sourceActions.v1', () => ({ requests: new Map<string, Request>(), listeners: new Set<() => void>() }));

function heldKey(panelId: string): string | null {
  const panel = DialStore.getPanel(panelId);
  if (!panel) return null;
  return DialStore.hasExplicitId(panelId) ? `id:${panelId}` : `${panel.kind ?? 'panel'}:${panel.name}`;
}

function sessionStore(): Storage | null {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; }
}

const live = (entry: { until?: unknown } | undefined, now: number) => typeof entry?.until === 'number' && entry.until > now;

function readStored(): Record<string, Shown> {
  try {
    const parsed: unknown = JSON.parse(sessionStore()?.getItem(HELD_KEY) ?? '{}');
    return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, Shown> : {};
  } catch { return {}; }
}

/** Keeps unexpired results only, and removes the item once none are left. */
function writeStored(key: string, shown: Shown): void {
  const now = Date.now();
  const all: Record<string, Shown> = {};
  for (const [other, value] of Object.entries({ ...readStored(), [key]: shown })) {
    const kept = Object.fromEntries(Object.entries(value ?? {}).filter(([, part]) => live(part, now)));
    if (Object.keys(kept).length) all[other] = kept;
  }
  try {
    if (Object.keys(all).length) sessionStore()?.setItem(HELD_KEY, JSON.stringify(all));
    else sessionStore()?.removeItem(HELD_KEY);
  } catch { /* storage full or unavailable: the results stay in memory */ }
}

function request(key: string): Request {
  let entry = held.requests.get(key);
  if (entry) return entry;
  entry = { busy: false, shown: {}, timers: {} };
  held.requests.set(key, entry);
  // Results shown before a reload. Read during a render, so it notifies no one.
  const stored = readStored()[key];
  const now = Date.now();
  for (const part of ['save', 'copy'] as const) {
    const value = stored?.[part];
    if (live(value, now) && value?.feedback?.label) keep(key, entry, part, value);
  }
  if (live(stored?.message, now) && typeof stored?.message?.text === 'string') keep(key, entry, 'message', stored.message);
  return entry;
}

function keep<P extends keyof Shown>(key: string, entry: Request, part: P, value: Shown[P]): void {
  clearTimeout(entry.timers[part]);
  entry.shown[part] = value;
  if (value) entry.timers[part] = setTimeout(() => show(key, { [part]: undefined }), value.until - Date.now());
}

type ShownParts = { save?: SourceActionFeedback; copy?: SourceActionFeedback; message?: string };

/** What a panel's buttons show once `parts` are set or cleared at the time `at`. */
function shownWith(entry: Request, parts: ShownParts, at: number): Shown {
  const next: Shown = { ...entry.shown };
  for (const part of ['save', 'copy'] as const) {
    if (!(part in parts)) continue;
    const feedback = parts[part];
    next[part] = feedback && { feedback, until: at + feedback.duration };
  }
  if ('message' in parts) {
    const until = Math.max(next.save?.until ?? 0, next.copy?.until ?? 0, at + FEEDBACK_SHORT_MS);
    next.message = parts.message ? { text: parts.message, until } : undefined;
  }
  return next;
}

/** Sets or clears parts of what a panel's buttons show, and tells every button. */
function show(key: string, parts: ShownParts): void {
  const entry = request(key);
  const next = shownWith(entry, parts, Date.now());
  for (const part of ['save', 'copy', 'message'] as const) {
    if (part in parts) keep(key, entry, part, next[part]);
  }
  writeStored(key, entry.shown);
  callListeners(held.listeners);
}

/** Everything one button renders. */
export interface SourceActionView {
  icon: SourceActionIcon;
  label: string;
  title: string;
  /** Rendered as data-state; absent when idle. */
  state?: string;
  /** Copy only: an offer is waiting, so Copy takes the primary fill. */
  primary?: boolean;
}

export interface SourceActionsView {
  save: SourceActionView & {
    /** Nothing to save: render as aria-disabled (the version gallery owns the real `disabled`). */
    disabled: boolean;
    /** A save is under way (for at least SAVE_MIN_MS): render aria-busy. Clicks are ignored until it shows its result. */
    busy: boolean;
  };
  copy: SourceActionView;
  /** Text for the visually hidden role="status" element. */
  announcement: string;
}

export interface SourceApplyControl {
  /** The current view; the same object until something in it changes. */
  view(): SourceActionsView;
  /** Save changes was clicked. */
  save(): void;
  /** Copy prompt was clicked. Call from the click handler itself: the copy must reach the clipboard inside the click. */
  copy(): void;
  subscribe(listener: () => void): () => void;
}

const sameView = (a: SourceActionsView, b: SourceActionsView) =>
  a.announcement === b.announcement &&
  (['save', 'copy'] as const).every((part) => (Object.keys(a[part]) as (keyof SourceActionsView['save'])[])
    .concat(Object.keys(b[part]) as (keyof SourceActionsView['save'])[])
    .every((field) => (a[part] as SourceActionsView['save'])[field] === (b[part] as SourceActionsView['save'])[field]));

/** The state behind one panel's Save changes and Copy prompt. */
export function createSourceApplyControl(panelId: string, options: () => SourceApplyOptions): SourceApplyControl {
  // The panel can unregister while its request is out; its result still belongs to this name.
  let lastKey: string | null = null;
  const key = () => (lastKey = heldKey(panelId) ?? lastKey);
  let current: SourceActionsView | undefined;
  let offer: SourceActionFeedback | undefined;
  let offerValues: Record<string, DialValue> | undefined;
  const listeners = new Set<() => void>();
  let stop: (() => void) | undefined;

  const face = (feedback: SourceActionFeedback): SourceActionView => ({ icon: feedback.icon, label: feedback.label, title: feedback.title, state: feedback.state, primary: !!feedback.offer });

  const view = (): SourceActionsView => {
    const k = key();
    const entry = k ? request(k) : undefined;
    const saveShown = entry?.shown.save?.feedback;
    const copyShown = entry?.shown.copy?.feedback;
    // A copy offer lasts until the values it was made for change.
    if (copyShown?.offer && copyShown !== offer) {
      offer = copyShown;
      offerValues = DialStore.getValues(panelId);
    }
    const busy = !!entry?.busy;
    const defaults = DialStore.getDefaults(panelId);
    const disabled = !saveShown && !busy && (!defaults || !hasChanges(currentRevision(panelId), defaults));
    const next: SourceActionsView = {
      save: busy
        ? { icon: 'save', label: SAVING_LABEL, title: SAVING_LABEL, state: 'saving', disabled: false, busy: true }
        : saveShown
          ? { ...face(saveShown), disabled: false, busy: false }
          : { icon: 'save', label: SAVE_LABEL, title: disabled ? SAVE_EMPTY_TITLE : SAVE_LABEL, state: disabled ? 'empty' : undefined, disabled, busy: false },
      copy: copyShown ? face(copyShown) : { icon: 'clipboard', label: COPY_LABEL, title: COPY_LABEL, primary: false },
      announcement: entry?.shown.message?.text ?? '',
    };
    if (!current || !sameView(current, next)) current = next;
    return current;
  };

  const emit = () => callListeners(listeners);
  const onValues = () => {
    const k = key();
    const shown = k ? held.requests.get(k)?.shown.copy?.feedback : undefined;
    if (k && shown?.offer && shown === offer && !sameDialValue(offerValues, DialStore.getValues(panelId))) show(k, { copy: undefined });
    else emit();
  };

  return {
    view,
    save() {
      const k = key();
      const entry = k ? request(k) : undefined;
      if (!k || !entry || entry.busy || countSourceEdits(panelId) === 0) return;
      entry.busy = true;
      callListeners(held.listeners);
      // The buttons leave "Saving…" no sooner than this, however quick the write was.
      const showAt = Date.now() + SAVE_MIN_MS;
      let outcome: SourceApplyOutcome | null = null;
      void applyPanelToSource(panelId, options())
        .then((summary) => { outcome = sourceApplyFeedback(summary); })
        .catch((error) => console.error('[dialkit] Save changes failed:', error))
        .finally(() => {
          // Copy shows a saved-for result only when the save involved the clipboard;
          // otherwise an older offer goes, since it was made for other values.
          const staleOffer = !!outcome && !outcome.copy && !!entry.shown.copy?.feedback.offer;
          const parts: ShownParts | null = outcome && { save: outcome.save, ...(outcome.copy || staleOffer ? { copy: outcome.copy } : {}), message: outcome.message };
          const finish = () => {
            entry.busy = false;
            if (parts) show(k, parts);
            else callListeners(held.listeners);
          };
          const wait = showAt - Date.now();
          if (wait <= 0) { finish(); return; }
          // A page that reloads on the write (Lit, plain JS) never reaches the timer:
          // the result is stored now, for the buttons that mount after the reload.
          if (parts) writeStored(k, shownWith(entry, parts, showAt));
          setTimeout(finish, wait);
        });
    },
    copy() {
      const k = key();
      if (!k) return;
      const pending = request(k).shown.copy?.feedback.offer;
      if (pending?.prompt) {
        const prompt = pending.prompt;
        void copyText(prompt).then((copied) => {
          const feedback = sourceApplyCopyFeedback(copied, pending.count);
          show(k, { copy: feedback, message: feedback.title });
        });
        return;
      }
      const panel = DialStore.getPanel(panelId);
      if (!panel) return;
      const { hookName, normalizeCopy } = options();
      const values = DialStore.getValues(panelId);
      const prompt = buildCopyInstruction(hookName, panel.name, normalizeCopy ? normalizeCopy(values) : values);
      void copyText(getSourceWriter() ? prompt : `${prompt}\n\n${SAVE_HELPER_HINT}`).then((copied) => {
        // Refused (no clipboard, or not allowed): nothing changes, as before.
        if (copied) show(k, { copy: COPY_DONE_FEEDBACK, message: COPY_DONE_FEEDBACK.title });
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        held.listeners.add(emit);
        const stopValues = DialStore.subscribe(panelId, onValues);
        stop = () => { held.listeners.delete(emit); stopValues(); };
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) { stop?.(); stop = undefined; }
      };
    },
  };
}
