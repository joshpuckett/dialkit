import type { DialValue } from './types';
import { sameDialValue } from './values';
import { pageSingleton } from './shared';

type Values = Record<string, DialValue>;

/**
 * Internal readers need an identity per publication, but only synchronously
 * read the latest values. The panel owns the live record. Keep the revision
 * for comparison, never its values as a historical snapshot. Public flat
 * snapshots are copied on first request and resolved trees copy edited folders.
 */
export type ValueRevision = {
  values: Values;
  sequence: number;
  lastEdit: number;
  paths?: readonly string[];
  snapshot?: Values;
  differences?: WeakMap<Values, { sequence: number; paths: Set<string> }>;
};

// A separately bundled adapter can subscribe to the page's existing store.
const revisions = /* @__PURE__ */ pageSingleton('valueRevisions', () => new WeakMap<Values, ValueRevision>());

export function publishValues(values: Values, paths?: readonly string[]): ValueRevision {
  const previous = revisions.get(values);
  const sequence = (previous?.sequence ?? 0) + 1;
  const revision = {
    values, sequence, paths,
    lastEdit: paths ? sequence : previous?.lastEdit ?? 0,
    differences: paths ? previous?.differences : undefined,
  };
  revisions.set(values, revision);
  return revision;
}

/** Plain snapshots supplied by a caller or another bundle are already stable. */
export function revisionOf(values: Values): ValueRevision {
  let revision = revisions.get(values);
  if (!revision) {
    revision = { values, sequence: 0, lastEdit: 0 };
    revisions.set(values, revision);
  }
  return revision;
}

/** Only consecutive revisions of the same record can use the edit list. */
export function editedPaths(previous: ValueRevision, next: ValueRevision): readonly string[] | undefined {
  return previous.values === next.values && previous.sequence + 1 === next.sequence ? next.paths : undefined;
}

/** A missed edit may have overwritten the live values of an older revision.
 * A metadata-only publication (e.g. renaming a version) does not. */
export function overwritten(previous: ValueRevision): boolean {
  return revisionOf(previous.values).lastEdit > previous.sequence;
}

/** Source defaults and the selected version can disagree. Track each
 * separately so returning a slider to its baseline or toggling a switch
 * doesn't scan the panel. Only ordinary edits carry this index forward. */
export function hasChanges(revision: ValueRevision, baseline: Values): boolean {
  const { values, sequence, paths } = revision;
  const index = revision.differences ??= new WeakMap();
  let diff = index.get(baseline);
  if (diff?.sequence === sequence) return diff.paths.size > 0;
  if (diff && paths && diff.sequence + 1 === sequence) {
    for (const path of paths) {
      if (sameDialValue(values[path], baseline[path])) diff.paths.delete(path);
      else diff.paths.add(path);
    }
    diff.sequence = sequence;
  } else {
    // Registration and version reconciliation give both records the same keys.
    diff = { sequence, paths: new Set<string>() };
    for (const path of Object.keys(values)) {
      if (!sameDialValue(values[path], baseline[path])) diff.paths.add(path);
    }
    index.set(baseline, diff);
  }
  return diff.paths.size > 0;
}
