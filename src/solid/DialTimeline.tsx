import { createEffect, onCleanup, onMount, untrack, type JSX } from 'solid-js';
import { createDialTimelineRoot, type DialTheme } from '../vanilla/index';
import { isDevDefault } from '../env';

export interface DialTimelineProps {
  theme?: DialTheme;
  defaultVisible?: boolean;
  visible?: boolean;
  onVisibilityChange?: (visible: boolean) => void;
  defaultOpen?: boolean;
  productionEnabled?: boolean;
}

/** The timeline dock, mounted under `document.body`. The server renders nothing. */
export function DialTimeline(props: DialTimelineProps): JSX.Element {
  const options = () => ({
    theme: props.theme,
    defaultVisible: props.defaultVisible,
    visible: props.visible,
    onVisibilityChange: props.onVisibilityChange,
    defaultOpen: props.defaultOpen,
    productionEnabled: props.productionEnabled ?? isDevDefault,
    hookName: 'createDialTimeline',
  });
  onMount(() => {
    const dock = createDialTimelineRoot(untrack(options));
    onCleanup(() => dock.destroy());
    createEffect(() => dock.update(options()));
  });
  return null;
}
