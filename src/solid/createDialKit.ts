import { createEffect, onCleanup, createUniqueId, untrack, type Accessor } from 'solid-js';
import { isServer } from 'solid-js/web';
import { createStore, reconcile } from 'solid-js/store';
import { cloneDialValue, createPanelBinding } from '../store/DialStore';
import type {
  DialConfig,
  DialKitPersistOptions,
  DialKitValueUpdates,
  DialValue,
  ResolvedValues,
  ShortcutConfig,
} from '../store/DialStore';

export interface CreateDialOptions {
  id?: string;
  defaultCollapsed?: boolean;
  persist?: DialKitPersistOptions;
  onAction?: (action: string) => void;
  shortcuts?: Record<string, ShortcutConfig>;
}

export interface DialKitController<T extends DialConfig> {
  values: Accessor<ResolvedValues<T>>;
  setValue: (path: string, value: DialValue) => void;
  setValues: (values: DialKitValueUpdates<T>) => void;
  resetValues: () => void;
  setOpen: (open: boolean) => void;
  getOpen: () => boolean | undefined;
  getValues: () => ResolvedValues<T>;
}

export function createDialKit<T extends DialConfig>(
  name: string | Accessor<string>,
  config: T,
  options?: CreateDialOptions
): Accessor<ResolvedValues<T>> {
  return createDialKitController(name, config, options).values;
}

export function createDialKitController<T extends DialConfig>(
  name: string | Accessor<string>,
  config: T,
  options?: CreateDialOptions
): DialKitController<T> {
  const id = createUniqueId();
  const currentName = () => (typeof name === 'function' ? name() : name);
  // Read when the store is told, so options held in a store or changed in place are current.
  const currentOptions = () => ({
    defaultCollapsed: options?.defaultCollapsed,
    persist: options?.persist,
    shortcuts: options?.shortcuts,
    onAction: (action: string) => options?.onAction?.(action),
  });
  const binding = createPanelBinding<T>({
    // Not derived from the name: renaming a panel must not discard its tuned values.
    id: options?.id ?? `dialkit-${id}`,
    retainOnUnmount: options?.id !== undefined,
    adoptByName: true,
    // 2.1's generated id, so data it saved for a panel without an id still loads.
    legacyId: (panelName) => `${panelName}-${id}`,
    name: untrack(currentName),
    config,
    options: untrack(currentOptions),
  });

  // reconcile mutates what the Solid store holds, so the store only ever gets
  // copies, never objects shared with the config or DialStore.
  const readValues = () => cloneDialValue(binding.getValues());

  // Resolved values live in a store so consumers reading `values().someKey`
  // subscribe to that key alone; reconcile diffs each snapshot from the
  // external DialStore instead of replacing the whole object.
  const [values, setValues] = createStore(readValues());

  if (!isServer) {
    // Subscribe at setup so the notify fired on connecting syncs
    // persisted/preset values into the store without a manual copy.
    onCleanup(binding.subscribe(() => {
      setValues(reconcile(untrack(readValues)));
    }));
  }

  // Connecting and updating share one effect, so the first run registers
  // whatever the config is by then and nothing can update before it.
  let signature: string | undefined;
  createEffect(() => {
    const nextName = currentName();
    const next = JSON.stringify([nextName, config, options?.shortcuts, options?.persist]);
    if (next === signature) return;
    signature = next;
    untrack(() => {
      const staged = { name: nextName, config, options: currentOptions() };
      // Forced: a config changed in place is the same object the binding last saw.
      if (binding.connected) binding.update(staged, { force: true });
      else {
        binding.stage(staged);
        binding.connect();
      }
    });
  });
  onCleanup(() => binding.disconnect());

  return {
    values: () => values,
    setOpen: binding.setOpen,
    getOpen: binding.getOpen,
    setValue: binding.setValue,
    setValues: binding.setValues,
    resetValues: binding.resetValues,
    getValues: binding.getValues,
  };
}
