// Every control is the plain renderer's, mounted in an island (see island.tsx).

import { children, mergeProps, splitProps, untrack, type JSX } from 'solid-js';
import { insert } from 'solid-js/web';
import {
  mountButtonGroup,
  mountColorControl,
  mountControlRenderer,
  mountDialPad,
  mountEasingVisualization,
  mountFolder,
  mountImageControl,
  mountPresetManager,
  mountSelectControl,
  mountShortcutsMenu,
  mountSlider,
  mountSpringControl,
  mountSpringVisualization,
  mountTextControl,
  mountToggle,
  mountTransitionControl,
  mountVersionGallery,
  type ButtonGroupProps,
  type ColorControlProps,
  type ControlRendererProps,
  type DialPadProps,
  type EasingVisualizationProps,
  type ImageControlProps,
  type PresetManagerProps,
  type SelectControlProps,
  type ShortcutsMenuProps,
  type SliderProps,
  type SpringControlProps as PlainSpringControlProps,
  type SpringVisualizationProps,
  type TextControlProps,
  type ToggleProps,
  type TransitionControlProps as PlainTransitionControlProps,
  type VersionGalleryProps,
} from '../vanilla/index';
import { island } from './island';

export interface FolderProps {
  title: string;
  children: JSX.Element;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  /** @deprecated Use RootPanel instead; kept for backwards compatibility. */
  isRoot?: boolean;
  /** @deprecated Only meaningful with isRoot. */
  inline?: boolean;
  /** Optional panel actions that stay with the section title while scrolling. */
  toolbar?: JSX.Element;
  /** @deprecated Unused: an open panel is as tall as its content. */
  panelHeightOffset?: number;
}

export interface RootPanelProps {
  title: string;
  children: JSX.Element;
  defaultOpen?: boolean;
  open?: boolean;
  inline?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  toolbar?: JSX.Element;
  /** @deprecated Unused: an open panel is as tall as its content. */
  panelHeightOffset?: number;
}

/** A folder whose body and toolbar hold Solid children. They stay mounted while it is closed. */
function folderIsland(props: FolderProps, isRoot: () => boolean): JSX.Element {
  // The slots are read on the client only, and once: reading one creates its elements.
  const [slots, , rest] = splitProps(props, ['children', 'toolbar'], ['isRoot', 'panelHeightOffset']);
  let toolbar!: ReturnType<typeof children>;
  return island(
    (host, initial: Parameters<typeof mountFolder>[1]) => {
      toolbar = children(() => slots.toolbar);
      // As before, a folder given a toolbar is a section of the panel.
      // A folder that is not the root panel is the host itself, so sibling folders share dividers.
      return mountFolder(host, { ...initial, isSection: !!toolbar() }, { host: true });
    },
    mergeProps(rest, { get isRoot() { return isRoot(); } }),
    (folder) => {
      insert(folder.toolbar, toolbar);
      insert(folder.body, () => slots.children);
    },
    !untrack(isRoot),
  );
}

/** Collapsible section with animated height and rotating chevron. */
export function Folder(props: FolderProps): JSX.Element {
  return folderIsland(props, () => !!props.isRoot);
}

/** The top-level panel shell: a card that collapses to a bubble, or fills its host when `inline`. */
export function RootPanel(props: RootPanelProps): JSX.Element {
  return folderIsland(props, () => true);
}

export function Slider(props: SliderProps): JSX.Element {
  return island(mountSlider, props);
}

export function Toggle(props: ToggleProps): JSX.Element {
  return island(mountToggle, props);
}

export function TextControl(props: TextControlProps): JSX.Element {
  return island(mountTextControl, props);
}

export function SelectControl(props: SelectControlProps): JSX.Element {
  return island(mountSelectControl, props);
}

export function ColorControl(props: ColorControlProps): JSX.Element {
  return island(mountColorControl, props);
}

export function ImageControl(props: ImageControlProps): JSX.Element {
  return island(mountImageControl, props);
}

export function DialPad(props: DialPadProps): JSX.Element {
  return island(mountDialPad, props);
}

export function ButtonGroup(props: ButtonGroupProps): JSX.Element {
  return island(mountButtonGroup, props);
}

export type SpringControlProps = PlainSpringControlProps & { panelId: string; path: string };

export function SpringControl(props: SpringControlProps): JSX.Element {
  return island(mountSpringControl, props);
}

export function SpringVisualization(props: SpringVisualizationProps): JSX.Element {
  return island(mountSpringVisualization, props);
}

export type TransitionControlProps = PlainTransitionControlProps & { panelId: string; path: string };

export function TransitionControl(props: TransitionControlProps): JSX.Element {
  return island(mountTransitionControl, props);
}

export function EasingVisualization(props: EasingVisualizationProps): JSX.Element {
  return island(mountEasingVisualization, props);
}

export function PresetManager(props: PresetManagerProps): JSX.Element {
  return island(mountPresetManager, props);
}

export function VersionGallery(props: VersionGalleryProps): JSX.Element {
  return island(mountVersionGallery, props);
}

export function ShortcutsMenu(props: ShortcutsMenuProps): JSX.Element {
  return island(mountShortcutsMenu, props);
}

export function ControlRenderer(props: ControlRendererProps): JSX.Element {
  return island(mountControlRenderer, props);
}
