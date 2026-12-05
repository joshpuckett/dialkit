import { Fragment, computed, defineComponent, h, onMounted, onUnmounted, ref, shallowRef, type PropType, type VNodeChild } from 'vue';
import { DialStore } from '../../store/DialStore';
import type { DialValue, PanelConfig } from '../../store/DialStore';
import { Folder } from './Folder';
import { ControlRenderer } from './ControlRenderer';
import { SourceActions } from './SourceActions';
import { VersionGallery } from './VersionGallery';

export const Panel = defineComponent({
  name: 'DialKitPanel',
  props: {
    panel: {
      type: Object as PropType<PanelConfig>,
      required: true,
    },
    defaultOpen: {
      type: Boolean,
      default: true,
    },
    inline: {
      type: Boolean,
      default: false,
    },
    variant: {
      type: String as PropType<'root' | 'section'>,
      default: 'root',
    },
    toolbarExtra: Function as PropType<() => VNodeChild>,
    theme: String as PropType<'light' | 'dark' | 'system'>,
  },
  emits: ['openChange'],
  setup(props, { emit }) {
    const values = shallowRef<Record<string, DialValue>>(DialStore.getValues(props.panel.id));
    const storeOpen = ref<boolean | undefined>(DialStore.getPanelOpen(props.panel.id));
    // The store owns open/collapsed state so it can be driven programmatically.
    const isOpen = computed(() => storeOpen.value ?? props.defaultOpen);

    let unsubscribe: (() => void) | undefined;

    onMounted(() => {
      unsubscribe = DialStore.subscribe(props.panel.id, () => {
        values.value = DialStore.getValues(props.panel.id);
        storeOpen.value = DialStore.getPanelOpen(props.panel.id);
      });
      DialStore.initPanelOpen(props.panel.id, props.defaultOpen);
    });

    onUnmounted(() => {
      unsubscribe?.();
    });

    const handleOpenChange = (open: boolean) => {
      DialStore.setPanelOpen(props.panel.id, open);
      emit('openChange', open);
    };

    return () => {
      // Save changes (while dialkit/vite is connected) and Copy prompt.
      const toolbarNode = h(Fragment, null, [
        h(SourceActions, { panelId: props.panel.id, hookName: 'useDialKit' }),
        props.toolbarExtra?.(),
      ]);

      const content = () => [
        h(VersionGallery, { panelId: props.panel.id, theme: props.theme }),
        h(ControlRenderer, { panelId: props.panel.id, controls: props.panel.controls, values: values.value }),
      ];

      if (props.variant === 'section') {
        return h(Folder, {
          title: props.panel.name,
          open: isOpen.value,
          onOpenChange: handleOpenChange,
          toolbar: () => toolbarNode,
        }, {
          default: content,
        });
      }

      return h('div', { class: 'dialkit-panel-wrapper' }, [
        h(Folder, {
          title: props.panel.name,
          open: isOpen.value,
          isRoot: true,
          inline: props.inline,
          toolbar: () => toolbarNode,
          onOpenChange: handleOpenChange,
        }, {
          default: content,
        }),
      ]);
    };
  },
});
