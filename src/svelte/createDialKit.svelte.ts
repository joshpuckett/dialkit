import { untrack } from 'svelte';
import { createPanelBinding, isLeafConfigValue } from 'dialkit/store';
import type {
  DialConfig,
  DialKitPersistOptions,
  DialKitValueUpdates,
  DialValue,
  ResolvedValues,
  ShortcutConfig,
} from 'dialkit/store';

export interface CreateDialOptions {
  id?: string;
  defaultCollapsed?: boolean;
  persist?: DialKitPersistOptions;
  onAction?: (action: string) => void;
  shortcuts?: Record<string, ShortcutConfig>;
}

export type DialKitValues<T> = T;

export interface DialKitController<T extends DialConfig> {
  values: DialKitValues<ResolvedValues<T>>;
  setValue: (path: string, value: DialValue) => void;
  setValues: (values: DialKitValueUpdates<T>) => void;
  resetValues: () => void;
  setOpen: (open: boolean) => void;
  getOpen: () => boolean | undefined;
  getValues: () => ResolvedValues<T>;
}

let dialKitInstance = 0;

export function createDialKit<T extends DialConfig>(
  name: string,
  config: T,
  options?: CreateDialOptions
): DialKitValues<ResolvedValues<T>> {
  return createDialKitController(name, config, options).values;
}

export function createDialKitController<T extends DialConfig>(
  name: string,
  config: T,
  options?: CreateDialOptions
): DialKitController<T> {
  // Not derived from the name: renaming a panel must not discard its tuned values.
  const id = options?.id ?? `dialkit-${++dialKitInstance}`;
  const binding = createPanelBinding<T>({
    id,
    retainOnUnmount: options?.id !== undefined,
    adoptByName: true,
    // 2.1's generated id, so data it saved for a panel without an id still loads.
    legacyId: `${name}-${dialKitInstance}`,
    name,
    config,
    options,
  });
  // The binding reads the config, which may be `$state`: whoever calls must not pick up those reads.
  const read = () => untrack(binding.getValues);

  let values = $state.raw(read());

  // A config or options held in `$state` can be edited in place; their JSON says when.
  const signature = $derived(JSON.stringify([config, options?.shortcuts, options?.persist]));

  // Declared before the effect that connects, so its first run finds the binding
  // disconnected and tells the store nothing: connecting registers that same state.
  $effect(() => {
    void signature;
    untrack(() => binding.update({ config, options }, { force: true }));
    values = read();
  });

  $effect(() => {
    untrack(binding.connect);
    values = read();
    const stop = binding.subscribe(() => {
      values = read();
    });
    return () => {
      stop();
      binding.disconnect();
    };
  });

  return {
    values: reactiveValues(config, () => values) as DialKitValues<ResolvedValues<T>>,
    setOpen: binding.setOpen,
    getOpen: binding.getOpen,
    setValue: binding.setValue,
    setValues: binding.setValues,
    resetValues: binding.resetValues,
    getValues: read,
  };
}

/** A stable object over the latest values. Reads follow the config's current
 * shape, so a control added after creation shows up on it too. */
function reactiveValues(config: DialConfig, getValues: () => unknown, parents: string[] = []): unknown {
  const folders = new Map<string, unknown>();
  const current = (): object => {
    const value = getPathValue(getValues(), parents);
    return typeof value === 'object' && value !== null ? value : {};
  };

  return new Proxy({}, {
    get(_target, key) {
      if (typeof key !== 'string') return undefined;
      // Resolved snapshots keep the authored keys, including literal dots.
      const path = [...parents, key];
      const configValue = getPathValue(config, path);
      if (typeof configValue === 'object' && configValue !== null && !isLeafConfigValue(configValue)) {
        if (!folders.has(key)) folders.set(key, reactiveValues(config, getValues, path));
        return folders.get(key);
      }
      return getPathValue(getValues(), path);
    },
    has(_target, key) {
      return typeof key === 'string' && key in current();
    },
    ownKeys() {
      return Reflect.ownKeys(current());
    },
    getOwnPropertyDescriptor(_target, key) {
      return typeof key === 'string' && key in current() ? { enumerable: true, configurable: true } : undefined;
    },
  });
}

function getPathValue(source: unknown, path: string[]): unknown {
  return path.reduce<unknown>((value, segment) => {
    if (typeof value !== 'object' || value === null) return undefined;
    return (value as Record<string, unknown>)[segment];
  }, source);
}
