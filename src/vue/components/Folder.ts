import { Teleport, computed, defineComponent, h, type PropType, type VNodeChild } from 'vue';
import { mountFolder, type FolderProps } from '../../vanilla/index';
import { HOST_STYLE, useIsland } from '../island';

export const Folder = defineComponent({
  name: 'DialKitFolder',
  props: {
    title: { type: String, required: true },
    open: { type: Boolean, default: undefined },
    defaultOpen: { type: Boolean, default: true },
    isRoot: { type: Boolean, default: false },
    inline: { type: Boolean, default: false },
    toolbar: {
      type: null as unknown as PropType<(() => VNodeChild) | null>,
      required: false,
      default: null,
    },
    /** Unused: the panel sizes itself. */
    panelHeightOffset: {
      type: Number,
      default: 0,
    },
  },
  emits: ['openChange'],
  setup(props, { emit, slots }) {
    const onOpenChange = (open: boolean) => emit('openChange', open);
    // A folder that isn't the root is a section when it has a toolbar. Like the root, that is fixed at mount.
    // Such a folder is the host element itself, so folders side by side are siblings and share dividers.
    const { host, mounted } = useIsland((el, next: FolderProps) => mountFolder(el, next, { host: true }), () => ({
      title: props.title,
      open: props.open,
      defaultOpen: props.defaultOpen,
      isRoot: props.isRoot,
      isSection: !!props.toolbar,
      inline: props.inline,
      onOpenChange,
    }));
    // Vue writes the whole class attribute when a class passed from outside changes,
    // so the classes the folder gave its host are part of what Vue renders.
    const folderClass = computed(() => mounted.value && [...mounted.value.element.classList].filter(name => name.startsWith('dialkit-folder')));
    // The slot and the toolbar render into the mounted folder, so they stay mounted while it is closed.
    // Only a root or a section has its toolbar in the header.
    return () => h('div', { ref: host, class: props.isRoot ? undefined : folderClass.value, style: props.isRoot ? HOST_STYLE : undefined }, mounted.value && [
      h(Teleport, { to: mounted.value.body }, slots.default?.() ?? []),
      props.toolbar && mounted.value.toolbar.parentNode ? h(Teleport, { to: mounted.value.toolbar }, [props.toolbar()]) : null,
    ]);
  },
});
