/** Apply to source: write values tuned in the DialKit panel back into the file that declares the panel. */
import { Plan, Session, Skip, objectQuote, quoteOf } from './emit';
import { DECLARING, Loader, UNKNOWN, evalStatic, findCallSites, keyName, lineOf, unwrap, derefNode, type CallSite, type N, type Static } from './module';
import { collectUses, container, controlDefault, near, usersFrom, validate, writeConfigPath, type Ctx, type Outcome } from './panel';
import { isObj } from './guards';
import { timelineWork } from './timeline';
import type { ApplyRequest, ApplyResult, ApplyResultEntry, SourceHost } from './types';

export type * from './types';
export { CONTROL_TYPES } from './panel';
export { isObj, isNum } from './guards';
const where = (s: CallSite) => `${s.mod.file}:${lineOf(s.mod.text, s.node.start)}`;

/**
 * The config object's top-level keys, readable even when an unknown spread (`...testSliders(1)`) makes the whole
 * object UNKNOWN: keys after the last unknown spread are certain; keys before it may be overridden, so they are dropped.
 */
function rootValue(loader: Loader, mod: CallSite['mod'], node: N): { cfg: Static; opaque: boolean } {
  const d = derefNode(loader, mod, node);
  if (!d.ok || d.node.type !== 'ObjectExpression') return { cfg: evalStatic(loader, mod, node), opaque: false };
  let out: Record<string, unknown> = {};
  let opaque = false;
  for (const p of d.node.properties as N[]) {
    const k = p.type === 'SpreadElement' ? null : keyName(p, d.mod);
    const v = p.type === 'SpreadElement' ? evalStatic(loader, d.mod, p.argument) : p.type === 'ObjectProperty' && k !== null ? evalStatic(loader, d.mod, p.value) : UNKNOWN;
    if (p.type === 'SpreadElement' && isObj(v)) Object.assign(out, v);
    else if (k === null) { out = {}; opaque = true; }
    else out[k] = v;
  }
  return { cfg: out, opaque };
}

/** Statically readable defaults of a call site, by store path (the fingerprint used to tell same-named sites apart). */
export function staticDefaults(loader: Loader, site: CallSite): { values: Map<string, Static>; complete: boolean } {
  const values = new Map<string, Static>();
  const root = site.configNode ? rootValue(loader, site.mod, site.configNode) : { cfg: UNKNOWN, opaque: true };
  const cfg = root.cfg;
  if (!isObj(cfg)) return { values, complete: false };
  let complete = !root.opaque;
  const isControl = (v: unknown) => typeof v !== 'object' || v === null || Array.isArray(v) || typeof (v as Record<string, unknown>).type === 'string';
  const panel = (obj: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(obj)) {
      if (k === '_collapsed') continue;
      const p = prefix ? `${prefix}.${k}` : k;
      if (v === UNKNOWN) { complete = false; continue; }
      if (isControl(v)) { if (!isObj(v) || (v.type !== 'action' && v.type !== 'monitor')) values.set(p, controlDefault(v)); }
      else panel(v as Record<string, unknown>, p);
    }
  };
  if (site.kind === 'panel') { panel(cfg, ''); return { values, complete }; }
  const clip = (c: Record<string, unknown>, key: string) => {
    if (typeof c.at === 'number') values.set(`${key}.at`, Math.max(0, c.at));
    for (const side of ['from', 'to'] as const) if (isObj(c[side]) && !(side === 'to' && Array.isArray(c.steps)) && !isObj(c.props)) panel(c[side] as Record<string, unknown>, `${key}.${side}`);
  };
  for (const [k, v] of Object.entries(cfg)) {
    if (k === 'duration' || !isObj(v)) continue;
    if ('at' in v) clip(v, k);
    else for (const [ck, cv] of Object.entries(v)) if (isObj(cv)) clip(cv, `${k}.${ck}`);
  }
  return { values, complete: false };
}

/** How many statically readable defaults of `site` the page's defaults confirm and contradict. */
export function agreement(loader: Loader, site: CallSite, defaults: Record<string, unknown>): { agree: number; disagree: number } {
  const { values, complete } = staticDefaults(loader, site);
  let agree = 0, disagree = 0;
  for (const [p, v] of values) {
    if (v === UNKNOWN) continue;
    if (!Object.prototype.hasOwnProperty.call(defaults, p)) { if (site.kind === 'panel') disagree++; continue; }
    if (near(v, defaults[p])) agree++; else disagree++;
  }
  if (complete) for (const p of Object.keys(defaults)) if (!values.has(p)) disagree++;
  return { agree, disagree };
}

/**
 * Same-named call sites: the one whose readable defaults all agree with the page. Agreeing on more values is no
 * evidence (the running one may simply be less static), so two clean candidates are ambiguous.
 */
function pickSite(loader: Loader, sites: CallSite[], defaults: Record<string, unknown>): { site: CallSite } | { clean: CallSite[] } {
  const clean = sites.filter((s) => agreement(loader, s, defaults).disagree === 0);
  return clean.length === 1 ? { site: clean[0] } : { clean };
}

export async function applyToSource(request: ApplyRequest, host: SourceHost): Promise<ApplyResult> {
  const edits = Array.isArray(request?.edits) ? request.edits : [];
  const skipAll = (reason: string, site?: CallSite): ApplyResult => ({
    files: [], results: edits.map((e) => ({ path: String(e?.path), status: 'skipped', reason })),
    site: site && { file: site.mod.file, line: lineOf(site.mod.text, site.node.start) },
  });
  if ((request?.kind !== 'panel' && request?.kind !== 'timeline') || typeof request.name !== 'string') return skipAll('malformed request');
  const defaults = isObj(request.defaults) ? request.defaults : {};

  // Load every candidate that mentions a declaring call (plus the relative modules they import).
  const loader = new Loader(host);
  const candidates = [...new Set(await host.candidates())];
  for (const file of candidates) {
    const text = await host.read(file);
    if (text == null || !DECLARING.test(text)) continue;
    loader.overlay.set(file, text);
    await loader.preload(file);
  }
  const allSites: CallSite[] = [];
  for (const file of candidates) {
    const mod = loader.loaded.get(file);
    if (mod) allSites.push(...findCallSites(loader, mod));
  }
  const ofKind = allSites.filter((s) => s.kind === request.kind);
  const what = request.kind === 'panel' ? 'panel' : 'timeline';
  let matches = request.id !== undefined ? ofKind.filter((s) => s.id === request.id) : [];
  if (!matches.length) matches = ofKind.filter((s) => s.name === request.name && (request.id === undefined || typeof s.id !== 'string' || s.id === request.id));
  if (!matches.length) {
    const failed = [...loader.failures].filter(([f]) => candidates.includes(f)).map(([f, why]) => `${f} ${why}`);
    return skipAll(`no ${what} named "${request.name}" was found in the page's source files${failed.length ? ` (${failed.join('; ')})` : ''}`);
  }
  if (matches.length > 1) {
    const picked = pickSite(loader, matches, defaults);
    if (!('site' in picked)) {
      const which = picked.clean.length ? picked.clean : matches;
      return skipAll(`"${request.name}" is declared ${matches.length} times and ${picked.clean.length ? `the page's values fit ${picked.clean.length} of them` : 'the page\'s values fit none of them'} (${which.map(where).join(', ')}); give the one on this page a unique \`id\` option`);
    }
    matches = [picked.site];
  }
  const site = matches[0];
  if (!site.configNode) return skipAll(`the ${what} call has no config argument`, site);

  const uses = collectUses(loader, allSites);
  const ctx: Ctx = {
    loader, site, quote: quoteOf(site.nameNode) ?? "'", defaults, usersOf: usersFrom(uses),
    dialkitRefs: new Set(uses.map((u) => u.ref.node)), vetted: new Set(), page: agreement(loader, site, defaults),
  };
  let root: { ref: { mod: typeof site.mod; node: N }; chain: Array<{ mod: typeof site.mod; node: N }>; note?: string };
  try {
    root = container(ctx, { mod: site.mod, node: site.configNode }, [], 'the config', true);
  } catch (e) {
    if (e instanceof Skip) return skipAll(e.message, site);
    throw e;
  }
  ctx.quote = objectQuote(root.ref.node, ctx.quote);
  const rootNote = [root.ref.mod !== site.mod ? `config lives in ${root.ref.mod.file}` : undefined, root.note].filter(Boolean).join('; ') || undefined;
  const sharers = allSites.filter((s) => s !== site && s.configNode && (() => { const d = derefNode(loader, s.mod, s.configNode!); return d.ok && d.node === root.ref.node; })());
  const shareNote = sharers.length ? `the config object is also used by ${sharers.map(where).join(', ')}` : undefined;

  const session = new Session();
  const byEdit = new Map<unknown, ApplyResultEntry>();
  const record = (e: (typeof edits)[number], r: Outcome | string, plan: Plan | null) => {
    if (typeof r === 'string') { byEdit.set(e, { path: e.path, status: 'skipped', reason: r }); return; }
    const w = plan?.where();
    const note = [r.note, rootNote, shareNote].filter(Boolean).join('; ') || undefined;
    const touched = plan?.files() ?? [];
    byEdit.set(e, { path: e.path, status: 'written', strategy: r.strategy, note, file: w?.mod.file ?? root.ref.mod.file, line: w ? lineOf(w.mod.text, w.pos) : undefined, ...(touched.length ? { touched } : {}) });
  };
  const attempt = (list: typeof edits, run: (plan: Plan) => Map<unknown, Outcome | string>) => {
    const plan = new Plan();
    try {
      const out = run(plan);
      session.commit(plan);
      for (const e of list) record(e, out.get(e) ?? 'nothing to write', plan);
    } catch (err) {
      if (!(err instanceof Skip)) throw err;
      for (const e of list) record(e, err.message, null);
    }
  };

  const valid = edits.filter((e) => {
    try {
      if (!e || typeof e.path !== 'string' || !isObj(e.control)) throw new Skip('malformed edit');
      validate(e);
      return true;
    } catch (err) {
      if (!(err instanceof Skip)) throw err;
      record(e, err.message, null);
      return false;
    }
  });
  if (request.kind === 'panel') {
    for (const e of valid) attempt([e], (plan) => new Map([[e, writeConfigPath(ctx, plan, root.ref, e.path.split('.'), e, root.chain, '')]]));
  } else {
    for (const unit of timelineWork(ctx, root, valid, (e, reason) => record(e, reason, null))) attempt(unit.edits, unit.run);
  }
  return {
    files: session.finish(),
    results: edits.map((e) => byEdit.get(e) ?? { path: String(e?.path), status: 'skipped', reason: 'nothing to write' }),
    site: { file: site.mod.file, line: lineOf(site.mod.text, site.node.start) },
  };
}

/** Internals the verification harness uses; not part of the API. */
export const internals = { Loader, findCallSites, evalStatic, unwrap };
