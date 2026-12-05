<script lang="ts">
  import { mountSlider, type SliderProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  let props: SliderProps = $props();
</script>

<div class="dialkit-slider-host" style="display: contents" use:island={[mountSlider, plain({ ...props })]}></div>
