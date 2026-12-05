<script lang="ts">
  import { untrack } from 'svelte';
  import type { DialValue } from 'dialkit/store';
  import { mountSourceActions } from '../../source-actions';

  // Mounts the shared Save changes and Copy prompt buttons (see source-actions.ts).
  let { panelId, hookName, normalizeCopy, layout } = $props<{
    panelId: string;
    hookName: string;
    normalizeCopy?: (values: Record<string, DialValue>) => Record<string, DialValue>;
    layout?: 'toolbar' | 'dock';
  }>();

  let host: HTMLSpanElement;
  let mounted: ReturnType<typeof mountSourceActions> | undefined;

  $effect(() => {
    mounted = mountSourceActions(host, untrack(() => ({ panelId, hookName, normalizeCopy, layout })));
    return () => {
      mounted?.destroy();
      mounted = undefined;
    };
  });

  $effect(() => {
    mounted?.update({ panelId, hookName, normalizeCopy, layout });
  });
</script>

<span bind:this={host} class="dialkit-actions-host"></span>
