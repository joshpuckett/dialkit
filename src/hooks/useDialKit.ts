import { useMemo, useSyncExternalStore } from 'react';
import type {
  DialConfig,
  DialKitPersistOptions,
  DialKitValueUpdates,
  DialValue,
  ResolvedValues,
  ShortcutConfig,
} from '../store/DialStore';
import { useDialStorePanel } from './useDialStorePanel';

export interface UseDialOptions {
  id?: string;
  defaultCollapsed?: boolean;
  persist?: DialKitPersistOptions;
  onAction?: (action: string) => void;
  shortcuts?: Record<string, ShortcutConfig>;
}

export interface DialKitController<T extends DialConfig> {
  values: ResolvedValues<T>;
  setValue: (path: string, value: DialValue) => void;
  setValues: (values: DialKitValueUpdates<T>) => void;
  resetValues: () => void;
  setOpen: (open: boolean) => void;
  getOpen: () => boolean | undefined;
  getValues: () => ResolvedValues<T>;
}

export function useDialKit<T extends DialConfig>(
  name: string,
  config: T,
  options?: UseDialOptions
): ResolvedValues<T> {
  return useDialKitController(name, config, options).values;
}

export function useDialKitController<T extends DialConfig>(
  name: string,
  config: T,
  options?: UseDialOptions
): DialKitController<T> {
  const binding = useDialStorePanel(name, config, {
    id: options?.id,
    persist: options?.persist,
    defaultCollapsed: options?.defaultCollapsed,
    shortcuts: options?.shortcuts,
    onAction: options?.onAction,
  });

  // The same object until the store publishes a new snapshot or the config changes.
  const values = useSyncExternalStore(binding.subscribe, binding.getValues, binding.getValues);

  // The binding's methods are its own for as long as the panel id stands.
  return useMemo(
    () => ({
      values,
      setValue: binding.setValue,
      setValues: binding.setValues,
      resetValues: binding.resetValues,
      getValues: binding.getValues,
      setOpen: binding.setOpen,
      getOpen: binding.getOpen,
    }),
    [binding, values]
  );
}
