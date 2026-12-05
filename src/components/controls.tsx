import {
  mountButtonGroup,
  mountColorControl,
  mountControlRenderer,
  mountDialPad,
  mountEasingVisualization,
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
} from '../vanilla';
import type {
  ButtonGroupProps,
  ColorControlProps,
  ControlRendererProps,
  DialPadProps,
  EasingVisualizationProps,
  ImageControlProps,
  PresetManagerProps,
  SelectControlProps,
  ShortcutsMenuProps,
  SliderProps,
  SpringControlProps as PlainSpringControlProps,
  SpringVisualizationProps,
  TextControlProps,
  ToggleProps,
  TransitionControlProps as PlainTransitionControlProps,
  VersionGalleryProps,
} from '../vanilla';
import { useIsland } from './island';

// The individually exported controls. Each is the plain control of the same
// name in a host element; its props are that control's props.

/** The plain editors read their mode from the value; React has always asked for the panel and path. */
type Addressed<P> = P & { panelId: string; path: string };
type SpringControlProps = Addressed<PlainSpringControlProps>;
type TransitionControlProps = Addressed<PlainTransitionControlProps>;

export function Slider(props: SliderProps) {
  return useIsland(mountSlider, props, 'dialkit-slider-host');
}

export function Toggle(props: ToggleProps) {
  return useIsland(mountToggle, props, 'dialkit-toggle-host');
}

export function TextControl(props: TextControlProps) {
  return useIsland(mountTextControl, props, 'dialkit-text-host');
}

export function SelectControl(props: SelectControlProps) {
  return useIsland(mountSelectControl, props, 'dialkit-select-host');
}

export function ColorControl(props: ColorControlProps) {
  return useIsland(mountColorControl, props, 'dialkit-color-host', true);
}

export function ImageControl(props: ImageControlProps) {
  return useIsland(mountImageControl, props, 'dialkit-image-host', true);
}

export function DialPad(props: DialPadProps) {
  return useIsland(mountDialPad, props, 'dialkit-pad-host', true);
}

export function ButtonGroup(props: ButtonGroupProps) {
  return useIsland(mountButtonGroup, props, 'dialkit-button-group-host');
}

export function SpringControl(props: SpringControlProps) {
  return useIsland(mountSpringControl, props, 'dialkit-spring-host');
}

export function SpringVisualization(props: SpringVisualizationProps) {
  return useIsland(mountSpringVisualization, props, 'dialkit-spring-viz-host');
}

export function TransitionControl(props: TransitionControlProps) {
  return useIsland(mountTransitionControl, props, 'dialkit-transition-host');
}

export function EasingVisualization(props: EasingVisualizationProps) {
  return useIsland(mountEasingVisualization, props, 'dialkit-easing-host', true);
}

export function PresetManager(props: PresetManagerProps) {
  return useIsland(mountPresetManager, props, 'dialkit-presets-host');
}

export function VersionGallery(props: VersionGalleryProps) {
  return useIsland(mountVersionGallery, props, 'dialkit-versions-host', true);
}

export function ShortcutsMenu(props: ShortcutsMenuProps) {
  return useIsland(mountShortcutsMenu, props, 'dialkit-shortcuts-host');
}

/** Renders a ControlMeta tree with the standard DialKit controls. */
export function ControlRenderer(props: ControlRendererProps) {
  return useIsland(mountControlRenderer, props, 'dialkit-controls-host');
}
