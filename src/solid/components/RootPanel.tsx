import { activateOnKey } from '../../control-keyboard';
import { COLLAPSED_PANEL_SIZE, PANEL_WIDTH } from '../../panel-drag';
import { measurePanelHeight, observePanelHeader } from '../../panel-size';
import { createSignal, createEffect, on, onCleanup, untrack, Show, JSX } from 'solid-js';
import { isServer } from 'solid-js/web';
import { animate } from 'motion';
import { ICON_CLOSE, ICON_PANEL } from '../../icons';
import type { AnimationHandle } from '../primitives';
import { getActiveElement } from '../../dom-root';

export interface RootPanelProps {
  title: string;
  children: JSX.Element;
  defaultOpen?: boolean;
  open?: boolean;
  inline?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  toolbar?: JSX.Element;
  panelHeightOffset?: number;
}

const morphTransition = { type: 'spring' as const, visualDuration: 0.15, bounce: 0.3 };

/**
 * The top-level panel shell: header with panel icon and toolbar, and (in
 * popover mode) the bubble-to-panel morph animation with drag-friendly
 * collapsed state. Section folding lives in Folder.
 */
export function RootPanel(props: RootPanelProps) {
  // Inline vs popover picks a different component tree; treat it as static
  // configuration (DialRoot never changes mode at runtime).
  const inline = props.inline ?? false;

  const [localOpen, setIsOpen] = createSignal(props.defaultOpen ?? true);
  const isOpen = () => props.open ?? localOpen();
  const [contentHeight, setContentHeight] = createSignal<number | undefined>(undefined);
  const [windowHeight, setWindowHeight] = createSignal(isServer ? 800 : window.innerHeight);
  let folderRef: HTMLDivElement | undefined;

  createEffect(() => {
    if (folderRef) onCleanup(observePanelHeader(folderRef));
  });

  const handleToggle = () => {
    if (inline) return;
    const next = !isOpen();
    setIsOpen(next);
    props.onOpenChange?.(next);
  };

  const folderContent = () => (
    <div ref={folderRef} class="dialkit-folder dialkit-folder-root" data-open={String(isOpen())}>
      <div class="dialkit-folder-header dialkit-panel-header" onClick={handleToggle}>
        <div class="dialkit-folder-header-top" role={inline ? undefined : "button"} tabIndex={inline ? undefined : 0} aria-label={props.title} aria-expanded={isOpen()} onKeyDown={(e) => activateOnKey(e, handleToggle)}>
          <Show when={isOpen()}>
            <div class="dialkit-folder-title-row">
              <span class="dialkit-folder-title dialkit-folder-title-root">
                {props.title}
              </span>
            </div>
          </Show>

          <Show when={!inline}>
            <svg class="dialkit-panel-icon" viewBox={isOpen() ? "0 0 24 24" : "0 0 16 16"} fill="none">
              <Show when={isOpen()} fallback={<>
              <path
                opacity="0.5"
                d={ICON_PANEL.path}
                fill="currentColor"
              />
              <circle cx={ICON_PANEL.circles[0].cx} cy={ICON_PANEL.circles[0].cy} r={ICON_PANEL.circles[0].r} fill="currentColor" stroke="currentColor" stroke-width="1.25" />
              <circle cx={ICON_PANEL.circles[1].cx} cy={ICON_PANEL.circles[1].cy} r={ICON_PANEL.circles[1].r} fill="currentColor" stroke="currentColor" stroke-width="1.25" />
              <circle cx={ICON_PANEL.circles[2].cx} cy={ICON_PANEL.circles[2].cy} r={ICON_PANEL.circles[2].r} fill="currentColor" stroke="currentColor" stroke-width="1.25" />
              </>}>
                <path d={ICON_CLOSE} stroke="currentColor" stroke-width="2" stroke-linecap="round" />
              </Show>
            </svg>
          </Show>
        </div>

        <Show when={props.toolbar && isOpen()}>
          <div class="dialkit-panel-toolbar" onClick={(e) => e.stopPropagation()}>
            {props.toolbar}
          </div>
        </Show>
      </div>

      <Show when={isOpen()}>
        <div class="dialkit-folder-content">
          <div class="dialkit-folder-inner">{props.children}</div>
        </div>
      </Show>
    </div>
  );

  if (inline) {
    return (
      <div class="dialkit-panel-inner dialkit-panel-inline">
        {folderContent()}
      </div>
    );
  }

  let panelRef!: HTMLDivElement;
  let morphAnim: AnimationHandle | null = null;
  let tapAnim: AnimationHandle | null = null;

  const onWindowResize = () => setWindowHeight(window.innerHeight);
  window.addEventListener('resize', onWindowResize);
  onCleanup(() => {
    window.removeEventListener('resize', onWindowResize);
    morphAnim?.stop();
    tapAnim?.stop();
  });

  // Measure the whole folder (header + content) to size the open panel.
  createEffect(() => {
    if (!isOpen()) return;
    const el = folderRef;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const h = measurePanelHeight(el);
      setContentHeight((prev) => (prev === h ? prev : h));
    });
    ro.observe(el);
    onCleanup(() => ro.disconnect());
  });

  const measuredOpenHeight = () => (
    contentHeight() !== undefined
      ? Math.min(contentHeight()! + (props.panelHeightOffset ?? 0), windowHeight() - 32)
      : panelRef.getBoundingClientRect().height
  );

  // Bubble <-> panel morph: first run just applies resting styles; later
  // open-state changes animate. on() keeps height reads untracked so only
  // transitions trigger the morph.
  createEffect(on(isOpen, (open, prevOpen) => {
    const target = {
      width: open ? PANEL_WIDTH : COLLAPSED_PANEL_SIZE,
      height: open ? measuredOpenHeight() : COLLAPSED_PANEL_SIZE,
      borderRadius: open ? 14 : COLLAPSED_PANEL_SIZE / 2,
      boxShadow: open ? 'var(--dial-shadow)' : 'var(--dial-shadow-collapsed)',
    };

    panelRef.style.cursor = open ? '' : 'pointer';
    panelRef.style.overflow = open ? 'hidden auto' : 'hidden';

    if (prevOpen === undefined) {
      panelRef.style.width = `${target.width}px`;
      panelRef.style.height = `${target.height}px`;
      panelRef.style.borderRadius = `${target.borderRadius}px`;
      panelRef.style.boxShadow = target.boxShadow;
      return;
    }

    morphAnim?.stop();
    morphAnim = animate(panelRef, target, {
      ...morphTransition,
      onComplete: () => {
        morphAnim = null;
      },
    });
  }));

  // Track content growth/shrink while open without re-triggering the morph.
  createEffect(on([contentHeight, windowHeight] as const, ([height, winHeight]) => {
    if (height === undefined || !untrack(isOpen)) return;
    const nextHeight = Math.min(height + (props.panelHeightOffset ?? 0), winHeight - 32);
    if (morphAnim) {
      // The first content measurement can arrive after opening starts. Retarget
      // the morph so its stale collapsed-height target cannot overwrite it.
      morphAnim.stop();
      morphAnim = animate(panelRef, {
        width: PANEL_WIDTH,
        height: nextHeight,
        borderRadius: 14,
        boxShadow: 'var(--dial-shadow)',
      }, { ...morphTransition, onComplete: () => { morphAnim = null; } });
    } else {
      panelRef.style.height = `${nextHeight}px`;
    }
  }, { defer: true }));

  // Expand-on-tap while collapsed uses a native listener: stopPropagation here
  // prevents the (delegated) header onClick from firing a second toggle.
  createEffect(() => {
    if (isOpen()) return;
    const handler = (e: Event) => {
      e.stopPropagation();
      handleToggle();
    };
    panelRef.addEventListener('click', handler);
    onCleanup(() => panelRef.removeEventListener('click', handler));
  });

  const pressTo = (scale: number) => {
    if (isOpen()) return;
    tapAnim?.stop();
    tapAnim = animate(panelRef, { scale }, morphTransition);
  };

  return (
    <div
      ref={panelRef}
      class="dialkit-panel-inner"
      data-collapsed={String(!isOpen())}
      onPointerDown={() => {
        if (isOpen()) return;
        (getActiveElement() as HTMLElement | null)?.blur?.();
        pressTo(0.9);
      }}
      onPointerUp={() => pressTo(1)}
      onPointerCancel={() => pressTo(1)}
      onPointerLeave={() => pressTo(1)}
    >
      {folderContent()}
    </div>
  );
}
