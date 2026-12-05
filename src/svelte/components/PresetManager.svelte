<script lang="ts">
  import { mountPresetManager, type PresetManagerProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  let props: Omit<PresetManagerProps, 'onAdd'> = $props();
</script>

<div class="dialkit-presets-host" style="display: contents" use:island={[mountPresetManager, plain({ ...props })]}></div>
