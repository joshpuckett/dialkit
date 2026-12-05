/** What every `mountX(host, props)` of the plain renderer returns. */
type Mounted<P> = { update(props: P): void; destroy(): void };

/**
 * A plain DialKit control inside a Svelte element: `use:island={[mountX, props]}`.
 * Svelte runs an action once its element is in the page (never on the server), calls
 * `update` when anything the argument read has changed, and `destroy` with the element.
 */
export function island<P>(host: HTMLElement, [mount, props]: [(host: HTMLElement, props: P) => Mounted<P>, P]) {
  const mounted = mount(host, props);
  return {
    update: ([, next]: [unknown, P]) => mounted.update(next),
    destroy: () => mounted.destroy(),
  };
}

/**
 * Props as plain data, copied. Copying reads all of it, so an object held in `$state`
 * and edited in place is tracked, and reaches the control as a new value: the controls
 * compare what they are given with what they had.
 */
export function plain<T>(value: T): T {
  if (Array.isArray(value)) return value.map(plain) as T;
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)])) as T;
}
