<script lang="ts">
  import { mountButtonGroup, type ButtonGroupProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  let props: ButtonGroupProps = $props();
</script>

<div class="dialkit-buttons-host" style="display: contents" use:island={[mountButtonGroup, plain({ ...props })]}></div>
