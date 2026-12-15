import { roundValue } from './numeric';

export type RangeValue = [number, number];
export type VectorValue = RangeValue | [number, number, number] | [number, number, number, number];
export type RangeConfig = {
  type: 'range';
  default?: RangeValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
};
export type AngleConfig = { type: 'angle'; default?: number; step?: number };
export type SeedConfig = { type: 'seed'; default?: number; min?: number; max?: number };
export type StepperConfig = { type: 'stepper'; default?: number; min?: number; max?: number; step?: number; unit?: string };
/** Normalized position, with a playback duration in seconds. */
export type ProgressConfig = { type: 'progress'; default?: number; duration?: number; loop?: boolean };
export type VectorConfig = {
  type: 'vector';
  default: VectorValue;
  labels?: string[];
  min?: number | number[];
  max?: number | number[];
  step?: number | number[];
  unit?: string | string[];
  /** Show a proportional link toggle. Omit to keep axes independent. */
  linked?: boolean;
};
export const anchors = ['top left', 'top', 'top right', 'left', 'center', 'right', 'bottom left', 'bottom', 'bottom right'] as const;
export type AnchorValue = typeof anchors[number];
export type AnchorConfig = { type: 'anchor'; default?: AnchorValue };
/** The graph samples read() locally. No samples are written to the panel store. */
export type MonitorConfig = {
  type: 'monitor';
  read: () => number;
  min?: number;
  max?: number;
  unit?: string;
  /** Sample interval in milliseconds. */
  interval?: number;
  decimals?: number;
};

export type NumericConfig = RangeConfig | AngleConfig | StepperConfig | SeedConfig | ProgressConfig;
export type ValueControlConfig = NumericConfig | VectorConfig | AnchorConfig;
export type ControlSpec = ValueControlConfig | MonitorConfig;

export const valueControlFields = {
  range: ['min', 'max', 'step', 'unit'],
  angle: ['step'],
  vector: ['labels', 'min', 'max', 'step', 'unit', 'linked'],
  progress: ['duration', 'loop'],
  seed: ['min', 'max'],
  stepper: ['min', 'max', 'step', 'unit'],
  anchor: [],
} as const;
export const valueControlTypes = Object.keys(valueControlFields) as ValueControlConfig['type'][];
export function isValueControl(type: unknown): type is ValueControlConfig['type'] {
  return typeof type === 'string' && Object.prototype.hasOwnProperty.call(valueControlFields, type);
}

type NumericTuple<T extends VectorValue> = { [K in keyof T]: number };
export type ValueOfControl<C> = C extends RangeConfig ? RangeValue
  : C extends VectorConfig ? NumericTuple<C['default']>
  : C extends AnchorConfig ? AnchorValue : number;

export type Bounds = { min: number; max: number; step: number; origin?: number };
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const at = <T>(v: T | T[] | undefined, index: number) => Array.isArray(v) ? v[index] : v;
export const vectorLabel = (c: VectorConfig, i: number) => c.labels?.[i] ?? 'XYZW'[i];
export const vectorUnit = (c: VectorConfig, i: number) => at(c.unit, i) ?? '';

export function bounds(c: NumericConfig | VectorConfig, i = 0): Bounds {
  if (c.type === 'progress') return { min: 0, max: 1, step: .001 };
  if (c.type === 'angle') return { min: 0, max: 360, step: finite(c.step) && c.step > 0 ? c.step : 1 };
  const low = at(c.min, i), high = at(c.max, i), increment = c.type === 'seed' ? 1 : at(c.step, i);
  const integer = c.type === 'seed' || c.type === 'stepper';
  const min = finite(low) ? low : c.type === 'vector' ? -1_000_000 : 0;
  const max = finite(high) ? high : c.type === 'vector' ? 1_000_000 : c.type === 'seed' ? 999999 : c.type === 'stepper' ? 10 : 100;
  const step = finite(increment) && increment > 0 ? increment : c.type === 'vector' || (c.type === 'range' && max - min <= 1) ? .01 : 1;
  if (max <= min || !Number.isFinite(max - min) || (integer && ![min, max, step, max - min].every(Number.isSafeInteger))) {
    throw new RangeError(`Invalid ${c.type} limits. Expected min < max${integer ? ' and integer bounds and step' : ''}.`);
  }
  // A vector without an explicit minimum snaps about zero, not -1,000,000.
  if (c.type === 'vector' && !finite(low)) return { min, max, step, origin: 0 };
  return { min, max, step };
}

export function snap(v: number, { min, max, step, origin }: Bounds): number {
  if (origin === 0) {
    if (v <= min || v >= max) return v <= min ? min : max;
    return Math.max(min, Math.min(max, roundValue(v, step)));
  }
  return roundValue(v, step, min, max);
}

/** Advance by whole dial positions, including the short final arc when the step doesn't divide 360. */
export function stepAngle(degrees: number, step: number, offset: number): number {
  const count = Math.max(1, Math.ceil(360 / step - 1e-9));
  const index = (Math.round(degrees / step) + offset) % count;
  return (index < 0 ? index + count : index) * step;
}

export function normalizeControl(c: ValueControlConfig, v: unknown): number | string | VectorValue | undefined {
  switch (c.type) {
    case 'anchor': return anchors.find(a => a === v);
    case 'range':
    case 'vector': {
      const length = c.type === 'range' ? 2 : c.default?.length;
      if (!Array.isArray(v) || v.length !== length || length < 2 || length > 4) return;
      const result: number[] = [];
      for (let i = 0; i < length; i++) {
        if (!finite(v[i])) return;
        result.push(snap(v[i], bounds(c, i)));
      }
      if (c.type === 'range') result.sort((a, b) => a - b);
      return result as VectorValue;
    }
    case 'angle': {
      if (!finite(v)) return;
      const degrees = ((v % 360) + 360) % 360;
      return snap(degrees, bounds(c)) % 360;
    }
    default: return finite(v) ? snap(v, bounds(c)) : undefined;
  }
}

export function controlInitial(c: ValueControlConfig): number | string | VectorValue {
  let value = c.default;
  if (value === undefined) {
    switch (c.type) {
      case 'anchor': return 'center';
      case 'range': return [bounds(c).min, bounds(c).max];
      default: value = 0;
    }
  }
  const result = normalizeControl(c, value);
  if (result === undefined) throw new TypeError(`Invalid default for ${c.type} control.`);
  return result;
}
