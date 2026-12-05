import type { ReactiveController, ReactiveControllerHost } from 'lit';
import { createTimelineBinding, type DialTimelineOptions, type DialTimelineValues, type TimelineBinding, type TimelineConfig } from '../timeline';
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
  private options: DialTimelineOptions;
  private binding: TimelineBinding<T>;
  private stop?: () => void;

  constructor(private readonly host: ReactiveControllerHost, name: string, config: T, options: CreateDialTimelineOptions = {}) {
    this.id = options.id ?? `lit-timeline-${++nextId}`;
    this.options = options;
    this.binding = createTimelineBinding<T>({ id: this.id, retainOnUnmount: options.id !== undefined, liveAutoplay: true, name, config, options });
    // Lit calls hostConnected() right away when the host is already connected.
    host.addController(this);
  }

  hostConnected() {
    if (this.binding.connected) return;
    this.binding.connect();
    this.stop = this.binding.subscribe(() => this.host.requestUpdate());
    // Retained or persisted values may differ from the defaults rendered before connecting.
    this.host.requestUpdate();
  }

  hostDisconnected() {
    if (!this.binding.connected) return;
    this.stop?.();
    this.stop = undefined;
    this.binding.disconnect();
  }

  /** Sampled clip values plus transport state and controls, cached per frame and per timing edit. */
  get values(): DialTimelineValues<T> {
    return this.binding.getValues();
  }

  getValues(): DialTimelineValues<T> {
    return this.values;
  }

  play() { this.binding.play(); }
  pause() { this.binding.pause(); }
  replay() { this.binding.replay(); }
  seek(time: number) { this.binding.seek(time); }

  /** Reconcile new clips while keeping compatible edits. A key set to undefined clears that option. */
  updateConfig(config: T, options: DialTimelineUpdateOptions = {}) {
    const { name, ...rest } = options;
    this.options = { ...this.options, ...rest };
    // Always republished, changed or not, as a call to updateConfig always has been.
    this.binding.update({ name, config, options: this.options }, { force: true });
    // A disconnected host has no store notification to ask for the update.
    this.host.requestUpdate();
  }
}

export function createDialTimeline<T extends TimelineConfig>(host: ReactiveControllerHost, name: string, config: T, options?: CreateDialTimelineOptions): DialTimelineController<T> {
  return new DialTimelineController(host, name, config, options);
}
export const createDialTimelineController = createDialTimeline;
