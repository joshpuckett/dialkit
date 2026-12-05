<script lang="ts">
  import { mountTransitionControl, type TransitionControlProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  // `panelId` and `path` are unused, and still required as they always were here.
  let props: TransitionControlProps & { panelId: string; path: string } = $props();
</script>

<div class="dialkit-transition-host" style="display: contents" use:island={[mountTransitionControl, plain({ ...props })]}></div>
