import { computed, onMounted, onUnmounted, shallowRef, watch, type ComputedRef } from 'vue';
import {
  createTimelineBinding,
  type DialTimelineOptions,
  type DialTimelineValues,
  type TimelineConfig,
} from '../timeline';

export type UseDialTimelineOptions = DialTimelineOptions;

let timelineInstance = 0;

export function useDialTimeline<T extends TimelineConfig>(
  name: string,
  config: T,
  options?: UseDialTimelineOptions
): ComputedRef<DialTimelineValues<T>> {
  // Not derived from the name: renaming a panel must not discard its tuned values.
  const id = options?.id ?? `dialkit-timeline-${++timelineInstance}`;
  // 2.1's generated id, so data it saved for a timeline without an id still loads.
  const legacyId = `${name}-${timelineInstance}`;
  const currentOptions = () => ({ persist: options?.persist, autoplay: options?.autoplay, loop: options?.loop });
  const binding = createTimelineBinding<T>({
    id,
    retainOnUnmount: options?.id !== undefined,
    adoptByName: true,
    legacyId,
    name,
    config,
    options: currentOptions(),
  });
  // Bumped by the stores: a transport tick, a value edit, a registration.
  const changes = shallowRef(0);
  let stop: (() => void) | undefined;

  // Staging is a computed, so values follow a reactive config or options object
  // as soon as they are read, before the watcher below tells the stores. The
  // binding reads both in full, which is what tracks one edited in place.
  const staged = computed(() => {
    binding.stage({ config, options: currentOptions() }, { force: true });
    return {};
  });

  watch(staged, () => binding.update());

  onMounted(() => {
    binding.connect();
    stop = binding.subscribe(() => {
      changes.value++;
    });
    changes.value++;
  });

  onUnmounted(() => {
    stop?.();
    binding.disconnect();
  });

  return computed(() => {
    staged.value;
    changes.value;
    return binding.getValues();
  });
}
