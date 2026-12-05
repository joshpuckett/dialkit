import { useLayoutEffect, useRef } from 'react';
import { mountSourceActions, type SourceActionsProps } from '../source-actions';

/** Mounts the shared Save changes and Copy prompt buttons (see source-actions.ts). */
export function SourceActions(props: SourceActionsProps) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const mountedRef = useRef<ReturnType<typeof mountSourceActions> | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useLayoutEffect(() => {
    const mounted = mountSourceActions(hostRef.current!, propsRef.current);
    mountedRef.current = mounted;
    return () => {
      mounted.destroy();
      mountedRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    mountedRef.current?.update(props);
  }, [props.panelId, props.hookName, props.normalizeCopy]);

  return <span ref={hostRef} className="dialkit-actions-host" />;
}
