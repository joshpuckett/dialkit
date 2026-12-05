/**
 * Script blocks in .svelte / .vue / .html files, located with a small tag scanner (no Svelte or Vue compiler).
 * The parser sees the whole file with everything outside script bodies blanked to spaces (newlines kept),
 * so AST offsets are whole-file offsets and edits land in the original text unchanged.
 */

export interface ScriptBlock { start: number; end: number; lang: string; /** HTML only: a `type="module"` script (its own scope, not the page's globals). */ module?: boolean }

const MARKUP = /\.(svelte|vue|html?)$/i;
const RAW_TEXT = ['style', 'textarea', 'title', 'xmp'];
const JS_TYPES = new Set(['', 'module', 'text/javascript', 'application/javascript', 'text/babel', 'text/jsx', 'text/typescript']);

export function isMarkup(file: string): boolean {
  return MARKUP.test(file);
}

/** Index just past the `}` matching the `{` at `i` (strings, template literals and comments skipped), or -1. */
function skipBraces(text: string, i: number): number {
  let depth = 0;
  for (let k = i; k < text.length; k++) {
    const c = text[k];
    if (c === '{') depth++;
    else if (c === '}') { if (--depth === 0) return k + 1; }
    else if (c === '"' || c === "'" || c === '`') {
      for (k++; k < text.length && text[k] !== c; k++) {
        if (text[k] === '\\') k++;
        else if (c === '`' && text.startsWith('${', k)) { const e = skipBraces(text, k + 1); if (e < 0) return -1; k = e - 1; }
      }
      if (k >= text.length) return -1;
    } else if (c === '/' && text[k + 1] === '/') { k = text.indexOf('\n', k); if (k < 0) return -1; }
    else if (c === '/' && text[k + 1] === '*') { k = text.indexOf('*/', k + 2); if (k < 0) return -1; k++; }
  }
  return -1;
}

/**
 * Attributes of an opening tag starting at `i` (just after `<name`). Returns the index after `>`. `svelte`: attribute
 * values and bare attributes may be `{expressions}`, which can hold `>` and quotes.
 */
function readTag(text: string, i: number, svelte: boolean): { attrs: Record<string, string>; end: number; selfClosing: boolean } | null {
  const attrs: Record<string, string> = {};
  const ws = (k: number) => { while (k < text.length && /\s/.test(text[k])) k++; return k; };
  for (let guard = 0; guard < 500; guard++) {
    i = ws(i);
    if (i >= text.length) return null;
    if (text[i] === '>') return { attrs, end: i + 1, selfClosing: false };
    if (text.startsWith('/>', i)) return { attrs, end: i + 2, selfClosing: true };
    if (svelte && text[i] === '{') { const e = skipBraces(text, i); if (e < 0) return null; i = e; continue; }
    const nameRe = /[^\s"'>\/=]+/y;
    nameRe.lastIndex = i;
    const name = nameRe.exec(text);
    if (!name) { if (text[i] === '/') { i++; continue; } return null; }
    i = nameRe.lastIndex;
    let j = ws(i), value = '';
    if (text[j] === '=') {
      j = ws(j + 1);
      const q = text[j];
      if (q === '"' || q === "'") { const e = text.indexOf(q, j + 1); if (e < 0) return null; value = text.slice(j + 1, e); i = e + 1; }
      else if (svelte && q === '{') { const e = skipBraces(text, j); if (e < 0) return null; value = text.slice(j, e); i = e; }
      else { const u = /[^\s"'>]+/y; u.lastIndex = j; const m = u.exec(text); value = m ? m[0] : ''; i = m ? u.lastIndex : j; }
    }
    attrs[name[0].toLowerCase()] = value;
  }
  return null;
}

function closingIndex(text: string, tag: string, from: number): number {
  const re = new RegExp(`</${tag}(?=[\\s>/])`, 'ig');
  re.lastIndex = from;
  const m = re.exec(text);
  return m ? m.index : -1;
}

export function scriptBlocks(text: string, file: string): ScriptBlock[] {
  const html = /\.html?$/i.test(file);
  const svelte = /\.svelte$/i.test(file);
  const vue = /\.vue$/i.test(file);
  const blocks: ScriptBlock[] = [];
  const next = (from: number) => {
    const lt = text.indexOf('<', from);
    if (!svelte) return lt;
    const br = text.indexOf('{', from);
    return br !== -1 && (lt === -1 || br < lt) ? br : lt;
  };
  let i = 0;
  while ((i = next(i)) !== -1) {
    // Svelte markup: `{...}` is an expression ({'<script>'} is not a tag).
    if (text[i] === '{') { const e = skipBraces(text, i); i = e < 0 ? i + 1 : e; continue; }
    if (text.startsWith('<!--', i)) {
      const close = text.indexOf('-->', i + 4);
      i = close === -1 ? text.length : close + 3;
      continue;
    }
    const name = /^<([A-Za-z][\w-]*)/.exec(text.slice(i, i + 40))?.[1]?.toLowerCase();
    if (!name) { i++; continue; }
    const tag = readTag(text, i + 1 + name.length, svelte);
    if (!tag) { i++; continue; }
    if (name === 'script') {
      if (tag.selfClosing) { i = tag.end; continue; }
      const close = closingIndex(text, 'script', tag.end);
      const end = close === -1 ? text.length : close;
      const type = (tag.attrs.type ?? '').toLowerCase();
      const lang = (tag.attrs.lang ?? (type.includes('typescript') ? 'ts' : 'js')).toLowerCase();
      const executable = !('src' in tag.attrs) && (!html || JS_TYPES.has(type));
      if (executable) blocks.push({ start: tag.end, end, lang, module: type === 'module' });
      i = close === -1 ? text.length : text.indexOf('>', close) + 1 || text.length;
      continue;
    }
    if (RAW_TEXT.includes(name) && !tag.selfClosing) {
      const close = closingIndex(text, name, tag.end);
      i = close === -1 ? text.length : close + 2;
      continue;
    }
    // Vue: a top-level <template> holds no scripts; skip it whole ({{ '<script>' }} is not a tag).
    if (vue && name === 'template' && !tag.selfClosing) {
      const re = /<(\/?)template(?=[\s>\/])/gi;
      re.lastIndex = tag.end;
      let depth = 1, m: RegExpExecArray | null;
      while (depth > 0 && (m = re.exec(text))) depth += m[1] ? -1 : 1;
      i = depth > 0 ? text.length : text.indexOf('>', re.lastIndex) + 1 || text.length;
      continue;
    }
    i = tag.end;
  }
  return blocks;
}

/**
 * The text the parser sees: script bodies kept, everything else blanked (newlines kept), and a `;` where each
 * block's closing tag starts so two blocks never run together into one statement. A BOM becomes a space.
 */
export function parserText(text: string, file: string): { code: string; blocks: ScriptBlock[] | null } {
  const bom = text.charCodeAt(0) === 0xfeff;
  if (!isMarkup(file)) return { code: bom ? ' ' + text.slice(1) : text, blocks: null };
  const blocks = scriptBlocks(text, file);
  const out = text.replace(/[^\r\n]/g, ' ').split('');
  for (const b of blocks) {
    for (let k = b.start; k < b.end; k++) out[k] = text[k];
    if (b.end < out.length) out[b.end] = ';';
  }
  if (bom && out.length) out[0] = ' ';
  return { code: out.join(''), blocks };
}
