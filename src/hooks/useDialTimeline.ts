import { useEffect, useId, useMemo, useSyncExternalStore } from 'react';
import type { DialTimelineValues, TimelineConfig } from '../timeline-core';
import type { DialTimelineOptions } from '../timeline/adapter';
import { createTimelineBinding } from '../timeline/binding';

export type {
  TimelineClipConfig,
  TimelineClipCss,
  TimelineClipLoop,
  TimelineClipValues,
  TimelineConfig,
  TimelineGroupConfig,
  TimelineGroupValues,
  TimelinePropConfig,
  TimelinePropStepConfig,
  TimelineStepConfig,
  TimelineStepValues,
  DialTimelineValues,
} from '../timeline-core';

export type UseDialTimelineOptions = DialTimelineOptions;

// The timeline lifecycle as React says it: one binding per id, staged during
// render, registered while mounted, and told about changes after each commit.
// The binding owns everything else (see timeline/binding.ts), so fixes to
// StrictMode or HMR behavior belong there and every adapter gets them.
export function useDialTimeline<T extends TimelineConfig>(
  name: string,
  config: T,
  options?: UseDialTimelineOptions
): DialTimelineValues<T> {
  const instanceId = useId();
  // Not derived from the name: renaming a timeline must not discard its tuned values.
  const id = options?.id ?? `dialkit-${instanceId}`;
  const retainOnUnmount = options?.id !== undefined;
  const staged = {
    name,
    config,
    options: { persist: options?.persist, autoplay: options?.autoplay, loop: options?.loop },
  };

  const binding = useMemo(
    () => createTimelineBinding<T>({
      id,
      retainOnUnmount,
      // 2.1's generated id, so data it saved for a timeline without an id still loads.
      legacyId: (current) => `${current}-${instanceId}`,
      ...staged,
    }),
    // The binding hears of every later name, config and option through stage().
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, retainOnUnmount, instanceId]
  );

  // Render-safe: records only, so values resolve against this render's config.
  // A config that is memoized or module-stable is not serialized again, which
  // matters at the 60Hz this re-renders during playback.
  binding.stage(staged);

  useEffect(() => {
    binding.connect();
    return () => binding.disconnect();
  }, [binding]);

  // Push changes without re-registering, which would reset the playhead. The
  // binding compares what it last told the stores, so an unchanged render
  // costs nothing.
  useEffect(() => {
    binding.update();
  });

  // The same object until the transport, a clip's values or the loop start change.
  return useSyncExternalStore(binding.subscribe, binding.getValues, binding.getValues);
}
