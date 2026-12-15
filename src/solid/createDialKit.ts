import { batch, createEffect, onCleanup, createUniqueId, untrack, type Accessor } from 'solid-js';
import { isServer } from 'solid-js/web';
import { createStore, reconcile } from 'solid-js/store';
import { cloneDialValue } from '../store/DialStore';
import { bindPanel } from '../store/binding';
import { editedPaths } from '../store/changes';
import { currentRevision } from '../store/store';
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
  const { binding, read } = bindPanel<T>({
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

  // Solid mutates its own copy. An ordinary edit reconciles only the affected
  // leaves, keeping nested proxies (e.g. a pad or easing) live for consumers.
  const initial = untrack(read);
  const [values, setValues] = createStore(cloneDialValue(initial.values));

  if (!isServer) {
    let { revision, locations } = initial;
    // Solid's path overloads expect literal keys. These paths come from the
    // resolved config, including keys that themselves contain a dot.
    const setPath = setValues as unknown as (...args: [...string[], unknown]) => void;
    onCleanup(binding.subscribe(() => {
      const next = currentRevision(binding.id);
      if (revision === next) return;
      const paths = editedPaths(revision, next);
      revision = next;
      if (paths && paths.every(path => locations.get(path))) {
        batch(() => {
          for (const path of paths) {
            const value = next.values[path];
            setPath(...locations.get(path)!, typeof value === 'object' ? reconcile(cloneDialValue(value)) : value);
          }
        });
      } else {
        const snapshot = untrack(read);
        locations = snapshot.locations;
        setValues(reconcile(cloneDialValue(snapshot.values)));
      }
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
