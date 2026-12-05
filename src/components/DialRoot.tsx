import { useRef } from 'react';
import { createDialRoot } from '../vanilla';
import type { DialMode, DialPosition, DialRootOptions, DialTheme, DialVersions } from '../vanilla';
import { isDevDefault } from '../env';
import { useMounted } from './island';

export type { DialPosition, DialMode, DialTheme };

interface DialRootProps {
  position?: DialPosition;
  defaultOpen?: boolean;
  mode?: DialMode;
  theme?: DialTheme;
  productionEnabled?: boolean;
  /** @deprecated Ignored: panels always show the version gallery. */
  versions?: DialVersions;
  onOpenChange?: (open: boolean) => void;
}

/**
 * The plain panel root. A popover root lives under `document.body` and renders
 * nothing here. An inline root sits where this component does, as a child of
 * the same parent, so `.sidebar > .dialkit-root` styles it as it always has.
 * Every prop applies in place, so the panel keeps its open state and dragged position.
 */
export function DialRoot({ productionEnabled = isDevDefault, ...props }: DialRootProps) {
  const inline = props.mode === 'inline';
  // Marks the inline root's place: React cannot hand out its parent element without a node of its own.
  const anchor = useRef<HTMLSpanElement>(null);
  const options = (): DialRootOptions => ({
    position: props.position,
    defaultOpen: props.defaultOpen,
    mode: props.mode,
    theme: props.theme,
    versions: props.versions,
    onOpenChange: props.onOpenChange,
    productionEnabled,
    hookName: 'useDialKit',
    target: (inline && anchor.current?.parentElement) || undefined,
  });
  const place = (root: ReturnType<typeof createDialRoot>) => {
    const mark = anchor.current;
    if (inline && mark && root.element.parentNode && mark.nextSibling !== root.element) mark.after(root.element);
    return root;
  };
  // Off means off: nothing is created until the root is first enabled.
  useMounted(
    () => (productionEnabled ? place(createDialRoot(options())) : null),
    (root) => {
      root.update(options());
      place(root);
    }
  );
  return productionEnabled && inline ? <span ref={anchor} className="dialkit-root-anchor" hidden style={{ display: 'none' }} /> : null;
}
