/** Writing panel values: config paths, control declarations, scalars, and transition objects. */
import { Plan, skip, fmtNumber, fmtString, fmtLiteral, fmtKey, quoteOf, objectQuote, decimalsForStep, usesAsConst, lineStart } from './emit';
import { derefNode, evalStatic, findKey, hasUnknown, keyName, unwrap, UNKNOWN, children, lookupBinding, refIndex, isTopLevel, enclosingBindings, keyPathTo, memberPathOf, lineOf, type Binding, type CallSite, type Loader, type Mod, type N, type Ref, type Static } from './module';
import { isNum, isObj } from './guards';
import type { ApplyEdit, Strategy, WireControl } from './types';
import { controlInitial, isValueControl, normalizeControl, valueControlFields, valueControlTypes, type ValueControlConfig } from '../value-controls';
import { snapPadAxis } from '../dial-pad';
import { defaultPath, isPathConfig, normalizePath } from '../path';
import { acceptsFill, DEFAULT_GRADIENT, isColorValue } from '../gradient';

export interface Outcome { strategy: Strategy; note?: string }

export interface Ctx {
  loader: Loader;
  site: CallSite;
  quote: string;
  defaults: Record<string, unknown>;
  /** DialKit config references (outside `chain`) whose definition overlaps `def`. */
  usersOf(def: Ref, chain: Ref[]): Ref[];
  /** Every reference node inside a DialKit config (any call site), following constants. */
  dialkitRefs: Set<N>;
  /** Bindings already accepted as containers of this panel's config (exports allowed for those). */
  vetted: Set<Binding>;
  /** How many statically readable defaults of the call site the page's defaults confirm and contradict. */
  page: { agree: number; disagree: number };
}

// ---------- who else uses a definition ----------

export interface Use { ref: Ref; def: Ref; root: boolean }

const contains = (a: N, b: N) => a.start <= b.start && b.end <= a.end;

/**
 * Every reference inside a DialKit config (following consts into their definitions, across modules) with the
 * definition it resolves to. A constant is rewritten in place only when no other config reference reaches it.
 */
export function collectUses(loader: Loader, sites: CallSite[]): Use[] {
  const uses: Use[] = [];
  const seen = new Set<N>();
  const walk = (mod: Mod, node: N, rootRef: N | null) => {
    if (seen.has(node)) return;
    seen.add(node);
    const n = node;
    if (n.type === 'Identifier' || n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') {
      const d = derefNode(loader, mod, n);
      const def = d.ok ? d.node !== n ? { mod: d.mod, node: d.node } : null : d.node !== unwrap(n) ? { mod: d.mod, node: d.node } : null;
      if (def && !(d.ok && d.ns)) {
        uses.push({ ref: { mod, node: n }, def, root: n === rootRef });
        walk(def.mod, def.node, null);
      }
      return;
    }
    if (/Function|ClassMethod|ObjectMethod/.test(n.type)) return;
    if (n.type === 'ObjectProperty') {
      if (n.computed) walk(mod, n.key, null);
      walk(mod, n.value, null);
      return;
    }
    for (const c of children(n)) walk(mod, c, null);
  };
  for (const s of sites) if (s.configNode) {
    const root = unwrap(s.configNode)!;
    walk(s.mod, root, root);
  }
  return uses;
}

// ---------- who else reads a definition (DialKit or not) ----------

/**
 * Why rewriting `def` would change something other than the value this request writes, as reasons (empty: the
 * definition belongs to this position alone). Every const binding whose value contains `def` (its declarator, and
 * the declarators the reference chain passes through) must be read only through `chain`: a read elsewhere that
 * cannot reach `def` (`tokens.color` when `def` is tokens.radius) is harmless. `strict` (scalars and control
 * declarations): an exported binding is also refused, since its importers cannot all be seen. Containers (folders,
 * the config itself) pass `strict = false`: a config object in another file is reached through its export.
 */
export function outsideUses(ctx: Ctx, def: Ref, chain: Ref[], strict: boolean): string[] {
  const onChain = new Set<N>(chain.map((r) => unwrap(r.node)!).concat(chain.map((r) => r.node)));
  const affected: Array<{ mod: Mod; b: Binding }> = [];
  const seen = new Set<Binding>();
  const add = (mod: Mod, b: Binding | null) => {
    if (!b || seen.has(b) || (b.kind !== 'const' && b.kind !== 'import')) return;
    seen.add(b);
    affected.push({ mod, b });
  };
  for (const b of enclosingBindings(def.mod, def.node)) add(def.mod, b);
  for (const r of chain) {
    const n = unwrap(r.node);
    if (!n) continue;
    if (n.type === 'Identifier') add(r.mod, lookupBinding(r.mod, n));
    for (const b of enclosingBindings(r.mod, n)) add(r.mod, b);
  }
  const reasons: string[] = [];
  for (const { mod, b } of affected) {
    const idx = refIndex(mod);
    const name = b.id.name as string;
    // A binding already accepted as this panel's container was checked (and its other readers reported) then.
    if (ctx.vetted.has(b)) continue;
    if (strict && idx.exported.has(b)) { reasons.push(`${name} is exported`); continue; }
    if (idx.inMarkup.has(b) && isTopLevel(mod, b)) { reasons.push(`${name} may be read by the template`); continue; }
    // The keys inside this binding's value that lead to what is written.
    const targets = [def, ...chain].filter((t) => t.mod === mod && b.init && b.init.start <= t.node.start && t.node.end <= b.init.end);
    const paths = b.init ? targets.map((t) => keyPathTo(mod, b.init!, unwrap(t.node)!)) : [[]];
    for (const ref of idx.refs.get(b) ?? []) {
      if (onChain.has(ref)) continue;
      const keys = memberPathOf(mod, ref);
      const reaches = (paths.length ? paths : [[]]).some((path) => path.every((k, i) => i >= keys.length || keys[i] === k));
      if (!reaches) continue;
      if (!strict && ctx.dialkitRefs.has(ref)) continue; // DialKit sharing of containers is handled by usersOf
      reasons.push(`${name} is also read at ${mod.file}:${lineOf(mod.text, ref.start)}${ctx.dialkitRefs.has(ref) ? ' (another DialKit value)' : ''}`);
      break;
    }
  }
  return reasons;
}

export function usersFrom(uses: Use[]) {
  return (def: Ref, chain: Ref[]): Ref[] => {
    const mine = new Set(chain.map((r) => r.node));
    return uses.filter((u) => !u.root && !mine.has(u.ref.node) && u.def.mod === def.mod && (contains(u.def.node, def.node) || contains(def.node, u.def.node))).map((u) => u.ref);
  };
}

// ---------- DialKit semantics needed for `expected` checks ----------
// Copies of DialStore's private inferRange / sliderRange / configDefaultValue, kept here so the Node bundle does
// not pull in the store. The pad's snap comes from src/dial-pad.ts, which has no imports.

function inferRange(v: number) {
  if (v >= 0 && v <= 1) return { min: 0, max: 1 };
  if (v >= 0 && v <= 10) return { min: 0, max: v * 3 || 10 };
  if (v >= 0 && v <= 100) return { min: 0, max: v * 3 || 100 };
  if (v >= 0) return { min: 0, max: v * 3 || 1000 };
  return { min: v * 3, max: -v * 3 };
}

function padAxis(a: unknown): { d: number; min: number; max: number; step: number } | typeof UNKNOWN {
  const [d, min, max, step] = (Array.isArray(a) ? a : [0, -1, 1, 0.01]) as unknown[];
  if (![d, min, max].every(isNum) || (step !== undefined && !isNum(step))) return UNKNOWN;
  return { d: d as number, min: min as number, max: max as number, step: (step as number | undefined) ?? ((max as number) - (min as number)) / 200 };
}
const snap = (v: number, a: { min: number; max: number; step: number }) => snapPadAxis(v, { default: v, ...a });
const firstOption = (o: unknown) => Array.isArray(o) ? (o.length ? (isObj(o[0]) ? o[0].value : o[0]) : '') : UNKNOWN;

/** DialStore's default for a statically evaluated control declaration (configDefaultValue + sliderRange). */
export function controlDefault(v: Static): Static {
  if (v === UNKNOWN) return UNKNOWN;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v;
  if (Array.isArray(v)) {
    const [d, lo, hi] = v;
    if (!isNum(d)) return UNKNOWN;
    const inf = inferRange(d);
    let min = isNum(lo) ? lo : lo === UNKNOWN ? UNKNOWN : inf.min, max = isNum(hi) ? hi : hi === UNKNOWN ? UNKNOWN : inf.max;
    if (min === UNKNOWN || max === UNKNOWN) return UNKNOWN;
    if ((min as number) > (max as number)) [min, max] = [max, min];
    else if (min === max) max = (min as number) + 1;
    return Math.max(min as number, Math.min(max as number, d));
  }
  if (!isObj(v)) return UNKNOWN;
  const pick = (k: string, fallback: Static) => (v[k] === UNKNOWN ? UNKNOWN : v[k] ?? fallback);
  if (isValueControl(v.type)) {
    if (hasUnknown(v)) return UNKNOWN;
    try { return controlInitial(v as ValueControlConfig); } catch { return UNKNOWN; }
  }
  if (isPathConfig(v)) return hasUnknown(v) ? UNKNOWN : defaultPath(v);
  switch (v.type) {
    case 'select': return pick('default', firstOption(v.options));
    case 'color': return pick('default', '#000000');
    case 'gradient': return pick('default', DEFAULT_GRADIENT);
    case 'image': return pick('default', v.options === undefined ? '' : firstOption(v.options));
    case 'text': return pick('default', '');
    case 'pad': {
      const x = padAxis(v.x), y = padAxis(v.y);
      return x === UNKNOWN || y === UNKNOWN ? UNKNOWN : { x: snap(x.d, x), y: snap(y.d, y) };
    }
    default: return hasUnknown(v) ? UNKNOWN : v;
  }
}

export function near(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => near(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined), kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => near(a[k], b[k]));
  }
  return Object.is(a, b);
}

export const CHANGED = 'source changed since the page loaded';

/** The defaults an expression can produce, when each branch is statically known (`big ? 40 : 10` -> [40, 10]). */
function possibleDefaults(loader: Loader, mod: Mod, node: N, depth = 0): Static[] | null {
  const n = unwrap(node);
  if (!n || depth > 20) return null;
  if (n.type === 'ConditionalExpression' || n.type === 'LogicalExpression') {
    const a = possibleDefaults(loader, mod, n.type === 'ConditionalExpression' ? n.consequent : n.left, depth + 1);
    const b = possibleDefaults(loader, mod, n.type === 'ConditionalExpression' ? n.alternate : n.right, depth + 1);
    return a && b ? [...a, ...b] : null;
  }
  const v = controlDefault(evalStatic(loader, mod, n));
  if (v !== UNKNOWN) return [v];
  if (n.type !== 'Identifier' && n.type !== 'MemberExpression' && n.type !== 'OptionalMemberExpression') return null;
  const d = derefNode(loader, mod, n);
  return d.ok && d.node !== n && !d.ns ? possibleDefaults(loader, d.mod, d.node, depth + 1) : null;
}

/**
 * A position whose current value cannot be evaluated has no `expected` check, so it is written only when the page
 * demonstrably runs this file: no readable default of the call site contradicts the page, and either some agree or
 * every value the expression can produce is known and one of them is what the page loaded.
 */
export function unknownMayBe(ctx: Ctx, pos: Ref | null, expected: unknown): boolean {
  if (ctx.page.disagree > 0) return false;
  const possible = pos ? possibleDefaults(ctx.loader, pos.mod, pos.node) : null;
  return possible ? possible.some((v) => near(v, expected)) : ctx.page.agree > 0;
}

// ---------- value validation ----------

export type TMode = 'easing' | 'simple' | 'physics';
export function modeOf(t: unknown): TMode | null {
  if (!isObj(t)) return null;
  if (t.type === 'easing') return 'easing';
  if (t.type !== 'spring') return null;
  return ['stiffness', 'damping', 'mass'].some((k) => t[k] !== undefined) ? 'physics' : 'simple';
}

const TRANSITION_KEYS = new Set(['type', 'duration', 'ease', 'visualDuration', 'bounce', 'stiffness', 'damping', 'mass']);

export function validTransition(v: unknown, needEasingDuration: boolean): Record<string, unknown> {
  const mode = modeOf(v);
  if (!mode || !isObj(v)) return skip('the value is not a transition');
  const unknown = Object.keys(v).filter((k) => !TRANSITION_KEYS.has(k));
  if (unknown.length) skip(`the transition has unknown keys (${unknown.join(', ')})`);
  const nums = Object.entries(v).filter(([k]) => k !== 'type' && k !== 'ease');
  if (nums.some(([, x]) => x !== undefined && !isNum(x))) skip('the transition has a non-finite number');
  if (mode === 'easing' && (!Array.isArray(v.ease) || v.ease.length !== 4 || !v.ease.every(isNum) || (needEasingDuration && !isNum(v.duration)))) skip('the easing needs a finite duration and four ease numbers');
  return v;
}

const isOption = (o: unknown) => typeof o === 'string' || (isObj(o) && typeof o.value === 'string' && (o.label === undefined || typeof o.label === 'string'));

/** Every control type the page may send; validate() decides what each accepts. The plugin defers to this list. */
export const CONTROL_TYPES = ['slider', 'toggle', 'text', 'color', 'select', 'image', 'path', 'pad', 'transition', 'action', 'folder', ...valueControlTypes] as const;

export function validate(edit: ApplyEdit): void {
  const { value: v, control: c } = edit;
  if (typeof c.type !== 'string' || !(CONTROL_TYPES as readonly string[]).includes(c.type)) skip(`unknown control type "${String(c.type)}"`);
  if (edit.path.split('.').some((seg) => seg === '' || seg === '__proto__')) skip('malformed path');
  if (c.options !== undefined && (!Array.isArray(c.options) || !c.options.every(isOption))) skip('malformed control options');
  if (c.placeholder !== undefined && typeof c.placeholder !== 'string') skip('malformed control placeholder');
  for (const k of ['min', 'max', 'step'] as const) if (c[k] !== undefined && !isNum(c[k])) skip(`malformed control ${k}`);
  if (c.pad !== undefined) {
    const axis = (a: unknown) => a === undefined || (Array.isArray(a) && a.length >= 3 && a.length <= 4 && a.every(isNum));
    const labels = c.pad.labels;
    if (!isObj(c.pad) || !axis(c.pad.x) || !axis(c.pad.y) || (labels !== undefined && (!isObj(labels) || Object.entries(labels).some(([k, x]) => !['x', 'y'].includes(k) || typeof x !== 'string')))) skip('malformed pad config');
  }
  if (isValueControl(c.type)) {
    const spec = c.spec ?? { type: c.type, default: edit.expected } as ValueControlConfig;
    if (spec.type !== c.type) skip('mismatched control declaration');
    let normalized;
    try { normalized = normalizeControl(spec, v); } catch { skip('invalid control limits'); }
    if (normalized === undefined || !near(normalized, v)) skip('invalid control value');
    return;
  }
  switch (c.type) {
    case 'slider': if (!isNum(v)) skip('the value is not a finite number'); break;
    case 'toggle': if (typeof v !== 'boolean') skip('the value is not a boolean'); break;
    case 'path': {
      const spec = c.pathConfig ?? { type: 'path' };
      if (!isPathConfig(spec) || (spec.canvas !== undefined && typeof spec.canvas !== 'string') || [spec.width, spec.height].some(n => n !== undefined && (!isNum(n) || n <= 0))) skip('malformed path config');
      if (normalizePath(spec, v) === undefined) skip('invalid cubic path');
      break;
    }
    case 'text': case 'color': case 'select': case 'image':
      if (typeof v !== 'string') skip('the value is not a string');
      if (c.type === 'color' && !acceptsFill(v, c.allowGradient)) skip('invalid color or gradient');
      if (c.type === 'image' && /^\s*data:/i.test(v as string)) skip('uploaded images (data: URLs) are not written into source');
      if (c.type === 'select' && Array.isArray(c.options) && !c.options.some((o) => (isObj(o) ? o.value : o) === v)) skip('the value is not one of the select options');
      break;
    case 'pad': if (!isObj(v) || !isNum(v.x) || !isNum(v.y)) skip('the value is not an {x, y} pair'); break;
    case 'transition': validTransition(v, true); break;
    case 'action': skip('actions are not values');
    case 'folder': skip('folders are not values');
    default: skip(`unknown control type "${c.type}"`);
  }
}

// ---------- formatting per control ----------

export function sliderDecimals(c: WireControl): number {
  return decimalsForStep(c.step ?? 0.01, c.min ?? 0, c.max ?? 0);
}
const TRANSITION_DECIMALS = 4;

const KEY_ORDER = ['type', 'duration', 'visualDuration', 'bounce', 'stiffness', 'damping', 'mass', 'ease'];
function transitionParts(t: Record<string, unknown>, q: string, typeText?: string): string[] {
  const keys = Object.keys(t).filter((k) => t[k] !== undefined).sort((a, b) => (KEY_ORDER.indexOf(a) + 99) % 99 - (KEY_ORDER.indexOf(b) + 99) % 99);
  return keys.map((k) => k === 'type' && typeText ? typeText : `${fmtKey(k, q)}: ${fmtLiteral(t[k], q, TRANSITION_DECIMALS)}`);
}
export function fmtTransition(t: Record<string, unknown>, q: string, typeText?: string): string {
  return '{ ' + transitionParts(t, q, typeText).join(', ') + ' }';
}

function padAxisText(axis: unknown, v: number, q: string): string {
  const a = padAxis(axis);
  const [min, max, step] = a === UNKNOWN ? [-1, 1, 0.01] : [a.min, a.max, Array.isArray(axis) && axis[3] !== undefined ? a.step : undefined];
  const d = decimalsForStep((step ?? (max - min) / 200), min, max);
  return fmtLiteral([Number(v.toFixed(d)), min, max, ...(step === undefined && Array.isArray(axis) ? [] : [step ?? 0.01])], q);
}

/** A complete declaration for a control, from the metadata the page sends (spread overrides and shared definitions). */
export function synthDecl(c: WireControl, v: unknown, q: string, asConst: boolean): string {
  const type = (t: string) => `type: ${fmtString(t, q)}${asConst ? ' as const' : ''}`;
  const obj = (t: string, rest: Record<string, unknown>) => `{ ${[type(t), ...Object.entries(rest).filter(([, x]) => x !== undefined).map(([k, x]) => `${k}: ${fmtLiteral(x, q)}`)].join(', ')} }`;
  if (isValueControl(c.type)) {
    const fields: Record<string, unknown> = { default: v };
    for (const key of valueControlFields[c.type]) fields[key] = (c.spec as Record<string, unknown> | undefined)?.[key];
    return obj(c.type, fields);
  }
  switch (c.type) {
    case 'slider': {
      if (!isNum(c.min) || !isNum(c.max)) return skip('the page did not send the slider range');
      const inferred = (c.max - c.min) <= 1 ? 0.01 : (c.max - c.min) <= 10 ? 0.1 : (c.max - c.min) <= 100 ? 1 : 10;
      const parts = [fmtNumber(v, sliderDecimals(c)), fmtNumber(c.min), fmtNumber(c.max)];
      if (isNum(c.step) && c.step !== inferred) parts.push(fmtNumber(c.step));
      return `[${parts.join(', ')}]`;
    }
    case 'toggle': return String(v);
    case 'text': return obj('text', { default: v, placeholder: c.placeholder });
    case 'path': return obj('path', { default: v, width: c.pathConfig?.width, height: c.pathConfig?.height, canvas: c.pathConfig?.canvas });
    case 'color': return obj('color', { default: v, allowGradient: c.allowGradient });
    case 'select':
      if (!Array.isArray(c.options)) return skip('the page did not send the select options');
      return obj('select', { options: c.options, default: v });
    case 'image': return obj('image', { options: c.options, default: v });
    case 'pad': {
      const p = (c.pad ?? {}) as Record<string, unknown>, pv = v as { x: number; y: number };
      const parts = [type('pad'), `x: ${padAxisText(p.x, pv.x, q)}`, `y: ${padAxisText(p.y, pv.y, q)}`];
      if (p.labels !== undefined) parts.push(`labels: ${fmtLiteral(p.labels, q)}`);
      return `{ ${parts.join(', ')} }`;
    }
    case 'transition': return fmtTransition(v as Record<string, unknown>, q, type((v as { type: string }).type));
    default: return skip(`cannot declare a ${c.type} control`);
  }
}

// ---------- scalars ----------

const isNumLit = (n: N) => n.type === 'NumericLiteral' || (n.type === 'UnaryExpression' && (n.operator === '-' || n.operator === '+') && unwrap(n.argument)?.type === 'NumericLiteral');
const isStrLit = (n: N) => n.type === 'StringLiteral' || (n.type === 'TemplateLiteral' && n.expressions.length === 0);
function litKind(n: N): 'number' | 'string' | 'boolean' | null {
  return isNumLit(n) ? 'number' : isStrLit(n) ? 'string' : n.type === 'BooleanLiteral' ? 'boolean' : null;
}
const src = (r: Ref) => r.mod.text.slice(r.node.start, r.node.end).replace(/\s+/g, ' ');
const short = (s: string) => (s.length > 40 ? s.slice(0, 37) + '...' : s);

export function defName(r: Ref): string {
  let n: N | undefined = r.node;
  const path: string[] = [];
  for (let i = 0; i < 8 && n; i++) {
    const p = r.mod.parents.get(n);
    if (!p) break;
    if (p.type === 'ObjectProperty' && p.value === n) path.unshift(keyName(p) ?? '?');
    else if (p.type === 'VariableDeclarator') { path.unshift(p.id.name ?? '?'); break; }
    else if (p.type !== 'ObjectExpression' && !/^TS|Parenthesized/.test(p.type)) break;
    n = p;
  }
  return path.join('.') || short(src(r));
}

// ---------- names other code can see ----------
// Save never removes a reference to a name that other code can see: a number keeps the name and gets the
// difference beside it (writeOffset); anything else is left alone and reported as not saved (keptName).

/** Identifier references inside expression `n` that resolve to a binding (globals are not names here). */
export function nameRefs(mod: Mod, n: N): N[] {
  const out: N[] = [];
  const walk = (node: N | null | undefined) => {
    if (!node || /Function|ClassMethod|ObjectMethod/.test(node.type)) return;
    if (node.type === 'Identifier') { if (lookupBinding(mod, node)) out.push(node); return; }
    if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') { walk(node.object); if (node.computed) walk(node.property); return; }
    if (node.type === 'ObjectProperty') { if (node.computed) walk(node.key); walk(node.value); return; }
    for (const c of children(node)) walk(c);
  };
  walk(n);
  return out;
}

/** Why name `id` is visible to code other than expression `within` ("X, which is exported"), or null. */
function nameSeen(mod: Mod, id: N, within: N): string | null {
  const b = lookupBinding(mod, id);
  if (!b) return null;
  const name = id.name as string;
  if (b.kind === 'import') return `${name}, which is imported from ${b.source}`;
  const idx = refIndex(mod);
  if (idx.exported.has(b)) return `${name}, which is exported`;
  if (idx.inMarkup.has(b) && isTopLevel(mod, b)) return `${name}, which the template may read`;
  const other = (idx.refs.get(b) ?? []).find((r) => !(within.start <= r.start && r.end <= within.end));
  return other ? `${name}, which is also read at ${mod.file}:${lineOf(mod.text, other.start)}` : null;
}

/** The first name in `n` that other code can see, described for a reason. */
export function seenName(mod: Mod, n: N): string | null {
  for (const id of nameRefs(mod, n)) { const why = nameSeen(mod, id, n); if (why) return why; }
  return null;
}

const NOT_CHANGED = 'not changed';
/** Refuse a write that would remove `why`'s name from the source. */
export const keptName = (why: string, extra?: string): never => skip(`the value comes from ${why}${extra ? `; ${extra}` : ''}; ${NOT_CHANGED}`);
/** Refuse when replacing `n` would drop a name other code can see. */
export function guardNames(mod: Mod, n: N, extra?: string): void {
  const why = seenName(mod, n);
  if (why) keptName(why, extra);
}

const decimalsOf = (s: string) => (/\.(\d+)/.exec(s)?.[1].length ?? 0);
// Operators that bind at least as tightly as `+` (the left operand of `X + d` needs no parentheses).
const TIGHT = new Set(['+', '-', '*', '/', '%', '**']);

/**
 * Write number `value` into numeric expression `n`, which references a name, by keeping the expression and
 * writing the difference beside it: `NAME` -> `NAME + 0.2`; an existing `NAME + 0.3` / `0.3 + NAME` / `NAME - 0.1`
 * has its literal adjusted; a zero difference writes the expression without one (the original text, when it had none).
 */
export function writeOffset(ctx: Ctx, plan: Plan, mod: Mod, n: N, value: number, fmt: (raw?: string) => string): Outcome {
  const cur = evalStatic(ctx.loader, mod, n);
  const unevaluable = () => keptName(seenName(mod, n) ?? short(src({ mod, node: n })), 'it cannot be evaluated statically');
  if (!isNum(cur)) return unevaluable();
  const text = mod.text;
  const lit = (x: N | null | undefined) => (x && x.type === 'NumericLiteral' && !x.extra?.parenthesized ? x : null);
  let base: N = n, litNode: N | null = null, litFirst = false;
  if (n.type === 'BinaryExpression' && (n.operator === '+' || n.operator === '-')) {
    if (lit(n.right) && nameRefs(mod, n.left).length) { base = n.left; litNode = n.right; }
    else if (n.operator === '+' && lit(n.left) && nameRefs(mod, n.right).length) { base = n.right; litNode = n.left; litFirst = true; }
  }
  const baseVal = litNode ? evalStatic(ctx.loader, mod, base) : cur;
  if (!isNum(baseVal)) return unevaluable();
  const d = Math.min(12, Math.max(decimalsOf(fmt()), decimalsOf(String(Number(baseVal.toPrecision(12))))));
  let off = Number((value - baseVal).toFixed(d));
  if (Object.is(off, -0)) off = 0;
  const raw = litNode ? text.slice(litNode.start, litNode.end) : undefined;
  const abs = off === 0 ? '' : fmtNumber(Math.abs(off), d, raw);
  const baseText = short(src({ mod, node: base }));
  const what = off === 0 ? `kept ${baseText} (no difference)` : `kept ${baseText}, wrote ${off < 0 ? '-' : '+'} ${abs}`;
  if (litNode && !litFirst) {
    // `BASE op LIT`: rewrite from the operator on.
    const opAt = text.lastIndexOf(n.operator, litNode.start - 1);
    let from = opAt;
    while (from > 0 && /\s/.test(text[from - 1])) from--;
    plan.replace(mod, { start: from, end: litNode.end }, off === 0 ? '' : ` ${off < 0 ? '-' : '+'} ${abs}`);
  } else if (litNode) {
    // `LIT + BASE`: rewrite the literal and the operator after it.
    let to = text.indexOf('+', litNode.end) + 1;
    while (to < text.length && /\s/.test(text[to])) to++;
    plan.replace(mod, { start: litNode.start, end: to }, off === 0 ? '' : `${off < 0 ? '-' : ''}${abs} + `);
  } else if (off !== 0) {
    const loose = n.type === 'ConditionalExpression' || n.type === 'LogicalExpression' || n.type === 'SequenceExpression' || n.type === 'AssignmentExpression'
      || (n.type === 'BinaryExpression' && !TIGHT.has(n.operator)) || /Arrow|Yield|Await/.test(n.type);
    const body = text.slice(n.start, n.end);
    plan.replace(mod, n, `${loose && !n.extra?.parenthesized ? `(${body})` : body} ${off < 0 ? '-' : '+'} ${abs}`);
  }
  return { strategy: 'offset', note: what };
}


/**
 * Write a number/string/boolean into the expression at `pos`. Literal: in place. Reference to a const literal:
 * the definition when no other DialKit value uses it, else the reference here. Anything else: the expression here.
 */
export function writeScalar(ctx: Ctx, plan: Plan, pos: Ref, value: number | string | boolean, chain: Ref[], fmt: (raw?: string, quote?: string) => string): Outcome {
  const n = unwrap(pos.node)!;
  const want = typeof value as 'number' | 'string' | 'boolean';
  const kind = litKind(n);
  const raw = (x: N) => x.type === 'TemplateLiteral' ? undefined : pos.mod.text.slice(x.start, x.end);
  if (kind === want) {
    plan.replace(pos.mod, n, fmt(kind === 'number' ? raw(n) : undefined, quoteOf(n) ?? undefined));
    return { strategy: 'literal' };
  }
  if (kind) return skip(`${CHANGED} (it now holds a ${kind})`);
  if (n.type === 'Identifier' || n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') {
    const d = derefNode(ctx.loader, pos.mod, n);
    if (d.ok && litKind(d.node) === want) {
      const def = { mod: d.mod, node: d.node };
      const all = [...chain, ...d.refs, pos];
      const others = ctx.usersOf(def, all);
      const outside = others.length ? [] : outsideUses(ctx, def, all, true);
      if (others.length === 0 && outside.length === 0) {
        plan.replace(d.mod, d.node, fmt(want === 'number' ? d.mod.text.slice(d.node.start, d.node.end) : undefined, quoteOf(d.node) ?? undefined));
        return { strategy: 'constant', note: `rewrote ${defName(def)}${d.mod !== pos.mod ? ` in ${d.mod.file}` : ''}` };
      }
      // Shared: the name stays. A number gets the difference beside it; anything else is not written.
      if (want === 'number') return writeOffset(ctx, plan, pos.mod, n, value as number, fmt);
      const name = short(src({ mod: pos.mod, node: n }));
      return keptName(seenName(pos.mod, n) ?? (others.length ? `${name}, which is also read at ${others[0].mod.file}:${lineOf(others[0].mod.text, others[0].node.start)} (another DialKit value)` : `${name}, which is ${outside[0].replace(/^\S+ is /, '')}`));
    }
  }
  if (nameRefs(pos.mod, n).length) {
    if (want === 'number') return writeOffset(ctx, plan, pos.mod, n, value as number, fmt);
    guardNames(pos.mod, n);
  }
  plan.replace(pos.mod, n, fmt(undefined, undefined));
  return { strategy: 'expression', note: `replaced ${short(src({ mod: pos.mod, node: n }))}` };
}

// ---------- composite declarations behind references ----------

interface Composite {
  mod: Mod; node: N; chain: Ref[];
  /** Other DialKit values that share this literal. */
  shared: Ref[];
  /** Why rewriting the literal would change code outside this position (see outsideUses). */
  outside: string[];
  /** The literal sits behind a constant (it is not written at the position itself). */
  viaConstant: boolean;
}

/** The literal a control declaration stands for, and whether anything else reads it. */
export function composite(ctx: Ctx, pos: Ref, chain: Ref[]): Composite {
  const n = unwrap(pos.node)!;
  const here: Composite = { mod: pos.mod, node: n, chain, shared: [], outside: [], viaConstant: false };
  if (n.type !== 'Identifier' && n.type !== 'MemberExpression' && n.type !== 'OptionalMemberExpression') return here;
  const d = derefNode(ctx.loader, pos.mod, n);
  if (!d.ok || (d.node.type !== 'ObjectExpression' && d.node.type !== 'ArrayExpression')) return here;
  const next = [...chain, pos, ...d.refs];
  const def = { mod: d.mod, node: d.node };
  const shared = ctx.usersOf(def, next);
  return { mod: d.mod, node: d.node, chain: next, shared, outside: shared.length ? [] : outsideUses(ctx, def, next, true), viaConstant: true };
}

/** A composite that cannot be rewritten where it is defined. */
export const isShared = (c: Composite) => c.shared.length > 0 || c.outside.length > 0;
/** Why, for notes. */
export const sharedWhy = (c: Composite) => c.shared.length ? `shared with ${c.shared.length} other DialKit value${c.shared.length > 1 ? 's' : ''}` : c.outside[0].replace(/^\S+ is /, '');

/** An object literal to descend into (config root, folder, clip, step, from/to). */
export function container(ctx: Ctx, pos: Ref, chain: Ref[], label: string, allowShared = false): { ref: Ref; chain: Ref[]; note?: string } {
  const n = unwrap(pos.node)!;
  const d = derefNode(ctx.loader, pos.mod, n);
  if (!d.ok) return skip(`${label} cannot be followed: ${d.why}`);
  if (d.node.type !== 'ObjectExpression') {
    const what = d.node.type === 'CallExpression' || d.node.type === 'NewExpression' ? 'the result of a call' : `a ${d.node.type}`;
    return skip(`${label} is ${what}, not an object literal`);
  }
  const next = [...chain, ...(d.refs.length ? [pos, ...d.refs] : [])];
  const def = { mod: d.mod, node: d.node };
  const shared = ctx.usersOf(def, next);
  if (shared.length && !allowShared) return skip(`${label} is an object shared with ${shared.length} other DialKit value${shared.length > 1 ? 's' : ''}`);
  // Writing into the object changes every reader of it. A folder, clip or step that other code reads is refused;
  // the config object itself is written (there is no smaller place to put the value) and the reply says who else reads it.
  const outside = outsideUses(ctx, def, next, false);
  if (outside.length && !allowShared) return skip(`${label} is an object that other code reads too (${outside[0]})`);
  for (const r of next) { const n = unwrap(r.node); if (n?.type === 'Identifier') { const b = lookupBinding(r.mod, n); if (b) ctx.vetted.add(b); } }
  for (const r of [def, ...next]) for (const b of enclosingBindings(r.mod, unwrap(r.node)!)) ctx.vetted.add(b);
  return { ref: def, chain: next, note: outside.length ? `other code reads the config object too (${outside[0]}), and sees the new value` : undefined };
}

const typeProp = (obj: N) => ((obj.properties ?? []) as N[]).find((p) => p.type === 'ObjectProperty' && keyName(p) === 'type');
function lastPropOf(mod: Mod, obj: N, keys: string[]): N | null {
  let best: N | null = null;
  for (const p of obj.properties as N[]) if (p.type === 'SpreadElement' || keys.includes(keyName(p, mod) ?? '')) best = p;
  return best;
}

// ---------- control declarations ----------

/**
 * Write `edit.value` into the control declared at `pos`. `uncertain`: a later unknown spread could override this key,
 * so `expected` decides whether this is the effective declaration. `override` writes the key after that spread instead.
 */
export function writeControl(ctx: Ctx, plan: Plan, pos: Ref, edit: ApplyEdit, chain: Ref[], uncertain: boolean, override: (() => Outcome) | null): Outcome {
  const kinds = sourceKinds(ctx.loader, pos.mod, pos.node);
  if (kinds && !kinds.has(edit.control.type)) {
    if (!(uncertain && override)) return skip(`${CHANGED} (the source declares ${describeKinds(kinds)} here, not a ${edit.control.type})`);
    const o = override();
    return { ...o, note: `the explicit key declares ${describeKinds(kinds)}, so a later spread supplies this control; ${o.note}` };
  }
  const current = controlDefault(evalStatic(ctx.loader, pos.mod, pos.node));
  if (current === UNKNOWN && !unknownMayBe(ctx, pos, edit.expected)) return skip(CHANGED);
  if (current !== UNKNOWN && !near(current, edit.expected)) {
    if (uncertain && override) {
      const o = override();
      return { ...o, note: `the explicit key differs from what the page runs, so a later spread supplies it; ${o.note}` };
    }
    return skip(CHANGED);
  }
  const res = writeDeclaration(ctx, plan, pos, edit, chain);
  if (uncertain) return { strategy: res.strategy === 'literal' ? 'beside-spread' : res.strategy, note: [res.note, current === UNKNOWN ? 'a later spread could override this key' : 'matches what the page runs, despite a later spread'].filter(Boolean).join('; ') };
  return res;
}

/** Control kinds the source position can declare (null: not statically known). */
export function sourceKinds(loader: Loader, mod: Mod, node: N, depth = 0): Set<string> | null {
  const n = unwrap(node);
  if (!n || depth > 20) return null;
  if (n.type === 'ConditionalExpression' || n.type === 'LogicalExpression') {
    const a = sourceKinds(loader, mod, n.type === 'ConditionalExpression' ? n.consequent : n.left, depth + 1);
    const b = sourceKinds(loader, mod, n.type === 'ConditionalExpression' ? n.alternate : n.right, depth + 1);
    return a && b ? new Set([...a, ...b]) : null;
  }
  const v = evalStatic(loader, mod, n);
  if (v === UNKNOWN) {
    if (n.type !== 'Identifier' && n.type !== 'MemberExpression' && n.type !== 'OptionalMemberExpression') return null;
    const d = derefNode(loader, mod, n);
    return d.ok && d.node !== n && !d.ns ? sourceKinds(loader, d.mod, d.node, depth + 1) : null;
  }
  if (typeof v === 'number' || Array.isArray(v)) return new Set(['slider']);
  if (typeof v === 'boolean') return new Set(['toggle']);
  if (typeof v === 'string') return new Set(['text', 'color']);
  if (!isObj(v)) return new Set(['none']);
  if (v.type === UNKNOWN) return null;
  if (v.type === 'spring' || v.type === 'easing') return new Set(['transition']);
  if (v.type === 'gradient') return new Set(['color']);
  if (typeof v.type === 'string' && (CONTROL_TYPES as readonly string[]).includes(v.type)) return new Set([v.type]);
  return new Set(['folder']);
}
const describeKinds = (k: Set<string>) => [...k].map((x) => x === 'folder' ? 'a folder' : x === 'none' ? 'no control' : `a ${x}`).join(' or ');

function writeDeclaration(ctx: Ctx, plan: Plan, pos: Ref, edit: ApplyEdit, chain: Ref[]): Outcome {
  const comp = composite(ctx, pos, chain);
  return inConstant(comp, pos, declare(ctx, plan, pos, edit, chain, comp));
}

/** An outcome written inside a literal that a constant holds: say so, since the definition is what changed. */
export function inConstant(comp: Composite, pos: Ref, res: Outcome): Outcome {
  if (!comp.viaConstant || isShared(comp)) return res;
  const where = `${defName({ mod: comp.mod, node: comp.node })}${comp.mod !== pos.mod ? ` in ${comp.mod.file}` : ''}`;
  if (res.strategy === 'literal') return { strategy: 'constant', note: [`rewrote ${where}`, res.note].filter(Boolean).join('; ') };
  if (res.strategy === 'constant' || res.strategy === 'use-site' || res.strategy === 'derived') return res;
  return { ...res, note: [res.note, `in the constant ${where}`].filter(Boolean).join('; ') };
}

function declare(ctx: Ctx, plan: Plan, pos: Ref, edit: ApplyEdit, chain: Ref[], comp: Composite): Outcome {
  const c = edit.control, v = edit.value;
  const q = ctx.quote;
  if (isShared(comp)) {
    // The declaration is a name other code sees (a shared transition, slider tuple, colour or select object, pad):
    // left alone. (A transition's changed fields could become overrides after a spread of it: not built yet.)
    return keptName(`${defName({ mod: comp.mod, node: comp.node })}, which is ${sharedWhy(comp)}`);
  }
  const node = comp.node, mod = comp.mod;
  const num = (decimals: number) => (raw?: string) => fmtNumber(v, decimals, raw);
  const str = (s: string) => (_raw?: string, quote?: string) => fmtString(s, quote ?? q);
  if (isValueControl(c.type) || c.type === 'path') {
    if (node.type !== 'ObjectExpression') return skip(CHANGED);
    if (!Array.isArray(v)) return writeDefault(ctx, plan, { mod, node }, v as string | number, comp.chain);
    const hit = findKey(ctx.loader, mod, node, 'default');
    if (hit.where !== 'prop') {
      plan.insert(mod, node, 'default', fmtLiteral(v, q), lastPropOf(mod, node, ['type']));
      return { strategy: 'insert', note: 'inserted default' };
    }
    if (hit.prop.type !== 'ObjectProperty') return skip(CHANGED);
    const tuple = composite(ctx, { mod, node: hit.prop.value }, comp.chain);
    if (isShared(tuple)) return keptName('the tuple is shared');
    if (tuple.node.type !== 'ArrayExpression' || tuple.node.elements.length !== v.length) return skip(CHANGED);
    // The store sorts range endpoints. Match the authored order when changing
    // just one end, even if the literal was reversed or resolved from names.
    const raw = c.type === 'range' ? evalStatic(ctx.loader, tuple.mod, tuple.node) : undefined;
    const range = Array.isArray(raw) && raw.every(isNum) ? raw : c.spec?.type === 'range' ? c.spec.default : undefined;
    const reversed = range && range[0] > range[1];
    let result: Outcome = { strategy: 'literal' };
    for (const [i, n] of v.entries()) {
      if (Array.isArray(edit.expected) && n === edit.expected[i]) continue;
      const el = tuple.node.elements[reversed ? 1 - i : i];
      if (!el || el.type === 'SpreadElement') return skip('expected a literal tuple');
      const part = writeScalar(ctx, plan, { mod: tuple.mod, node: el }, n, tuple.chain, raw => fmtNumber(n, undefined, raw));
      if (part.strategy !== 'literal') result = part;
    }
    return result;
  }
  switch (c.type) {
    case 'slider': {
      if (node.type === 'ArrayExpression') {
        const el = node.elements[0];
        if (!el || el.type === 'SpreadElement') return skip('the slider tuple has no literal default');
        return writeScalar(ctx, plan, { mod, node: el }, v as number, comp.chain, num(sliderDecimals(c)));
      }
      return writeScalar(ctx, plan, pos, v as number, chain, num(sliderDecimals(c)));
    }
    case 'toggle': return writeScalar(ctx, plan, pos, v as boolean, chain, () => String(v));
    case 'text': case 'color': case 'select': case 'image': {
      if (node.type === 'ObjectExpression') return writeDefault(ctx, plan, { mod, node }, v as string, comp.chain);
      if (node.type === 'ArrayExpression') return skip(CHANGED);
      // A bare string is a text or colour control by its content: keep the kind the page shows.
      if ((c.type === 'text' || c.type === 'color') && (c.type === 'color') !== isColorValue(v as string)) {
        guardNames(pos.mod, unwrap(pos.node)!);
        plan.replace(pos.mod, unwrap(pos.node)!, synthDecl(c, v, q, false));
        return { strategy: 'shape', note: `a bare string would change the control kind, so it became { type: '${c.type}' }` };
      }
      return writeScalar(ctx, plan, pos, v as string, chain, str(v as string));
    }
    case 'pad': {
      if (node.type !== 'ObjectExpression') return skip(CHANGED);
      return writePad(ctx, plan, { mod, node }, edit, comp.chain);
    }
    case 'transition': {
      if (node.type === 'ObjectExpression') return writeTransition(ctx, plan, { mod, node }, v as Record<string, unknown>, comp.chain, false);
      guardNames(pos.mod, unwrap(pos.node)!);
      plan.replace(pos.mod, unwrap(pos.node)!, fmtTransition(v as Record<string, unknown>, q));
      return { strategy: 'expression', note: `replaced ${short(src(pos))}` };
    }
  }
  return skip(`cannot write a ${c.type} control`);
}

function writeDefault(ctx: Ctx, plan: Plan, obj: Ref, v: string | number, chain: Ref[]): Outcome {
  const hit = findKey(ctx.loader, obj.mod, obj.node, 'default');
  const q = objectQuote(obj.node, ctx.quote);
  const str = (raw?: string, quote?: string) => typeof v === 'number' ? fmtNumber(v, undefined, raw) : fmtString(v, quote ?? q);
  if (hit.where === 'prop' && hit.prop.type === 'ObjectProperty') return writeScalar(ctx, plan, { mod: obj.mod, node: hit.prop.value }, v, chain, str);
  if (hit.where === 'spread' && hit.certain) {
    const own = [...chain, ...derefNode(ctx.loader, obj.mod, hit.spread.argument).refs];
    if (ctx.usersOf(hit.ref, own).length === 0 && outsideUses(ctx, hit.ref, own, true).length === 0) return writeScalar(ctx, plan, hit.ref, v, own, str);
  }
  plan.insert(obj.mod, obj.node, 'default', fmtLiteral(v, q), lastPropOf(obj.mod, obj.node, ['type', 'options']));
  return { strategy: 'insert', note: 'inserted default' };
}

function writePad(ctx: Ctx, plan: Plan, obj: Ref, edit: ApplyEdit, chain: Ref[]): Outcome {
  const v = edit.value as { x: number; y: number };
  const exp = isObj(edit.expected) ? edit.expected : {};
  const cfg = (edit.control.pad ?? {}) as Record<string, unknown>;
  const outcomes: Outcome[] = [];
  const q = objectQuote(obj.node, ctx.quote);
  for (const axis of ['x', 'y'] as const) {
    if (near(v[axis], exp[axis])) continue;
    const hit = findKey(ctx.loader, obj.mod, obj.node, axis);
    const stat = padAxis(evalStatic(ctx.loader, obj.mod, hit.where === 'prop' ? hit.prop.value : null));
    const decimals = stat === UNKNOWN ? 2 : decimalsForStep(stat.step, stat.min, stat.max);
    if (hit.where === 'prop' && hit.prop.type === 'ObjectProperty') {
      const comp = composite(ctx, { mod: obj.mod, node: hit.prop.value }, chain);
      const el = comp.node.type === 'ArrayExpression' ? comp.node.elements[0] : null;
      if (!isShared(comp) && el && el.type !== 'SpreadElement') {
        outcomes.push(writeScalar(ctx, plan, { mod: comp.mod, node: el }, v[axis], comp.chain, (raw) => fmtNumber(v[axis], decimals, raw)));
        continue;
      }
      if (isShared(comp)) keptName(`${defName({ mod: comp.mod, node: comp.node })}, which is ${sharedWhy(comp)}`);
      guardNames(obj.mod, unwrap(hit.prop.value)!);
      plan.replace(obj.mod, unwrap(hit.prop.value)!, padAxisText(stat === UNKNOWN ? cfg[axis] : [stat.d, stat.min, stat.max, stat.step], v[axis], q));
      outcomes.push({ strategy: isShared(comp) ? 'use-site' : 'expression', note: `replaced the ${axis} axis` });
      continue;
    }
    const anchor = axis === 'y' && findKey(ctx.loader, obj.mod, obj.node, 'x').where === 'prop' ? lastPropOf(obj.mod, obj.node, ['x']) : lastPropOf(obj.mod, obj.node, ['type']);
    plan.insert(obj.mod, obj.node, axis, padAxisText(cfg[axis], v[axis], q), anchor);
    outcomes.push({ strategy: 'insert', note: `inserted the ${axis} axis` });
  }
  if (!outcomes.length) return skip('the pad value did not change');
  const main = outcomes.find((o) => o.strategy !== 'literal') ?? outcomes[0];
  return { strategy: main.strategy, note: outcomes.map((o) => o.note).filter(Boolean).join('; ') || undefined };
}

// ---------- transitions ----------

/**
 * Make transition object `obj` hold `desired`. Same mode: per key, in place (missing keys inserted). Different
 * mode: the one object is regenerated, keeping its `type` text and single- or multi-line layout.
 * `extrasAllowed` (timelines): keys the store ignores (a spring's visualDuration when the bar owns the duration) stay.
 */
export function writeTransition(ctx: Ctx, plan: Plan, obj: Ref, desired: Record<string, unknown>, chain: Ref[], extrasAllowed: boolean): Outcome {
  const cur = evalStatic(ctx.loader, obj.mod, obj.node) as Record<string, unknown> | typeof UNKNOWN;
  const props = obj.node.properties as N[];
  const plain = props.every((p) => p.type === 'ObjectProperty' && keyName(p, obj.mod) !== null);
  const sameMode = cur !== UNKNOWN && isObj(cur) && cur.type !== UNKNOWN && modeOf(cur) === modeOf(desired);
  const extras = cur !== UNKNOWN && isObj(cur) ? Object.keys(cur).filter((k) => k !== 'type' && !(k in desired)) : [];
  const q = objectQuote(obj.node, ctx.quote);
  if (plain && sameMode && (extrasAllowed || extras.length === 0)) {
    let wrote = false, inserted = false;
    const kept: string[] = [];
    const scalar = (pos: Ref, x: number, ch: Ref[]) => { const o = writeScalar(ctx, plan, pos, x, ch, (raw) => fmtNumber(x, TRANSITION_DECIMALS, raw)); if (o.strategy === 'offset' && o.note) kept.push(o.note); };
    for (const [k, want] of Object.entries(desired)) {
      if (k === 'type' || want === undefined) continue;
      const have = (cur as Record<string, unknown>)[k];
      if (near(have, want)) continue;
      const hit = findKey(ctx.loader, obj.mod, obj.node, k);
      wrote = true;
      if (hit.where !== 'prop') { plan.insert(obj.mod, obj.node, k, fmtLiteral(want, q, TRANSITION_DECIMALS)); inserted = true; continue; }
      const pos = { mod: obj.mod, node: hit.prop.value };
      if (Array.isArray(want)) {
        const comp = composite(ctx, pos, chain);
        if (!isShared(comp) && comp.node.type === 'ArrayExpression' && comp.node.elements.length === want.length && Array.isArray(have)) {
          want.forEach((x, i) => { if (!near(x, have[i])) scalar({ mod: comp.mod, node: comp.node.elements[i] }, x as number, comp.chain); });
        } else {
          if (comp.viaConstant && isShared(comp)) keptName(`${defName({ mod: comp.mod, node: comp.node })}, which is ${sharedWhy(comp)}`);
          guardNames(obj.mod, unwrap(pos.node)!);
          plan.replace(obj.mod, unwrap(pos.node)!, fmtLiteral(want, q, TRANSITION_DECIMALS));
        }
      } else scalar(pos, want as number, chain);
    }
    if (kept.length) return { strategy: 'offset', note: kept.join('; ') };
    return { strategy: inserted ? 'insert' : 'literal', note: wrote ? undefined : 'already up to date' };
  }
  guardNames(obj.mod, obj.node, sameMode ? undefined : 'a change of shape would replace it');
  plan.replace(obj.mod, obj.node, regenerate(obj, desired, q));
  if (sameMode) return { strategy: 'shape', note: 'rewrote the transition object (its keys changed)' };
  return { strategy: 'shape', note: `switched to ${modeOf(desired) === 'simple' ? 'a time spring' : modeOf(desired) === 'physics' ? 'a physics spring' : 'an easing'}` };
}

function regenerate(obj: Ref, desired: Record<string, unknown>, q: string): string {
  const text = obj.mod.text;
  const tp = typeProp(obj.node);
  let typeText: string | undefined;
  if (tp) {
    const inner = unwrap(tp.value)!;
    const t = text.slice(tp.start, tp.end);
    typeText = isStrLit(inner) ? t.slice(0, inner.start - tp.start) + fmtString(desired.type as string, quoteOf(inner) ?? q) + t.slice(inner.end - tp.start) : undefined;
  }
  const parts = transitionParts(desired, q, typeText);
  const first = (obj.node.properties as N[])[0];
  if (!text.slice(obj.node.start, obj.node.end).includes('\n') || !first) return '{ ' + parts.join(', ') + ' }';
  const indent = text.slice(lineStart(text, first.start), first.start);
  const close = text.slice(lineStart(text, obj.node.end - 1), obj.node.end - 1);
  return '{' + obj.mod.eol + parts.map((p) => indent + p + ',').join(obj.mod.eol) + obj.mod.eol + (/^\s*$/.test(close) ? close : '') + '}';
}

// ---------- config paths ----------

/** Write a panel value at dotted path `segs` inside config object `root` (also used for timeline from/to objects). */
export function writeConfigPath(ctx: Ctx, plan: Plan, root: Ref, segs: string[], edit: ApplyEdit, chain: Ref[], label: string): Outcome {
  let obj = root, ch = chain, uncertain = false;
  for (let i = 0; i < segs.length - 1; i++) {
    const hit = findKey(ctx.loader, obj.mod, obj.node, segs[i]);
    const where = [label, ...segs.slice(0, i + 1)].filter(Boolean).join('.');
    if (hit.where === 'none') return skip(hit.unknownSpreads.length ? `folder "${where}" comes from a spread, so there is no object to write into` : `"${where}" is not in the source`);
    if (hit.where === 'prop' && hit.prop.type !== 'ObjectProperty') return skip(`"${where}" is a method`);
    const pos = hit.where === 'prop' ? { mod: obj.mod, node: hit.prop.value } : hit.ref;
    const spreadRefs = hit.where === 'spread' ? derefNode(ctx.loader, obj.mod, hit.spread.argument).refs : [];
    uncertain ||= !hit.certain;
    const next = container(ctx, pos, [...ch, ...spreadRefs], `folder "${where}"`);
    obj = next.ref; ch = next.chain;
  }
  const leaf = segs[segs.length - 1];
  const hit = findKey(ctx.loader, obj.mod, obj.node, leaf);
  const q = objectQuote(obj.node, ctx.quote);
  const appendOverride = (): Outcome => {
    const props = obj.node.properties as N[];
    const anchor = props.filter((p) => p.type === 'SpreadElement').pop() ?? null;
    // The override wins over everything before it, so an explicit key written earlier is dead: move it, rather
    // than declare the key twice (TS1117).
    const earlier = props.filter((p) => p.type !== 'SpreadElement' && keyName(p, obj.mod) === leaf);
    for (const p of earlier) plan.remove(obj.mod, obj.node, p);
    plan.insert(obj.mod, obj.node, leaf, synthDecl(edit.control, edit.value, q, usesAsConst(obj.mod, obj.node)), anchor);
    return { strategy: 'override', note: earlier.length ? `moved "${leaf}" after the spread as an override` : 'added an override after the spread' };
  };
  if (hit.where === 'none') {
    if (!hit.unknownSpreads.length) return skip(`"${[label, ...segs].filter(Boolean).join('.')}" is not in the source`);
    const o = appendOverride();
    const last = (obj.node.properties as N[]).filter((p) => p.type === 'SpreadElement').pop();
    return { ...o, note: `generated by a spread; added an override after ${last ? short(src({ mod: obj.mod, node: last })) : 'the last spread'}` };
  }
  if (hit.where === 'prop' && hit.prop.type !== 'ObjectProperty') return skip(`"${leaf}" is a method`);
  if (hit.where === 'spread') {
    const spreadRefs = derefNode(ctx.loader, obj.mod, hit.spread.argument).refs;
    const ownChain = [...ch, ...spreadRefs];
    const users = ctx.usersOf(hit.ref, ownChain);
    const outside = users.length || !hit.certain ? [] : outsideUses(ctx, hit.ref, ownChain, true);
    if (users.length || !hit.certain || outside.length) {
      const o = appendOverride();
      const why = users.length ? `shared with ${users.length} other DialKit value${users.length > 1 ? 's' : ''}` : !hit.certain ? 'a later spread may override it' : outside[0];
      return { ...o, note: `comes from ${short(src({ mod: obj.mod, node: hit.spread.argument }))} (${why}); ${o.note}` };
    }
    return writeControl(ctx, plan, hit.ref, edit, ownChain, uncertain, null);
  }
  return writeControl(ctx, plan, { mod: obj.mod, node: hit.prop.value }, edit, ch, uncertain || !hit.certain, appendOverride);
}
