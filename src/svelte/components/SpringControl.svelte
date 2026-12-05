<script lang="ts">
  import { mountSpringControl, type SpringControlProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  // `panelId` and `path` are unused, and still required as they always were here.
  let props: SpringControlProps & { panelId: string; path: string } = $props();
</script>

<div class="dialkit-spring-host" style="display: contents" use:island={[mountSpringControl, plain({ ...props })]}></div>
