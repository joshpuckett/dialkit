// Main hook
export { useDialKit, useDialKitController } from './hooks/useDialKit';
export type { DialKitController, UseDialOptions } from './hooks/useDialKit';

// Root component (user mounts once)
export { DialRoot } from './components/DialRoot';
export type { DialPosition, DialMode, DialTheme } from './components/DialRoot';
export type { DialVersions } from './vanilla';

// Timeline (prototype)
export { useDialTimeline } from './hooks/useDialTimeline';
export type {
  TimelineClipConfig,
  TimelineClipCss,
  TimelineClipLoop,
  TimelineConfig,
  TimelineClipValues,
  TimelineGroupConfig,
  TimelineGroupValues,
  TimelinePropConfig,
  TimelinePropStepConfig,
  TimelineStepConfig,
  TimelineStepValues,
  DialTimelineValues,
  UseDialTimelineOptions,
} from './hooks/useDialTimeline';
export { DialTimeline } from './components/DialTimeline';
export type { DialTimelineProps } from './components/DialTimeline';
export { formatClock } from './timeline-core';
export { TimelineStore } from './store/TimelineStore';
export type {
  TimelineMeta,
  TimelineClipMeta,
  TimelineClipTrackMeta,
  TimelineTransport,
} from './store/TimelineStore';

// Individual components (for advanced usage)
export {
  ControlRenderer,
  Slider,
  Toggle,
  ButtonGroup,
  SpringControl,
  SpringVisualization,
  TransitionControl,
  EasingVisualization,
  TextControl,
  SelectControl,
  ColorControl,
  ImageControl,
  DialPad,
  PathControl,
  PresetManager,
  VersionGallery,
} from './components/controls';
export { Folder } from './components/Folder';
export type { DialPadProps, PathControlProps } from './vanilla';

// Store (for advanced usage)
export { DialStore } from './store/DialStore';
export type {
  SpringConfig,
  EasingConfig,
  TransitionConfig,
  ActionConfig,
  SelectConfig,
  ColorConfig,
  ImageConfig,
  ImageOption,
  DialPadAxis,
  DialPadConfig,
  DialPadValue,
  TextConfig,
  DialKitPersistOptions,
  ShortcutConfig,
  ShortcutMode,
  ShortcutInteraction,
  Preset,
  DialValue,
  DialConfig,
  DialKitValueUpdates,
  ResolvedValues,
  ControlMeta,
  PanelConfig,
} from './store/DialStore';

export type {
  RangeConfig, RangeValue, AngleConfig, VectorConfig, VectorValue, GradientConfig,
  ProgressConfig, SeedConfig, StepperConfig, AnchorConfig, AnchorValue, MonitorConfig,
  PathConfig, PathValue,
} from './store/DialStore';
