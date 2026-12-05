import { createEffect, onCleanup, onMount } from 'solid-js';
import { mountSourceActions, type SourceActionsProps } from '../../source-actions';

/** Mounts the shared Save changes and Copy prompt buttons (see source-actions.ts). */
export function SourceActions(props: SourceActionsProps) {
  let host!: HTMLSpanElement;
  onMount(() => {
    const read = (): SourceActionsProps => ({ panelId: props.panelId, hookName: props.hookName, normalizeCopy: props.normalizeCopy, layout: props.layout });
    const mounted = mountSourceActions(host, read());
    createEffect(() => mounted.update(read()));
    onCleanup(() => mounted.destroy());
  });
  return <span ref={host} class="dialkit-actions-host" />;
}
