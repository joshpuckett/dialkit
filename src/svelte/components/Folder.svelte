<script lang="ts">
  import { getAllContexts, mount, unmount, type Snippet } from 'svelte';
  import { mountFolder, type FolderProps } from 'dialkit/vanilla';
  import { island } from '../island';
  import Slot from './Slot.svelte';

  let {
    title,
    defaultOpen = true,
    open,
    isRoot = false,
    inline = false,
    onOpenChange,
    toolbar,
    children,
  } = $props<{
    title: string;
    defaultOpen?: boolean;
    open?: boolean;
    isRoot?: boolean;
    inline?: boolean;
    onOpenChange?: (isOpen: boolean) => void;
    /** A folder with a toolbar that is not the root is a panel section. */
    toolbar?: Snippet;
    /** Unused: the root panel takes its height from its content. */
    panelHeightOffset?: number;
    children?: Snippet;
  }>();

  // The plain folder fixes its kind at mount, so a change of kind mounts a new one.
  const kind = $derived(isRoot ? (inline ? 'inline' : 'root') : toolbar ? 'section' : 'folder');
  const context = getAllContexts();

  /** The plain folder, with the snippets rendered into its body and toolbar. They live and die with it. */
  function folder(host: HTMLElement, props: FolderProps) {
    // A folder that is not the root panel is this element itself, so sibling folders share dividers.
    const plain = mountFolder(host, props, { host: true });
    const slots = [
      mount(Slot, { target: plain.body, context, props: { get children() { return children; } } }),
      mount(Slot, { target: plain.toolbar, context, props: { get children() { return toolbar; } } }),
    ];
    return {
      update: plain.update,
      destroy() {
        slots.forEach((slot) => void unmount(slot));
        plain.destroy();
      },
    };
  }
</script>

{#key kind}
  <div
    style:display={isRoot ? 'contents' : undefined}
    use:island={[folder, { title, defaultOpen, open, isRoot, isSection: kind === 'section', inline, onOpenChange }]}
  ></div>
{/key}
