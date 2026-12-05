import { defineComponent, h, onMounted, onUnmounted, ref, watch, type PropType } from 'vue';
import type { DialValue } from '../../store/DialStore';
import { mountSourceActions, type SourceActionsProps } from '../../source-actions';

/** Mounts the shared Save changes and Copy prompt buttons (see source-actions.ts). */
export const SourceActions = defineComponent({
  name: 'DialKitSourceActions',
  props: {
    panelId: { type: String, required: true },
    hookName: { type: String, required: true },
    normalizeCopy: Function as PropType<(values: Record<string, DialValue>) => Record<string, DialValue>>,
    layout: String as PropType<'toolbar' | 'dock'>,
  },
  setup(props) {
    const host = ref<HTMLSpanElement | null>(null);
    let mounted: ReturnType<typeof mountSourceActions> | undefined;
    const read = (): SourceActionsProps => ({ panelId: props.panelId, hookName: props.hookName, normalizeCopy: props.normalizeCopy, layout: props.layout });
    onMounted(() => { mounted = mountSourceActions(host.value!, read()); });
    watch(() => [props.panelId, props.hookName, props.normalizeCopy], () => mounted?.update(read()));
    onUnmounted(() => mounted?.destroy());
    return () => h('span', { ref: host, class: 'dialkit-actions-host' });
  },
});
