import { controlDefinitionFor, formatLabel } from './control-registry';
import { editedPaths, type ValueRevision } from './changes';
import { warnOnce } from './shared';
import { cloneDialValue } from './values';
import type { ControlMeta, DialConfig, DialKitValueUpdates, DialValue, ResolvedValues, ShortcutConfig } from './types';

// Reading a DialConfig: compiling it into controls and defaults, and mapping
// between its nested shape and the store's flat paths.

export type ParsedConfig = {
  /** The control tree, as panels render it. */
  controls: ControlMeta[];
  /** Every control and folder by path. */
  controlsByPath: Map<string, ControlMeta>;
  /** What each control holds until it is tuned. Folders have no entry. */
  defaultValues: Record<string, DialValue>;
};

const isFolderConfig = (value: unknown): value is DialConfig =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Compile controls, defaults, and the lookup index in one walk. */
export function parseConfig(config: DialConfig, shortcuts?: Record<string, ShortcutConfig>, currentConfig?: () => DialConfig): ParsedConfig {
  const defaultValues: Record<string, DialValue> = {};
  const controlsByPath = new Map<string, ControlMeta>();

  const visit = (config: DialConfig, prefix: string, parents: string[]): ControlMeta[] => {
    const controls: ControlMeta[] = [];

    for (const [key, value] of Object.entries(config)) {
      if (key === '_collapsed') continue;
      if (key.includes('.')) {
        warnOnce(`Key "${key}" contains ".", which also separates nested paths, so it can collide with a nested key.`);
      }
      const path = prefix ? `${prefix}.${key}` : key;
      const label = formatLabel(key);
      const definition = controlDefinitionFor(value);

      if (definition) {
        const control: ControlMeta = {
          type: definition.type,
          path,
          label,
          ...definition.meta?.(value, { path, label, shortcut: shortcuts?.[path] }),
        };
        if (definition.fields && typeof value === 'object' && value !== null) {
          const ignored = Object.keys(value).filter((field) => field !== 'type' && !definition.fields!.includes(field));
          if (ignored.length) {
            warnOnce(`"${path}" has type "${control.type}", so it is a control and ${ignored.join(', ')} ignored. Rename its "type" key if it should be a folder.`);
          }
        }
        if (control.spec?.type === 'monitor' && currentConfig) {
          const keys = [...parents, key];
          control.spec = { ...control.spec, read: () => {
            let latest: unknown = currentConfig();
            for (const part of keys) latest = (latest as DialConfig)?.[part];
            return (latest as import('../value-controls').MonitorConfig)?.read?.() ?? NaN;
          } };
        }
        controls.push(control);
        controlsByPath.set(path, control);
        if (control.type !== 'monitor') defaultValues[path] = cloneDialValue(definition.defaultValue(value));
      } else if (Array.isArray(value)) {
        warnOnce(`"${path}" is an array but not a [default, min, max, step?] tuple, so it was skipped.`);
      } else if (isFolderConfig(value)) {
        // Any other object is a folder of controls.
        const defaultOpen = '_collapsed' in value ? !(value._collapsed as boolean) : true;
        const control: ControlMeta = { type: 'folder', path, label, defaultOpen, children: visit(value, path, [...parents, key]) };
        controls.push(control);
        controlsByPath.set(path, control);
      }
    }

    return controls;
  };

  const controls = visit(config, '', []);
  return { controls, defaultValues, controlsByPath };
}

export function resolveDialValues<T extends DialConfig>(
  config: T,
  flatValues: Record<string, DialValue>
): ResolvedValues<T> {
  return resolveConfigValues(config, flatValues, '') as ResolvedValues<T>;
}

// Keep the actual keys rather than splitting paths: a key may itself contain
// a dot. Two declarations for the same path require a full resolution.
type Locations = Map<string, string[] | null>;
export type ResolvedSnapshot<T extends DialConfig> = {
  revision: ValueRevision;
  values: ResolvedValues<T>;
  locations: Locations;
};

/** A binding resolves the whole config once, then copies only the folders on
 * the way to edited controls. Previous snapshots remain safe for React to read. */
export function resolveSnapshot<T extends DialConfig>(
  config: T,
  revision: ValueRevision,
  previous?: ResolvedSnapshot<T>
): ResolvedSnapshot<T> {
  const flat = revision.values;
  const paths = previous && editedPaths(previous.revision, revision);
  if (previous && paths && paths.every(path => previous.locations.get(path))) {
    const values = { ...previous.values };
    for (const path of paths) {
      const keys = previous.locations.get(path)!;
      let before: Record<string, unknown> = previous.values;
      let after: Record<string, unknown> = values;
      for (let i = 0; i < keys.length - 1; i++) {
        const key = keys[i];
        before = before[key] as Record<string, unknown>;
        if (after[key] === before) after[key] = { ...before };
        after = after[key] as Record<string, unknown>;
      }
      after[keys[keys.length - 1]] = flat[path];
    }
    return { revision, values, locations: previous.locations };
  }
  const locations = previous?.locations ?? new Map();
  const values = resolveConfigValues(config, flat, '', previous ? undefined : locations) as ResolvedValues<T>;
  return { revision, values, locations };
}

export function flattenDialValueUpdates<T extends DialConfig>(
  config: T,
  updates: DialKitValueUpdates<T>
): Record<string, DialValue> {
  const values: Record<string, DialValue> = {};
  if (typeof updates === 'object' && updates !== null) {
    flattenConfigUpdates(config, updates as Record<string, unknown>, '', values);
  }
  return values;
}

function resolveConfigValues(
  config: DialConfig,
  flatValues: Record<string, DialValue>,
  prefix: string,
  locations?: Locations,
  parents: string[] = []
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const [key, configValue] of Object.entries(config)) {
    if (key === '_collapsed') continue;
    const path = prefix ? `${prefix}.${key}` : key;
    const definition = controlDefinitionFor(configValue);

    if (definition) {
      if (definition.type === 'monitor') continue;
      result[key] = flatValues[path] ?? definition.defaultValue(configValue);
      if (locations) locations.set(path, locations.has(path) ? null : [...parents, key]);
    } else if (isFolderConfig(configValue)) {
      result[key] = resolveConfigValues(configValue, flatValues, path, locations, locations ? [...parents, key] : parents);
    }
  }

  return result;
}

function flattenConfigUpdates(
  config: DialConfig,
  updates: Record<string, unknown>,
  prefix: string,
  values: Record<string, DialValue>
): void {
  for (const [key, nextValue] of Object.entries(updates)) {
    if (key === '_collapsed' || !Object.prototype.hasOwnProperty.call(config, key)) continue;
    const configValue = config[key];
    if (nextValue === undefined) continue;

    const path = prefix ? `${prefix}.${key}` : key;
    const definition = controlDefinitionFor(configValue);

    if (definition) {
      if (definition.coerce) values[path] = nextValue as DialValue;
    } else if (isFolderConfig(configValue) && isFolderConfig(nextValue)) {
      flattenConfigUpdates(configValue, nextValue as Record<string, unknown>, path, values);
    }
  }
}

/** Tells one declaration of a panel from another. Empty when the config can't be serialized. */
export function configSignature(config: DialConfig): string {
  try {
    return JSON.stringify(config);
  } catch {
    return '';
  }
}

/** Control type by path, folders left out: enough to recognise a declaration after an edit. */
export function declaredControlTypes(controls: Map<string, ControlMeta>): Map<string, ControlMeta['type']> {
  return new Map([...controls].filter(([, control]) => control.type !== 'folder').map(([path, control]) => [path, control.type]));
}

/** Whether a released panel's controls and a newcomer's look like one declaration before and after an edit. */
export function sameDeclaration(released: Map<string, ControlMeta['type']> | undefined, controls: Map<string, ControlMeta>): boolean {
  if (!released) return false;
  const paths = [...controls].filter(([, control]) => control.type !== 'folder').map(([path]) => path);
  const shared = paths.filter((path) => released.has(path));
  if (!shared.length || shared.some((path) => released.get(path) !== controls.get(path)?.type)) return false;
  return shared.length === paths.length || shared.length === released.size;
}
