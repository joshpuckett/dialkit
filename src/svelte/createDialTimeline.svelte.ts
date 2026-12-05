import { untrack } from 'svelte';
import { createTimelineBinding } from 'dialkit/timeline';
import type {
  DialTimelineOptions,
  DialTimelineValues,
  TimelineConfig,
} from 'dialkit/timeline';

export type CreateDialTimelineOptions = DialTimelineOptions;

let timelineInstance = 0;

export function createDialTimeline<T extends TimelineConfig>(
  name: string,
  config: T,
  options?: CreateDialTimelineOptions
): DialTimelineValues<T> {
  // Not derived from the name: renaming a timeline must not discard its tuned values.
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
    options: untrack(currentOptions),
  });

  // Staging is derived, so values follow a config or options held in `$state` as
  // soon as they are read, before the effect below tells the stores. The binding
  // reads both in full, which is what tracks one edited in place.
  const staged = $derived.by(() => {
    binding.stage({ config, options: currentOptions() }, { force: true });
    return {};
  });

  // Replaced by the stores: a transport tick, a value edit, a registration.
  let changes = $state.raw({});
  const resolved = $derived.by(() => {
    void staged;
    void changes;
    return binding.getValues();
  });

  // Registered once per id. Everything later goes through the update below,
  // because registering again would reset the playhead.
  $effect(() => {
    untrack(binding.connect);
    changes = {};
    const stop = binding.subscribe(() => {
      changes = {};
    });
    return () => {
      stop();
      binding.disconnect();
    };
  });

  // Declared after the effect that connects, so its first run finds the stores
  // already told this same state and changes nothing.
  $effect(() => {
    void staged;
    untrack(() => binding.update());
  });

  return reactiveProxy(() => resolved) as DialTimelineValues<T>;
}

function reactiveProxy(read: () => unknown, path: PropertyKey[] = []): unknown {
  const nested = new Map<PropertyKey, unknown>();
  return new Proxy({}, {
    get(_target, key) {
      const value = readPath(read(), [...path, key]);
      if (typeof value !== 'object' || value === null) return value;
      if (!nested.has(key)) nested.set(key, reactiveProxy(read, [...path, key]));
      return nested.get(key);
    },
    ownKeys() {
      const value = readPath(read(), path);
      return typeof value === 'object' && value !== null ? Reflect.ownKeys(value) : [];
    },
    getOwnPropertyDescriptor() {
      return { enumerable: true, configurable: true };
    },
  });
}

function readPath(source: unknown, path: PropertyKey[]): unknown {
  return path.reduce<unknown>((value, key) => {
    if (typeof value !== 'object' || value === null) return undefined;
    return Reflect.get(value, key);
  }, source);
}
