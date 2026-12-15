import { flattenDialValueUpdates, resolveSnapshot, type ResolvedSnapshot } from './config';
import { currentRevision, DialStore } from './store';
import type {
  DialConfig,
  DialKitPersistOptions,
  DialKitValueUpdates,
  DialStorePanelOptions,
  DialValue,
  ResolvedValues,
  ShortcutConfig,
} from './types';

// One panel's life in the store, without a framework: every adapter's hook is this
// binding plus the way its framework says "mounted", "changed" and "re-render".

/** The options a host can change while the panel lives. */
export type PanelBindingOptions = {
  defaultCollapsed?: boolean;
  persist?: DialKitPersistOptions;
  shortcuts?: Record<string, ShortcutConfig>;
  onAction?: (action: string) => void;
};

/** What a binding is created with. Only `name`, `config` and `options` can change later. */
export type PanelBindingInit<T extends DialConfig> = {
  /** The id the panel registers under: the host's own, or one the adapter generated. */
  id: string;
  /** True when the host chose the id, so the panel's state outlives its registration. */
  retainOnUnmount: boolean;
  name: string;
  config: T;
  options?: PanelBindingOptions;
  kind?: 'timeline';
  /** For adapters whose hot updates remount under a new generated id (see `DialStorePanelOptions.adoptByName`). */
  adoptByName?: boolean;
  /** The id DialKit 2.1 generated for this panel, or how to derive it from the current name. */
  legacyId?: string | ((name: string) => string);
};

export type PanelBindingUpdate<T extends DialConfig> = {
  name?: string;
  config?: T;
  /** Replaces the options as a whole. */
  options?: PanelBindingOptions;
};

export type PanelBinding<T extends DialConfig> = {
  readonly id: string;
  readonly connected: boolean;
  /** Registers the panel as it currently stands and starts delivering actions. No-op while connected. */
  connect(): void;
  /** Unregisters the panel and stops delivering actions. No-op while disconnected; `connect` may follow. */
  disconnect(): void;
  /**
   * Records a new name, config or options without telling the store, for phases that
   * must stay free of side effects (a React render). Values resolve against the
   * staged config at once; the store hears of it on the next `update` or `connect`.
   */
  stage(next: PanelBindingUpdate<T>): void;
  /**
   * Stages `next` and, while connected, updates the store's panel if the name, config,
   * shortcuts or persist option changed since it was last told. Each is compared by
   * its JSON, and an object passed again by identity is taken as unchanged without
   * serializing it. `force` skips the comparison: for a config edited in place, or to
   * republish regardless.
   */
  update(next?: PanelBindingUpdate<T>, how?: { force?: boolean }): void;
  /** Resolved values: the same object until the store publishes a new snapshot or the config changes. */
  getValues(): ResolvedValues<T>;
  /** The store's own snapshot, by path, for bindings that read values that way (timelines). */
  getFlatValues(): Record<string, DialValue>;
  /** Hears every change to the panel, connected or not. */
  subscribe(listener: () => void): () => void;
  setValue(path: string, value: DialValue): void;
  setValues(values: DialKitValueUpdates<T>): void;
  resetValues(): void;
  setOpen(open: boolean): void;
  getOpen(): boolean | undefined;
};

/** JSON of a value, remembered for as long as the same object is passed. Empty when it can't be serialized. */
function serializer(): (value: unknown, fresh?: boolean) => string | undefined {
  let last: { value: unknown; text: string | undefined } | undefined;
  return (value, fresh = false) => {
    if (fresh || !last || !Object.is(last.value, value)) {
      let text: string | undefined;
      try {
        text = JSON.stringify(value);
      } catch {
        text = '';
      }
      last = { value, text };
    }
    return last.text;
  };
}

export function createPanelBinding<T extends DialConfig>(init: PanelBindingInit<T>): PanelBinding<T> {
  return bindPanel(init).binding;
}

/** Also gives adapters with their own mutable store the resolved key index. */
export function bindPanel<T extends DialConfig>(init: PanelBindingInit<T>) {
  const { id } = init;
  let name = init.name;
  let config = init.config;
  let committedConfig = config;
  let options = init.options ?? {};
  let connected = false;
  let stopActions: (() => void) | undefined;
  /** What the store was last told, as `signature` gives it. */
  let pushed: ReturnType<typeof signature> | undefined;
  let cache: ResolvedSnapshot<T> | undefined;
  let resolvedConfig: string | undefined;

  const text = { config: serializer(), shortcuts: serializer(), persist: serializer() };

  function signature(fresh = false) {
    return [name, text.config(config, fresh), text.shortcuts(options.shortcuts, fresh), text.persist(options.persist, fresh)] as const;
  }

  const storeOptions = (): DialStorePanelOptions => ({
    currentConfig: () => committedConfig,
    retainOnUnmount: init.retainOnUnmount,
    adoptByName: init.adoptByName,
    legacyId: typeof init.legacyId === 'function' ? init.legacyId(name) : init.legacyId,
    // Always an explicit key, so removing the option removes persistence.
    persist: options.persist,
    defaultCollapsed: options.defaultCollapsed,
    kind: init.kind,
  });

  function stage(next: PanelBindingUpdate<T>): void {
    name = next.name ?? name;
    config = next.config ?? config;
    options = next.options ?? options;
  }

  function read(): ResolvedSnapshot<T> {
    const revision = currentRevision(id);
    const configText = text.config(config);
    if (!cache || cache.revision !== revision || resolvedConfig !== configText) {
      cache = resolveSnapshot(config, revision, resolvedConfig === configText ? cache : undefined);
      resolvedConfig = configText;
    }
    return cache;
  }

  const binding: PanelBinding<T> = {
    id,
    get connected() {
      return connected;
    },
    connect() {
      if (connected) return;
      committedConfig = config;
      DialStore.registerPanel(id, name, config, options.shortcuts, storeOptions());
      connected = true;
      pushed = signature();
      // Reads `options` when the action fires, so the latest callback gets it.
      stopActions = DialStore.subscribeActions(id, (action) => options.onAction?.(action));
    },
    disconnect() {
      if (!connected) return;
      connected = false;
      stopActions?.();
      stopActions = undefined;
      DialStore.unregisterPanel(id);
    },
    stage,
    update(next = {}, how = {}) {
      stage(next);
      if (how.force) cache = undefined;
      if (!connected) return;
      committedConfig = config;
      const current = signature(how.force);
      if (!how.force && pushed && current.every((part, index) => part === pushed![index])) return;
      pushed = current;
      // Options replace the old set. At the store level undefined means keep
      // existing shortcuts, so clearing the option must pass an empty map.
      DialStore.updatePanel(id, name, config, options.shortcuts ?? {}, storeOptions());
    },
    getValues() {
      return read().values;
    },
    getFlatValues() {
      return DialStore.getValues(id);
    },
    subscribe(listener) {
      return DialStore.subscribe(id, listener);
    },
    setValue(path, value) {
      DialStore.updateValue(id, path, value);
    },
    setValues(values) {
      DialStore.updateValues(id, flattenDialValueUpdates(config, values));
    },
    resetValues() {
      DialStore.resetValues(id);
    },
    setOpen(open) {
      DialStore.setPanelOpen(id, open);
    },
    getOpen() {
      return DialStore.getPanelOpen(id);
    },
  };
  return { binding, read };
}
