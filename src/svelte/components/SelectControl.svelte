<script lang="ts">
  import { mountSelectControl, type SelectControlProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  let props: SelectControlProps = $props();
</script>

<div class="dialkit-select-host" style="display: contents" use:island={[mountSelectControl, plain({ ...props })]}></div>
