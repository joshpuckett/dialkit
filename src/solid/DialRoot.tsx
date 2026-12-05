import { createEffect, createSignal, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { createDialRoot, type DialMode, type DialPosition, type DialTheme, type DialVersions } from '../vanilla/index';
import { isDevDefault } from '../env';

export type { DialMode, DialPosition, DialTheme };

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
 * The panel. A popover goes under `document.body`; an inline panel fills a host
 * rendered where this component sits. The server renders nothing.
 */
export function DialRoot(props: DialRootProps): JSX.Element {
  // Hydration gate: the client's first render must match the server's.
  const [mounted, setMounted] = createSignal(false);
  const [host, setHost] = createSignal<HTMLElement>();
  const inline = () => props.mode === 'inline';
  let root: ReturnType<typeof createDialRoot> | undefined;

  onMount(() => setMounted(true));
  createEffect(() => {
    if (!mounted()) return;
    const target = inline() ? host() : undefined;
    // The inline host renders after this effect first runs.
    if (inline() && !target) return;
    const options = {
      target,
      position: props.position,
      defaultOpen: props.defaultOpen,
      mode: props.mode,
      theme: props.theme,
      productionEnabled: props.productionEnabled ?? isDevDefault,
      versions: props.versions,
      onOpenChange: props.onOpenChange,
      hookName: 'createDialKit',
    };
    if (root) root.update(options);
    else root = createDialRoot(options);
  });
  onCleanup(() => root?.destroy());

  return (
    <Show when={mounted() && inline()}>
      <div ref={setHost} class="dialkit-island" style={{ display: 'contents' }} />
    </Show>
  );
}
