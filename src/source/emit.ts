/** Value formatting and the per-request edit session (minimal-byte edits over magic-string). */
import MagicString from 'magic-string';
import { cleanNumber } from '../numeric';
import { unwrap, keyName, type Mod, type N } from './module';
// The slider's own rounding rule (a dependency-free module, so it is safe in the Node bundle).
export { decimalsForStep } from '../numeric';

export class Skip extends Error {}
export const skip = (reason: string): never => { throw new Skip(reason); };

// ---------- numbers and strings ----------

/** A finite number as source text: rounded to `decimals`, float noise removed, the author's style kept where possible. */
export function fmtNumber(v: unknown, decimals?: number, raw?: string): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return skip(`not a finite number: ${String(v)}`);
  let x = decimals === undefined ? cleanNumber(v) : Number(v.toFixed(Math.min(decimals, 20)));
  if (Object.is(x, -0)) x = 0;
  let s = String(x);
  if (/e-/i.test(s)) {
    const plain = x.toFixed(20);
    if (Number(plain) === x) s = plain.replace(/\.?0+$/, '');
  }
  if (raw && !/e/i.test(s)) {
    const rawDecimals = /\.(\d*?)(0+)$/.exec(raw.replace(/^[-+]/, ''));
    if (rawDecimals) {
      const want = rawDecimals[1].length + rawDecimals[2].length;
      const have = s.split('.')[1]?.length ?? 0;
      if (have < want && (decimals === undefined || want <= decimals)) s = x.toFixed(want);
    }
    if (/^[-+]?\.\d/.test(raw) && Math.abs(x) < 1 && x !== 0) s = s.replace(/^(-?)0\./, '$1.');
  }
  return s;
}

export function fmtString(v: string, quote: string): string {
  let out: string;
  if (quote === '`') out = '`' + v.replace(/[`\\\r]|\$\{/g, (c) => (c === '\r' ? '\\r' : '\\' + c)) + '`';
  else {
    const esc = v.replace(/[\\\n\r\t\u2028\u2029\0-\x1f]/g, (c) => ({ '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' } as Record<string, string>)[c]
      ?? '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    out = quote + esc.split(quote).join('\\' + quote) + quote;
  }
  // Inside an inline <script> (HTML, Svelte, Vue) the HTML parser reads string contents too: `</script` would end
  // the block, and `<!--` followed by `<script` switches it to a state where the real `</script>` no longer closes
  // it. `\/` and `\!` read back as `/` and `!` in every kind of JS string, template literals included.
  return out.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
}

const IDENT = /^[A-Za-z_$][\w$]*$/;
export const fmtKey = (k: string, q: string) => (IDENT.test(k) ? k : fmtString(k, q));

/** Plain data as source text (synthesized declarations). Numbers get `decimals` when given. */
export function fmtLiteral(v: unknown, q: string, decimals?: number): string {
  if (typeof v === 'number') return fmtNumber(v, decimals);
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return fmtString(v, q);
  if (Array.isArray(v)) return '[' + v.map((x) => fmtLiteral(x, q, decimals)).join(', ') + ']';
  if (v && typeof v === 'object') {
    const entries = Object.entries(v).filter(([, x]) => x !== undefined);
    return entries.length ? '{ ' + entries.map(([k, x]) => `${fmtKey(k, q)}: ${fmtLiteral(x, q, decimals)}`).join(', ') + ' }' : '{}';
  }
  return skip(`cannot write ${JSON.stringify(v)} as source`);
}

export function quoteOf(n: N | null | undefined): string | null {
  const u = unwrap(n);
  if (u?.type === 'StringLiteral') return (u.extra?.raw as string | undefined)?.[0] ?? null;
  if (u?.type === 'TemplateLiteral') return '`';
  return null;
}

// ---------- layout helpers ----------

export function lineStart(text: string, pos: number): number {
  return text.lastIndexOf('\n', pos - 1) + 1;
}

/** Indentation of the line containing `pos`, if `pos` is the first non-blank character of that line. */
export function ownLineIndent(text: string, pos: number): string | null {
  const ls = lineStart(text, pos);
  const before = text.slice(ls, pos);
  return /^[ \t]*$/.test(before) ? before : null;
}

/** Index just after `node`'s trailing comma (if any) and where its line ends, when only comments follow on that line. */
function tailOf(text: string, end: number): { comma: number | null; lineEnd: number | null } {
  const re = /[ \t]*(?:\/\*[^\n]*?\*\/[ \t]*)*(,)?[ \t]*(?:\/\*[^\n]*?\*\/[ \t]*)*(?:\/\/[^\r\n]*)?(\r?\n)?/y;
  re.lastIndex = end;
  const m = re.exec(text)!;
  const comma = m[1] ? end + m[0].indexOf(',') : null;
  const lineEnd = m[2] ? end + m[0].length - m[2].length : null;
  return { comma, lineEnd };
}

/** The text to delete with property `prop`: its own line when it has one, else the property and one comma. */
export function removalRange(text: string, obj: N, prop: N): { start: number; end: number } {
  const props: N[] = obj.properties;
  const indent = ownLineIndent(text, prop.start);
  const tail = tailOf(text, prop.end);
  if (indent !== null && tail.lineEnd !== null) {
    const end = tail.lineEnd + (text.startsWith('\r\n', tail.lineEnd) ? 2 : 1);
    return { start: lineStart(text, prop.start), end };
  }
  if (tail.comma !== null) {
    let end = tail.comma + 1;
    while (text[end] === ' ' || text[end] === '\t') end++;
    return { start: prop.start, end };
  }
  // The last property on its line, without a comma after it: take the comma before it.
  const i = props.indexOf(prop);
  if (i > 0) {
    let j = prop.start - 1;
    while (j > props[i - 1].end && /\s/.test(text[j])) j--;
    if (text[j] === ',') return { start: j, end: prop.end };
  }
  return { start: prop.start, end: prop.end };
}

// ---------- the edit session ----------

type Op =
  | { k: 'replace'; mod: Mod; start: number; end: number; text: string }
  | { k: 'insert'; mod: Mod; obj: N; anchor: N | null; key: string; text: string };

/** Ops gathered for one edit (or one timeline segment); committed together or not at all. */
export class Plan {
  ops: Op[] = [];
  replace(mod: Mod, node: N | { start: number; end: number }, text: string): void {
    if (mod.text.slice(node.start, node.end) !== text) this.ops.push({ k: 'replace', mod, start: node.start, end: node.end, text });
  }
  /** Delete property `prop` of object `obj`, with its comma and, when it sits on its own line, that line. */
  remove(mod: Mod, obj: N, prop: N): void {
    this.ops.push({ k: 'replace', mod, ...removalRange(mod.text, obj, prop), text: '' });
  }
  /** Insert `key: text` into object `obj`, after property `anchor` (null: after the last property). */
  insert(mod: Mod, obj: N, key: string, text: string, anchor: N | null = null): void {
    this.ops.push({ k: 'insert', mod, obj, anchor, key, text });
  }
  /** Every file this plan writes to. */
  files(): string[] {
    return [...new Set(this.ops.map((op) => op.mod.file))];
  }
  /** First op position, for the reported file and line. */
  where(): { mod: Mod; pos: number } | null {
    const op = this.ops[0];
    return op ? { mod: op.mod, pos: op.k === 'replace' ? op.start : (op.anchor ?? op.obj).end } : null;
  }
}

export class Session {
  private replaced = new Map<string, Array<[number, number]>>();
  private inserts = new Map<N, { mod: Mod; groups: Map<N | null, Array<{ key: string; text: string }>> }>();
  private replaceOps: Array<Extract<Op, { k: 'replace' }>> = [];
  private mods = new Map<string, Mod>();
  private removed: Array<Extract<Op, { k: 'replace' }>> = [];

  private overlaps(file: string, s: number, e: number): boolean {
    return (this.replaced.get(file) ?? []).some(([a, b]) => s < b && a < e);
  }

  /** Throws Skip when the plan collides with something already committed, or would declare a key twice. */
  commit(plan: Plan): void {
    const replaces = plan.ops.filter((op): op is Extract<Op, { k: 'replace' }> => op.k === 'replace');
    const ranges = (file: string) => [...(this.replaced.get(file) ?? []), ...replaces.filter((op) => op.mod.file === file).map((op) => [op.start, op.end] as [number, number])];
    const removed = (file: string, p: N) => [...this.removed, ...replaces.filter((op) => op.text === '')].some((op) => op.mod.file === file && op.start <= p.start && p.end <= op.end);
    // Where an insert lands: inside a replaced range it would be lost or split an edited chunk.
    const blocked = (obj: N, anchor: N | null, list: Array<[number, number]>) => {
      const at = anchor ?? (obj.properties as N[])[(obj.properties as N[]).length - 1] ?? null;
      const pos = at ? at.end : obj.start + 1;
      return list.some(([a, b]) => (a <= obj.start && obj.end <= b) || (a < pos && pos < b) || (at && a <= at.start && at.end <= b));
    };
    for (const op of plan.ops) {
      if (op.k === 'replace' && this.overlaps(op.mod.file, op.start, op.end)) skip('it overlaps another edit in this request');
      if (op.k === 'replace') {
        for (const [obj, ins] of this.inserts) {
          if (ins.mod.file !== op.mod.file) continue;
          for (const anchor of ins.groups.keys()) if (blocked(obj, anchor, [[op.start, op.end]])) skip('it overlaps another edit in this request');
        }
      }
      if (op.k === 'insert') {
        if (blocked(op.obj, op.anchor, ranges(op.mod.file))) skip('it overlaps another edit in this request');
        // One key per object: across every insert group, and against explicit properties that stay.
        const entry = this.inserts.get(op.obj);
        const pending = plan.ops.filter((o) => o !== op && o.k === 'insert' && o.obj === op.obj && o.key === op.key);
        if ((entry && [...entry.groups.values()].some((g) => g.some((x) => x.key === op.key))) || pending.length) skip(`"${op.key}" is already being inserted`);
        if ((op.obj.properties as N[]).some((p) => p.type !== 'SpreadElement' && keyName(p, op.mod) === op.key && !removed(op.mod.file, p))) skip(`"${op.key}" is already declared in that object`);
      }
    }
    for (const op of plan.ops) {
      this.mods.set(op.mod.file, op.mod);
      if (op.k === 'replace') {
        const list = this.replaced.get(op.mod.file) ?? [];
        list.push([op.start, op.end]);
        this.replaced.set(op.mod.file, list);
        this.replaceOps.push(op);
        if (op.text === '') this.removed.push(op);
      } else {
        const entry = this.inserts.get(op.obj) ?? { mod: op.mod, groups: new Map() };
        this.inserts.set(op.obj, entry);
        const g: Array<{ key: string; text: string }> = entry.groups.get(op.anchor) ?? [];
        g.push({ key: op.key, text: op.text });
        entry.groups.set(op.anchor, g);
      }
    }
  }

  /** Full new text of every touched file. */
  finish(): Array<{ file: string; text: string }> {
    const ms = new Map<string, MagicString>();
    const get = (mod: Mod) => { let m = ms.get(mod.file); if (!m) { m = new MagicString(mod.text); ms.set(mod.file, m); } return m; };
    for (const op of this.replaceOps) get(op.mod).overwrite(op.start, op.end, op.text, { contentOnly: true });
    for (const [obj, { mod, groups }] of this.inserts) {
      for (const [anchor, items] of groups) emitInsert(get(mod), mod, obj, anchor, items);
    }
    return [...ms].map(([file, m]) => ({ file, text: m.toString() })).filter(({ file, text }) => text !== this.mods.get(file)!.text);
  }
}

/** Quote for new strings in `obj`: its own string literals first, else `fallback`. */
export function objectQuote(obj: N, fallback: string): string {
  for (const p of obj.properties as N[]) {
    const q = p.type === 'ObjectProperty' ? quoteOf(p.value) ?? quoteOf(p.computed ? null : p.key) : null;
    if (q && q !== '`') return q;
  }
  return fallback;
}

function emitInsert(ms: MagicString, mod: Mod, obj: N, anchor: N | null, items: Array<{ key: string; text: string }>): void {
  const text = mod.text;
  const props: N[] = obj.properties;
  const q = objectQuote(obj, "'");
  const entries = items.map((it) => `${fmtKey(it.key, q)}: ${it.text}`);
  const at = anchor ?? props[props.length - 1];
  if (!at) {
    const inner = text.slice(obj.start + 1, obj.end - 1);
    if (inner.includes('\n')) {
      const indent = (ownLineIndent(text, obj.end - 1) ?? '') ;
      const unit = /\t/.test(indent) ? '\t' : '  ';
      ms.appendLeft(obj.start + 1, entries.map((e) => `${mod.eol}${indent}${unit}${e},`).join(''));
    } else ms.appendLeft(obj.start + 1, ` ${entries.join(', ')} `);
    return;
  }
  const isLast = at === props[props.length - 1];
  const indent = ownLineIndent(text, at.start);
  const tail = tailOf(text, at.end);
  if (indent !== null && tail.lineEnd !== null) {
    if (tail.comma === null) ms.appendLeft(at.end, ',');
    const trailing = !isLast || tail.comma !== null;
    const lines = entries.map((e, i) => `${mod.eol}${indent}${e}${i < entries.length - 1 || trailing ? ',' : ''}`);
    ms.appendLeft(tail.lineEnd, lines.join(''));
  } else {
    ms.appendLeft(at.end, entries.map((e) => `, ${e}`).join(''));
  }
}

/** True when some sibling in `obj` writes its `type` with `as const` (synthesized objects then do too). */
export function usesAsConst(mod: Mod, obj: N): boolean {
  const scan = (o: N): boolean => (o.properties as N[]).some((p) => {
    if (p.type !== 'ObjectProperty') return false;
    if (keyName(p) === 'type' && p.value.type === 'TSAsExpression' && /const/.test(mod.text.slice(p.value.typeAnnotation.start, p.value.typeAnnotation.end))) return true;
    const v = unwrap(p.value);
    return v?.type === 'ObjectExpression' ? scan(v) : false;
  });
  return scan(obj);
}
