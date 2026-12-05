import { memo } from 'react';
import { createDialTimelineRoot } from '../vanilla';
import type { DialTheme, DialTimelineOptions } from '../vanilla';
import { isDevDefault } from '../env';
import { useMounted } from './island';

export interface DialTimelineProps {
  theme?: DialTheme;
  /** Initial dock visibility. Expansion is controlled separately by defaultOpen. */
  defaultVisible?: boolean;
  /** Controlled dock visibility. */
  visible?: boolean;
  onVisibilityChange?: (visible: boolean) => void;
  defaultOpen?: boolean;
  productionEnabled?: boolean;
}

// Memoized: hosts that bind `current` re-render every frame, and the dock
// has nothing to hear from them unless one of its own props changed.
/** The plain timeline dock. It lives under `document.body` and renders nothing here. */
export const DialTimeline = memo(function DialTimeline({ productionEnabled = isDevDefault, ...props }: DialTimelineProps) {
  const options = (): DialTimelineOptions => ({
    theme: props.theme,
    defaultVisible: props.defaultVisible,
    visible: props.visible,
    onVisibilityChange: props.onVisibilityChange,
    defaultOpen: props.defaultOpen,
    productionEnabled,
    hookName: 'useDialTimeline',
  });
  // Off means off: nothing is created until the dock is first enabled.
  useMounted(() => (productionEnabled ? createDialTimelineRoot(options()) : null), (dock) => dock.update(options()));
  return null;
});
