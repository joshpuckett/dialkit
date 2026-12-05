<script lang="ts">
  import { createDialRoot, type DialMode, type DialPosition, type DialRootOptions, type DialTheme, type DialVersions } from 'dialkit/vanilla';
  import { island } from '../island';
  import { themeCSS } from '../theme-css';

  const nodeEnv = (globalThis as typeof globalThis & { process?: { env?: { NODE_ENV?: string } } }).process?.env?.NODE_ENV;
  const viteMode = (import.meta as { env?: { MODE?: string } }).env?.MODE;
  const isDevDefault = nodeEnv
    ? nodeEnv !== 'production'
    : viteMode
      ? viteMode !== 'production'
      : true;

  let { productionEnabled = isDevDefault, position, defaultOpen, mode, theme, versions, onOpenChange } = $props<{
    position?: DialPosition;
    defaultOpen?: boolean;
    mode?: DialMode;
    theme?: DialTheme;
    productionEnabled?: boolean;
    /** @deprecated Ignored: panels always show the version gallery. */
    versions?: DialVersions;
    onOpenChange?: (open: boolean) => void;
  }>();

  /** A popover root goes under `document.body`; an inline root fills this component's own element. */
  function root(host: HTMLElement, props: DialRootOptions) {
    const options = (next: DialRootOptions): DialRootOptions => {
      // With the gate off nothing is injected, as nothing is mounted or subscribed.
      if (next.productionEnabled && !document.getElementById('dialkit-theme')) {
        const style = document.createElement('style');
        style.id = 'dialkit-theme';
        style.textContent = themeCSS;
        document.head.appendChild(style);
      }
      return { ...next, hookName: 'createDialKit', target: next.mode === 'inline' ? host : undefined };
    };
    const plain = createDialRoot(options(props));
    return { update: (next: DialRootOptions) => plain.update(options(next)), destroy: plain.destroy };
  }
</script>

<div
  class="dialkit-root-host"
  style="display: contents"
  use:island={[root, { position, defaultOpen, mode, theme, versions, onOpenChange, productionEnabled }]}
></div>
