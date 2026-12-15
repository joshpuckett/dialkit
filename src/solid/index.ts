// Core API
export { createDialKit, createDialKitController } from './createDialKit';
export type { CreateDialOptions, DialKitController } from './createDialKit';

// Timeline
export { createDialTimeline } from './createDialTimeline';
export type { CreateDialTimelineOptions } from './createDialTimeline';
export { TimelineStore } from '../store/TimelineStore';
export type { TimelineMeta, TimelineClipMeta, TimelineClipTrackMeta, TimelineTransport } from '../store/TimelineStore';
export type {
  DialTimelineValues,
  TimelineClipConfig,
  TimelineClipCss,
  TimelineClipLoop,
  TimelineClipValues,
  TimelineConfig,
  TimelineGroupConfig,
  TimelineGroupValues,
  TimelinePropConfig,
  TimelinePropStepConfig,
  TimelineStepConfig,
  TimelineStepValues,
} from '../vanilla/index';

// Root component
export { DialRoot } from './DialRoot';
export type { DialPosition, DialMode, DialTheme } from './DialRoot';
export type { DialVersions } from '../vanilla/index';
export { DialTimeline } from './DialTimeline';
export type { DialTimelineProps } from './DialTimeline';

// Component exports
export {
  Slider,
  Toggle,
  Folder,
  RootPanel,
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
  ControlRenderer,
} from './controls';
export type { DialPadProps, PathControlProps } from '../vanilla/index';

// Store exports
export { DialStore } from '../store/DialStore';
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
  ShortcutConfig,
  Preset,
  DialValue,
  DialConfig,
  DialKitPersistOptions,
  DialKitValueUpdates,
  ResolvedValues,
  ControlMeta,
  PanelConfig,
} from '../store/DialStore';

export type {
  RangeConfig, RangeValue, AngleConfig, VectorConfig, VectorValue, GradientConfig,
  ProgressConfig, SeedConfig, StepperConfig, AnchorConfig, AnchorValue, MonitorConfig,
  PathConfig, PathValue,
} from '../store/DialStore';
