import { createPanelBinding, DialStore } from '../store/DialStore';
import type { DialConfig, DialValue } from '../store/DialStore';
import { TimelineStore } from '../store/TimelineStore';
import type { TimelineTransport } from '../store/TimelineStore';
import { computeStaticTimeline, parseTimelineConfig } from '../timeline-core';
import type { DialTimelineValues, ParsedTimeline, TimelineConfig, TimelineStaticState } from '../timeline-core';
import {
  buildTimelineMeta,
  buildTimelineValues,
  resolveTimelineLoop,
  type DialTimelineOptions,
  type TimelineActions,
} from './adapter';

// One timeline's life in the stores, without a framework: every adapter's hook is
// this binding plus the way its framework says "mounted", "changed" and "re-render".
// It is the panel binding's counterpart and is built on it: a timeline's clip
// values are a panel (kind "timeline"), and around that panel this adds the parsed
// config, the compiled clips, the transport registration and the per-frame values.

/** The options a host can change while the timeline lives. */
export type TimelineBindingOptions = Pick<DialTimelineOptions, 'persist' | 'autoplay' | 'loop'>;

/** What a binding is created with. Only `name`, `config` and `options` can change later. */
export type TimelineBindingInit<T extends TimelineConfig> = {
  /** The id the timeline registers under, in both stores: the host's own, or one the adapter generated. */
  id: string;
  /** True when the host chose the id, so the clip values outlive the registration. */
  retainOnUnmount: boolean;
  name: string;
  config: T;
  options?: TimelineBindingOptions;
  /** For adapters whose hot updates remount under a new generated id (see `DialStorePanelOptions.adoptByName`). */
  adoptByName?: boolean;
  /** The id DialKit 2.1 generated for this timeline, or how to derive it from the current name. */
  legacyId?: string | ((name: string) => string);
  /**
   * An `autoplay` option that changes in `update` plays or pauses the registered
   * timeline. For adapters whose host calls an `updateConfig`; elsewhere `autoplay`
   * only says how the timeline starts.
   */
  liveAutoplay?: boolean;
};

export type TimelineBindingUpdate<T extends TimelineConfig> = {
  name?: string;
  config?: T;
  /** Replaces the options as a whole. */
  options?: TimelineBindingOptions;
};

export type TimelineBinding<T extends TimelineConfig> = TimelineActions & {
  readonly id: string;
  readonly connected: boolean;
  /** Registers the clip values and then the transport, as the timeline currently stands. No-op while connected. */
  connect(): void;
  /** Unregisters both. No-op while disconnected; `connect` may follow. */
  disconnect(): void;
  /** `disconnect`, for good: `connect`, `update` and the transport actions do nothing afterwards. */
  dispose(): void;
  /**
   * Records a new name, config or options without telling the stores, for phases
   * that must stay free of side effects (a React render, a computed value). Values
   * resolve against the staged config at once; the stores hear of it on the next
   * `update` or `connect`. The config is parsed again when its JSON changed, and an
   * object passed again by identity is taken as unchanged without serializing it.
   * `force` reads the config and the options in full regardless: for ones edited in
   * place, and for a reactive caller to track every field of them.
   */
  stage(next: TimelineBindingUpdate<T>, how?: { force?: boolean }): void;
  /**
   * Stages `next` and, while connected, tells the stores what changed since they
   * were last told. `force` also republishes the clip values when nothing did, so
   * that subscribers hear of every call.
   */
  update(next?: TimelineBindingUpdate<T>, how?: { force?: boolean }): void;
  /**
   * Transport state, controls and every clip's state at the playhead: the same
   * object until the transport, a clip's values or the loop start change.
   */
  getValues(): DialTimelineValues<T>;
  /** Hears every change to `getValues()` while connected, once per change. */
  subscribe(listener: () => void): () => void;
};

/** JSON of a config, remembered for as long as the same object is passed. Undefined when it can't be serialized. */
function serializer(): (value: unknown, fresh: boolean) => string | undefined {
  let last: { value: unknown; text: string | undefined } | undefined;
  return (value, fresh) => {
    if (fresh || !last || !Object.is(last.value, value)) {
      let text: string | undefined;
      try {
        text = JSON.stringify(value);
      } catch {
        text = undefined;
      }
      last = { value, text };
    }
    return last.text;
  };
}

function copyOf<V>(option: V): V {
  return typeof option === 'object' && option !== null ? { ...option } : option;
}

export function createTimelineBinding<T extends TimelineConfig>(init: TimelineBindingInit<T>): TimelineBinding<T> {
  const { id } = init;
  let name = init.name;
  let options = init.options ?? {};
  const textOf = serializer();
  let configText = textOf(init.config, false);
  let parsed: ParsedTimeline = parseTimelineConfig(init.config);
  let connected = false;
  let disposed = false;
  let stopValues: (() => void) | undefined;
  let stopTransport: (() => void) | undefined;
  /**
   * The clip values a disconnected binding compiles from: the store's as they were
   * when it was created, disconnected or last updated. Undefined while connected,
   * when they are read from the store.
   */
  let lastValues: Record<string, DialValue> | undefined;
  let cache: { timeline: TimelineStaticState; transport: TimelineTransport; loopStart: number; values: DialTimelineValues<T> } | undefined;
  const listeners = new Set<() => void>();
  let emitted = false;
  /** Set when the clip values' notification has handed the transport the current meta. */
  let pushed = false;

  const panelUpdate = () => ({ name, config: parsed.dialConfig, options: { persist: options.persist } });
  // The clip values are a panel: presets, persistence, reset and copy all work on timing data.
  const panel = createPanelBinding<DialConfig>({
    id,
    retainOnUnmount: init.retainOnUnmount,
    adoptByName: init.adoptByName,
    legacyId: init.legacyId,
    kind: 'timeline',
    ...panelUpdate(),
  });
  lastValues = panel.getFlatValues();

  const actions: TimelineActions = {
    play: () => { if (!disposed) TimelineStore.play(id); },
    pause: () => { if (!disposed) TimelineStore.pause(id); },
    replay: () => { if (!disposed) TimelineStore.replay(id); },
    seek: (time) => { if (!disposed) TimelineStore.seek(id, time); },
  };

  /**
   * The compiled timeline for the staged config and the stored values. Its
   * duration is the one the transport, the dock and the values all get.
   * The compilation is shared (see `computeStaticTimeline`): asking again costs a lookup.
   */
  const timeline = () => computeStaticTimeline(parsed, lastValues ?? panel.getFlatValues());
  const meta = () => buildTimelineMeta(id, name, timeline().duration, parsed, options.loop);

  function emit(): void {
    emitted = true;
    listeners.forEach((listener) => listener());
  }

  function stage(next: TimelineBindingUpdate<T>, how: { force?: boolean } = {}): void {
    name = next.name ?? name;
    options = next.options ?? options;
    // An option edited in place is the object the panel last saw: a copy is what shows it the change.
    if (how.force) options = { ...options, persist: copyOf(options.persist), loop: copyOf(options.loop) };
    if (next.config !== undefined) {
      const text = textOf(next.config, Boolean(how.force));
      // A config that can't be serialized can't be compared, so it is parsed every time.
      if (text === undefined || text !== configText) {
        configText = text;
        parsed = parseTimelineConfig(next.config);
      }
    }
    panel.stage(panelUpdate());
  }

  function disconnect(): void {
    if (!connected) return;
    // What the clips were compiled from stays readable after an unretained panel's values are gone.
    lastValues = panel.getFlatValues();
    connected = false;
    stopValues?.();
    stopTransport?.();
    stopValues = stopTransport = undefined;
    TimelineStore.unregister(id);
    panel.disconnect();
  }

  return {
    id,
    ...actions,
    get connected() {
      return connected;
    },
    connect() {
      if (connected || disposed) return;
      connected = true;
      lastValues = undefined;
      // A hot update can hand this id the clip values another one just released:
      // the playback released with them comes along.
      let adoptFrom: string | undefined;
      const stopMoves = DialStore.subscribePanelMoves((from, to) => {
        if (to === id) adoptFrom = from;
      });
      panel.connect();
      stopMoves();
      // After the panel, so the transport starts with the duration of the stored values.
      TimelineStore.register(meta(), { autoplay: options.autoplay ?? true, adoptFrom });
      stopValues = panel.subscribe(() => {
        // An edit can change the timeline's length: the transport hears of it here,
        // before anyone reads values that were compiled from the edit.
        emitted = false;
        TimelineStore.update(meta());
        pushed = true;
        // An edit that leaves the meta alone doesn't touch the transport, and a
        // paused timeline has no tick to carry it, yet the values did change.
        if (!emitted) emit();
      });
      stopTransport = TimelineStore.subscribe(id, emit);
      emit();
    },
    disconnect,
    dispose() {
      disconnect();
      disposed = true;
    },
    stage,
    update(next = {}, how = {}) {
      if (disposed) return;
      const wasAutoplay = options.autoplay ?? true;
      stage(next, how);
      if (!connected) {
        // Nothing to tell: read the values again, which another registration of the id may have changed.
        if (how.force) lastValues = panel.getFlatValues();
        return;
      }
      // A changed config reaches the panel first: its notification compiles the
      // clips from the reconciled values and pushes the meta (see `connect`).
      pushed = false;
      panel.update(panelUpdate(), how);
      // A change the panel has no part in (the loop, a clip's loop mode) notifies nobody, so it is pushed here.
      if (!pushed) TimelineStore.update(meta());
      if (init.liveAutoplay) {
        const autoplay = options.autoplay ?? true;
        if (autoplay !== wasAutoplay) {
          if (autoplay) TimelineStore.play(id);
          else TimelineStore.pause(id);
        }
      }
    },
    getValues() {
      const compiled = timeline();
      const transport = TimelineStore.getTransport(id);
      const loopStart = resolveTimelineLoop(options.loop).start;
      if (!cache || cache.timeline !== compiled || cache.transport !== transport || cache.loopStart !== loopStart) {
        cache = {
          timeline: compiled,
          transport,
          loopStart,
          values: buildTimelineValues<T>(compiled.clips, transport, compiled.duration, loopStart, actions),
        };
      }
      return cache.values;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
