<script lang="ts">
  import { mountColorControl, type ColorControlProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  let props: ColorControlProps = $props();
</script>

<div class="dialkit-color-host" style="display: contents" use:island={[mountColorControl, plain({ ...props })]}></div>
