// Text that morphs instead of swapping. Characters the old and new string share
// stay where they are (or slide, if they have to move), the rest fade out and
// in, and the box's width follows along.
//
// Modelled on how Torph (lochie/torph) behaves by default, written from scratch
// so nothing is added as a dependency. Plain DOM + the Web Animations API, so it
// works the same in every adapter: call morphText(element, text) whenever the
// text changes. Save changes' label uses it (source-actions.ts).

export interface MorphOptions {
  /** ms. */
  duration?: number;
  ease?: string;
  /** Multiplies every time (the page's slow-motion control). */
  timeScale?: number;
}

/* ─────────────────────────────────────────────────────────
 * ONE CHANGE, e.g. "Save changes" → "Saving…"   (400ms)
 *
 *    0ms   "Sav" is shared: it does not animate at all
 *    0ms   "e changes" lifts out of the line and fades   (100ms, linear)
 *    0ms   the box's width starts easing to the new text (400ms)
 *  100ms   "ing…" fades in where it now sits             (200ms, linear)
 *
 * A shared character that ends up somewhere else slides there over the full
 * 400ms; leaving and arriving characters ride along with their nearest
 * shared neighbour.
 * ───────────────────────────────────────────────────────── */
const DEFAULTS = {
  duration: 400,                             // Torph's default
  ease: 'cubic-bezier(0.19, 1, 0.22, 1)',    // Torph's default: fast start, long settle
  timeScale: 1,
};
const FADE_OUT = 0.25;        // leaving characters fade over this share of the duration
const FADE_IN_DELAY = 0.25;   // arriving characters wait this share of it…
const FADE_IN = 0.5;          // …then fade in over this share
const PAIR_MIN = 0.4;         // two different words count as "the same word, edited" above this share of common letters
const STILL = 0.1;            // px: a shared character that moved less than this is left alone

interface Piece { char: string; el: HTMLElement }
interface Point { x: number; y: number }
const mounted = new WeakMap<HTMLElement, { text: string; list: Piece[]; sr: HTMLElement }>();

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl
  ? new (Intl as unknown as { Segmenter: new (locale?: string, options?: { granularity: 'grapheme' }) => { segment(text: string): Iterable<{ segment: string }> } }).Segmenter(undefined, { granularity: 'grapheme' })
  : null;
const graphemes = (text: string) => (segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text));

/** Longest common subsequence, as [index in a, index in b] pairs. */
function lcs<T>(a: T[], b: T[], same: (x: T, y: T) => boolean): Array<[number, number]> {
  const len = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      len[i][j] = same(a[i], b[j]) ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
    }
  }
  const pairs: Array<[number, number]> = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (same(a[i], b[j])) pairs.push([i++, j++]);
    else if (len[i + 1][j] >= len[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

interface Word { text: string; start: number; chars: string[] }
const isSpace = (word: Word) => !word.text.trim();

/** Runs of non-space characters; every space is a word of its own. */
function words(chars: string[]): Word[] {
  const out: Word[] = [];
  chars.forEach((char, i) => {
    const last = out[out.length - 1];
    if (char.trim() && last && !isSpace(last)) {
      last.text += char;
      last.chars.push(char);
    } else {
      out.push({ text: char, start: i, chars: [char] });
    }
  });
  return out;
}

/**
 * For each new character, the old character it keeps (or -1). Words are lined
 * up first, then letters inside each pair, so "Save changes" → "Saving…" keeps
 * "Sav" and does not borrow the "n" and "g" out of "changes".
 */
function match(prev: string[], next: string[]): number[] {
  const keep = new Array<number>(next.length).fill(-1);
  const a = words(prev);
  const b = words(next);
  const sameChar = (x: string, y: string) => x === y;
  const pair = (from: Word, to: Word, letters: Array<[number, number]>) => {
    letters.forEach(([i, j]) => { keep[to.start + j] = from.start + i; });
  };

  // Words that did not change at all.
  const exact = lcs(a, b, (x, y) => x.text === y.text);
  exact.forEach(([i, j]) => pair(a[i], b[j], a[i].chars.map((_, n) => [n, n])));

  // Between those, each new word takes the most similar old word that is still free.
  const bounds: Array<[number, number]> = [[-1, -1], ...exact, [a.length, b.length]];
  for (let g = 0; g + 1 < bounds.length; g++) {
    const free: number[] = [];
    for (let i = bounds[g][0] + 1; i < bounds[g + 1][0]; i++) if (!isSpace(a[i])) free.push(i);
    for (let j = bounds[g][1] + 1; j < bounds[g + 1][1]; j++) {
      if (isSpace(b[j])) continue;
      let best = -1;
      let bestLetters: Array<[number, number]> = [];
      let bestScore = PAIR_MIN;
      for (const i of free) {
        const letters = lcs(a[i].chars, b[j].chars, sameChar);
        const score = letters.length / Math.max(a[i].chars.length, b[j].chars.length);
        if (score > bestScore) { best = i; bestLetters = letters; bestScore = score; }
      }
      if (best < 0) continue;
      pair(a[best], b[j], bestLetters);
      free.splice(free.indexOf(best), 1);
    }
  }
  return keep;
}

function piece(char: string): Piece {
  const el = document.createElement('span');
  el.textContent = char;
  el.setAttribute('aria-hidden', 'true');
  return { char, el };
}

/** The nearest item (by position in the line) that passes the test. */
function nearest(list: Piece[], from: number, test: (index: number) => boolean): HTMLElement | null {
  for (let d = 1; d < list.length; d++) {
    for (const i of [from - d, from + d]) {
      if (i >= 0 && i < list.length && test(i)) return list[i].el;
    }
  }
  return null;
}

const still = () => document.hidden || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);

/**
 * Show `text` in `root`, morphing from whatever it showed before. The first
 * call (and any call under prefers-reduced-motion, or in a hidden tab) just
 * sets the text.
 *
 * `root` needs the ".dialkit-morph" styles in theme.css: an inline-block with
 * position: relative and text-align: left, holding inline-block,
 * white-space: pre children.
 */
export function morphText(root: HTMLElement, text: string, options: MorphOptions = {}) {
  const { duration: base, ease, timeScale } = { ...DEFAULTS, ...options };
  const duration = base * timeScale;
  const state = mounted.get(root);
  if (state?.text === text) return;
  const chars = graphemes(text);

  if (!state || duration <= 0 || typeof root.animate !== 'function' || still()) {
    // The full string, for screen readers; the pieces themselves are aria-hidden.
    const sr = state?.sr ?? document.createElement('span');
    sr.dataset.morphSr = '';
    sr.textContent = text;
    const list = chars.map(piece);
    root.replaceChildren(sr, ...list.map((p) => p.el));
    mounted.set(root, { text, list, sr });
    return;
  }

  // First: where everything is right now (mid-flight, if a morph is still running).
  const before = root.getBoundingClientRect();
  // Rects are in screen pixels and the offsets below are applied in layout
  // pixels: under a scaled ancestor (a button mid-press) the two differ.
  const laidOut = parseFloat(getComputedStyle(root).width);
  const zoom = laidOut > 0 && before.width > 0 ? before.width / laidOut : 1;
  const first = new Map<HTMLElement, Point>();
  const opacity = new Map<HTMLElement, number>();
  for (const { el } of state.list) {
    const r = el.getBoundingClientRect();
    first.set(el, { x: (r.left - before.left) / zoom, y: (r.top - before.top) / zoom });
    opacity.set(el, Number(getComputedStyle(el).opacity));
  }
  [root, ...state.list.map((p) => p.el)].forEach((el) => el.getAnimations().forEach((a) => a.cancel()));

  // The new line: shared characters keep their element, the rest are new.
  const keep = match(state.list.map((p) => p.char), chars);
  const kept = new Set(keep.filter((i) => i >= 0));
  const list = chars.map((char, j) => (keep[j] >= 0 ? state.list[keep[j]] : piece(char)));
  const leaving = state.list.filter((_, i) => !kept.has(i));

  // Leaving characters come out of the line and hold the spot they were in.
  for (const { el } of leaving) {
    const at = first.get(el)!;
    Object.assign(el.style, { position: 'absolute', left: `${at.x}px`, top: `${at.y}px` });
    el.dataset.morphOut = '';
  }
  state.sr.textContent = text;
  root.append(...list.map((p) => p.el));

  // Last: where the new line puts everything. Measured for every shared
  // character before anything starts animating.
  const after = root.getBoundingClientRect();
  const back = new Map<HTMLElement, Point>();
  for (const { el } of list) {
    const from = first.get(el);
    if (!from) continue;
    const r = el.getBoundingClientRect();
    back.set(el, { x: from.x - (r.left - after.left) / zoom, y: from.y - (r.top - after.top) / zoom });
  }
  /** How far a shared character now sits from where it was: the offset that puts it back. */
  const offset = (el: HTMLElement | null): Point => (el && back.get(el)) || { x: 0, y: 0 };
  const moved = (d: Point) => Math.abs(d.x) > STILL || Math.abs(d.y) > STILL;
  const slide = { duration, easing: ease };

  list.forEach(({ el }, j) => {
    const isNew = keep[j] < 0;
    // A shared character slides from its old spot; a new one rides in with its nearest shared neighbour.
    const d = offset(isNew ? nearest(list, j, (i) => keep[i] >= 0) : el);
    if (moved(d)) el.animate({ transform: [`translate(${d.x}px, ${d.y}px)`, 'none'] }, slide);
    const from = isNew ? 0 : opacity.get(el) ?? 1;
    if (from < 1) {
      el.animate({ opacity: [from, 1] }, { duration: duration * FADE_IN, delay: isNew ? duration * FADE_IN_DELAY : 0, fill: 'backwards' });
    }
  });

  state.list.forEach(({ el }, i) => {
    if (kept.has(i)) return;
    // A leaving character rides out with its nearest shared neighbour, fading as it goes.
    const d = offset(nearest(state.list, i, (n) => kept.has(n)));
    if (moved(d)) el.animate({ transform: ['none', `translate(${-d.x}px, ${-d.y}px)`] }, { ...slide, fill: 'both' });
    const fade = el.animate({ opacity: [opacity.get(el) ?? 1, 0] }, { duration: duration * FADE_OUT, fill: 'both' });
    const remove = () => el.remove();
    fade.finished.then(remove, remove);
  });

  // The box eases from the width it had to the width the new text needs.
  if (Math.abs(before.width - after.width) > STILL) {
    root.animate({ width: [`${before.width / zoom}px`, `${after.width / zoom}px`] }, slide);
  }

  mounted.set(root, { text, list, sr: state.sr });
}
