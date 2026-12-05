import { useEffect, useId, useMemo, useRef } from 'react';
import { createPanelBinding } from '../store/DialStore';
import type { DialConfig, DialKitPersistOptions, PanelBinding, ShortcutConfig } from '../store/DialStore';

export interface UseDialStorePanelOptions {
  id?: string;
  defaultCollapsed?: boolean;
  persist?: DialKitPersistOptions;
  shortcuts?: Record<string, ShortcutConfig>;
  onAction?: (action: string) => void;
  kind?: 'timeline';
}

// Serialize with a referential short-circuit: consumers can re-render at 60Hz
// during timeline playback, and re-stringifying an unchanged config every
// frame is wasted work whenever the object is memoized or module-stable.
export function useSerialized(value: unknown): string {
  const ref = useRef<{ value: unknown; text: string }>();
  if (!ref.current || !Object.is(ref.current.value, value)) {
    ref.current = { value, text: JSON.stringify(value) };
  }
  return ref.current.text;
}

// The DialStore panel lifecycle shared by useDialKit and useDialTimeline, as
// React says it: one binding per panel id, staged during render, registered
// while mounted, and told about structure changes after each commit. The
// binding owns everything else (see store/binding.ts), so fixes to StrictMode
// or HMR behavior belong there and every adapter gets them.
export function useDialStorePanel<T extends DialConfig>(
  name: string,
  config: T,
  options: UseDialStorePanelOptions = {}
): PanelBinding<T> {
  const instanceId = useId();
  // Not derived from the name: renaming a panel must not discard its tuned values.
  const id = options.id ?? `dialkit-${instanceId}`;
  const retainOnUnmount = options.id !== undefined;
  const { kind } = options;

  const binding = useMemo(
    () => createPanelBinding<T>({
      id,
      retainOnUnmount,
      name,
      config,
      kind,
      // 2.1's generated id, so data it saved for a panel without an id still loads.
      legacyId: (current) => `${current}-${instanceId}`,
    }),
    // The binding hears of every later name, config and option through stage().
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, retainOnUnmount, kind, instanceId]
  );

  // Render-safe: records only, so values resolve against this render's config.
  binding.stage({
    name,
    config,
    options: {
      defaultCollapsed: options.defaultCollapsed,
      persist: options.persist,
      shortcuts: options.shortcuts,
      onAction: options.onAction,
    },
  });

  useEffect(() => {
    binding.connect();
    return () => binding.disconnect();
  }, [binding]);

  // Push structure changes without re-registering. The binding compares what
  // it last told the store, so an unchanged render costs nothing.
  useEffect(() => {
    binding.update();
  });

  return binding;
}
