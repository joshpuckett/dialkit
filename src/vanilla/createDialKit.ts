import { createPanelBinding } from '../store/DialStore';
import type { DialConfig, DialKitPersistOptions, DialKitValueUpdates, DialValue, ResolvedValues, ShortcutConfig } from '../store/DialStore';
export interface CreateDialOptions {
  id?: string;
  defaultCollapsed?: boolean;
  persist?: DialKitPersistOptions;
  onAction?: (action: string) => void;
  shortcuts?: Record<string, ShortcutConfig>;
}
/** Options `updateConfig` can change. A key set to undefined clears that option. */
export interface DialKitUpdateOptions {
  name?: string;
  persist?: DialKitPersistOptions;
  onAction?: (action: string) => void;
  shortcuts?: Record<string, ShortcutConfig>;
}
export interface DialKitController<T extends DialConfig> {
  readonly id: string;
  readonly values: ResolvedValues<T>;
  getValues(): ResolvedValues<T>;
  setValue(path: string, value: DialValue): void;
  setValues(values: DialKitValueUpdates<T>): void;
  resetValues(): void;
  setOpen(open: boolean): void;
  getOpen(): boolean | undefined;
  /** Called immediately by default, then whenever the panel changes. */
  subscribe(listener: (values: ResolvedValues<T>) => void, immediate?: boolean): () => void;
  updateConfig(config: T, options?: DialKitUpdateOptions): void;
  /** Release this registration and all of its subscriptions. Safe to call twice. */
  destroy(): void;
}
let nextId = 0;
/** A framework-free panel with explicit subscriptions and lifecycle. */
export function createDialKit<T extends DialConfig>(name: string, config: T, options: CreateDialOptions = {}): DialKitController<T> {
  // Not derived from the name: renaming a panel must not discard its tuned values.
  const id = options.id ?? `vanilla-${++nextId}`;
  // 2.1's generated id, so data it saved for a panel without an id still loads.
  const legacyId = `vanilla-${name}-${nextId}`;
  let settings = options;
  let destroyed = false;
  const subscriptions = new Set<() => void>();
  const binding = createPanelBinding({ id, retainOnUnmount: options.id !== undefined, legacyId, name, config, options: settings });
  binding.connect();
  return {
    id,
    get values() {
      return binding.getValues();
    },
    getValues: binding.getValues,
    setValue(path, value) {
      if (!destroyed)
        binding.setValue(path, value);
    },
    setValues(values) {
      if (!destroyed)
        binding.setValues(values);
    },
    resetValues() {
      if (!destroyed)
        binding.resetValues();
    },
    setOpen(open) {
      if (!destroyed)
        binding.setOpen(open);
    },
    getOpen: binding.getOpen,
    subscribe(listener, immediate = true) {
      if (destroyed)
        return () => {
        };
      const stop = binding.subscribe(() => listener(binding.getValues()));
      const unsubscribe = () => {
        stop();
        subscriptions.delete(unsubscribe);
      };
      subscriptions.add(unsubscribe);
      if (immediate) {
        try {
          listener(binding.getValues());
        } catch (error) {
          // The caller never receives the unsubscribe handle if setup throws.
          unsubscribe();
          throw error;
        }
      }
      return unsubscribe;
    },
    updateConfig(next, nextOptions = {}) {
      if (destroyed)
        return;
      const { name: nextName, ...rest } = nextOptions;
      settings = { ...settings, ...rest };
      // Always republished, changed or not: subscribers hear every updateConfig.
      binding.update({ name: nextName, config: next, options: settings }, { force: true });
    },
    destroy() {
      if (destroyed)
        return;
      destroyed = true;
      subscriptions.forEach(stop => stop());
      binding.disconnect();
    },
  };
}
export const createDialKitController = createDialKit;
