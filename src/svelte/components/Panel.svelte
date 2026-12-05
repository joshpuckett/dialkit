<script lang="ts">
  import type { Snippet } from 'svelte';
  import { DialStore } from 'dialkit/store';
  import type { DialValue, PanelConfig } from 'dialkit/store';
  import Folder from './Folder.svelte';
  import VersionGallery from './VersionGallery.svelte';
  import ControlRenderer from './ControlRenderer.svelte';
  import SourceActions from './SourceActions.svelte';

  let { panel, defaultOpen = true, inline = false, onOpenChange, variant = 'root', toolbarExtra, theme } = $props<{
    panel: PanelConfig;
    defaultOpen?: boolean;
    inline?: boolean;
    onOpenChange?: (open: boolean) => void;
    variant?: 'root' | 'section';
    toolbarExtra?: Snippet;
    theme?: 'light' | 'dark' | 'system';
  }>();

  const panelId = $derived(panel.id);
  // The store owns open/collapsed state so it can be driven programmatically.
  let storeOpen = $state<boolean | undefined>(DialStore.getPanelOpen(panel.id));
  const isOpen = $derived(storeOpen ?? defaultOpen);
  let values = $state.raw<Record<string, DialValue>>(DialStore.getValues(panel.id));

  $effect(() => {
    const id = panelId;
    const sync = () => {
      values = DialStore.getValues(id);
      storeOpen = DialStore.getPanelOpen(id);
    };
    sync();
    return DialStore.subscribe(id, sync);
  });

  $effect(() => {
    DialStore.initPanelOpen(panelId, defaultOpen);
  });

  const handleOpenChange = (open: boolean) => {
    DialStore.setPanelOpen(panel.id, open);
    onOpenChange?.(open);
  };
</script>

{#snippet panelToolbar()}
  <!-- Save changes (while dialkit/vite is connected) and Copy prompt. -->
  <SourceActions panelId={panel.id} hookName="createDialKit" />

  {#if toolbarExtra}
    {@render toolbarExtra()}
  {/if}
{/snippet}

{#snippet panelControls()}
  <VersionGallery panelId={panel.id} {theme} />
  {#each panel.controls as control (control.path)}
    <ControlRenderer panelId={panel.id} {control} {values} />
  {/each}
{/snippet}

{#if variant === 'section'}
  <Folder title={panel.name} open={isOpen} onOpenChange={handleOpenChange}>
    {#snippet toolbar()}
      {@render panelToolbar()}
    {/snippet}
    {@render panelControls()}
  </Folder>
{:else}
  <div class="dialkit-panel-wrapper">
    <Folder title={panel.name} open={isOpen} isRoot={true} {inline} onOpenChange={handleOpenChange}>
      {#snippet toolbar()}
        {@render panelToolbar()}
      {/snippet}

      {@render panelControls()}
    </Folder>
  </div>
{/if}
