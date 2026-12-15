import { warnOnce } from './shared';
import type { DialStorePanelOptions, DialValue, Preset } from './types';

// Saving a panel to localStorage or sessionStorage and reading it back: the stored
// format, the move from 2.1's keys, and hearing about writes from other tabs.

/** Where and how much of a panel is saved, resolved from its `persist` option. */
export type PersistConfig = {
  key: string;
  storage: 'localStorage' | 'sessionStorage';
  presets: boolean;
  legacyKey?: string;
};

export type PersistedPanelState = {
  version: 1;
  values?: Record<string, DialValue>;
  baseValues?: Record<string, DialValue>;
  presets?: Preset[];
  activePresetId?: string | null;
  baseName?: string;
  /** The config defaults when this was saved, so an untouched value can follow a new default. Older saves lack it. */
  defaults?: Record<string, DialValue>;
};

/** What a panel holds in memory when it is saved. Only `values` is always there. */
export type PanelStateToSave = {
  values: Record<string, DialValue>;
  defaults: Record<string, DialValue> | undefined;
  baseValues: Record<string, DialValue> | undefined;
  presets: Preset[] | undefined;
  activePresetId: string | null | undefined;
  baseName: string | undefined;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function resolvePersistConfig(id: string, name: string, options: DialStorePanelOptions): PersistConfig | null {
  const { persist } = options;
  if (!persist) return null;
  const settings = typeof persist === 'object' ? persist : {};
  let key = settings.key;
  let legacyKey: string | undefined;
  if (!key) {
    // A generated id changes with the component tree, so it can't name saved data.
    if (options.retainOnUnmount === false) {
      warnOnce(`Panel "${name}" uses persist without an id, so it saves under its name. Pass a stable id to keep two "${name}" panels apart.`);
      key = `dialkit:${name}`;
      if (options.legacyId) legacyKey = `dialkit:${options.legacyId}`;
    } else {
      key = `dialkit:${id}`;
    }
  }
  return {
    key,
    storage: settings.storage ?? 'localStorage',
    presets: settings.presets ?? true,
    legacyKey,
  };
}

function getStorage(kind: 'localStorage' | 'sessionStorage'): Storage | null {
  if (typeof globalThis === 'undefined' || !('window' in globalThis)) {
    return null;
  }

  try {
    return kind === 'sessionStorage'
      ? globalThis.window?.sessionStorage ?? null
      : globalThis.window?.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Moves what 2.1 saved under a generated id to the panel's key, so it loads once and can't come back stale later. */
function moveLegacyData(storage: Storage, config: PersistConfig): string | null {
  const legacyKey = config.legacyKey;
  const raw = legacyKey ? storage.getItem(legacyKey) : null;
  if (!legacyKey || !raw) return null;
  try {
    storage.setItem(config.key, raw);
    const thumbnails = storage.getItem(`${legacyKey}:thumbnails`);
    if (thumbnails) storage.setItem(`${config.key}:thumbnails`, thumbnails);
    storage.removeItem(legacyKey);
    storage.removeItem(`${legacyKey}:thumbnails`);
  } catch {
    // Storage is full: use the old data now and leave it where it is.
  }
  return raw;
}

/** One store's link to web storage. The store owns one, so every copy of DialKit on the page shares what it knows. */
export class PanelStorage {
  /** Storage keys holding data from a newer DialKit, which this one must not overwrite. */
  private frozenKeys = new Set<string>();
  private listening = false;
  // The live record is replaced on re-registration, version loads and
  // cross-tab adoption. Metadata changes always rebuild this prefix too.
  private savedVersions = new WeakMap<PanelStateToSave['values'], string>();

  /** What is saved for a panel, in a shape this version understands. Null when there is nothing usable. */
  load(config: PersistConfig): PersistedPanelState | null {
    const storage = getStorage(config.storage);
    if (!storage) return null;

    try {
      const raw = storage.getItem(config.key) ?? moveLegacyData(storage, config);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) return null;
      if (parsed.version !== 1) {
        if (typeof parsed.version === 'number' && parsed.version > 1) {
          this.frozenKeys.add(config.key);
          warnOnce(`"${config.key}" was saved by a newer DialKit, so it is being left alone and changes stay in memory.`);
        }
        return null;
      }
      const values = isRecord(parsed.values) ? parsed.values as Record<string, DialValue> : undefined;
      const presets = config.presets && Array.isArray(parsed.presets)
        ? parsed.presets.filter((preset): preset is Preset =>
          isRecord(preset) && typeof preset.id === 'string' && typeof preset.name === 'string' && isRecord(preset.values))
        : [];
      return {
        version: 1,
        values,
        baseValues: config.presets && isRecord(parsed.baseValues) ? parsed.baseValues as Record<string, DialValue> : values,
        presets,
        activePresetId: presets.some(preset => preset.id === parsed.activePresetId) ? parsed.activePresetId as string : null,
        baseName: config.presets && typeof parsed.baseName === 'string' ? parsed.baseName : undefined,
        defaults: isRecord(parsed.defaults) ? parsed.defaults as Record<string, DialValue> : undefined,
      };
    } catch {
      return null;
    }
  }

  save(config: PersistConfig, panel: PanelStateToSave, edit = false): void {
    // Invalidate before looking up storage. A version can change even if
    // storage is temporarily unavailable during this particular save.
    if (!edit) this.savedVersions.delete(panel.values);
    if (this.frozenKeys.has(config.key)) return;

    const storage = getStorage(config.storage);
    if (!storage) return;

    // Keep synchronous, atomic writes of the same v1 object. A drag changes
    // only "values", so stringify the defaults and saved versions just once.
    let prefix = this.savedVersions.get(panel.values);
    if (!prefix) {
      const state: PersistedPanelState = { version: 1, defaults: panel.defaults };
      if (config.presets) {
        state.baseValues = panel.baseValues ?? panel.values;
        state.presets = panel.presets ?? [];
        state.activePresetId = panel.activePresetId ?? null;
        if (panel.baseName) state.baseName = panel.baseName;
      }
      prefix = JSON.stringify(state).slice(0, -1);
      if (!config.presets || panel.baseValues) this.savedVersions.set(panel.values, prefix);
    }
    const text = `${prefix},"values":${JSON.stringify(panel.values)}}`;
    try {
      storage.setItem(config.key, text);
    } catch {
      // Values matter more than their preview images, which share this quota.
      try {
        storage.removeItem(`${config.key}:thumbnails`);
        storage.setItem(config.key, text);
      } catch {
        this.savedVersions.delete(panel.values);
        warnOnce(`Couldn't save "${config.key}" to ${config.storage}, so recent changes only exist in memory.`);
      }
    }
  }

  /** Whether a storage event is another tab writing the slot `config` names. */
  wroteTo(event: StorageEvent, config: PersistConfig): boolean {
    return event.key === config.key && event.storageArea === getStorage(config.storage);
  }

  /** Starts hearing other tabs' writes. Only the first listener is attached, and only where there is a window. */
  listenToOtherTabs(listener: (event: StorageEvent) => void): void {
    if (this.listening) return;
    const target = globalThis as unknown as { window?: { addEventListener?: Window['addEventListener'] } };
    if (typeof target.window?.addEventListener !== 'function') return;
    this.listening = true;
    target.window.addEventListener('storage', listener);
  }
}
