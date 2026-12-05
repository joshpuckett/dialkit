import type { ObjectDirective } from 'vue';
import { createDialRoot, type DialMode, type DialPosition, type DialRootOptions } from '../../vanilla/index';
import { isDevDefault } from '../../env';

export interface DialKitDirectiveOptions {
  position?: DialPosition;
  defaultOpen?: boolean;
  mode?: DialMode;
  onOpenChange?: (open: boolean) => void;
}

export type DialKitDirectiveValue = DialMode | DialKitDirectiveOptions | undefined;

const roots = new WeakMap<HTMLElement, ReturnType<typeof createDialRoot>>();

/** Every option by name, so one that leaves the binding returns to its default. */
function rootOptions(el: HTMLElement, value: DialKitDirectiveValue): DialRootOptions {
  const given: DialKitDirectiveOptions = !value ? {} : value === 'inline' || value === 'popover' ? { mode: value } : value;
  return {
    position: given.position,
    defaultOpen: given.defaultOpen,
    mode: given.mode,
    onOpenChange: given.onOpenChange,
    target: given.mode === 'inline' ? el : undefined,
    productionEnabled: isDevDefault,
    hookName: 'useDialKit',
  };
}

/** `v-dialkit`: the panel `DialRoot` mounts, with the element as the host of an inline one. */
export const vDialKit: ObjectDirective<HTMLElement, DialKitDirectiveValue> = {
  mounted(el, binding) {
    roots.set(el, createDialRoot(rootOptions(el, binding.value)));
  },
  updated(el, binding) {
    roots.get(el)?.update(rootOptions(el, binding.value));
  },
  beforeUnmount(el) {
    roots.get(el)?.destroy();
    roots.delete(el);
  },
};
