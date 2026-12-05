import type { ReactiveController, ReactiveControllerHost } from 'lit';
import { DialStore, flattenDialValueUpdates, resolveDialValues } from '../store/DialStore';
import type { DialConfig, DialValue, DialKitValueUpdates, ResolvedValues } from '../store/DialStore';
import type { CreateDialOptions, DialKitUpdateOptions } from '../vanilla/createDialKit';

export type { CreateDialOptions, DialKitUpdateOptions };

let nextId = 0;

/**
 * A panel bound to a Lit element. It is registered while the element is connected, and every
 * change requests an update, so `values` can be read straight from `render()`.
 */
export class DialKitController<T extends DialConfig> implements ReactiveController {
  // Not derived from the name: renaming a panel must not discard its tuned values.
  readonly id: string;
  private name: string;
  private config: T;
  private options: CreateDialOptions;
  private connected = false;
  private stop: Array<() => void> = [];
  private cacheKey?: Record<string, DialValue>;
  private cache?: ResolvedValues<T>;

  constructor(private readonly host: ReactiveControllerHost, name: string, config: T, options: CreateDialOptions = {}) {
    this.id = options.id ?? `lit-${++nextId}`;
    this.name = name;
    this.config = config;
    this.options = options;
    // Lit calls hostConnected() right away when the host is already connected.
    host.addController(this);
  }

  // `persist` is always an explicit key, so removing the option removes persistence.
  private registration() {
    return { retainOnUnmount: this.options.id !== undefined, persist: this.options.persist, defaultCollapsed: this.options.defaultCollapsed };
  }

  hostConnected() {
    if (this.connected) return;
    DialStore.registerPanel(this.id, this.name, this.config, this.options.shortcuts, this.registration());
    this.connected = true;
    this.stop = [
      DialStore.subscribe(this.id, () => this.host.requestUpdate()),
      DialStore.subscribeActions(this.id, action => this.options.onAction?.(action)),
    ];
    // Retained or persisted values may differ from the defaults rendered before connecting.
    this.host.requestUpdate();
  }

  hostDisconnected() {
    if (!this.connected) return;
    this.connected = false;
    this.stop.forEach(stop => stop());
    this.stop = [];
    DialStore.unregisterPanel(this.id);
  }

  /** Resolved values, cached until the store publishes a new snapshot. */
  get values(): ResolvedValues<T> {
    const flat = DialStore.getValues(this.id);
    if (!this.cache || flat !== this.cacheKey) {
      this.cacheKey = flat;
      this.cache = resolveDialValues(this.config, flat);
    }
    return this.cache;
  }

  getValues(): ResolvedValues<T> {
    return this.values;
  }

  setValue(path: string, value: DialValue) {
    DialStore.updateValue(this.id, path, value);
  }

  setValues(values: DialKitValueUpdates<T>) {
    DialStore.updateValues(this.id, flattenDialValueUpdates(this.config, values));
  }

  resetValues() {
    DialStore.resetValues(this.id);
  }

  setOpen(open: boolean) {
    DialStore.setPanelOpen(this.id, open);
  }

  getOpen() {
    return DialStore.getPanelOpen(this.id);
  }

  /** Reconcile new definitions while keeping compatible edits. A key set to undefined clears that option. */
  updateConfig(config: T, options: DialKitUpdateOptions = {}) {
    const { name, ...rest } = options;
    this.name = name ?? this.name;
    this.config = config;
    this.options = { ...this.options, ...rest };
    this.cache = undefined;
    if (this.connected) DialStore.updatePanel(this.id, this.name, this.config, this.options.shortcuts, this.registration());
    this.host.requestUpdate();
  }
}

export function createDialKit<T extends DialConfig>(host: ReactiveControllerHost, name: string, config: T, options?: CreateDialOptions): DialKitController<T> {
  return new DialKitController(host, name, config, options);
}
export const createDialKitController = createDialKit;
