import { createTimelineBinding, type DialTimelineOptions, type DialTimelineValues, type TimelineConfig } from '../timeline';
import { callListeners } from '../store/shared';
export type CreateDialTimelineOptions = DialTimelineOptions;
/** Options `updateConfig` can change. A key set to undefined clears that option. */
export interface DialTimelineUpdateOptions extends Omit<DialTimelineOptions, 'id'> {
  name?: string;
}
export interface DialTimelineController<T extends TimelineConfig> {
  readonly id: string;
  readonly values: DialTimelineValues<T>;
  getValues(): DialTimelineValues<T>;
  subscribe(listener: (values: DialTimelineValues<T>) => void, immediate?: boolean): () => void;
  play(): void;
  pause(): void;
  replay(): void;
  seek(time: number): void;
  updateConfig(config: T, options?: DialTimelineUpdateOptions): void;
  destroy(): void;
}
let nextId = 0;
/** A framework-free timeline with explicit subscriptions and lifecycle. */
export function createDialTimeline<T extends TimelineConfig>(name: string, config: T, options: CreateDialTimelineOptions = {}): DialTimelineController<T> {
  // Not derived from the name: renaming a timeline must not discard its tuned values.
  const id = options.id ?? `vanilla-timeline-${++nextId}`;
  // 2.1's generated id, so data it saved for a timeline without an id still loads.
  const legacyId = `vanilla-timeline-${name}-${nextId}`;
  let settings: DialTimelineOptions = options;
  let destroyed = false;
  const binding = createTimelineBinding<T>({ id, retainOnUnmount: options.id !== undefined, legacyId, liveAutoplay: true, name, config, options: settings });
  binding.connect();
  const listeners = new Set<(values: DialTimelineValues<T>) => void>();
  // With no listener there is nobody to build a frame's values for.
  const stop = binding.subscribe(() => {
    if (!listeners.size)
      return;
    const values = binding.getValues();
    callListeners(listeners, values);
  });
  return {
    id,
    // No-ops once destroyed: the binding sees to it.
    play: binding.play,
    pause: binding.pause,
    replay: binding.replay,
    seek: binding.seek,
    get values() {
      return binding.getValues();
    },
    getValues: binding.getValues,
    subscribe(listener, immediate = true) {
      if (destroyed)
        return () => {
        };
      const existing = listeners.has(listener);
      listeners.add(listener);
      if (immediate) {
        try {
          listener(binding.getValues());
        } catch (error) {
          // A failed setup must leave any earlier subscription intact.
          if (!existing) listeners.delete(listener);
          throw error;
        }
      }
      return () => {
        listeners.delete(listener);
      };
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
      listeners.clear();
      stop();
      binding.dispose();
    },
  };
}
