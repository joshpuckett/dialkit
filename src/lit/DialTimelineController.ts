import type { ReactiveController, ReactiveControllerHost } from 'lit';
import { DialStore } from '../store/DialStore';
import { TimelineStore, type TimelineTransport } from '../store/TimelineStore';
import { buildTimelineMeta, buildTimelineValues, computeStaticTimeline, parseTimelineConfig, resolveTimelineLoop, type DialTimelineOptions, type DialTimelineValues, type TimelineConfig } from '../timeline';
import type { CreateDialTimelineOptions, DialTimelineUpdateOptions } from '../vanilla/createDialTimeline';

export type { CreateDialTimelineOptions, DialTimelineUpdateOptions };

let nextId = 0;

/**
 * A timeline bound to a Lit element. It is registered while the element is connected; every
 * transport tick and timing edit requests an update, so `values` can be read from `render()`.
 */
export class DialTimelineController<T extends TimelineConfig> implements ReactiveController {
  // Not derived from the name: renaming a timeline must not discard its tuned values.
  readonly id: string;
  private name: string;
  private parsed: ReturnType<typeof parseTimelineConfig>;
  private compiled: ReturnType<typeof computeStaticTimeline>;
  private options: DialTimelineOptions;
  private connected = false;
  private stop: Array<() => void> = [];
  private cache?: { compiled: ReturnType<typeof computeStaticTimeline>; transport: TimelineTransport; values: DialTimelineValues<T> };
  private readonly actions = {
    play: () => TimelineStore.play(this.id),
    pause: () => TimelineStore.pause(this.id),
    replay: () => TimelineStore.replay(this.id),
    seek: (time: number) => TimelineStore.seek(this.id, time),
  };

  constructor(private readonly host: ReactiveControllerHost, name: string, config: T, options: CreateDialTimelineOptions = {}) {
    this.id = options.id ?? `lit-timeline-${++nextId}`;
    this.name = name;
    this.options = options;
    this.parsed = parseTimelineConfig(config);
    this.compiled = computeStaticTimeline(this.parsed, DialStore.getValues(this.id));
    host.addController(this);
  }

  // `persist` is always an explicit key, so removing the option removes persistence.
  private registration() {
    return { retainOnUnmount: this.options.id !== undefined, persist: this.options.persist, kind: 'timeline' as const };
  }

  private meta() {
    return buildTimelineMeta(this.id, this.name, this.compiled.duration, this.parsed, this.options.loop);
  }

  hostConnected() {
    if (this.connected) return;
    DialStore.registerPanel(this.id, this.name, this.parsed.dialConfig, undefined, this.registration());
    this.compiled = computeStaticTimeline(this.parsed, DialStore.getValues(this.id));
    TimelineStore.register(this.meta(), { autoplay: this.options.autoplay ?? true });
    this.connected = true;
    this.stop = [
      DialStore.subscribe(this.id, () => {
        this.compiled = computeStaticTimeline(this.parsed, DialStore.getValues(this.id));
        TimelineStore.update(this.meta());
        // A paused timeline has no tick to carry an edit that leaves the meta alone.
        this.host.requestUpdate();
      }),
      TimelineStore.subscribe(this.id, () => this.host.requestUpdate()),
    ];
    this.host.requestUpdate();
  }

  hostDisconnected() {
    if (!this.connected) return;
    this.connected = false;
    this.stop.forEach(stop => stop());
    this.stop = [];
    TimelineStore.unregister(this.id);
    DialStore.unregisterPanel(this.id);
  }

  /** Sampled clip values plus transport state and controls, cached per frame and per timing edit. */
  get values(): DialTimelineValues<T> {
    const transport = TimelineStore.getTransport(this.id);
    if (!this.cache || this.cache.compiled !== this.compiled || this.cache.transport !== transport) {
      const values = buildTimelineValues<T>(this.compiled.clips, transport, this.compiled.duration, resolveTimelineLoop(this.options.loop).start, this.actions);
      this.cache = { compiled: this.compiled, transport, values };
    }
    return this.cache.values;
  }

  getValues(): DialTimelineValues<T> {
    return this.values;
  }

  play() { this.actions.play(); }
  pause() { this.actions.pause(); }
  replay() { this.actions.replay(); }
  seek(time: number) { this.actions.seek(time); }

  /** Reconcile new clips while keeping compatible edits. A key set to undefined clears that option. */
  updateConfig(config: T, options: DialTimelineUpdateOptions = {}) {
    const { name, ...rest } = options;
    const wasAutoplay = this.options.autoplay ?? true;
    this.name = name ?? this.name;
    this.parsed = parseTimelineConfig(config);
    this.options = { ...this.options, ...rest };
    if (!this.connected) {
      this.compiled = computeStaticTimeline(this.parsed, DialStore.getValues(this.id));
      this.host.requestUpdate();
      return;
    }
    // The store subscription recompiles and pushes the new meta.
    DialStore.updatePanel(this.id, this.name, this.parsed.dialConfig, undefined, this.registration());
    const autoplay = this.options.autoplay ?? true;
    if (autoplay !== wasAutoplay) {
      if (autoplay) TimelineStore.play(this.id);
      else TimelineStore.pause(this.id);
    }
  }
}

export function createDialTimeline<T extends TimelineConfig>(host: ReactiveControllerHost, name: string, config: T, options?: CreateDialTimelineOptions): DialTimelineController<T> {
  return new DialTimelineController(host, name, config, options);
}
export const createDialTimelineController = createDialTimeline;
