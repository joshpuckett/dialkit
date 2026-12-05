import { useEffect, useLayoutEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import type { Mounted } from '../vanilla';

// Every React component in this folder is one of the plain renderer's objects
// (src/vanilla) with React's lifecycle around it. Nothing here draws a control.

// React 18 warns when useLayoutEffect runs in a server render.
export const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * One plain-renderer object for the life of a component: created once the
 * component is in the document, updated after every later render and destroyed
 * on unmount. Nothing runs on the server. StrictMode's mount, unmount, mount
 * gives create, destroy, create. `create` may return null to wait for a later render.
 */
export function useMounted<M extends { destroy(): void }>(create: () => M | null, update: (mounted: M) => void) {
  const mounted = useRef<M | null>(null);
  useIsomorphicLayoutEffect(() => {
    if (mounted.current) update(mounted.current);
    else mounted.current = create();
  });
  useIsomorphicLayoutEffect(() => () => {
    mounted.current?.destroy();
    mounted.current = null;
  }, []);
  return mounted;
}

// The host takes no box of its own, so the control lays out as a child of the host's parent.
export const CONTENTS: CSSProperties = { display: 'contents' };

/**
 * A plain control in a React tree: returns the host element the control mounts
 * into. `block` keeps the host a block of its own.
 */
export function useIsland<P>(
  mount: (host: HTMLElement, props: P) => Mounted<P>,
  props: P,
  className: string,
  block = false
) {
  const host = useRef<HTMLDivElement>(null);
  useMounted(() => mount(host.current!, props), (control) => control.update(props));
  return <div ref={host} className={className} style={block ? undefined : CONTENTS} />;
}
