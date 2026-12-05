<script lang="ts">
  import { mountTextControl, type TextControlProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  let props: TextControlProps = $props();
</script>

<div class="dialkit-text-host" style="display: contents" use:island={[mountTextControl, plain({ ...props })]}></div>
