import { h, isReactive, onBeforeUnmount, onMounted, ref, shallowRef, watch, type CSSProperties } from 'vue';

type Mounted<P> = { update(props: P): void; destroy(): void };

// The host adds no box of its own, so the control lays out as a child of the host's parent.
export const HOST_STYLE: CSSProperties = { display: 'contents' };

/**
 * A reactive object or array as plain data. Reading all of it tracks a change made
 * in place, and the copy reaches the control as a new value. Anything else passes as is.
 */
export function plain<T>(value: T): T {
  if (!isReactive(value)) return value;
  if (Array.isArray(value)) return value.map(plain) as T;
  return Object.fromEntries(Object.entries(value as object).map(([key, item]) => [key, plain(item)])) as T;
}

/**
 * Mounts a plain DialKit control in a host element for as long as the component lives.
 * `read` must read every prop it passes on: the control is updated whenever one changes.
 */
export function useIsland<P, M extends Mounted<P>>(mount: (host: HTMLElement, props: P) => M, read: () => P) {
  const host = ref<HTMLElement>();
  /** Set once mounted, for wrappers that render into the control (Folder). */
  const mounted = shallowRef<M>();
  let control: M | undefined;
  onMounted(() => { mounted.value = control = mount(host.value!, read()); });
  watch(read, (next) => control?.update(next));
  onBeforeUnmount(() => control?.destroy());
  return { host, mounted };
}

/** `useIsland` for a control with nothing of the framework inside it: returns the render function. */
export function island<P>(name: string, mount: (host: HTMLElement, props: P) => Mounted<P>, read: () => P) {
  const { host } = useIsland(mount, read);
  return () => h('div', { ref: host, class: `dialkit-${name}-host`, style: HOST_STYLE });
}
