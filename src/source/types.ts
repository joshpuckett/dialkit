/** Apply-to-source: public types. The core is pure: every file access goes through the host. */

export interface SourceHost {
  /** Files that may contain the call site (e.g. the page's module graph). Never taken from the browser. */
  candidates(): Promise<string[]> | string[];
  /** Full text of a file, or null when it cannot be read. */
  read(file: string): Promise<string | null> | string | null;
  /** Resolve an import specifier from an importer to a project file, or null: relative ('./config'), or a project alias ('@/config') the host knows. */
  resolve(specifier: string, importer: string): Promise<string | null> | string | null;
}

/** The subset of DialKit's ControlMeta the page sends with each edit. */
export interface WireControl {
  type: string;
  allowGradient?: boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: unknown[];
  /** The pad's own config: { type: 'pad', x?, y?, labels? }. */
  pad?: { x?: unknown; y?: unknown; labels?: unknown };
  pathConfig?: import('../path').PathConfig;
  placeholder?: string;
  spec?: import('../value-controls').ValueControlConfig;
}

export interface ApplyEdit {
  /** Store path. Panels: flat dotted path. Timelines: the dial path DialStore holds (clip.step1.duration). */
  path: string;
  /** The value to write, as DialStore holds it. */
  value: unknown;
  /** The default the running page holds for this path (what the source said when the page loaded). */
  expected: unknown;
  control: WireControl;
}

export interface ApplyRequest {
  kind: 'panel' | 'timeline';
  /** Display name: the declaring call's name argument. */
  name: string;
  /** The literal `id` option, if the page knows one. */
  id?: string;
  /** The page's current defaults for ALL paths; fingerprints the call site and supplies sibling values. */
  defaults: Record<string, unknown>;
  edits: ApplyEdit[];
}

export type Strategy =
  | 'literal'      // 1: a literal replaced in place
  | 'insert'       // 2: a missing key inserted into its object literal
  | 'shape'        // 3: a transition object replaced (spring <-> physics <-> easing)
  | 'beside-spread'// 4: an explicit key next to a later spread, trusted via `expected`
  | 'override'     // 5: an override key appended after the last spread
  | 'constant'     // 6: the constant's definition rewritten (one DialKit user)
  | 'use-site'     // 6: (no longer produced: a shared name is kept, as an offset, or the value is not written)
  | 'offset'       // 6: a number that comes from a name: the name kept, the difference written beside it (NAME + 0.2)
  | 'expression'   // 7: an expression replaced with a literal
  | 'derived';     // nothing to write: the value follows from another written value

export interface ApplyResultEntry {
  path: string;
  status: 'written' | 'skipped';
  /** For skipped entries: why, in words the UI can show. */
  reason?: string;
  strategy?: Strategy;
  /** Extra context for written entries (which constant, which file the config lives in, ...). */
  note?: string;
  file?: string;
  /** 1-based line of the write in the file as it was before this request. */
  line?: number;
  /** Every file the write for this entry changes (it is only applied if all of them are). The dev server drops this from its reply. */
  touched?: string[];
}

export interface ApplyResult {
  /** Full new contents of every changed file; the host writes them. */
  files: Array<{ file: string; text: string }>;
  results: ApplyResultEntry[];
  /** The file holding the declaring call, when one was found. */
  site?: { file: string; line: number };
}
