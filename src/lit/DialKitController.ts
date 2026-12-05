import type { ReactiveController, ReactiveControllerHost } from 'lit';
import { createPanelBinding } from '../store/DialStore';
import type { DialConfig, DialValue, DialKitValueUpdates, PanelBinding, ResolvedValues } from '../store/DialStore';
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
  private options: CreateDialOptions;
  private binding: PanelBinding<T>;
  private stop?: () => void;

  constructor(private readonly host: ReactiveControllerHost, name: string, config: T, options: CreateDialOptions = {}) {
    this.id = options.id ?? `lit-${++nextId}`;
    this.options = options;
    this.binding = createPanelBinding({ id: this.id, retainOnUnmount: options.id !== undefined, name, config, options });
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

  /** Resolved values, cached until the store publishes a new snapshot. */
  get values(): ResolvedValues<T> {
    return this.binding.getValues();
  }

  getValues(): ResolvedValues<T> {
    return this.values;
  }

  setValue(path: string, value: DialValue) {
    this.binding.setValue(path, value);
  }

  setValues(values: DialKitValueUpdates<T>) {
    this.binding.setValues(values);
  }

  resetValues() {
    this.binding.resetValues();
  }

  setOpen(open: boolean) {
    this.binding.setOpen(open);
  }

  getOpen() {
    return this.binding.getOpen();
  }

  /** Reconcile new definitions while keeping compatible edits. A key set to undefined clears that option. */
  updateConfig(config: T, options: DialKitUpdateOptions = {}) {
    const { name, ...rest } = options;
    this.options = { ...this.options, ...rest };
    // Always republished, changed or not, as a call to updateConfig always has been.
    this.binding.update({ name, config, options: this.options }, { force: true });
    this.host.requestUpdate();
  }
}

export function createDialKit<T extends DialConfig>(host: ReactiveControllerHost, name: string, config: T, options?: CreateDialOptions): DialKitController<T> {
  return new DialKitController(host, name, config, options);
}
export const createDialKitController = createDialKit;
