import { batch, createSignal, onMount, onCleanup, type JSX } from 'solid-js';
import { isServer } from 'solid-js/web';
import { DialStore } from '../../store/DialStore';
import type { PanelConfig, DialValue } from '../../store/DialStore';
import { Folder } from './Folder';
import { RootPanel } from './RootPanel';
import { ControlRenderer } from './ControlRenderer';
import { SourceActions } from './SourceActions';
import { VersionGallery } from './VersionGallery';

interface PanelProps {
  panel: PanelConfig;
  defaultOpen?: boolean;
  inline?: boolean;
  onOpenChange?: (open: boolean) => void;
  variant?: 'root' | 'section';
  toolbarExtra?: JSX.Element;
  theme?: 'light' | 'dark' | 'system';
}

export function Panel(props: PanelProps) {
  // DialRoot keeps one Panel per id, so this never changes.
  const panelId = props.panel.id;
  const [values, setValues] = createSignal<Record<string, DialValue>>(
    DialStore.getValues(panelId)
  );
  // The store owns open/collapsed state so it can be driven programmatically.
  const [storeOpen, setStoreOpen] = createSignal(DialStore.getPanelOpen(panelId));
  const isOpen = () => storeOpen() ?? props.defaultOpen ?? true;

  // Subscribed at setup: DialRoot can carry open state into this panel before it mounts.
  if (!isServer) {
    onCleanup(DialStore.subscribe(panelId, () => {
      batch(() => {
        setValues(DialStore.getValues(panelId));
        setStoreOpen(DialStore.getPanelOpen(panelId));
      });
    }));
  }

  onMount(() => DialStore.initPanelOpen(panelId, props.defaultOpen ?? true));

  const handleOpenChange = (open: boolean) => {
    DialStore.setPanelOpen(panelId, open);
    props.onOpenChange?.(open);
  };

  // Save changes (while dialkit/vite is connected) and Copy prompt.
  const toolbar = (
    <>
      <SourceActions panelId={panelId} hookName="createDialKit" />
      {props.toolbarExtra}
    </>
  );

  const content = () => (
    <>
      <VersionGallery panelId={panelId} theme={props.theme} />
      <ControlRenderer panelId={panelId} controls={props.panel.controls} values={values()} />
    </>
  );

  if (props.variant === 'section') {
    return (
      <Folder title={props.panel.name} open={isOpen()} onOpenChange={handleOpenChange} toolbar={toolbar}>
        {content()}
      </Folder>
    );
  }

  return (
    <div class="dialkit-panel-wrapper">
      <RootPanel title={props.panel.name} open={isOpen()} inline={props.inline ?? false} onOpenChange={handleOpenChange} toolbar={toolbar}>
        {content()}
      </RootPanel>
    </div>
  );
}
