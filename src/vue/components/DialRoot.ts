import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { createDialRoot, type DialMode, type DialPosition, type DialTheme, type DialVersions } from '../../vanilla/index';
import { isDevDefault } from '../../env';
import { DEFAULT_THEME } from '../../theme';
import { HOST_STYLE } from '../island';

export type { DialPosition, DialMode, DialTheme };

/**
 * The panel: the plain renderer's root, kept in step with the props. A popover root lives
 * under `document.body`; an inline root fills this component's place in the tree.
 */
export const DialRoot = defineComponent({
  name: 'DialKitDialRoot',
  props: {
    position: {
      type: String as () => DialPosition,
      default: 'top-right',
    },
    defaultOpen: {
      type: Boolean,
      default: true,
    },
    mode: {
      type: String as () => DialMode,
      default: 'popover',
    },
    theme: {
      type: String as () => DialTheme,
      default: DEFAULT_THEME,
    },
    productionEnabled: {
      type: Boolean,
      default: isDevDefault,
    },
    /** @deprecated Ignored: panels always show the version gallery. */
    versions: String as () => DialVersions,
  },
  emits: ['openChange'],
  setup(props, { emit }) {
    const host = ref<HTMLElement>();
    const onOpenChange = (open: boolean) => emit('openChange', open);
    const options = () => ({
      position: props.position,
      defaultOpen: props.defaultOpen,
      mode: props.mode,
      theme: props.theme,
      productionEnabled: props.productionEnabled,
      versions: props.versions,
      target: props.mode === 'inline' ? host.value : undefined,
      hookName: 'useDialKit',
      onOpenChange,
    });
    let root: ReturnType<typeof createDialRoot> | undefined;
    onMounted(() => { root = createDialRoot(options()); });
    // After the render, so an inline root's host is there to move into.
    watch(options, (next) => root?.update(next), { flush: 'post' });
    onBeforeUnmount(() => root?.destroy());
    return () => props.mode === 'inline' ? h('div', { ref: host, class: 'dialkit-root-host', style: HOST_STYLE }) : null;
  },
});
