<script lang="ts">
  import { mountPathControl, type PathControlProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  let props: PathControlProps = $props();
</script>

<div class="dialkit-path-host" style="display: contents" use:island={[mountPathControl, plain({ ...props })]}></div>
