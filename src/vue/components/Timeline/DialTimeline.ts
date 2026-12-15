import { defineComponent, onBeforeUnmount, onMounted, watch, type PropType } from 'vue';
import { createDialTimelineRoot, type DialTheme, type DialTimelineHandle } from '../../../vanilla/index';
import { isDevDefault } from '../../../env';
import { DEFAULT_THEME } from '../../../theme';

/** The timeline dock: the plain renderer's, under `document.body`, kept in step with the props. */
export const DialTimeline = defineComponent({
  name: 'DialKitTimeline',
  props: {
    theme: { type: String as PropType<DialTheme>, default: DEFAULT_THEME },
    defaultVisible: { type: Boolean, default: true },
    visible: {
      type: Boolean as PropType<boolean | undefined>,
      default: undefined,
    },
    onVisibilityChange: Function as PropType<(visible: boolean) => void>,
    defaultOpen: { type: Boolean, default: true },
    productionEnabled: { type: Boolean, default: isDevDefault },
  },
  setup(props) {
    const options = () => ({
      theme: props.theme,
      defaultVisible: props.defaultVisible,
      visible: props.visible,
      onVisibilityChange: props.onVisibilityChange,
      defaultOpen: props.defaultOpen,
      productionEnabled: props.productionEnabled,
      hookName: 'useDialTimeline',
    });
    let dock: DialTimelineHandle | undefined;
    onMounted(() => { dock = createDialTimelineRoot(options()); });
    watch(options, (next) => dock?.update(next));
    onBeforeUnmount(() => dock?.destroy());
    return () => null;
  },
});
