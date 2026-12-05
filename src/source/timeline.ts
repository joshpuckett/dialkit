/**
 * Timeline edits. The page sends DialStore paths (clip.step1.duration, clip.prop.delay); they are mapped back to
 * the source shape (clip.steps[0].duration, clip.props.prop.delay). A segment's duration and transition are
 * written together, because which key carries the bar length depends on both.
 */
import { Plan, Skip, skip, fmtNumber, fmtString, objectQuote, decimalsForStep } from './emit';
import { evalStatic, findKey, hasUnknown, unwrap, UNKNOWN, type N, type Ref } from './module';
import { composite, container, defName, fmtTransition, guardNames, keptName, inConstant, isShared, unknownMayBe, modeOf, near, sharedWhy, validTransition, writeConfigPath, writeControl, writeScalar, writeTransition, CHANGED, type Ctx, type Outcome } from './panel';
import { isNum, isObj } from './guards';
import type { ApplyEdit } from './types';

// Copies of DEFAULT_CLIP_BOUNCE (src/transition-math.ts) and TIMELINE_MIN_CLIP_DURATION (src/timeline-core.ts):
// both modules import the store, which must stay out of the Node bundle.
const DEFAULT_CLIP_BOUNCE = 0.2;
const MIN_CLIP_DURATION = 0.05;
const TIMING_DECIMALS = 2;

interface Obj { ref: Ref; chain: Ref[] }
interface Seg extends Obj { key: string; marker: boolean }

type Target =
  | { k: 'timing'; o: Obj; key: 'at' | 'delay' }
  | { k: 'seg'; seg: Seg; field: 'duration' | 'transition' }
  | { k: 'config'; o: Obj; segs: string[]; label: string }
  | { k: 'scalar'; o: Obj; key: 'from' | 'to' };

function child(ctx: Ctx, o: Obj, key: string, label: string): Obj {
  const hit = findKey(ctx.loader, o.ref.mod, o.ref.node, key);
  if (hit.where === 'none') return skip(hit.unknownSpreads.length ? `${label} comes from a spread, so there is no object to write into` : `${label} is not in the source`);
  if (hit.where === 'prop' && hit.prop.type !== 'ObjectProperty') return skip(`${label} is a method`);
  const pos = hit.where === 'prop' ? { mod: o.ref.mod, node: hit.prop.value } : hit.ref;
  const r = container(ctx, pos, o.chain, label);
  return { ref: r.ref, chain: r.chain };
}

function has(ctx: Ctx, o: Obj, key: string): boolean {
  return findKey(ctx.loader, o.ref.mod, o.ref.node, key).where !== 'none';
}

function step(ctx: Ctx, o: Obj, index: number, label: string): Obj {
  const hit = findKey(ctx.loader, o.ref.mod, o.ref.node, 'steps');
  if (hit.where !== 'prop' || hit.prop.type !== 'ObjectProperty') return skip(`${label}: "steps" is not written in the source`);
  const comp = composite(ctx, { mod: o.ref.mod, node: hit.prop.value }, o.chain);
  if (comp.node.type !== 'ArrayExpression') return skip(`${label}: "steps" is not an array literal`);
  if (isShared(comp)) return skip(`${label}: the steps array is ${sharedWhy(comp)}`);
  const els: Array<N | null> = comp.node.elements;
  if (els.slice(0, index + 1).some((e) => !e || e.type === 'SpreadElement')) return skip(`${label} comes from a spread inside "steps"`);
  const r = container(ctx, { mod: comp.mod, node: els[index]! }, comp.chain, label);
  return { ref: r.ref, chain: r.chain };
}

/** Store path -> where it lives in source. */
function mapPath(ctx: Ctx, root: Obj, path: string): Target {
  const segs = path.split('.');
  let clip = child(ctx, root, segs[0], `"${segs[0]}"`);
  let rest = segs.slice(1), key = segs[0];
  const atHit = findKey(ctx.loader, clip.ref.mod, clip.ref.node, 'at');
  const isClip = atHit.where !== 'none' && !(atHit.where === 'prop' && unwrap(atHit.prop.value)?.type === 'ObjectExpression');
  if (!isClip) {
    if (!rest.length) return skip(`"${path}" is not a timeline value`);
    key = `${segs[0]}.${segs[1]}`;
    clip = child(ctx, clip, segs[1], `clip "${key}"`);
    rest = segs.slice(2);
  }
  const [head, ...tail] = rest;
  const animates = ['transition', 'from', 'to'].some((k) => has(ctx, clip, k));
  if (head === 'at') return { k: 'timing', o: clip, key: 'at' };
  if (head === 'duration' || head === 'transition') return { k: 'seg', seg: { ...clip, key, marker: !animates }, field: head };
  if ((head === 'from' || head === 'to') && tail.length) return { k: 'config', o: child(ctx, clip, head, `"${key}.${head}"`), segs: tail, label: `${key}.${head}` };
  const stepM = /^step(\d+)$/.exec(head ?? '');
  if (stepM) {
    const st = step(ctx, clip, Number(stepM[1]) - 1, `"${key}.${head}"`);
    if (tail[0] === 'duration' || tail[0] === 'transition') return { k: 'seg', seg: { ...st, key: `${key}.${head}`, marker: false }, field: tail[0] };
    if (tail[0] === 'to' && tail.length > 1) return { k: 'config', o: child(ctx, st, 'to', `"${key}.${head}.to"`), segs: tail.slice(1), label: `${key}.${head}.to` };
    return skip(`"${path}" is not a timeline value`);
  }
  if (head && has(ctx, clip, 'props')) {
    const track = child(ctx, child(ctx, clip, 'props', `"${key}.props"`), head, `track "${key}.${head}"`);
    const tk = `${key}.${head}`;
    const [t0, t1] = tail;
    if (t0 === 'delay' && tail.length === 1) return { k: 'timing', o: track, key: 'delay' };
    if ((t0 === 'duration' || t0 === 'transition') && tail.length === 1) return { k: 'seg', seg: { ...track, key: tk, marker: false }, field: t0 };
    if ((t0 === 'from' || t0 === 'to') && tail.length === 1) return { k: 'scalar', o: track, key: t0 };
    const sm = /^step(\d+)$/.exec(t0 ?? '');
    if (sm) {
      const st = step(ctx, track, Number(sm[1]) - 1, `"${tk}.${t0}"`);
      if ((t1 === 'duration' || t1 === 'transition') && tail.length === 2) return { k: 'seg', seg: { ...st, key: `${tk}.${t0}`, marker: false }, field: t1 };
      if (t1 === 'to' && tail.length === 2) return { k: 'scalar', o: st, key: 'to' };
    }
  }
  return skip(`"${path}" is not a timeline value`);
}

const anchorOf = (o: Obj) => (o.ref.node.properties as N[]).filter((p) => p.type === 'SpreadElement').pop() ?? null;
const timingDecimals = (e: ApplyEdit) => e.control.step ? decimalsForStep(e.control.step) : TIMING_DECIMALS;

function writeTiming(ctx: Ctx, plan: Plan, o: Obj, key: 'at' | 'delay', edit: ApplyEdit): Outcome {
  const v = edit.value;
  if (!isNum(v) || v < 0) return skip('the value is not a finite non-negative number');
  const hit = findKey(ctx.loader, o.ref.mod, o.ref.node, key);
  const fmt = (raw?: string) => fmtNumber(v, timingDecimals(edit), raw);
  if (hit.where === 'prop' && hit.prop.type === 'ObjectProperty') {
    const cur = evalStatic(ctx.loader, o.ref.mod, hit.prop.value);
    if (cur === UNKNOWN ? !unknownMayBe(ctx, null, edit.expected) : !isNum(cur) || !near(Math.max(0, cur), edit.expected)) return skip(CHANGED);
    return writeScalar(ctx, plan, { mod: o.ref.mod, node: hit.prop.value }, v, o.chain, fmt);
  }
  if (key === 'at') return skip('the clip has no "at" to write');
  plan.insert(o.ref.mod, o.ref.node, key, fmt(), anchorOf(o));
  return { strategy: 'insert', note: `inserted ${key}` };
}

function writeTrackValue(ctx: Ctx, plan: Plan, o: Obj, key: 'from' | 'to', edit: ApplyEdit): Outcome {
  const hit = findKey(ctx.loader, o.ref.mod, o.ref.node, key);
  if (hit.where === 'prop' && hit.prop.type === 'ObjectProperty') return writeControl(ctx, plan, { mod: o.ref.mod, node: hit.prop.value }, edit, o.chain, !hit.certain, null);
  if (key === 'to') return skip('the step has no "to" to write');
  const v = edit.value;
  const text = typeof v === 'number' ? fmtNumber(v, edit.control.step ? decimalsForStep(edit.control.step, edit.control.min, edit.control.max) : undefined)
    : typeof v === 'string' ? fmtString(v, objectQuote(o.ref.node, ctx.quote)) : skip('the value is not a number or string');
  plan.insert(o.ref.mod, o.ref.node, 'from', text, anchorOf(o));
  return { strategy: 'insert', note: 'inserted from (the track started from its "to")' };
}

/** DialKit's stored shape of a transition, which is what the page compares. */
function normalized(t: unknown): unknown {
  const m = modeOf(t);
  const o = t as Record<string, unknown>;
  if (m === 'easing') return { type: 'easing', ease: o.ease };
  if (m === 'simple') return { type: 'spring', bounce: o.bounce ?? DEFAULT_CLIP_BOUNCE };
  return t;
}

/** Duration and transition of one segment (clip, step, track, or track step), written as one coherent change. */
function writeSegment(ctx: Ctx, plan: Plan, seg: Seg, durEdit: ApplyEdit | undefined, trEdit: ApplyEdit | undefined, out: Map<ApplyEdit, Outcome | string>): void {
  const { mod, node } = seg.ref;
  const ownHit = findKey(ctx.loader, mod, node, 'transition');
  const durHit = findKey(ctx.loader, mod, node, 'duration');
  const own = ownHit.where === 'prop' && ownHit.prop.type === 'ObjectProperty' ? { mod, node: ownHit.prop.value } : null;
  const dk = durHit.where === 'prop' && durHit.prop.type === 'ObjectProperty' ? { mod, node: durHit.prop.value } : null;

  // The segment's other half comes from the page's defaults when it is not being edited: check it like an edit.
  let T: Record<string, unknown> | undefined;
  if (trEdit) T = validTransition(trEdit.value, false);
  else {
    const t = ctx.defaults[`${seg.key}.transition`];
    if (t !== undefined) {
      try { T = validTransition(t, false); } catch (e) {
        if (!(e instanceof Skip)) throw e;
        if (durEdit) out.set(durEdit, `the page sent a malformed transition for this segment (${e.message})`);
        return;
      }
    }
  }
  const mode = modeOf(T);
  const D = durEdit ? durEdit.value : ctx.defaults[`${seg.key}.duration`];
  if (durEdit && (!isNum(D) || D < 0)) { out.set(durEdit, 'the duration is not a finite non-negative number'); durEdit = undefined; }

  // `expected` checks against what the source says now; an unknown current value needs the page to match the file.
  if (trEdit && own) {
    const cur = evalStatic(ctx.loader, mod, own.node);
    const known = cur !== UNKNOWN && !hasUnknown(cur);
    const t = isObj(cur) ? cur.type : UNKNOWN;
    const notTransition = known ? !modeOf(cur) : (cur !== UNKNOWN && !isObj(cur)) || (typeof t === 'string' && t !== 'spring' && t !== 'easing');
    if (notTransition) { out.set(trEdit, `${CHANGED} (the source's transition is not a transition object)`); trEdit = undefined; }
    else if (known ? !near(normalized(cur), normalized(trEdit.expected)) : !unknownMayBe(ctx, null, trEdit.expected)) { out.set(trEdit, CHANGED); trEdit = undefined; }
  }
  // Under a physics spring the page's duration is dormant and mirrors the authored `duration` (parseTimelineConfig),
  // so the check is the same for every curve.
  const dkCur = dk ? evalStatic(ctx.loader, mod, dk.node) : UNKNOWN;
  if (durEdit && dk) {
    const cur = dkCur;
    if (cur === UNKNOWN ? !unknownMayBe(ctx, null, durEdit.expected) : !isNum(cur) || !near(seg.marker ? Math.max(0, cur) : Math.max(MIN_CLIP_DURATION, cur), durEdit.expected)) { out.set(durEdit, CHANGED); durEdit = undefined; }
  }
  if (!durEdit && !trEdit) return;
  // Written as source below (compose, desired): only a finite non-negative number.
  const dur = isNum(D) && D >= 0 ? D : undefined;
  if (trEdit && dur === undefined && (mode === 'easing' || !dk)) { out.set(trEdit, 'the page did not send a valid duration for this segment'); trEdit = undefined; if (!durEdit) return; }
  const fmtDur = (raw?: string) => fmtNumber(dur, durEdit ? timingDecimals(durEdit) : TIMING_DECIMALS, raw);

  const ownComp = own ? composite(ctx, own, seg.chain) : null;
  const ownCur = ownComp && !isShared(ownComp) && ownComp.node.type === 'ObjectExpression' ? evalStatic(ctx.loader, ownComp.mod, ownComp.node) as Record<string, unknown> : null;
  const curMode = ownCur ? modeOf(ownCur) : null;
  const ownRef = ownComp ? { mod: ownComp.mod, node: ownComp.node } : null;
  const q = objectQuote(node, ctx.quote);

  if (mode === 'physics') {
    // The spring sets the bar; a changed duration is the dormant one the page keeps for a later time-based curve,
    // written as the segment's `duration` so a reload reads it back (nothing else carries it under physics).
    if (trEdit) out.set(trEdit, placeTransition({ ...T! }));
    if (durEdit) {
      if (dk) out.set(durEdit, { ...writeScalar(ctx, plan, dk, dur as number, seg.chain, fmtDur), note: 'kept as the duration (a physics spring sets its own bar length)' });
      else { plan.insert(mod, node, 'duration', fmtDur(), anchorOf(seg)); out.set(durEdit, { strategy: 'insert', note: 'inserted duration (a physics spring sets its own bar length)' }); }
    }
    return;
  }

  // An easing's own `duration` sits next to a `duration` key that wins on reload: keep the two equal.
  const easingDur = !durEdit && dk && isNum(dkCur) ? Math.max(MIN_CLIP_DURATION, dkCur) : dur;
  /** A complete transition for this segment: carries the bar length itself when no `duration` key does. */
  function compose(): Record<string, unknown> {
    if (mode === 'easing') return { type: 'easing', duration: easingDur, ease: T!.ease };
    return { type: 'spring', visualDuration: dk ? undefined : dur, bounce: T!.bounce ?? DEFAULT_CLIP_BOUNCE };
  }
  function placeTransition(full: Record<string, unknown>): Outcome | string {
    // Not placed: drop whatever it had planned, so the other half of the segment can still go alone.
    const planned = plan.ops.length;
    try {
      return place(full);
    } catch (e) {
      if (!(e instanceof Skip)) throw e;
      plan.ops.length = planned;
      return e.message;
    }
  }
  function place(full: Record<string, unknown>): Outcome {
    if (ownRef && ownCur && curMode) return writeTransition(ctx, plan, ownRef, full, ownComp!.chain, true);
    // A transition constant other code sees keeps its name: it is not replaced here.
    if (own && ownComp!.viaConstant && isShared(ownComp!)) return keptName(`${defName({ mod: ownComp!.mod, node: ownComp!.node })}, which is ${sharedWhy(ownComp!)}`);
    if (own) {
      guardNames(mod, unwrap(own.node)!);
      plan.replace(mod, unwrap(own.node)!, fmtTransition(full, q));
      return { strategy: isShared(ownComp!) ? 'use-site' : 'expression', note: isShared(ownComp!) ? `the transition is ${sharedWhy(ownComp!)}; replaced here` : 'replaced the transition expression' };
    }
    plan.insert(mod, node, 'transition', fmtTransition(full, q), anchorOf(seg));
    return { strategy: 'insert', note: 'inserted a transition (it was inherited or defaulted)' };
  }

  let durDone: Outcome | null = null;
  const syncEasing = Boolean(dk && durEdit && curMode === 'easing' && near(ownCur!.duration, durEdit.expected));
  if (trEdit) {
    if (ownRef && ownCur && curMode === mode) {
      // Same shape: write only what the store keeps, plus the key that carries the bar length when it changes.
      const desired: Record<string, unknown> = mode === 'easing' ? { type: 'easing', ease: T!.ease } : { type: 'spring', bounce: T!.bounce ?? DEFAULT_CLIP_BOUNCE };
      const provider = mode === 'easing' ? 'duration' : 'visualDuration';
      if (durEdit && (!dk || (mode === 'easing' && syncEasing))) { desired[provider] = dur as number; if (!dk) durDone = { strategy: 'literal', note: `written as the transition's ${provider}` }; }
      out.set(trEdit, writeTransition(ctx, plan, ownRef, desired, ownComp!.chain, true));
    } else {
      const placed = placeTransition(compose());
      out.set(trEdit, placed);
      // The duration was to ride in the transition: it shares the transition's fate.
      if (durEdit && !dk) {
        if (typeof placed === 'string') { out.set(durEdit, placed); durEdit = undefined; }
        else durDone = { strategy: placed.strategy, note: `written as the transition's ${mode === 'easing' ? 'duration' : 'visualDuration'}` };
      }
    }
  }
  if (durEdit && !durDone) {
    if (dk) {
      durDone = writeScalar(ctx, plan, dk, dur as number, seg.chain, fmtDur);
      if (!trEdit && syncEasing) writeTransition(ctx, plan, ownRef!, { type: 'easing', duration: dur }, ownComp!.chain, true);
    } else if (ownRef && ownCur && curMode === mode && (mode === 'easing' || (mode === 'simple' && ownCur.visualDuration !== undefined))) {
      const provider = mode === 'easing' ? 'duration' : 'visualDuration';
      const o = writeTransition(ctx, plan, ownRef, { type: mode === 'easing' ? 'easing' : 'spring', [provider]: dur }, ownComp!.chain, true);
      durDone = { strategy: o.strategy, note: `written as the transition's ${provider}` };
    } else {
      plan.insert(mod, node, 'duration', fmtDur(), anchorOf(seg));
      durDone = { strategy: 'insert', note: 'inserted duration' };
    }
  }
  if (durEdit && durDone) out.set(durEdit, durDone);
  // Writes into a transition object that a constant holds report the constant.
  if (ownComp && own) for (const e of [trEdit, durEdit]) {
    const o = e && out.get(e);
    if (o && typeof o === 'object' && (e === trEdit || /the transition's/.test(o.note ?? ''))) out.set(e!, inConstant(ownComp, own, o));
  }
}

/** Plan every timeline edit; segments with both a duration and a transition edit become one unit of work. */
export function timelineWork(ctx: Ctx, root: Obj, edits: ApplyEdit[], fail: (e: ApplyEdit, reason: string) => void): Array<{ edits: ApplyEdit[]; run: (plan: Plan) => Map<ApplyEdit, Outcome | string> }> {
  const units: Array<{ edits: ApplyEdit[]; run: (plan: Plan) => Map<ApplyEdit, Outcome | string> }> = [];
  const segs = new Map<string, { seg: Seg; dur?: ApplyEdit; tr?: ApplyEdit }>();
  for (const edit of edits) {
    let t: Target;
    try { t = mapPath(ctx, root, edit.path); } catch (e) { fail(edit, (e as Error).message); continue; }
    if (t.k === 'seg') {
      const g = segs.get(t.seg.key) ?? { seg: t.seg };
      g[t.field === 'duration' ? 'dur' : 'tr'] = edit;
      segs.set(t.seg.key, g);
      continue;
    }
    const target = t;
    units.push({
      edits: [edit],
      run: (plan) => new Map([[edit, target.k === 'timing' ? writeTiming(ctx, plan, target.o, target.key, edit)
        : target.k === 'scalar' ? writeTrackValue(ctx, plan, target.o, target.key, edit)
        : writeConfigPath(ctx, plan, target.o.ref, target.segs, edit, target.o.chain, target.label)]]),
    });
  }
  for (const g of segs.values()) {
    units.push({
      edits: [g.dur, g.tr].filter((e): e is ApplyEdit => Boolean(e)),
      run: (plan) => { const out = new Map<ApplyEdit, Outcome | string>(); writeSegment(ctx, plan, g.seg, g.dur, g.tr, out); return out; },
    });
  }
  return units;
}
