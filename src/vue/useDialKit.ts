import { computed, onMounted, onUnmounted, shallowRef, watch, type ComputedRef } from 'vue';
import { createPanelBinding, resolveDialValues } from '../store/DialStore';
import type {
  DialConfig,
  DialKitPersistOptions,
  DialKitValueUpdates,
  DialValue,
  ResolvedValues,
  ShortcutConfig,
} from '../store/DialStore';

export interface UseDialOptions {
  id?: string;
  defaultCollapsed?: boolean;
  persist?: DialKitPersistOptions;
  onAction?: (action: string) => void;
  shortcuts?: Record<string, ShortcutConfig>;
}

export interface DialKitController<T extends DialConfig> {
  values: ComputedRef<ResolvedValues<T>>;
  setValue: (path: string, value: DialValue) => void;
  setValues: (values: DialKitValueUpdates<T>) => void;
  resetValues: () => void;
  setOpen: (open: boolean) => void;
  getOpen: () => boolean | undefined;
  getValues: () => ResolvedValues<T>;
}

let dialKitInstance = 0;

export function useDialKit<T extends DialConfig>(
  name: string,
  config: T,
  options?: UseDialOptions
): ComputedRef<ResolvedValues<T>> {
  return useDialKitController(name, config, options).values;
}

export function useDialKitController<T extends DialConfig>(
  name: string,
  config: T,
  options?: UseDialOptions
): DialKitController<T> {
  // Not derived from the name: renaming a panel must not discard its tuned values.
  const id = options?.id ?? `dialkit-panel-${++dialKitInstance}`;
  // 2.1's generated id, so data it saved for a panel without an id still loads.
  const legacyId = `${name}-${dialKitInstance}`;
  const binding = createPanelBinding({ id, retainOnUnmount: options?.id !== undefined, adoptByName: true, legacyId, name, config, options });
  const flatValues = shallowRef(binding.getFlatValues());
  const read = () => { flatValues.value = binding.getFlatValues(); };
  let stop: (() => void) | undefined;

  // A reactive config or options object edited in place: the JSON is what tells.
  watch(() => JSON.stringify([config, options?.shortcuts, options?.persist]), () => {
    binding.update({}, { force: true });
    read();
  });

  onMounted(() => {
    binding.connect();
    read();
    stop = binding.subscribe(read);
  });

  onUnmounted(() => {
    stop?.();
    binding.disconnect();
  });

  return {
    // Resolved here, not by the binding, so a reactive config is tracked.
    values: computed(() => resolveDialValues(config, flatValues.value)),
    setOpen: binding.setOpen,
    getOpen: binding.getOpen,
    setValue: binding.setValue,
    setValues: binding.setValues,
    resetValues: binding.resetValues,
    getValues: () => resolveDialValues(config, binding.getFlatValues()),
  };
}
