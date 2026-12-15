import { controlInitial, normalizeControl, valueControlTypes, valueControlFields, type ValueControlConfig, type MonitorConfig } from '../value-controls';
import { roundValue } from '../numeric';
import { acceptsFill, DEFAULT_GRADIENT, isColorValue } from '../gradient';
import { normalizePadValue, type DialPadConfig } from '../dial-pad';
import { defaultPath, isPathConfig, normalizePath, type PathConfig } from '../path';
import { warnOnce } from './shared';
import type {
  ActionConfig,
  ColorConfig,
  GradientConfig,
  ControlMeta,
  DialValue,
  EasingConfig,
  ImageConfig,
  SelectConfig,
  ShortcutConfig,
  SpringConfig,
  TextConfig,
  TransitionConfig,
  TransitionMode,
} from './types';

// Every control type DialKit knows, as data. A definition says how a config value
// is recognised, what the panel shows for it, what it holds by default, and which
// written values it accepts. Parsing, defaults, leaf detection and coercion all
// read this one list, so a new control type is one new definition.
//
// Pure: no DOM and no store, so it also runs in Node.

export type ControlType = Exclude<ControlMeta['type'], 'folder'>;

/** Where a control sits in its panel, handed to `meta`. */
export type ControlContext = {
  path: string;
  /** The key as a label (see `formatLabel`). */
  label: string;
  shortcut: ShortcutConfig | undefined;
};

export type ControlDefinition<C = any> = {
  type: ControlType;
  /** Whether a config value declares this control. Definitions are asked in list order and the first match wins. */
  matches(value: unknown): value is C;
  /** The `ControlMeta` fields this control adds to `type`, `path` and `label`, in the order they are written. */
  meta?(config: C, context: ControlContext): Partial<ControlMeta>;
  /** What the control holds until it is tuned. */
  defaultValue(config: C): DialValue;
  /**
   * The valid form of a written value, or undefined when it doesn't fit. Writes and
   * reconciliation share this, so a value that was accepted can never change later
   * just because the panel re-registered. A control without it takes no writes.
   */
  coerce?(value: unknown, control: ControlMeta): DialValue | undefined;
  /** The fields an object declaration may carry besides `type`. Others are reported as ignored; without a list, none are. */
  fields?: readonly string[];
};

type SliderTuple = [number, number, number, number?];
type Option = string | { value: string; label: string };

function hasType(value: unknown, type: string): boolean {
  return typeof value === 'object' && value !== null && 'type' in value && (value as { type: string }).type === type;
}

export function isSpringConfigValue(value: unknown): value is SpringConfig {
  return hasType(value, 'spring');
}

export function isEasingConfigValue(value: unknown): value is EasingConfig {
  return hasType(value, 'easing');
}

/** Motion's fallbacks, so editors and scrubbing show what a partial spring really plays. */
export const SPRING_DEFAULTS = {
  stiffness: 100,
  damping: 10,
  mass: 1,
  visualDuration: 0.3,
  bounce: 0.3,
} as const;

export function isPhysicsSpring(transition: TransitionConfig): boolean {
  return (
    transition.type === 'spring' &&
    (transition.stiffness !== undefined || transition.damping !== undefined || transition.mass !== undefined)
  );
}

/** The editor mode describes the value, so it is always read from the value. */
export function transitionModeOf(transition: TransitionConfig): TransitionMode {
  if (transition.type === 'easing') return 'easing';
  return isPhysicsSpring(transition) ? 'advanced' : 'simple';
}

export function isValidTransition(value: unknown): value is TransitionConfig {
  const finiteOrMissing = (part: unknown) => part === undefined || (typeof part === 'number' && Number.isFinite(part));
  if (isEasingConfigValue(value)) {
    return typeof value.duration === 'number' && Number.isFinite(value.duration) &&
      Array.isArray(value.ease) && value.ease.length === 4 && value.ease.every(Number.isFinite);
  }
  return isSpringConfigValue(value) &&
    [value.stiffness, value.damping, value.mass, value.visualDuration, value.bounce].every(finiteOrMissing);
}

export function isHexColor(value: string): boolean {
  return /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/.test(value);
}

/** camelCase → Title Case, the label rule used everywhere a key becomes UI text. */
export function formatLabel(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, str => str.toUpperCase())
    .trim();
}

/** Default slider step for a numeric range. */
export function inferStep(min: number, max: number): number {
  const range = max - min;
  if (range <= 1) return 0.01;
  if (range <= 10) return 0.1;
  if (range <= 100) return 1;
  return 10;
}

function isSliderTuple(value: unknown): value is SliderTuple {
  return Array.isArray(value) && value.length <= 4 && typeof value[0] === 'number';
}

function inferRange(value: number): { min: number; max: number; step: number } {
  if (value >= 0 && value <= 1) return { min: 0, max: 1, step: 0.01 };
  if (value >= 0 && value <= 10) return { min: 0, max: value * 3 || 10, step: 0.1 };
  if (value >= 0 && value <= 100) return { min: 0, max: value * 3 || 100, step: 1 };
  if (value >= 0) return { min: 0, max: value * 3 || 1000, step: 10 };
  return { min: value * 3, max: -value * 3, step: 1 };
}

type SliderRange = { initial: number; min: number; max: number; step: number };

/**
 * The one reading of a numeric config, used for defaults and control metadata
 * alike. Ranges may be computed by the host (a width that is 0 on first render),
 * so a bad one is repaired and reported instead of taking the host down.
 */
function sliderRange(
  value: number | readonly (number | undefined)[],
  report?: (problem: string) => void
): SliderRange {
  const isFinite = (part: unknown): part is number => typeof part === 'number' && Number.isFinite(part);
  const raw = typeof value === 'number' ? [value] : value;
  const seed = isFinite(raw[0]) ? raw[0] : 0;
  const inferred = inferRange(seed);
  if (typeof value === 'number') return { initial: seed, ...inferred };

  let min = isFinite(raw[1]) ? raw[1] : inferred.min;
  let max = isFinite(raw[2]) ? raw[2] : inferred.max;
  if (!isFinite(raw[1]) || !isFinite(raw[2])) report?.('needs a finite min and max, so its range was inferred');
  if (min > max) {
    [min, max] = [max, min];
    report?.('has min above max, so they were swapped');
  } else if (min === max) {
    max = min + 1;
    report?.(`has an empty range, so ${min}-${max} is used`);
  }
  const explicitStep = raw[3];
  const validStep = isFinite(explicitStep) && explicitStep > 0;
  if (explicitStep !== undefined && !validStep) report?.('needs a positive step, so one was inferred');
  const initial = Math.max(min, Math.min(max, seed));
  if (initial !== seed) report?.(`has default ${seed} outside ${min}-${max}, so ${initial} is used`);
  return { initial, min, max, step: validStep ? explicitStep : inferStep(min, max) };
}

function firstOptionValue(options: Option[]): string {
  const first = options[0];
  if (first === undefined) return '';
  return typeof first === 'string' ? first : first.value;
}

const stringOrNothing = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

const define = <C>(definition: ControlDefinition<C>): ControlDefinition<C> => definition;

function valueControl(type: ValueControlConfig['type']): ControlDefinition<ValueControlConfig> {
  return {
    type,
    fields: ['default', ...valueControlFields[type]],
    matches: (v): v is ValueControlConfig => hasType(v, type),
    meta: spec => ({ spec }),
    defaultValue: controlInitial,
    coerce(value, { spec }) {
      return spec && spec.type !== 'monitor' ? normalizeControl(spec, value) : undefined;
    },
  };
}

/**
 * In detection order. Arrays are sliders or nothing (see `controlDefinitionFor`), an
 * object's `type` field picks its control, and a bare string is a colour when it
 * parses as one and text otherwise, which is why colour comes before text.
 */
export const CONTROL_DEFINITIONS: readonly ControlDefinition[] = [
  // A range tuple [default, min, max, step?], or a single number with an inferred range.
  define<number | SliderTuple>({
    type: 'slider',
    matches: (value): value is number | SliderTuple => isSliderTuple(value) || typeof value === 'number',
    meta(config, { path, shortcut }) {
      const { min, max, step } = sliderRange(config, (problem) => warnOnce(`Slider "${path}" ${problem}.`));
      return { min, max, step, shortcut };
    },
    defaultValue: (config) => sliderRange(config).initial,
    coerce(value, control) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
      return roundValue(value, control.step ?? 0, control.min, control.max);
    },
  }),
  define<boolean>({
    type: 'toggle',
    matches: (value): value is boolean => typeof value === 'boolean',
    meta: (_config, { shortcut }) => ({ shortcut }),
    defaultValue: (config) => config,
    coerce: (value) => (typeof value === 'boolean' ? value : undefined),
  }),
  define<TransitionConfig>({
    type: 'transition',
    matches: (value): value is TransitionConfig => isSpringConfigValue(value) || isEasingConfigValue(value),
    defaultValue: (config) => config,
    coerce: (value) => (isValidTransition(value) ? value : undefined),
  }),
  // A button: it holds its own declaration and takes no writes.
  define<ActionConfig>({
    type: 'action',
    matches: (value): value is ActionConfig => hasType(value, 'action'),
    fields: ['label'],
    meta: (config, { label }) => ({ label: config.label || label }),
    defaultValue: (config) => config,
  }),
  // Without an options array a `type: 'select'` object is a folder.
  define<SelectConfig>({
    type: 'select',
    matches: (value): value is SelectConfig =>
      hasType(value, 'select') && 'options' in (value as object) && Array.isArray((value as SelectConfig).options),
    fields: ['options', 'default'],
    meta: (config) => ({ options: config.options }),
    defaultValue: (config) => config.default ?? firstOptionValue(config.options),
    coerce(value, control) {
      if (typeof value !== 'string') return undefined;
      const options = control.options ?? [];
      return options.some((option) => (typeof option === 'string' ? option : option.value) === value) ? value : undefined;
    },
  }),
  define<ColorConfig | GradientConfig | string>({
    type: 'color',
    matches: (value): value is ColorConfig | GradientConfig | string =>
      hasType(value, 'color') || hasType(value, 'gradient') || (typeof value === 'string' && isColorValue(value)),
    fields: ['default', 'allowGradient'],
    meta: config => typeof config === 'object' && config.type === 'color' && config.allowGradient === false
      ? { allowGradient: false } : {},
    defaultValue: config => {
      if (typeof config === 'string') return config;
      const value = config.default ?? (config.type === 'gradient' ? DEFAULT_GRADIENT : '#000000');
      if (!acceptsFill(value, config.type !== 'color' || config.allowGradient !== false)) {
        throw new TypeError('Invalid color or gradient default.');
      }
      return value;
    },
    coerce(value, control) {
      return acceptsFill(value, control.allowGradient) ? value : undefined;
    },
  }),
  define<ImageConfig>({
    type: 'image',
    matches: (value): value is ImageConfig => hasType(value, 'image'),
    fields: ['options', 'default'],
    meta: (config) => ({ options: config.options }),
    defaultValue: (config) => config.default ?? firstOptionValue(config.options ?? []),
    coerce: stringOrNothing,
  }),
  define<TextConfig | string>({
    type: 'text',
    matches: (value): value is TextConfig | string => hasType(value, 'text') || typeof value === 'string',
    fields: ['default', 'placeholder'],
    meta: (config) => (typeof config === 'string' ? {} : { placeholder: config.placeholder }),
    defaultValue: (config) => (typeof config === 'string' ? config : config.default ?? ''),
    coerce: stringOrNothing,
  }),
  define<PathConfig>({
    type: 'path',
    matches: isPathConfig,
    fields: ['default', 'width', 'height', 'canvas'],
    meta: pathConfig => ({ pathConfig }),
    defaultValue: defaultPath,
    coerce: (value, { pathConfig }) => pathConfig && normalizePath(pathConfig, value),
  }),
  ...valueControlTypes.map(valueControl),
  define<MonitorConfig>({
    type: 'monitor',
    matches: (v): v is MonitorConfig => hasType(v, 'monitor'),
    fields: ['read', 'min', 'max', 'interval', 'decimals', 'unit'],
    meta: spec => ({ spec }),
    // Display only. The config compiler leaves this out of the value tree.
    defaultValue: () => 0,
  }),
  define<DialPadConfig>({
    type: 'pad',
    matches: (value): value is DialPadConfig => hasType(value, 'pad'),
    fields: ['x', 'y', 'labels'],
    meta: (config) => ({ pad: config }),
    defaultValue: (config) => normalizePadValue(undefined, config),
    coerce(value, control) {
      // Only initialization may fill a missing coordinate from the defaults.
      if (!value || typeof value !== 'object' || !('x' in value) || !('y' in value)
        || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return undefined;
      return normalizePadValue(value, control.pad);
    },
  }),
];

const DEFINITIONS_BY_TYPE = new Map<string, ControlDefinition>(
  CONTROL_DEFINITIONS.map((definition) => [definition.type, definition])
);

/** The control a config value declares. Undefined for folders and for values that declare nothing. */
export function controlDefinitionFor(value: unknown): ControlDefinition | undefined {
  // An array is a slider tuple or nothing, whatever else it carries.
  if (Array.isArray(value) && !isSliderTuple(value)) return undefined;
  return CONTROL_DEFINITIONS.find((definition) => definition.matches(value));
}

/** The definition behind a parsed control. Folders have none. */
export function controlDefinition(type: ControlMeta['type']): ControlDefinition | undefined {
  return DEFINITIONS_BY_TYPE.get(type);
}

/** Whether a config value is a control rather than a folder of them. */
export function isLeafConfigValue(value: unknown): boolean {
  return controlDefinitionFor(value) !== undefined;
}

/** A leaf's default, shared by the store and the values returned before a panel mounts. */
export function configDefaultValue(value: unknown): DialValue {
  const definition = controlDefinitionFor(value);
  return definition ? definition.defaultValue(value) : value as DialValue;
}

/** Whether writes to the control are accepted at all (see `ControlDefinition.coerce`). */
export function takesWrites(control: ControlMeta): boolean {
  return controlDefinition(control.type)?.coerce !== undefined;
}

export function coerceControlValue(value: unknown, control: ControlMeta): DialValue | undefined {
  return controlDefinition(control.type)?.coerce?.(value, control);
}
