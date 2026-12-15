import { coerceControlValue } from './control-registry';
import type { ControlMeta, DialValue, Preset } from './types';

// Flat value records (path → value): copying, comparing, and carrying them from
// one declaration of a panel to the next.

/** Stored values are plain data: numbers, strings, and small objects and arrays. */
export function cloneDialValue<T>(value: T): T {
  if (Array.isArray(value)) return value.map(cloneDialValue) as T;
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, nested]) => [key, cloneDialValue(nested)])
  ) as T;
}

export function sameDialValue(previous: unknown, next: unknown): boolean {
  if (Object.is(previous, next)) return true;
  if (typeof previous !== 'object' || typeof next !== 'object' || previous === null || next === null) return false;
  const previousKeys = Object.keys(previous);
  if (previousKeys.length !== Object.keys(next).length) return false;
  return previousKeys.every((key) => key in next &&
    sameDialValue((previous as Record<string, unknown>)[key], (next as Record<string, unknown>)[key]));
}

/**
 * The values a declaration starts with, given what an earlier one held.
 * `previousDefaults` are the defaults `previousValues` were reconciled against; without
 * them (a first registration, or data saved before they were stored) every value that
 * fits is kept.
 */
export function reconcileValues(
  defaultValues: Record<string, DialValue>,
  previousValues: Record<string, DialValue>,
  controlsByPath: Map<string, ControlMeta>,
  previousDefaults?: Record<string, DialValue>
): Record<string, DialValue> {
  // Build the record in one operation. Adding hundreds of keys to {} one
  // by one can leave it in dictionary mode, making every snapshot copy slow.
  const entries = Object.entries(defaultValues);
  for (const entry of entries) {
    const [path, defaultValue] = entry;
    entry[1] = cloneDialValue(preservedValue(
      previousValues[path],
      defaultValue,
      controlsByPath.get(path),
      previousDefaults?.[path]
    ));
  }

  return Object.fromEntries(entries);
}

export function reconcilePresets(
  presets: Preset[],
  defaultValues: Record<string, DialValue>,
  controlsByPath: Map<string, ControlMeta>,
  previousDefaults?: Record<string, DialValue>
): Preset[] {
  return presets.map((preset) => ({
    ...preset,
    values: reconcileValues(defaultValues, preset.values, controlsByPath, previousDefaults),
  }));
}

function preservedValue(
  existingValue: DialValue | undefined,
  defaultValue: DialValue,
  control: ControlMeta | undefined,
  previousDefault?: DialValue
): DialValue {
  // An authored default is honored as written, even when it is off the step grid.
  // A value still at the previous default was never tuned, so it follows the new one.
  if (
    existingValue === undefined || !control || sameDialValue(existingValue, defaultValue) ||
    (previousDefault !== undefined && sameDialValue(existingValue, previousDefault))
  ) {
    return defaultValue;
  }
  return coerceControlValue(existingValue, control) ?? defaultValue;
}
