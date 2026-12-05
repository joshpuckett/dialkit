<script lang="ts">
  import { mountShortcutsMenu, type ShortcutsMenuProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  let props: ShortcutsMenuProps = $props();
</script>

<div class="dialkit-shortcuts-host" style="display: contents" use:island={[mountShortcutsMenu, plain({ ...props })]}></div>
