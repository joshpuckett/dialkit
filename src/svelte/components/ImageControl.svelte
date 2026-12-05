<script lang="ts">
  import { mountImageControl, type ImageControlProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  let props: ImageControlProps = $props();
</script>

<div class="dialkit-image-host" style="display: contents" use:island={[mountImageControl, plain({ ...props })]}></div>
