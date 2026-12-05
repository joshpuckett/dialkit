<script lang="ts">
  import { mountDialPad, type DialPadProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  let props: DialPadProps = $props();
</script>

<div class="dialkit-pad-host" style="display: contents" use:island={[mountDialPad, plain({ ...props })]}></div>
