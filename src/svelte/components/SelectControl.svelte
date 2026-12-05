<script lang="ts">
  import { observeDropdownKeyboard } from '../../dropdown-keyboard';
import { openDropdownOnKey } from '../../control-keyboard';

  import { Spring } from 'svelte/motion';
  import Portal from '../Portal.svelte';
  import { dropdownTransition } from './transitions';
  import { getDialKitPortalRoot, getDropdownPosition, observeDropdownPosition, type DropdownPosition } from '../../dropdown-position';
  import { ICON_CHEVRON } from '../../icons';
  import { eventWithin } from '../../dom-root';

  type SelectOption = string | { value: string; label: string };

  let { label, value, options, onChange } = $props<{
    label: string;
    value: string;
    options: SelectOption[];
    onChange: (value: string) => void;
  }>();

  let isOpen = $state(false);
  let pos = $state<DropdownPosition | null>(null);
  let portalTarget = $state<HTMLElement | null>(null);
  let triggerRef: HTMLButtonElement | undefined;
  let dropdownRef: HTMLDivElement | undefined;

  const chevronRotation = new Spring(0, { stiffness: 0.2, damping: 0.6 });

  const toTitleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

  const normalized = $derived(
    options.map((opt: SelectOption) =>
      typeof opt === 'string' ? { value: opt, label: toTitleCase(opt) } : opt
    )
  );

  const selectedOption = $derived(normalized.find((o: { value: string; label: string }) => o.value === value));

  const updatePos = () => {
    if (!triggerRef || !portalTarget || typeof window === 'undefined') return;
    const dropdownHeight = dropdownRef ? dropdownRef.scrollHeight + 2 : 10 + normalized.length * 36;
    pos = getDropdownPosition(triggerRef, portalTarget, { dropdownHeight, fixed: true });
  };

  const openDropdown = () => {
    updatePos();
    isOpen = true;
  };

  const closeDropdown = () => {
    isOpen = false;
  };

  const dropdownStyle = $derived.by(() => {
    if (!pos || typeof window === 'undefined') return '';

    if (pos.above) {
      return `position:fixed;left:${pos.left}px;top:${pos.top}px;width:${pos.width}px;max-height:${pos.maxHeight}px;transform-origin:bottom;`;
    }

    return `position:fixed;left:${pos.left}px;top:${pos.top}px;width:${pos.width}px;max-height:${pos.maxHeight}px;transform-origin:top;`;
  });

  $effect(() => {
    if (typeof document === 'undefined' || !triggerRef) return;

    portalTarget = getDialKitPortalRoot(triggerRef) ?? document.body;
  });

  $effect(() => {
    chevronRotation.set(isOpen ? 180 : 0);
  });

  $effect(() => {
    if (!isOpen || typeof window === 'undefined') return;

    const handleViewportChange = () => updatePos();

    const handleClick = (e: MouseEvent) => {
      if (eventWithin(e, triggerRef, dropdownRef)) return;
      closeDropdown();
    };

    const stopPosition = observeDropdownPosition(triggerRef!, updatePos, () => dropdownRef);
    const stopKeyboard = observeDropdownKeyboard(triggerRef!, () => dropdownRef, closeDropdown);
    document.addEventListener('mousedown', handleClick);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);

    return () => {
      stopKeyboard();
      stopPosition();
      document.removeEventListener('mousedown', handleClick);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  });
</script>

<div class="dialkit-select-row">
  <button
    bind:this={triggerRef}
    class="dialkit-select-trigger"
    onclick={() => (isOpen ? closeDropdown() : openDropdown())}
    data-open={String(isOpen)}
    type="button" aria-haspopup="listbox" aria-expanded={isOpen} disabled={!options.length}
    onkeydown={(e) => openDropdownOnKey(e, openDropdown)}
  >
    <span class="dialkit-select-label">{label}</span>
    <div class="dialkit-select-right">
      <span class="dialkit-select-value">{selectedOption?.label ?? value}</span>
      <svg
        class="dialkit-select-chevron"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        style:transform={`rotate(${chevronRotation.current}deg)`}
      >
        <path d={ICON_CHEVRON} />
      </svg>
    </div>
  </button>

  {#if portalTarget}
    <Portal target={portalTarget}>
      {#if isOpen && pos}
        <div
          bind:this={dropdownRef}
          class="dialkit-select-dropdown"
          style={dropdownStyle}
          transition:dropdownTransition={{ above: pos.above }}
        >
          {#each normalized as option (option.value)}
            <button
              class="dialkit-select-option"
              data-selected={String(option.value === value)}
              onclick={() => {
                onChange(option.value);
                closeDropdown();
              }}
            >
              {option.label}
            </button>
          {/each}
        </div>
      {/if}
    </Portal>
  {/if}
</div>
