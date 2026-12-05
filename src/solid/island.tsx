import { $PROXY, createEffect, onCleanup, onMount, untrack, type JSX } from 'solid-js';

/** What every `mountX(host, props)` of the plain renderer returns. */
interface Mounted<P> {
  update(props: P): void;
  destroy(): void;
}

/**
 * A value held in a Solid store changes in place: the same object, with new contents.
 * Copying it out through the store tracks every field and hands the control an object
 * it can tell from the last one. Anything else passes through as it is.
 */
function plain<T>(value: T): T {
  if (typeof value !== 'object' || value === null || !(value as { [$PROXY]?: unknown })[$PROXY]) return value;
  if (Array.isArray(value)) return value.map(plain) as T;
  return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, plain(nested)])) as T;
}

/**
 * One plain control inside a Solid tree. The host takes no box of its own, so the
 * control lays out as a child of whatever the component sits in. The server renders
 * the empty host; the control mounts on the client, is updated whenever a prop
 * changes, and is destroyed with the component.
 */
export function island<P extends object, H extends Mounted<P>>(
  mount: (host: HTMLElement, props: P) => H,
  props: P,
  /** Runs once after mounting, under an owner that lives as long as the component. */
  ready?: (handle: H) => void,
  /** The control takes the host over as its own element, so the host is a plain box. */
  adopted = false,
): JSX.Element {
  let host!: HTMLDivElement;
  // Reads every prop, so the effect below hears each of them.
  const read = () => {
    const current: Record<string, unknown> = {};
    for (const key of Object.keys(props)) current[key] = plain(props[key as keyof P]);
    return current as P;
  };
  onMount(() => {
    const handle = mount(host, untrack(read));
    onCleanup(() => handle.destroy());
    ready?.(handle);
    createEffect(() => handle.update(read()));
  });
  return adopted ? <div ref={host} /> : <div ref={host} class="dialkit-island" style={{ display: 'contents' }} />;
}
