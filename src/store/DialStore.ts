// The public entry of the panel store: everything the adapters and `dialkit/store`
// import comes through this file. The parts live beside it:
//
//   types.ts             what a config may declare and what a panel holds
//   control-registry.ts  one definition per control type (pure)
//   config.ts            reading a config into controls, defaults and flat paths (pure)
//   values.ts            copying, comparing and reconciling flat values (pure)
//   persistence.ts       localStorage/sessionStorage, 2.1's keys, other tabs
//   shortcuts.ts         which control a key drives
//   store.ts             the store itself, which coordinates the above
//   binding.ts           one panel's lifecycle, shared by every framework adapter

export type {
  ActionConfig,
  ColorConfig,
  GradientConfig,
  ControlMeta,
  DialConfig,
  DialKitPersistOptions,
  DialKitValueUpdates,
  DialPadAxis,
  DialPadConfig,
  DialPadValue,
  DialStorePanelOptions,
  DialValue,
  EasingConfig,
  ImageConfig,
  ImageOption,
  PanelConfig,
  PathConfig,
  PathValue,
  Preset,
  ResolvedValues,
  SelectConfig,
  ShortcutConfig,
  ShortcutInteraction,
  ShortcutMode,
  SpringConfig,
  TextConfig,
  TransitionConfig,
  TransitionMode,
} from './types';

export {
  SPRING_DEFAULTS,
  formatLabel,
  inferStep,
  isEasingConfigValue,
  isHexColor,
  isLeafConfigValue,
  isPhysicsSpring,
  isSpringConfigValue,
  transitionModeOf,
} from './control-registry';
export { flattenDialValueUpdates, resolveDialValues } from './config';
export { cloneDialValue, sameDialValue } from './values';

export { DialStore } from './store';

export { createPanelBinding } from './binding';
export type { PanelBinding, PanelBindingInit, PanelBindingOptions, PanelBindingUpdate } from './binding';

export type {
  RangeConfig, RangeValue, AngleConfig, VectorConfig, VectorValue,
  ProgressConfig, SeedConfig, StepperConfig, AnchorConfig, AnchorValue, MonitorConfig,
} from '../value-controls';
