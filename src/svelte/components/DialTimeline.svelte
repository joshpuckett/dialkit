<script lang="ts">
  import { isDevDefault } from 'dialkit/timeline';
  import { createDialTimelineRoot, type DialTheme, type DialTimelineOptions } from 'dialkit/vanilla';
  import { island } from '../island';

  let { productionEnabled = isDevDefault, theme, defaultVisible, visible, onVisibilityChange, defaultOpen } = $props<{
    theme?: DialTheme;
    defaultVisible?: boolean;
    visible?: boolean;
    onVisibilityChange?: (visible: boolean) => void;
    defaultOpen?: boolean;
    productionEnabled?: boolean;
  }>();

  const dock = (target: HTMLElement, options: DialTimelineOptions) => {
    const plain = createDialTimelineRoot({ ...options, target, hookName: 'createDialTimeline' });
    return { update: plain.update, destroy: plain.destroy };
  };
</script>

<!-- The dock mounts under the body, so the body is its host and this component has no element of its own. -->
<svelte:body use:island={[dock, { theme, defaultVisible, visible, onVisibilityChange, defaultOpen, productionEnabled }]} />
