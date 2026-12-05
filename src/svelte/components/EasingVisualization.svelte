<script lang="ts">
  import { easingPresets as presets, mountEasingVisualization, type EasingVisualizationProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  export const easingPresets = presets;
  let props: EasingVisualizationProps = $props();
</script>

<div class="dialkit-easing-host" style="display: contents" use:island={[mountEasingVisualization, plain({ ...props })]}></div>
