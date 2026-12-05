import { createEffect, createMemo, createSignal, createUniqueId, onCleanup, untrack, type Accessor } from 'solid-js';
import {
  createTimelineBinding,
  type DialTimelineOptions,
  type DialTimelineValues,
  type TimelineConfig,
} from '../timeline';

export type CreateDialTimelineOptions = DialTimelineOptions;

export function createDialTimeline<T extends TimelineConfig>(
  name: string | Accessor<string>,
  config: T,
  options?: CreateDialTimelineOptions
): Accessor<DialTimelineValues<T>> {
  const instanceId = createUniqueId();
  const currentName = () => (typeof name === 'function' ? name() : name);
  // Read when staged, so options held in a store or changed in place are current.
  const currentOptions = () => ({ persist: options?.persist, autoplay: options?.autoplay, loop: options?.loop });
  const binding = createTimelineBinding<T>({
    // Not derived from the name: renaming a timeline must not discard its tuned values.
    id: options?.id ?? `dialkit-${instanceId}`,
    retainOnUnmount: options?.id !== undefined,
    adoptByName: true,
    // 2.1's generated id, so data it saved for a timeline without an id still loads.
    legacyId: (current) => `${current}-${instanceId}`,
    name: untrack(currentName),
    config,
    options: untrack(currentOptions),
  });

  // Staging is a memo, so values follow a reactive name, config or option in the
  // same pass, before the effect below tells the stores. The binding reads the
  // config and the options in full, which is what tracks a store edited in place.
  const staged = createMemo(() => {
    binding.stage({ name: currentName(), config, options: currentOptions() }, { force: true });
    return {};
  }, undefined, { equals: false });

  // Written by the stores: a transport tick, a value edit, a registration.
  const [changes, changed] = createSignal(undefined, { equals: false });
  onCleanup(binding.subscribe(() => changed()));

  // Connecting and updating share one effect, so the first run registers
  // whatever the config is by then and nothing can update before it.
  // Registering once and updating after keeps the playhead through every change.
  createEffect(() => {
    staged();
    untrack(() => {
      if (binding.connected) binding.update();
      else binding.connect();
    });
  });
  onCleanup(() => binding.disconnect());

  return createMemo(() => {
    staged();
    changes();
    return untrack(binding.getValues);
  });
}
