import { computed, onMounted, onUnmounted, shallowRef, watch, type ComputedRef } from 'vue';
import { createPanelBinding, resolveDialValues } from '../store/DialStore';
import { currentRevision } from '../store/store';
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
  const revision = shallowRef(currentRevision(id));
  const read = () => { revision.value = currentRevision(id); };
  let stop: (() => void) | undefined;

  // Track reactive declarations separately so a slider update can reuse the
  // binding's resolved snapshot without reading the whole config again.
  const signature = computed(() => JSON.stringify([config, options?.shortcuts, options?.persist]));
  let synced = signature.value;
  watch(signature, next => {
    synced = next;
    binding.update({}, { force: true });
    read();
  });

  // Synchronous reads after an in-place config edit can precede the watcher.
  const getValues = () => signature.value === synced
    ? binding.getValues()
    : resolveDialValues(config, binding.getFlatValues());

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
    values: computed(() => {
      void revision.value;
      return getValues();
    }),
    setOpen: binding.setOpen,
    getOpen: binding.getOpen,
    setValue: binding.setValue,
    setValues: binding.setValues,
    resetValues: binding.resetValues,
    getValues,
  };
}
