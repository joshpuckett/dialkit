import type { ControlSpec, MonitorConfig, ValueControlConfig, ValueOfControl, VectorValue } from '../value-controls';
import type { DialPadConfig, DialPadValue } from '../dial-pad';
import type { PathConfig } from '../path';
export type { DialPadAxis, DialPadConfig, DialPadValue } from '../dial-pad';
export type { PathConfig, PathValue } from '../path';

// The public vocabulary of the panel store: what a config may declare, what a
// panel holds, and the options a registration takes.

export type SpringConfig = {
  type: 'spring';
  stiffness?: number;
  damping?: number;
  mass?: number;
  visualDuration?: number;
  bounce?: number;
};

export type EasingConfig = {
  type: 'easing';
  duration: number;
  ease: [number, number, number, number];
};

export type TransitionConfig = SpringConfig | EasingConfig;

export type TransitionMode = 'easing' | 'simple' | 'advanced';

export type ActionConfig = {
  type: 'action';
  label?: string;
};

export type SelectConfig = {
  type: 'select';
  options: (string | { value: string; label: string })[];
  default?: string;
};

export type ColorConfig = {
  type: 'color';
  default?: string;
  /** Set to false for properties such as text color that only accept solid colors. */
  allowGradient?: boolean;
};

/** @deprecated Use a CSS gradient string or a color config. Both render the color picker. */
export type GradientConfig = { type: 'gradient'; default?: string };

export type ImageOption = string | { value: string; label: string };

export type ImageConfig = {
  type: 'image';
  /** Image URLs, optionally paired with display labels. */
  options?: ImageOption[];
  /** Defaults to the first option, or an empty string for upload-only controls. */
  default?: string;
};

export type TextConfig = {
  type: 'text';
  default?: string;
  placeholder?: string;
};

type BaseValue = number | boolean | string | SpringConfig | EasingConfig | ActionConfig | SelectConfig | ColorConfig | GradientConfig | ImageConfig | TextConfig | PathConfig | DialPadConfig | DialPadValue;

export type DialValue = BaseValue | VectorValue | ValueControlConfig;

export type DialConfig = {
  [key: string]: BaseValue | ControlSpec | [number, number, number, number?] | DialConfig;
};

export type ResolvedValues<T extends DialConfig> = {
  [K in keyof T as K extends '_collapsed' ? never : T[K] extends MonitorConfig ? never : K]: T[K] extends ValueControlConfig ? ValueOfControl<T[K]>
    : T[K] extends [number, number, number, number?]
    ? number
    : T[K] extends SpringConfig
      ? TransitionConfig
      : T[K] extends EasingConfig
        ? TransitionConfig
        : T[K] extends SelectConfig
          ? string
          : T[K] extends ColorConfig | GradientConfig | ImageConfig
            ? string
            : T[K] extends TextConfig | PathConfig
              ? string
              : T[K] extends DialPadConfig
                ? DialPadValue
                : T[K] extends DialConfig
                  ? ResolvedValues<T[K]>
                  : T[K];
};

export type DialKitValueUpdates<T extends DialConfig> = {
  [K in keyof T as K extends '_collapsed' ? never : T[K] extends MonitorConfig ? never : K]?: T[K] extends ValueControlConfig ? ValueOfControl<T[K]>
    : T[K] extends [number, number, number, number?]
    ? number
    : T[K] extends SpringConfig | EasingConfig
      ? TransitionConfig
      : T[K] extends ActionConfig
        ? never
        : T[K] extends SelectConfig | ColorConfig | GradientConfig | ImageConfig | TextConfig | PathConfig
          ? string
          : T[K] extends DialPadConfig
            ? DialPadValue
            : T[K] extends DialConfig
              ? DialKitValueUpdates<T[K]>
              : T[K];
};

export type ShortcutMode = 'fine' | 'normal' | 'coarse';
export type ShortcutInteraction = 'scroll' | 'drag' | 'move' | 'scroll-only';

export type ShortcutConfig = {
  key?: string;
  modifier?: 'alt' | 'shift' | 'meta';
  mode?: ShortcutMode;
  interaction?: ShortcutInteraction;
};

export type ControlMeta = {
  type: 'slider' | 'toggle' | 'transition' | 'folder' | 'action' | 'select' | 'color' | 'image' | 'text' | 'path' | 'pad' | ControlSpec['type'];
  path: string;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  children?: ControlMeta[];
  defaultOpen?: boolean;
  options?: (string | { value: string; label: string })[];
  placeholder?: string;
  pad?: DialPadConfig;
  pathConfig?: PathConfig;
  allowGradient?: boolean;
  spec?: ControlSpec;
  shortcut?: ShortcutConfig;
};

export type PanelConfig = {
  id: string;
  name: string;
  controls: ControlMeta[];
  values: Record<string, DialValue>;
  shortcuts: Record<string, ShortcutConfig>;
  kind?: 'timeline';
};

export type Preset = {
  id: string;
  name: string;
  values: Record<string, DialValue>;
};

export type DialKitPersistOptions = boolean | {
  key?: string;
  storage?: 'localStorage' | 'sessionStorage';
  presets?: boolean;
};

export type DialStorePanelOptions = {
  defaultCollapsed?: boolean;
  retainOnUnmount?: boolean;
  persist?: DialKitPersistOptions;
  kind?: 'timeline';
  /** The id DialKit 2.1 generated for a panel without one. What 2.1 saved under it moves to the panel's key. */
  legacyId?: string;
  /**
   * For adapters whose hot updates remount a panel under a new generated id (Solid,
   * Svelte, Vue): a fresh unretained registration may take the state of a like-named
   * panel released in the same task, when that one opted in too and declares the same
   * controls (see `release` in the store).
   */
  adoptByName?: boolean;
  /** @internal Monitors read the latest committed callbacks even when the data shape hasn't changed. */
  currentConfig?: () => DialConfig;
};
