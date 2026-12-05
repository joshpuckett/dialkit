<script lang="ts">
  import { mountToggle, type ToggleProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  let props: ToggleProps = $props();
</script>

<div class="dialkit-toggle-host" style="display: contents" use:island={[mountToggle, plain({ ...props })]}></div>
