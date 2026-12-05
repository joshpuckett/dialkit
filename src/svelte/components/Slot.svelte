<script lang="ts">
  import type { Snippet } from 'svelte';

  // A snippet as a component, so `mount` can render it into a node the plain renderer owns.
  let { children }: { children?: Snippet } = $props();
</script>

{@render children?.()}
