<script lang="ts">
  import { mountSpringVisualization, type SpringVisualizationProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  let props: SpringVisualizationProps = $props();
</script>

<div class="dialkit-spring-viz-host" style="display: contents" use:island={[mountSpringVisualization, plain({ ...props })]}></div>
