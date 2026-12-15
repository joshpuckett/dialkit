import { coerceControlValue, isValidTransition, takesWrites, transitionModeOf } from './control-registry';
import { hasChanges, publishValues, revisionOf, type ValueRevision } from './changes';
import { configSignature, declaredControlTypes, parseConfig, sameDeclaration } from './config';
import { PanelStorage, resolvePersistConfig, type PersistConfig, type PersistedPanelState } from './persistence';
import { callListeners, pageSingleton, warnOnce } from './shared';
import { findScrollOnlyTargets, findShortcutTarget, warnShortcutConflicts, type ShortcutSource } from './shortcuts';
import { cloneDialValue, reconcilePresets, reconcileValues, sameDialValue } from './values';
import type {
  ControlMeta,
  DialConfig,
  DialStorePanelOptions,
  DialValue,
  PanelConfig,
  Preset,
  ShortcutConfig,
  TransitionMode,
} from './types';

// Lightweight state store with subscriptions for dialkit. It coordinates: configs
// are read in config.ts, storage is reached through persistence.ts, and shortcuts
// are looked up in shortcuts.ts. What lives here is who is registered, what each
// panel holds, and who hears about it.

type Listener = () => void;
type ActionListener = (action: string) => void;

/** A panel while something has it registered. */
type Registration = ShortcutSource & {
  /** How many callers registered the id. The panel leaves with the last one. */
  count: number;
  /** Tells whether two registrations of the id declare the same config. */
  signature: string;
  /** Registered with `adoptByName`, so its state may follow it to a new id (see `release`). */
  adoptsByName: boolean;
};

/**
 * Everything the store knows about one panel id. A record can outlive its
 * registration (a retained panel keeps its values while unmounted), so every part
 * is optional: undefined means the panel has no such state yet.
 */
type PanelRecord = {
  id: string;
  /** Set while the panel is registered. `getPanel` reads it and nothing else. */
  registration?: Registration;
  /** State stays after the last unregister. Panels with an `id` option or `persist` are retained. */
  retained: boolean;
  /** Declared with an `id` option. Every adapter retains exactly those, but `persist` retains others too. */
  explicitId: boolean;
  persist?: PersistConfig;
  /** Where the panel sits in `getPanels`, so one that re-registers or is adopted keeps its place. */
  order?: number;
  /** Undefined delegates the initial state to DialRoot.defaultOpen. */
  open?: boolean;
  /** The last publication, retained with its values across a remount. */
  revision?: ValueRevision;
  /** The values the config declares, as last registered (or as marked by `markApplied`). */
  defaults?: Record<string, DialValue>;
  /** What the base version holds. */
  baseValues?: Record<string, DialValue>;
  baseName?: string;
  presets?: Preset[];
  /** The selected version: null for the base, undefined when none was ever selected or loaded. */
  activePresetId?: string | null;
};

/** An unregistered panel's state, kept for the rest of the task in case it comes straight back. */
type ReleasedPanel = {
  name: string | undefined;
  kind: 'timeline' | undefined;
  /** Control type by path, to tell a hot-updated declaration from a different one; set when the panel may be adopted by name. */
  controlTypes?: Map<string, ControlMeta['type']>;
  /** Undefined when the id held nothing. */
  record: PanelRecord | undefined;
};

// Stable empty object for unregistered panels (React 19 useSyncExternalStore requirement)
const EMPTY_VALUES: Record<string, DialValue> = Object.freeze({});

class DialStoreClass {
  /** All panel state, by id. */
  private records = new Map<string, PanelRecord>();
  /** Registered panels in registration order, which is the order shortcuts resolve in. */
  private registered = new Set<PanelRecord>();
  /** Persisting panels in the order they began to, which is the order another tab's write reaches them in. */
  private persisting = new Set<PanelRecord>();
  /** State of panels unregistered in the current task, in release order, held out of
   * sight until a re-registration takes it back or the microtask drops it. */
  private released = new Map<string, ReleasedPanel>();
  private nextPanelOrder = 0;

  // Subscriptions are not panel state: a subscriber can arrive before its panel and
  // outlive it, so these stay keyed by id whatever happens to the record.
  private listeners: Map<string, Set<Listener>> = new Map();
  private actionListeners: Map<string, Set<ActionListener>> = new Map();
  private globalListeners: Set<Listener> = new Set();
  private panelOpenListeners = new Set<(panelId: string, open: boolean) => void>();
  private panelMoveListeners = new Set<(from: string, to: string) => void>();

  private panelsSnapshot: PanelConfig[] = [];
  private standardPanelsSnapshot: PanelConfig[] = [];
  private timelinePanelsSnapshot: PanelConfig[] = [];

  private storage = new PanelStorage();

  registerPanel(id: string, name: string, config: DialConfig, shortcuts?: Record<string, ShortcutConfig>, options: DialStorePanelOptions = {}): void {
    const { controls, controlsByPath, defaultValues } = parseConfig(config, shortcuts, options.currentConfig);
    this.restoreReleased(id, name, options, controlsByPath);
    const record = this.record(id);
    if (record.order === undefined) record.order = this.nextPanelOrder++;
    if (record.open === undefined && options.defaultCollapsed !== undefined) {
      record.open = !options.defaultCollapsed;
    }
    const existing = record.registration;
    if (existing && existing.panel.kind !== options.kind) {
      console.warn(
        `[dialkit] Panel id "${id}" cannot be shared by a timeline and a standard panel; ` +
        `the most recent registration controls where it renders.`
      );
    }
    const signature = configSignature(config);
    if (existing && existing.signature !== signature) {
      warnOnce(`Panel id "${id}" is registered with different configs; the most recent one is used. Keep their configs consistent.`);
    }
    const keyChanged = this.configureRetention(record, name, options);

    const persisted = this.loadPersisted(record);
    // Moving to another storage slot replaces what is in memory.
    const moved = keyChanged ? persisted : null;
    // Each saved state is paired with the defaults it was last reconciled against.
    const previous = <T>(fromMoved: T | undefined, fromMemory: T | undefined, fromStorage: T | undefined) =>
      fromMoved !== undefined ? { state: fromMoved, defaults: moved?.defaults }
        : fromMemory !== undefined ? { state: fromMemory, defaults: record.defaults }
          : { state: fromStorage, defaults: persisted?.defaults };

    const previousValues = previous(moved?.values, record.revision?.values, persisted?.values);
    const values = reconcileValues(defaultValues, previousValues.state ?? {}, controlsByPath, previousValues.defaults);

    const previousBaseValues = previous(moved?.baseValues, record.baseValues, persisted?.baseValues ?? persisted?.values);
    const baseValues = reconcileValues(defaultValues, previousBaseValues.state ?? {}, controlsByPath, previousBaseValues.defaults);
    const existingPresets = previous(moved?.presets, record.presets, persisted?.presets);

    const panel: PanelConfig = { id, name, controls, values, shortcuts: shortcuts ?? {}, kind: options.kind };
    record.registration = {
      panel,
      controls: controlsByPath,
      count: (existing?.count ?? 0) + 1,
      signature,
      adoptsByName: Boolean(options.adoptByName),
    };
    this.registered.add(record);
    record.revision = publishValues(values);
    record.baseValues = baseValues;
    record.defaults = defaultValues;

    if (existingPresets.state) {
      record.presets = reconcilePresets(existingPresets.state, defaultValues, controlsByPath, existingPresets.defaults);
    }
    if (moved || (record.activePresetId === undefined && persisted?.activePresetId !== undefined)) {
      record.activePresetId = persisted?.activePresetId ?? null;
    }
    if (persisted?.baseName && (moved || record.baseName === undefined)) {
      record.baseName = persisted.baseName;
    }

    warnShortcutConflicts(this.sources(), id, shortcuts);
    this.persistPanel(record);
    this.notify(id);
    this.notifyGlobal();
  }

  /** Updates a registered panel. An unregistered id stays unregistered: a late
   * update must not bring back a panel nothing is left to release. */
  updatePanel(id: string, name: string, config: DialConfig, shortcuts?: Record<string, ShortcutConfig>, options: DialStorePanelOptions = {}): void {
    const record = this.records.get(id);
    const registration = record?.registration;
    if (!record || !registration) return;
    const existing = registration.panel;

    const { controls, controlsByPath, defaultValues } = parseConfig(config, shortcuts ?? existing.shortcuts, options.currentConfig);
    registration.signature = configSignature(config);
    const moved = this.configureRetention(record, name, options) ? this.loadPersisted(record) : null;
    const previousDefaults = record.defaults;
    const nextValues = moved?.values
      ? reconcileValues(defaultValues, moved.values, controlsByPath, moved.defaults)
      : reconcileValues(defaultValues, existing.values, controlsByPath, previousDefaults);

    registration.panel = { id, name, controls, values: nextValues, shortcuts: shortcuts ?? existing.shortcuts, kind: options.kind ?? existing.kind };
    registration.controls = controlsByPath;
    record.revision = publishValues(nextValues);

    record.baseValues = moved?.baseValues
      ? reconcileValues(defaultValues, moved.baseValues, controlsByPath, moved.defaults)
      : reconcileValues(defaultValues, record.baseValues ?? {}, controlsByPath, previousDefaults);
    record.defaults = defaultValues;
    record.presets = moved?.presets
      ? reconcilePresets(moved.presets, defaultValues, controlsByPath, moved.defaults)
      : reconcilePresets(record.presets ?? [], defaultValues, controlsByPath, previousDefaults);
    if (moved) {
      record.activePresetId = moved.activePresetId ?? null;
      if (moved.baseName) record.baseName = moved.baseName;
    }

    warnShortcutConflicts(this.sources(), id, shortcuts);
    this.persistPanel(record);
    this.notify(id);
    this.notifyGlobal();
  }

  unregisterPanel(id: string): void {
    const record = this.records.get(id);
    const registration = record?.registration;
    if (registration && registration.count > 1) {
      registration.count--;
      return;
    }

    if (record) {
      record.registration = undefined;
      this.registered.delete(record);
    }
    // Keep listener sets: subscribed components can outlive the registration
    // (HMR unregister/re-register of the same id) and must keep receiving
    // notifications. Cleanup happens via unsubscribe closures.
    if (this.listeners.get(id)?.size === 0) this.listeners.delete(id);
    if (this.actionListeners.get(id)?.size === 0) this.actionListeners.delete(id);

    if (!record?.retained) this.release(id, record, registration);

    this.notifyGlobal();
  }

  /**
   * Takes an unretained panel's record out of the store at once, as a real unmount
   * needs, but only frees it after the current task's synchronous work, so a hot
   * update keeps an id-less panel's tuning. React tears effects down and runs them
   * again with the same id (Fast Refresh, StrictMode), which takes the record back by
   * id. Solid, Svelte and Vue unmount every old instance and then mount new ones with
   * new generated ids, so their adapters pass `adoptByName`: such a registration with
   * no state of its own adopts the first panel released with the same option, name and
   * kind whose controls look like the same declaration (one's paths contain the
   * other's, shared paths keep their control type, and at least one is shared), so an
   * edit that adds or removes a control keeps the rest. Several like-named panels pair
   * up in release order. A different component of the same name (a route swap, an
   * `{#if}`/`{:else}`) declares other controls and starts fresh; React, plain JS and
   * Lit never adopt by name, since their ids survive a hot update or the page reloads.
   * Unmount and remount happen in one synchronous run, and a microtask is the
   * shortest window that spans it: a remount in a later task starts fresh, while one
   * in the same run that adopts (a Svelte `{#key}`, a list item replaced by one with
   * the same controls) carries the state over. A React `key` change gets a new id and
   * starts fresh.
   */
  private release(id: string, record: PanelRecord | undefined, registration: Registration | undefined): void {
    const held: ReleasedPanel = {
      name: registration?.panel.name,
      kind: registration?.panel.kind,
      controlTypes: registration?.adoptsByName ? declaredControlTypes(registration.controls) : undefined,
      record,
    };
    this.records.delete(id);
    this.released.delete(id);
    this.released.set(id, held);
    queueMicrotask(() => {
      if (this.released.get(id) === held) this.released.delete(id);
    });
  }

  private restoreReleased(id: string, name: string, options: DialStorePanelOptions, controls: Map<string, ControlMeta>): void {
    let releasedId = this.released.has(id) ? id : undefined;
    // Only a fresh unretained panel adopts another's state; a retained one keeps its own by id.
    const own = this.records.get(id);
    if (!releasedId && options.adoptByName && !options.retainOnUnmount && !options.persist && !own?.registration && !own?.revision) {
      for (const [otherId, released] of this.released) {
        if (released.name !== name || released.kind !== options.kind || !sameDeclaration(released.controlTypes, controls)) continue;
        releasedId = otherId;
        break;
      }
    }
    const held = releasedId && this.released.get(releasedId);
    if (!releasedId || !held) return;
    this.released.delete(releasedId);
    if (held.record) {
      // The id is normally empty and the record simply moves in. Whatever the id did
      // gather meanwhile (a version cleared during the window, a retained panel whose
      // memory another tab reset) keeps the parts the returning record has none of.
      const { id: _id, registration: _registration, retained: _retained, explicitId: _explicitId, ...state } = held.record;
      const returning = Object.fromEntries(Object.entries(state).filter(([, part]) => part !== undefined));
      Object.assign(this.record(id), returning);
    }
    if (releasedId !== id) callListeners(this.panelMoveListeners, releasedId, id);
  }

  /** A panel's state was adopted under a new id (see `release`), so what is keyed by its id elsewhere can follow. */
  subscribePanelMoves(listener: (from: string, to: string) => void): () => void {
    this.panelMoveListeners.add(listener);
    return () => { this.panelMoveListeners.delete(listener); };
  }

  /** Undefined delegates the initial state to DialRoot.defaultOpen. */
  getPanelOpen(panelId: string): boolean | undefined {
    return this.records.get(panelId)?.open;
  }

  isPanelOpen(panelId: string): boolean {
    return this.records.get(panelId)?.open ?? true;
  }

  togglePanelOpen(panelId: string): void {
    this.setPanelOpen(panelId, !this.isPanelOpen(panelId));
  }

  /** Applies a host component's own default; no-op once the panel has state. */
  initPanelOpen(panelId: string, open: boolean): void {
    const record = this.records.get(panelId);
    if (!record?.registration || record.open !== undefined) return;
    record.open = open;
    this.notify(panelId);
  }

  /** Observe open requests so a containing toolkit can reveal its requested panel. */
  subscribePanelOpen(listener: (panelId: string, open: boolean) => void): () => void {
    this.panelOpenListeners.add(listener);
    return () => { this.panelOpenListeners.delete(listener); };
  }

  setPanelOpen(panelId: string, open: boolean): void {
    const record = this.records.get(panelId);
    if (!record?.registration) return;
    if (record.open !== open) {
      record.open = open;
      this.notify(panelId);
    }
    // Repeated open requests still reveal a collapsed containing toolkit.
    callListeners(this.panelOpenListeners, panelId, open);
  }

  updateValue(panelId: string, path: string, value: DialValue): void {
    const registration = this.records.get(panelId)?.registration;
    if (registration && this.writeValue(registration, path, value)) this.commit(panelId, [path]);
  }

  updateValues(panelId: string, updates: Record<string, DialValue>): void {
    const registration = this.records.get(panelId)?.registration;
    if (!registration) return;

    const changed: string[] = [];
    for (const [path, value] of Object.entries(updates)) {
      if (this.writeValue(registration, path, value)) changed.push(path);
    }
    if (changed.length) this.commit(panelId, changed);
  }

  private writeValue({ panel, controls }: Registration, path: string, value: DialValue): boolean {
    const control = controls.get(path);
    if (!control || !takesWrites(control) || !Object.prototype.hasOwnProperty.call(panel.values, path)) return false;
    const next = coerceControlValue(value, control);
    if (next === undefined) {
      warnOnce(`Ignored a value that doesn't fit ${control.type} control "${path}".`);
      return false;
    }
    if (sameDialValue(panel.values[path], next)) return false;
    // Transitions (including their ease arrays) may belong to the caller.
    // A later mutation of the input must never change a published snapshot.
    panel.values[path] = typeof next === 'object' && next === value ? cloneDialValue(next) : next;
    return true;
  }

  resetValues(panelId: string): void {
    const record = this.records.get(panelId);
    const panel = record?.registration?.panel;
    const defaults = record?.defaults;
    if (!record || !panel || !defaults) return;

    this.writeEditsToVersion(panelId);
    panel.values = cloneDialValue(defaults);
    record.baseValues = cloneDialValue(defaults);
    record.activePresetId = null;
    this.commit(panelId);
  }

  getSpringMode(panelId: string, path: string): 'simple' | 'advanced' {
    const mode = this.getTransitionMode(panelId, path);
    if (mode === 'easing') return 'simple';
    return mode;
  }

  getTransitionMode(panelId: string, path: string): TransitionMode {
    const value = this.getPanel(panelId)?.values[path];
    return isValidTransition(value) ? transitionModeOf(value) : 'simple';
  }

  getValue(panelId: string, path: string): DialValue | undefined {
    return this.getPanel(panelId)?.values[path];
  }

  getValues(panelId: string): Record<string, DialValue> {
    // Public snapshots are stable plain objects. Most subscribers only need
    // the edited paths, so don't copy the whole panel until a caller asks.
    const revision = this.records.get(panelId)?.revision;
    if (!revision) return EMPTY_VALUES;
    return revision.snapshot ??= { ...revision.values };
  }

  getPanels(kind?: 'panel' | 'timeline'): PanelConfig[] {
    // Stable reference between global notifications: getSnapshot-style
    // consumers (React useSyncExternalStore, Solid `from`) compare by
    // identity, and a fresh array on every call makes them loop or re-render.
    if (kind === 'panel') return this.standardPanelsSnapshot;
    if (kind === 'timeline') return this.timelinePanelsSnapshot;
    return this.panelsSnapshot;
  }

  getPanel(id: string): PanelConfig | undefined {
    return this.records.get(id)?.registration?.panel;
  }

  subscribe(panelId: string, listener: Listener): () => void {
    if (!this.listeners.has(panelId)) {
      this.listeners.set(panelId, new Set());
    }
    this.listeners.get(panelId)!.add(listener);

    return () => {
      const listeners = this.listeners.get(panelId);
      listeners?.delete(listener);
      if (listeners?.size === 0 && !this.getPanel(panelId)) {
        this.listeners.delete(panelId);
      }
    };
  }

  subscribeGlobal(listener: Listener): () => void {
    this.globalListeners.add(listener);
    return () => this.globalListeners.delete(listener);
  }

  subscribeActions(panelId: string, listener: ActionListener): () => void {
    if (!this.actionListeners.has(panelId)) {
      this.actionListeners.set(panelId, new Set());
    }
    this.actionListeners.get(panelId)!.add(listener);

    return () => {
      const listeners = this.actionListeners.get(panelId);
      listeners?.delete(listener);
      if (listeners?.size === 0 && !this.getPanel(panelId)) {
        this.actionListeners.delete(panelId);
      }
    };
  }

  triggerAction(panelId: string, path: string): void {
    callListeners(this.actionListeners.get(panelId), path);
  }

  saveNewPreset(panelId: string): string {
    const names = [this.getBaseName(panelId), ...this.getPresets(panelId).map(preset => preset.name)];
    const highest = names.reduce((max, name) => {
      // Older saves used "Version N"; both count toward the next number.
      const match = /^(?:V|Version )(\d+)$/.exec(name);
      return match ? Math.max(max, Number(match[1])) : max;
    }, 1);
    return this.savePreset(panelId, `V${highest + 1}`);
  }

  /** Edits made on the selected version go with the new one; the selected version keeps what it held. */
  savePreset(panelId: string, name: string): string {
    const record = this.records.get(panelId);
    const panel = record?.registration?.panel;
    if (!record || !panel) throw new Error(`Panel ${panelId} not found`);

    const id = `preset-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const preset: Preset = {
      id,
      name: this.uniqueVersionName(panelId, name),
      values: cloneDialValue(panel.values),
    };

    record.presets = [...(record.presets ?? []), preset];
    record.activePresetId = id;
    this.commit(panelId);

    return id;
  }

  loadPreset(panelId: string, presetId: string): void {
    const record = this.records.get(panelId);
    const panel = record?.registration?.panel;
    if (!record || !panel) return;

    const preset = (record.presets ?? []).find(p => p.id === presetId);
    if (!preset) return;

    this.writeEditsToVersion(panelId);
    panel.values = cloneDialValue(preset.values);
    record.activePresetId = presetId;
    this.commit(panelId);
  }

  deletePreset(panelId: string, presetId: string): void {
    const record = this.records.get(panelId);
    if (!record?.presets) return;
    const index = record.presets.findIndex(p => p.id === presetId);
    if (index < 0) return;
    const previous = record.presets[index - 1];
    record.presets = record.presets.filter((_, i) => i !== index);

    // The base version precedes the first saved preset in the strip.
    if (record.activePresetId === presetId) {
      record.activePresetId = previous?.id ?? null;
      const panel = record.registration?.panel;
      const values = previous?.values ?? record.baseValues;
      if (panel && values) panel.values = cloneDialValue(values);
    }

    this.commit(panelId);
  }

  /** Rename a saved version. A null presetId renames the base version. */
  renamePreset(panelId: string, presetId: string | null, name: string): void {
    const trimmed = name.trim();
    const record = this.records.get(panelId);
    if (!trimmed || !record?.revision) return;
    if (presetId === null) {
      record.baseName = this.uniqueVersionName(panelId, trimmed, null);
    } else {
      const presets = record.presets ?? [];
      if (!presets.some(p => p.id === presetId)) return;
      const unique = this.uniqueVersionName(panelId, trimmed, presetId);
      record.presets = presets.map(p => p.id === presetId ? { ...p, name: unique } : p);
    }
    this.commit(panelId);
  }

  /** Where a panel's saved versions persist, if they do. */
  getPresetStorage(panelId: string): { key: string; storage: 'localStorage' | 'sessionStorage' } | null {
    const config = this.records.get(panelId)?.persist;
    return config?.presets ? { key: config.key, storage: config.storage } : null;
  }

  /** Display name of the base version (the values before any saved preset). */
  getBaseName(panelId: string): string {
    return this.records.get(panelId)?.baseName ?? 'V1';
  }

  getPresets(panelId: string): Preset[] {
    return this.records.get(panelId)?.presets ?? [];
  }

  getActivePresetId(panelId: string): string | null {
    return this.records.get(panelId)?.activePresetId ?? null;
  }

  clearActivePreset(panelId: string): void {
    // No check that the panel exists: the selection is recorded for any id.
    const record = this.record(panelId);
    const panel = record.registration?.panel;
    this.writeEditsToVersion(panelId);
    if (panel && record.baseValues) panel.values = cloneDialValue(record.baseValues);
    record.activePresetId = null;
    this.commit(panelId);
  }

  /** Whether the visible values differ from what the selected version holds. */
  hasEdits(panelId: string): boolean {
    const record = this.records.get(panelId);
    const held = this.selectedVersionValues(panelId);
    return !!record?.registration && !!record.revision && !!held && hasChanges(record.revision, held);
  }

  /** The values the panel's config declares, as last registered (or as marked by `markApplied`). Read-only. */
  getDefaults(panelId: string): Readonly<Record<string, DialValue>> | undefined {
    return this.records.get(panelId)?.defaults;
  }

  /** Whether the panel was declared with an `id` option, which then names its call site in source. */
  hasExplicitId(panelId: string): boolean {
    return this.records.get(panelId)?.explicitId ?? false;
  }

  /**
   * Values were written into the panel's source. They become its defaults and the
   * selected version's values, so the panel reads as clean for them and the hot
   * update that follows finds every version already reconciled (its previous
   * default is the new one). Other versions keep what they hold, to switch back
   * to and apply again.
   */
  markApplied(panelId: string, written: Record<string, DialValue>, version = this.getActivePresetId(panelId)): void {
    const record = this.records.get(panelId);
    const controls = record?.registration?.controls;
    const defaults = record?.defaults;
    if (!record || !controls || !defaults) return;
    const applied: Record<string, DialValue> = {};
    for (const [path, value] of Object.entries(written)) {
      if (path in defaults && controls.has(path)) applied[path] = cloneDialValue(value);
    }
    record.defaults = { ...defaults, ...applied };
    // Leaving a version already resolved its edits. A delayed write must
    // update the source baseline without overwriting the new selection.
    if (version !== this.getActivePresetId(panelId)) {
      this.commit(panelId);
      return;
    }
    // New objects, as everywhere else, so anything comparing versions by reference sees the change.
    const activeId = record.activePresetId;
    const presets = record.presets;
    if (activeId && presets?.some((preset) => preset.id === activeId)) {
      record.presets = presets.map((preset) => preset.id === activeId
        ? { ...preset, values: { ...preset.values, ...cloneDialValue(applied) } }
        : preset);
    } else if (!activeId) {
      if (record.baseValues) record.baseValues = { ...record.baseValues, ...cloneDialValue(applied) };
    }
    this.commit(panelId);
  }

  /** Make the current edits part of the selected version. Leaving a version does this too. */
  keepEdits(panelId: string): void {
    if (this.writeEditsToVersion(panelId)) this.commit(panelId);
  }

  /** `modifier` is whatever is held; only a shortcut declaring exactly it matches. */
  resolveShortcutTarget(key: string, modifier?: string): {
    panelId: string;
    path: string;
    control: ControlMeta;
  } | null {
    return findShortcutTarget(this.sources(), key, modifier);
  }

  resolveScrollOnlyTargets(): Array<{
    panelId: string;
    path: string;
    control: ControlMeta;
    shortcut: ShortcutConfig;
  }> {
    return findScrollOnlyTargets(this.sources());
  }

  /** The record for an id, made empty when the store has none. */
  private record(id: string): PanelRecord {
    let record = this.records.get(id);
    if (!record) {
      record = { id, retained: false, explicitId: false };
      this.records.set(id, record);
    }
    return record;
  }

  /** Registered panels with their controls, in registration order. */
  private *sources(): IterableIterator<Registration> {
    for (const record of this.registered) {
      if (record.registration) yield record.registration;
    }
  }

  /** What the selected version holds. Edits stay in `panel.values` until the version is left,
   * so saving them as a new version leaves this one as it was. */
  private selectedVersionValues(panelId: string): Record<string, DialValue> | undefined {
    const record = this.records.get(panelId);
    const activeId = record?.activePresetId;
    return activeId
      ? record?.presets?.find(preset => preset.id === activeId)?.values
      : record?.baseValues;
  }

  private writeEditsToVersion(panelId: string): boolean {
    const panel = this.getPanel(panelId);
    const held = this.selectedVersionValues(panelId);
    if (!panel || !held || sameDialValue(panel.values, held)) return false;
    Object.assign(held, cloneDialValue(panel.values));
    return true;
  }

  /** Publish a change: every mutation of panel, preset, or version state ends here,
   * because subscribers learn about all of them from a new snapshot object. */
  private commit(panelId: string, paths?: readonly string[]): void {
    const record = this.records.get(panelId);
    if (record) {
      const panel = record.registration?.panel;
      if (panel) record.revision = publishValues(panel.values, paths);
      this.persistPanel(record, !!paths);
    }
    this.notify(panelId);
  }

  private uniqueVersionName(panelId: string, name: string, renaming?: string | null): string {
    const taken = new Set(this.getPresets(panelId).filter(preset => preset.id !== renaming).map(preset => preset.name));
    if (renaming !== null) taken.add(this.getBaseName(panelId));
    if (!taken.has(name)) return name;
    let suffix = 2;
    while (taken.has(`${name} ${suffix}`)) suffix++;
    return `${name} ${suffix}`;
  }

  /** Reports whether the panel moved to a different storage slot. Leaving `persist`
   * out of the options keeps the current setting; passing it as undefined or false
   * removes it, which is how a host drops the option. */
  private configureRetention(record: PanelRecord, name: string, options: DialStorePanelOptions): boolean {
    const previous = record.persist;
    if (options.retainOnUnmount) record.retained = true;
    record.explicitId = Boolean(options.retainOnUnmount);

    const persistConfig = resolvePersistConfig(record.id, name, options);
    if (persistConfig) {
      record.persist = persistConfig;
      record.retained = true;
      this.persisting.add(record);
      this.storage.listenToOtherTabs(this.handleStorageEvent);
    } else if ('persist' in options) {
      record.persist = undefined;
      this.persisting.delete(record);
    }
    if (options.retainOnUnmount === false && !record.persist) record.retained = false;

    return Boolean(previous && persistConfig &&
      (previous.key !== persistConfig.key || previous.storage !== persistConfig.storage));
  }

  private loadPersisted(record: PanelRecord): PersistedPanelState | null {
    return record.persist ? this.storage.load(record.persist) : null;
  }

  private persistPanel(record: PanelRecord, edit = false): void {
    const values = record.revision?.values;
    if (!record.persist || !values) return;
    this.storage.save(record.persist, {
      values,
      defaults: record.defaults,
      baseValues: record.baseValues,
      presets: record.presets,
      activePresetId: record.activePresetId,
      baseName: record.baseName,
    }, edit);
  }

  /** Another tab saved this panel: show its state rather than overwrite it on our next write. */
  private handleStorageEvent = (event: StorageEvent): void => {
    if (event.newValue === null) return;
    for (const record of this.persisting) {
      if (!record.persist || !this.storage.wroteTo(event, record.persist)) continue;
      const persisted = this.loadPersisted(record);
      if (persisted) this.adoptPersisted(record, persisted);
    }
  };

  private adoptPersisted(record: PanelRecord, persisted: PersistedPanelState): void {
    const { registration, defaults } = record;
    if (!registration || !defaults) {
      // Not mounted: forget the memory copy so the next registration reads storage.
      record.revision = undefined;
      record.baseValues = undefined;
      record.presets = undefined;
      record.activePresetId = undefined;
      record.baseName = undefined;
      return;
    }
    const { panel, controls } = registration;
    // Another tab's untouched values follow this tab's own defaults.
    panel.values = reconcileValues(defaults, persisted.values ?? {}, controls, persisted.defaults);
    record.baseValues = reconcileValues(defaults, persisted.baseValues ?? {}, controls, persisted.defaults);
    record.presets = reconcilePresets(persisted.presets ?? [], defaults, controls, persisted.defaults);
    record.activePresetId = persisted.activePresetId ?? null;
    if (persisted.baseName) record.baseName = persisted.baseName;
    record.revision = publishValues(panel.values);
    this.notify(record.id);
  }

  private notify(panelId: string): void {
    callListeners(this.listeners.get(panelId));
  }

  private notifyGlobal(): void {
    this.panelsSnapshot = [...this.registered]
      .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))
      .flatMap((record) => record.registration?.panel ?? []);
    this.standardPanelsSnapshot = this.panelsSnapshot.filter((panel) => panel.kind !== 'timeline');
    this.timelinePanelsSnapshot = this.panelsSnapshot.filter((panel) => panel.kind === 'timeline');
    callListeners(this.globalListeners);
  }
}

// Singleton instance
export const DialStore = /* @__PURE__ */ pageSingleton('DialStore', () => new DialStoreClass());

/** Internal, synchronous reads only. An independent bundle can own the
 * page's store. Without its edit history use the public snapshot instead. */
export function currentRevision(id: string): ValueRevision {
  const panel = DialStore.getPanel(id);
  const revision = panel && revisionOf(panel.values);
  return revision?.sequence ? revision : revisionOf(DialStore.getValues(id));
}
