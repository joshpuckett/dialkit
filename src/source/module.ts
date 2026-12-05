/** Parsing, scopes, import following, static evaluation, and DialKit call-site discovery. */
import { parse } from '@babel/parser';
import { parserText, type ScriptBlock } from './sfc';
import type { SourceHost } from './types';

/** A Babel node, loosely typed: the core reads a handful of fields per node type. */
export interface N { type: string; start: number; end: number; [key: string]: any }

export type BindingKind = 'const' | 'let' | 'var' | 'param' | 'function' | 'class' | 'import' | 'catch';
export interface Binding { kind: BindingKind; id: N; init?: N; source?: string; imported?: string }

export interface Mod {
  file: string;
  text: string;
  ast: N;
  blocks: ScriptBlock[] | null;
  parents: WeakMap<N, N>;
  scopes: Map<N, Map<string, Binding>>;
  eol: string;
  /** Local names imported from a dialkit entry, mapped to the imported name and entry. */
  dialkitImports: Map<string, { imported: string; source: string }>;
}

export const UNKNOWN: unique symbol = Symbol('unknown');
export type Static = unknown | typeof UNKNOWN;

const META = new Set(['loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments', 'innerComments', 'comments', 'tokens', 'range',
  'typeAnnotation', 'typeParameters', 'returnType', 'typeArguments', 'superTypeParameters', 'superTypeArguments', 'implements', 'decorators']);
const KEEP_TS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'TSInstantiationExpression']);
const WRAPPERS = new Set([...KEEP_TS, 'ParenthesizedExpression']);

export function children(node: N): N[] {
  const out: N[] = [];
  for (const key of Object.keys(node)) {
    if (META.has(key)) continue;
    const v = node[key];
    if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') out.push(c); }
    else if (v && typeof v === 'object' && typeof v.type === 'string') out.push(v);
  }
  return out.filter((c) => !c.type.startsWith('TS') || KEEP_TS.has(c.type));
}

export function unwrap(n: N | null | undefined): N | null {
  while (n && WRAPPERS.has(n.type)) n = n.expression;
  return n ?? null;
}

export function keyName(prop: N, mod?: Mod): string | null {
  if (prop.type !== 'ObjectProperty' && prop.type !== 'ObjectMethod') return null;
  if (prop.computed) {
    const v = mod ? evalStatic(null, mod, prop.key) : UNKNOWN;
    return typeof v === 'string' || typeof v === 'number' ? String(v) : null;
  }
  const k = prop.key;
  if (k.type === 'Identifier') return k.name;
  if (k.type === 'StringLiteral') return k.value;
  if (k.type === 'NumericLiteral') return String(k.value);
  return null;
}

// ---------- parsing ----------

function plugins(file: string, blocks: ScriptBlock[] | null): any[] {
  const langs = blocks ? blocks.map((b) => b.lang) : [];
  const ts = /\.(m|c)?tsx?$/i.test(file) || langs.some((l) => l === 'ts' || l === 'tsx');
  const jsx = /\.(t|j)sx$/i.test(file) || /\.(m|c)?js$/i.test(file) || langs.some((l) => l === 'tsx' || l === 'jsx');
  const list: any[] = [];
  if (ts) list.push('typescript');
  if (jsx) list.push('jsx');
  list.push('decorators');
  return list;
}

export function parseModule(file: string, text: string): Mod {
  const { code, blocks } = parserText(text, file);
  // Markup files parse all their script blocks as one program, so a constant declared in one block resolves in
  // another. Two blocks may import the same name from the same place (Vue's <script> and <script setup> both
  // importing `ref`); that is the one error tolerated, and only between different blocks.
  const ast = parse(code, { sourceType: 'module', plugins: plugins(file, blocks), errorRecovery: true }) as unknown as N;
  const errors: Array<Error & { reasonCode?: string; pos?: number }> = (ast as { errors?: never[] }).errors ?? [];
  for (const error of errors) {
    if (!(blocks && blocks.length > 1 && error.reasonCode === 'VarRedeclaration' && sameImportInEarlierBlock(ast, blocks, error.pos ?? -1))) throw error;
  }
  const mod: Mod = {
    file, text, ast, blocks, parents: new WeakMap(), scopes: new Map(),
    eol: /\r\n/.test(text) ? '\r\n' : '\n', dialkitImports: new Map(),
  };
  buildScopes(mod);
  return mod;
}

/** True when the redeclared identifier at `pos` is an import that an earlier block makes identically. */
function sameImportInEarlierBlock(ast: N, blocks: ScriptBlock[], pos: number): boolean {
  const imports: Array<{ local: N; source: string; imported: string }> = [];
  for (const st of ast.program.body as N[]) {
    if (st.type !== 'ImportDeclaration') continue;
    for (const sp of st.specifiers as N[]) {
      const imported = sp.type === 'ImportDefaultSpecifier' ? 'default' : sp.type === 'ImportNamespaceSpecifier' ? '*' : sp.imported.type === 'Identifier' ? sp.imported.name : sp.imported.value;
      imports.push({ local: sp.local, source: st.source.value, imported: `${st.importKind ?? 'value'}:${sp.importKind ?? 'value'}:${imported}` });
    }
  }
  const blockOf = (offset: number) => blocks.findIndex((b) => b.start <= offset && offset <= b.end);
  const dup = imports.find((x) => x.local.start === pos);
  if (!dup) return false;
  return imports.some((x) => x !== dup && x.local.name === dup.local.name && x.source === dup.source && x.imported === dup.imported && blockOf(x.local.start) !== blockOf(pos) && x.local.start < pos);
}

function patternIds(p: N | null, out: N[] = []): N[] {
  if (!p) return out;
  switch (p.type) {
    case 'Identifier': out.push(p); break;
    case 'ObjectPattern': for (const q of p.properties) patternIds(q.type === 'RestElement' ? q.argument : q.value, out); break;
    case 'ArrayPattern': for (const q of p.elements) patternIds(q, out); break;
    case 'AssignmentPattern': patternIds(p.left, out); break;
    case 'RestElement': patternIds(p.argument, out); break;
    case 'TSParameterProperty': patternIds(p.parameter, out); break;
  }
  return out;
}

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ObjectMethod', 'ClassMethod', 'ClassPrivateMethod']);
const BLOCKS = new Set(['BlockStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'StaticBlock', 'SwitchStatement']);

function buildScopes(mod: Mod): void {
  const declare = (scope: Map<string, Binding>, id: N, b: Omit<Binding, 'id'>) => { if (!scope.has(id.name)) scope.set(id.name, { ...b, id }); };
  const visit = (node: N, parent: N | null, scope: Map<string, Binding>, fnScope: Map<string, Binding>) => {
    if (parent) mod.parents.set(node, parent);
    let s = scope, f = fnScope;
    if (node.type === 'Program' || FUNCTIONS.has(node.type) || BLOCKS.has(node.type) || node.type === 'CatchClause') {
      s = new Map();
      mod.scopes.set(node, s);
      if (node.type === 'Program' || FUNCTIONS.has(node.type)) f = s;
    }
    switch (node.type) {
      case 'VariableDeclaration':
        for (const d of node.declarations) {
          const ids = patternIds(d.id);
          const target = node.kind === 'var' ? fnScope : scope;
          for (const id of ids) declare(target, id, { kind: node.kind === 'using' ? 'const' : node.kind, init: d.id.type === 'Identifier' ? d.init ?? undefined : undefined });
        }
        break;
      case 'FunctionDeclaration': case 'ClassDeclaration':
        if (node.id) declare(scope, node.id, { kind: node.type === 'ClassDeclaration' ? 'class' : 'function', init: node });
        break;
      case 'ImportDeclaration': {
        const source = node.source.value as string;
        for (const sp of node.specifiers) {
          const imported = sp.type === 'ImportDefaultSpecifier' ? 'default' : sp.type === 'ImportNamespaceSpecifier' ? '*'
            : sp.imported.type === 'Identifier' ? sp.imported.name : sp.imported.value;
          declare(scope, sp.local, { kind: 'import', source, imported });
          if (/^dialkit(\/|$)/.test(source)) mod.dialkitImports.set(sp.local.name, { imported, source });
        }
        break;
      }
    }
    if (FUNCTIONS.has(node.type)) {
      if (node.type === 'FunctionExpression' && node.id) declare(s, node.id, { kind: 'function', init: node });
      for (const p of node.params) for (const id of patternIds(p)) declare(s, id, { kind: 'param' });
    }
    if (node.type === 'CatchClause') for (const id of patternIds(node.param)) declare(s, id, { kind: 'catch' });
    for (const c of children(node)) visit(c, node, s, f);
  };
  const root = new Map<string, Binding>();
  visit(mod.ast.program, null, root, root);
}

export function parentOf(mod: Mod, node: N): N | undefined {
  return mod.parents.get(node);
}

export function lookupBinding(mod: Mod, id: N): Binding | null {
  for (let n: N | undefined = id; n; n = mod.parents.get(n)) {
    const b = mod.scopes.get(n)?.get(id.name);
    if (b) return b;
  }
  return null;
}

// ---------- module loading ----------

/** Evaluation steps one request may spend; past it, values are UNKNOWN and spreads are opaque (nothing is written from them). */
export const EVAL_BUDGET = 200_000;

export class Loader {
  private cache = new Map<string, Promise<Mod | null>>();
  readonly failures = new Map<string, string>();
  readonly host: SourceHost;
  readonly overlay = new Map<string, string>();
  /** Static evaluation results for this request, and the work left before evaluation gives up (UNKNOWN). */
  readonly evalMemo = new WeakMap<N, Static>();
  budget = EVAL_BUDGET;
  constructor(host: SourceHost) { this.host = host; }

  load(file: string): Promise<Mod | null> {
    let p = this.cache.get(file);
    if (!p) {
      p = (async () => {
        const text = this.overlay.get(file) ?? await this.host.read(file);
        if (text == null) { this.failures.set(file, 'could not be read'); return null; }
        try { return parseModule(file, text); } catch (e) {
          this.failures.set(file, `could not be parsed (${(e as Error).message.split('\n')[0]})`);
          return null;
        }
      })();
      this.cache.set(file, p);
    }
    return p;
  }

  /** Synchronous access to modules already loaded (static evaluation never awaits). */
  readonly loaded = new Map<string, Mod>();

  async preload(file: string): Promise<Mod | null> {
    const mod = await this.load(file);
    if (mod && !this.loaded.has(file)) {
      this.loaded.set(file, mod);
      this.importTargets.set(file, new Map());
      // Follow imports and re-exports eagerly so resolution below can stay synchronous. The host decides what a
      // specifier means: relative ones always, a bare one only when it is a project alias (`@/config`), never a package.
      for (const st of mod.ast.program.body as N[]) {
        const source = (st.type === 'ImportDeclaration' || st.type === 'ExportAllDeclaration' || (st.type === 'ExportNamedDeclaration' && st.source))
          ? st.source.value as string : null;
        if (!source || (st.importKind === 'type') || (st.exportKind === 'type')) continue;
        const target = await this.host.resolve(source, file);
        if (target && /\.((m|c)?[jt]sx?|svelte|vue)$/i.test(target)) {
          this.importTargets.get(file)!.set(source, target);
          await this.preload(target);
        }
      }
    }
    return mod;
  }

  readonly importTargets = new Map<string, Map<string, string>>();
  target(importer: string, source: string): Mod | null {
    const f = this.importTargets.get(importer)?.get(source);
    return f ? this.loaded.get(f) ?? null : null;
  }
}

// ---------- reference resolution ----------

export interface Ref { mod: Mod; node: N }
export type Deref = { ok: true; mod: Mod; node: N; refs: Ref[]; ns?: boolean } | { ok: false; mod: Mod; node: N; refs: Ref[]; why: string };

function exportOf(loader: Loader, mod: Mod, name: string, depth: number): Deref | null {
  for (const st of mod.ast.program.body as N[]) {
    if (st.type === 'ExportNamedDeclaration') {
      if (st.declaration) {
        const d = st.declaration;
        if (d.type === 'VariableDeclaration') {
          for (const v of d.declarations) if (v.id.type === 'Identifier' && v.id.name === name) {
            return d.kind === 'const' && v.init ? derefNode(loader, mod, v.init, [], depth + 1) : { ok: false, mod, node: v, refs: [], why: `"${name}" in ${mod.file} is not a const` };
          }
        } else if (d.id?.name === name) return { ok: false, mod, node: d, refs: [], why: `"${name}" in ${mod.file} is a ${d.type}` };
      }
      for (const sp of st.specifiers ?? []) {
        const exported = sp.exported.type === 'Identifier' ? sp.exported.name : sp.exported.value;
        if (exported !== name) continue;
        const local = sp.local?.type === 'Identifier' ? sp.local.name : sp.local?.value ?? 'default';
        if (st.source) {
          const t = loader.target(mod.file, st.source.value);
          if (!t) return { ok: false, mod, node: sp, refs: [], why: `"${name}" is re-exported from ${st.source.value}` };
          return sp.type === 'ExportNamespaceSpecifier' ? { ok: true, mod: t, node: t.ast.program, refs: [], ns: true } : exportOf(loader, t, local, depth + 1);
        }
        return derefNode(loader, mod, sp.local, [], depth + 1);
      }
    }
    if (st.type === 'ExportDefaultDeclaration' && name === 'default') {
      return derefNode(loader, mod, st.declaration, [], depth + 1);
    }
  }
  for (const st of mod.ast.program.body as N[]) {
    if (st.type === 'ExportAllDeclaration' && name !== 'default') {
      const t = loader.target(mod.file, st.source.value);
      const r = t && exportOf(loader, t, name, depth + 1);
      if (r) return r;
    }
  }
  return null;
}

/** Follow identifiers and member chains to the expression they stand for. */
export function derefNode(loader: Loader | null, mod: Mod, node: N, refs: Ref[] = [], depth = 0): Deref {
  const n = unwrap(node)!;
  const fail = (why: string): Deref => ({ ok: false, mod, node: n, refs, why });
  if (depth > 40) return fail('reference chain too deep');
  if (n.type === 'Identifier') {
    const b = lookupBinding(mod, n);
    if (!b) return n.name === 'undefined' ? { ok: true, mod, node: n, refs } : fail(`"${n.name}" is a global`);
    refs.push({ mod, node: n });
    if (b.kind === 'const' && b.init) return derefNode(loader, mod, b.init, refs, depth + 1);
    if (b.kind === 'import') {
      const t = loader?.target(mod.file, b.source!);
      if (!t) return fail(/^[./]/.test(b.source!) ? `"${n.name}" is imported from ${b.source}, which could not be resolved` : `"${n.name}" comes from "${b.source}", a package or an alias outside the project`);
      if (b.imported === '*') return { ok: true, mod: t, node: t.ast.program, refs, ns: true };
      const r = exportOf(loader!, t, b.imported!, depth + 1);
      if (!r) return fail(`"${b.imported}" is not exported by ${t.file}`);
      return { ...r, refs: [...refs, ...r.refs] } as Deref;
    }
    if (b.kind === 'param') return fail(`"${n.name}" is a function parameter`);
    if (b.kind === 'const') return fail(`"${n.name}" is destructured`);
    return fail(`"${n.name}" is declared with ${b.kind}`);
  }
  if (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') {
    const key = n.computed ? evalStatic(loader, mod, n.property) : n.property.type === 'Identifier' ? n.property.name : UNKNOWN;
    if (typeof key !== 'string' && typeof key !== 'number') return fail('computed member');
    refs.push({ mod, node: n });
    const base = derefNode(loader, mod, n.object, refs, depth + 1);
    if (!base.ok) return base;
    if (base.ns) {
      const r = exportOf(loader!, base.mod, String(key), depth + 1);
      return r ? ({ ...r, refs: [...refs, ...r.refs] } as Deref) : fail(`"${key}" is not exported by ${base.mod.file}`);
    }
    const obj = base.node;
    if (obj.type === 'ObjectExpression') {
      const hit = findKey(loader, base.mod, obj, String(key));
      if (hit.where === 'prop' && hit.certain) return hit.prop.type === 'ObjectProperty' ? derefNode(loader, base.mod, hit.prop.value, refs, depth + 1) : fail('method');
      if (hit.where === 'spread' && hit.certain) return derefNode(loader, hit.ref.mod, hit.ref.node, refs, depth + 1);
      return fail(`"${key}" not found statically`);
    }
    if (obj.type === 'ArrayExpression' && typeof key === 'number' || (obj.type === 'ArrayExpression' && /^\d+$/.test(String(key)))) {
      const el = obj.elements[Number(key)];
      if (!el || obj.elements.slice(0, Number(key) + 1).some((e: N | null) => !e || e.type === 'SpreadElement')) return fail('array element not static');
      return derefNode(loader, base.mod, el, refs, depth + 1);
    }
    return { ok: false, mod: base.mod, node: obj, refs, why: 'member of a non-literal' };
  }
  return { ok: true, mod, node: n, refs };
}

export type KeyHit =
  /** An explicit property supplies the key; `certain` is false when an unknown spread after it might override it. */
  | { where: 'prop'; prop: N; certain: boolean; unknownSpreads: N[] }
  /** A statically known spread supplies the key: `ref` is the value node inside the spread object. */
  | { where: 'spread'; ref: Ref; spread: N; certain: boolean; unknownSpreads: N[] }
  /** Not written in this object; it may still come from one of `unknownSpreads`. */
  | { where: 'none'; unknownSpreads: N[]; lastSpread?: N };

const isUnknownComputed = (p: N, mod: Mod) => p.type === 'ObjectProperty' && p.computed && keyName(p, mod) === null;

/** Where key `name` of object literal `obj` gets its value, accounting for spreads and computed keys. */
export function findKey(loader: Loader | null, mod: Mod, obj: N, name: string, depth = 0): KeyHit {
  const props: N[] = obj.properties;
  const unknownSpreads: N[] = [];
  for (let i = props.length - 1; i >= 0; i--) {
    const p = props[i];
    if (p.type !== 'SpreadElement') {
      if (keyName(p, mod) === name) return { where: 'prop', prop: p, certain: unknownSpreads.length === 0, unknownSpreads };
      if (isUnknownComputed(p, mod)) unknownSpreads.push(p);
      continue;
    }
    const d = depth < 20 && spend(loader) ? derefNode(loader, mod, p.argument) : null;
    if (d?.ok && d.node.type === 'ObjectExpression') {
      const inner = findKey(loader, d.mod, d.node, name, depth + 1);
      if (inner.where === 'prop' && inner.prop.type === 'ObjectProperty') {
        return { where: 'spread', ref: { mod: d.mod, node: inner.prop.value }, spread: p, certain: unknownSpreads.length === 0 && inner.certain, unknownSpreads };
      }
      if (inner.where === 'spread') return { ...inner, spread: p, certain: unknownSpreads.length === 0 && inner.certain, unknownSpreads };
      if (inner.where === 'none' && inner.unknownSpreads.length === 0) continue;
    }
    unknownSpreads.push(p);
  }
  const lastSpread = [...props].reverse().find((p) => p.type === 'SpreadElement');
  return { where: 'none', unknownSpreads, lastSpread };
}

// ---------- static evaluation ----------

const BIN: Record<string, (a: any, b: any) => unknown> = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b, '**': (a, b) => a ** b,
};

/** One unit of evaluation work against the request's budget; false once it is spent. */
function spend(loader: Loader | null): boolean {
  if (!loader) return true;
  if (loader.budget <= 0) return false;
  loader.budget--;
  return true;
}

/**
 * Evaluate an expression from literals and consts; UNKNOWN where that is not possible. Objects/arrays may hold
 * UNKNOWN parts. Results are memoized per node for the request (shared spreads would otherwise cost 2^depth), and
 * the whole request has a work budget past which everything is UNKNOWN. Callers must not mutate the result.
 */
export function evalStatic(loader: Loader | null, mod: Mod, node: N | null, depth = 0): Static {
  const n = unwrap(node);
  if (!n) return UNKNOWN;
  const memo = loader?.evalMemo;
  if (memo?.has(n)) return memo.get(n);
  if (depth > 60) { truncated = true; return UNKNOWN; }
  if (!spend(loader)) return UNKNOWN;
  const outer = truncated;
  truncated = false;
  const v = evalNode(loader, mod, n, depth);
  // A result cut short by the depth limit depends on where the walk started: don't reuse it.
  if (memo && !truncated && loader!.budget > 0) memo.set(n, v);
  truncated ||= outer;
  return v;
}
let truncated = false;

function evalNode(loader: Loader | null, mod: Mod, n: N, depth: number): Static {
  switch (n.type) {
    case 'NumericLiteral': case 'StringLiteral': case 'BooleanLiteral': return n.value;
    case 'NullLiteral': return null;
    case 'TemplateLiteral': {
      let s = n.quasis[0].value.cooked as string;
      for (let i = 0; i < n.expressions.length; i++) {
        const v = evalStatic(loader, mod, n.expressions[i], depth + 1);
        if (v === UNKNOWN || (typeof v === 'object' && v !== null)) return UNKNOWN;
        s += String(v) + n.quasis[i + 1].value.cooked;
      }
      return s;
    }
    case 'UnaryExpression': {
      const v = evalStatic(loader, mod, n.argument, depth + 1);
      if (n.operator === '-' && typeof v === 'number') return -v;
      if (n.operator === '+' && typeof v === 'number') return v;
      if (n.operator === '!' && v !== UNKNOWN && (typeof v !== 'object' || v === null)) return !v;
      return UNKNOWN;
    }
    case 'BinaryExpression': {
      const a = evalStatic(loader, mod, n.left, depth + 1), b = evalStatic(loader, mod, n.right, depth + 1);
      const op = BIN[n.operator];
      if (!op || a === UNKNOWN || b === UNKNOWN) return UNKNOWN;
      if (typeof a === 'number' && typeof b === 'number') return op(a, b);
      if (n.operator === '+' && (typeof a === 'string' || typeof b === 'string') && typeof a !== 'object' && typeof b !== 'object') return op(a, b);
      return UNKNOWN;
    }
    case 'ConditionalExpression': {
      const t = evalStatic(loader, mod, n.test, depth + 1);
      if (t === UNKNOWN || (typeof t === 'object' && t !== null)) return UNKNOWN;
      return evalStatic(loader, mod, t ? n.consequent : n.alternate, depth + 1);
    }
    case 'Identifier': case 'MemberExpression': case 'OptionalMemberExpression': {
      if (n.type === 'Identifier' && n.name === 'undefined' && !lookupBinding(mod, n)) return undefined;
      const d = derefNode(loader, mod, n);
      if (!d.ok || d.node === n || d.ns) return UNKNOWN;
      return evalStatic(loader, d.mod, d.node, depth + 1);
    }
    case 'ArrayExpression':
      if (n.elements.some((e: N | null) => !e || e.type === 'SpreadElement')) return UNKNOWN;
      return n.elements.map((e: N) => evalStatic(loader, mod, e, depth + 1));
    case 'ObjectExpression': {
      const out: Record<string, unknown> = {};
      for (const p of n.properties as N[]) {
        if (p.type === 'SpreadElement') {
          const v = evalStatic(loader, mod, p.argument, depth + 1);
          if (v === UNKNOWN || typeof v !== 'object' || v === null) return UNKNOWN;
          Object.assign(out, v);
          continue;
        }
        const k = keyName(p, mod);
        if (k === null || p.type !== 'ObjectProperty') return UNKNOWN;
        out[k] = evalStatic(loader, mod, p.value, depth + 1);
      }
      return out;
    }
    default: return UNKNOWN;
  }
}

export function hasUnknown(v: Static): boolean {
  if (v === UNKNOWN) return true;
  if (Array.isArray(v)) return v.some(hasUnknown);
  if (v && typeof v === 'object') return Object.values(v).some(hasUnknown);
  return false;
}

// ---------- call sites ----------

const PANEL = new Set(['useDialKit', 'useDialKitController', 'createDialKit', 'createDialKitController', 'DialKitController']);
const TIMELINE = new Set(['useDialTimeline', 'createDialTimeline', 'createDialTimelineController', 'DialTimelineController']);
export const DECLARING = new RegExp(`\\b(${[...PANEL, ...TIMELINE].join('|')})\\b`);

export interface CallSite {
  mod: Mod;
  node: N;
  callee: string;
  kind: 'panel' | 'timeline';
  name: Static;
  id: Static;
  nameNode: N | undefined;
  configNode: N | undefined;
}

export function findCallSites(loader: Loader | null, mod: Mod): CallSite[] {
  const sites: CallSite[] = [];
  const visit = (n: N) => {
    if (n.type === 'CallExpression' || n.type === 'NewExpression') {
      const c = unwrap(n.callee)!;
      const local = c.type === 'Identifier' ? c.name : (c.type === 'MemberExpression' && !c.computed && c.property.type === 'Identifier') ? c.property.name : null;
      const imp = local && c.type === 'Identifier' ? mod.dialkitImports.get(local) : undefined;
      const callee = imp ? imp.imported : local;
      if (callee && (PANEL.has(callee) || TIMELINE.has(callee))) {
        const isClass = callee === 'DialKitController' || callee === 'DialTimelineController';
        if (isClass === (n.type === 'NewExpression')) {
          const args: N[] = n.arguments;
          const a0 = unwrap(args[0]);
          const stringy = (x: N | null | undefined) => typeof evalStatic(loader, mod, x ?? null) === 'string';
          const lit = isClass || imp?.source === 'dialkit/lit' || a0?.type === 'ThisExpression' || (args.length >= 3 && !stringy(args[0]) && stringy(args[1]) && unwrap(args[2])?.type === 'ObjectExpression');
          const at = lit ? 1 : 0;
          const opts = args[at + 2] ? evalStatic(loader, mod, args[at + 2]) : undefined;
          sites.push({
            mod, node: n, callee, kind: PANEL.has(callee) ? 'panel' : 'timeline',
            name: args[at] ? evalStatic(loader, mod, args[at]) : UNKNOWN,
            id: opts && typeof opts === 'object' ? (opts as Record<string, unknown>).id : undefined,
            nameNode: args[at], configNode: args[at + 1],
          });
        }
      }
    }
    for (const c of children(n)) visit(c);
  };
  visit(mod.ast.program);
  return sites;
}

export function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

// ---------- who reads a binding ----------

export interface RefIndex {
  /** Every runtime reference to each binding of the module (declarations excluded). */
  refs: Map<Binding, N[]>;
  /** Bindings other modules or scripts can reach: exported, or top-level in a classic (non-module) HTML script. */
  exported: Set<Binding>;
  /** Top-level bindings whose name appears in the markup around the script blocks (Vue/Svelte templates, HTML handlers). */
  inMarkup: Set<Binding>;
}

const TYPE_ONLY_KEYS = new Set(['typeAnnotation', 'typeParameters', 'returnType', 'typeArguments', 'superTypeParameters', 'superTypeArguments', 'implements']);
const TYPE_ONLY_NODES = new Set(['TSInterfaceDeclaration', 'TSTypeAliasDeclaration', 'TSDeclareFunction', 'TSDeclareMethod', 'TSTypeAnnotation', 'TSTypeReference', 'TSTypeQuery']);
const NOT_A_NODE_KEY = new Set(['loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments', 'innerComments', 'comments', 'tokens', 'range', 'errors']);
const indexes = new WeakMap<Mod, RefIndex>();

/** Is an identifier held in `parent[key]` a read of a variable (rather than a key, label, or declaration)? */
function isReference(parent: N, key: string): boolean {
  switch (parent.type) {
    case 'MemberExpression': case 'OptionalMemberExpression': return key !== 'property' || parent.computed;
    case 'ObjectProperty': case 'ObjectMethod': case 'ClassMethod': case 'ClassPrivateMethod': case 'ClassProperty': case 'ClassAccessorProperty':
    case 'TSPropertySignature': case 'TSMethodSignature': case 'TSEnumMember':
      return key !== 'key' || parent.computed;
    case 'ImportSpecifier': case 'ImportDefaultSpecifier': case 'ImportNamespaceSpecifier': case 'ExportNamespaceSpecifier': case 'ExportDefaultSpecifier':
    case 'LabeledStatement': case 'BreakStatement': case 'ContinueStatement': case 'MetaProperty': case 'PrivateName':
      return false;
    case 'ExportSpecifier': return key === 'local';
  }
  return true;
}

/** References and export status of every binding in `mod` (one walk per module, cached). */
export function refIndex(mod: Mod): RefIndex {
  const cached = indexes.get(mod);
  if (cached) return cached;
  const idx: RefIndex = { refs: new Map(), exported: new Set(), inMarkup: new Set() };
  const stack: N[] = [];
  const lookup = (name: string): Binding | null => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const b = mod.scopes.get(stack[i])?.get(name);
      if (b) return b;
    }
    return null;
  };
  const top = mod.scopes.get(mod.ast.program) ?? new Map<string, Binding>();
  const visit = (node: N, parent: N | null, key: string, reexport: boolean) => {
    if (TYPE_ONLY_NODES.has(node.type)) return;
    if (node.type === 'Identifier' && parent && isReference(parent, key) && !reexport) {
      const b = lookup(node.name);
      if (b && b.id !== node) {
        const list = idx.refs.get(b) ?? [];
        list.push(node);
        idx.refs.set(b, list);
        if (parent.type === 'ExportSpecifier' || parent.type === 'ExportDefaultDeclaration' || parent.type === 'TSExportAssignment') idx.exported.add(b);
      }
    }
    if (node.type === 'ExportNamedDeclaration' && node.declaration) {
      const d = node.declaration;
      const ids = d.type === 'VariableDeclaration' ? (d.declarations as N[]).flatMap((v) => patternIds(v.id)) : d.id ? [d.id] : [];
      for (const id of ids) { const b = top.get(id.name); if (b) idx.exported.add(b); }
    }
    stack.push(node);
    const fromElsewhere = reexport || (node.type === 'ExportNamedDeclaration' && !!node.source);
    for (const k of Object.keys(node)) {
      if (NOT_A_NODE_KEY.has(k) || TYPE_ONLY_KEYS.has(k)) continue;
      const v = node[k];
      if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') visit(c, node, k, fromElsewhere); }
      else if (v && typeof v === 'object' && typeof v.type === 'string') visit(v, node, k, fromElsewhere);
    }
    stack.pop();
  };
  visit(mod.ast.program, null, '', false);
  if (mod.blocks) {
    // Classic HTML scripts share one global scope with every other script and inline handler on the page.
    const html = /\.html?$/i.test(mod.file);
    if (html && mod.blocks.some((b) => !b.module)) for (const b of top.values()) {
      const blk = mod.blocks.find((x) => x.start <= b.id.start && b.id.end <= x.end);
      if (blk && !blk.module) idx.exported.add(b);
    }
    // Templates read top-level script bindings by name; a word match is enough to count as a use.
    let markup = '';
    let last = 0;
    for (const b of mod.blocks) { markup += mod.text.slice(last, b.start) + ' '; last = b.end; }
    markup += mod.text.slice(last);
    const words = new Set(markup.match(/[A-Za-z_$][\w$]*/g) ?? []);
    for (const [name, b] of top) if (words.has(name)) idx.inMarkup.add(b);
  }
  indexes.set(mod, idx);
  return idx;
}

/** Is `b` declared at the top level of `mod`? */
export function isTopLevel(mod: Mod, b: Binding): boolean {
  return mod.scopes.get(mod.ast.program)?.get(b.id.name) === b;
}

/** Wrapper and data-structure nodes a value flows through unchanged into the enclosing declaration. */
const FLOWS = new Set([...WRAPPERS, 'ObjectExpression', 'ArrayExpression', 'ObjectProperty', 'SpreadElement', 'ConditionalExpression', 'LogicalExpression', 'BinaryExpression', 'UnaryExpression', 'TemplateLiteral']);

/** The const bindings whose value contains `node`: its enclosing declarators, up through plain data and expressions (not calls). */
export function enclosingBindings(mod: Mod, node: N): Binding[] {
  const out: Binding[] = [];
  let child = node;
  for (let p = mod.parents.get(node); p; child = p, p = mod.parents.get(p)) {
    if (p.type === 'VariableDeclarator') {
      if (p.init === child && p.id.type === 'Identifier') { const b = lookupBinding(mod, p.id); if (b && b.id === p.id) out.push(b); }
      break;
    }
    if (p.type === 'ObjectProperty' && p.value !== child) break;
    if (!FLOWS.has(p.type)) break;
  }
  return out;
}

/** Keys from `init` down to `target` (stopping at the first step that is not a literal key or index). */
export function keyPathTo(mod: Mod, init: N, target: N): string[] {
  const up: Array<string | null> = [];
  let child = target;
  for (let p = mod.parents.get(target); p && child !== init; child = p, p = mod.parents.get(p)) {
    if (p.type === 'ObjectProperty' && p.value === child) up.push(keyName(p, mod));
    else if (p.type === 'ArrayExpression') {
      const i = (p.elements as Array<N | null>).indexOf(child);
      up.push(p.elements.slice(0, i).some((e: N | null) => !e || e.type === 'SpreadElement') ? null : String(i));
    } else if (p.type === 'ObjectExpression' || WRAPPERS.has(p.type)) continue;
    else up.push(null);
  }
  if (child !== init) return [];
  const down = up.reverse();
  const cut = down.indexOf(null);
  return (cut === -1 ? down : down.slice(0, cut)) as string[];
}

/** The static member keys read off identifier `ref` (`tokens.card.radius` -> ['card', 'radius']). */
export function memberPathOf(mod: Mod, ref: N): string[] {
  const keys: string[] = [];
  let child = ref;
  for (let p = mod.parents.get(ref); p; child = p, p = mod.parents.get(p)) {
    if (WRAPPERS.has(p.type)) continue;
    if ((p.type !== 'MemberExpression' && p.type !== 'OptionalMemberExpression') || p.object !== child) break;
    const k = p.computed ? (p.property.type === 'StringLiteral' || p.property.type === 'NumericLiteral' ? String(p.property.value) : null) : p.property.type === 'Identifier' ? p.property.name : null;
    if (k === null) break;
    keys.push(k);
  }
  return keys;
}
