// The browser half of the standalone writer (server.ts). It registers a writer through
// the same discovery hook as the Vite plugin's client (src/source-writer.ts) and talks
// to the writer over HTTP on 127.0.0.1.
//
// Inert unless the project opted in, so the library never contacts localhost by itself:
//   - the build must have inlined process.env.DIALKIT_WRITER (withDialKit() in next.config,
//     dialkit() in a webpack/Rspack config, or `dialkit -- <dev command>` plus a bundler that
//     inlines that variable), or the page set globalThis.DIALKIT_WRITER itself (no bundler);
//   - and the page is on a loopback hostname (a deployed site never contacts a visitor's machine);
//   - and the build is not a production build (process.env.NODE_ENV, where the bundler defines it).
// It is started by subscribeSourceWriter(), not on import.
// Only then does it make one GET to the writer, and it registers the writer if that answers.
import type { SourceWriter, SourceWriterReply } from '../source-writer';
import { APPLY_PATH, PING_PATH, SOURCE_WRITER_EVENT, SOURCE_WRITER_KEY, TOKEN_HEADER, isLoopbackHostname, parseWriterConfig } from './protocol';

declare const process: { env: Record<string, string | undefined> };

const TIMEOUT_MS = 20_000;
const STARTED = Symbol.for('dialkit.httpSourceWriter');

/**
 * Written as plain `process.env.X` member expressions so bundlers replace them; the try/catch covers bundlers that
 * leave them alone in a page with no `process` (a ReferenceError).
 */
function configured(): string | undefined {
  let value: string | undefined;
  try {
    value = process.env.DIALKIT_WRITER;
  } catch { /* no process in this page */ }
  if (!value) {
    const global = (globalThis as { DIALKIT_WRITER?: unknown }).DIALKIT_WRITER;
    if (typeof global === 'string' || typeof global === 'number') value = String(global);
  }
  return value || undefined;
}

/**
 * Called from subscribeSourceWriter() (src/source-writer.ts), i.e. when a DialKit toolbar first asks whether a writer
 * exists, so it runs only on pages that show DialKit, and is a real call rather than a side-effect import that
 * `sideEffects: false` tree shaking could drop. Safe to call any number of times.
 */
export function startHttpSourceWriter(): void {
  // A plain `process.env.NODE_ENV` member expression, so a bundler that defines it (webpack, Rspack, Vite, Next) folds
  // this to `return` in a production build and the minifier drops the rest; the try/catch covers a page with no
  // `process` (a `typeof process` test would keep the guard from folding: webpack 5 leaves `process` undefined).
  try {
    if (process.env.NODE_ENV === 'production') return;
  } catch { /* no process in this page */ }
  if (typeof window === 'undefined' || typeof fetch !== 'function') return;
  const g = globalThis as Record<symbol, unknown>;
  // Every copy of DialKit on the page carries this module; one writer is enough.
  if (g[STARTED]) return;
  const raw = configured();
  if (!raw || !isLoopbackHostname(window.location.hostname)) return;
  const config = parseWriterConfig(raw);
  if (!config) {
    console.warn(`[dialkit] DIALKIT_WRITER is set but is not "<port>" or "<port>:<token>": ${JSON.stringify(raw)}`);
    return;
  }
  g[STARTED] = true;
  const KEY = Symbol.for(SOURCE_WRITER_KEY);
  const base = `http://127.0.0.1:${config.port}`;
  const headers: Record<string, string> = config.token ? { [TOKEN_HEADER]: config.token } : {};
  const announce = () => window.dispatchEvent(new Event(SOURCE_WRITER_EVENT));

  const writer: SourceWriter = {
    async apply(request) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      let response: Response;
      try {
        response = await fetch(base + APPLY_PATH, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ request }),
          signal: controller.signal,
          credentials: 'omit',
          cache: 'no-store',
        });
      } catch {
        clearTimeout(timer);
        if (controller.signal.aborted) throw new Error('the dev server did not answer');
        // The writer went away with its dev server: Save changes hides until the page reloads.
        disconnect();
        throw new Error('the dev server disconnected');
      }
      clearTimeout(timer);
      let reply: { error?: unknown; results?: unknown; site?: unknown };
      try {
        reply = await response.json();
      } catch {
        throw new Error(`the dev server answered ${response.status} without a result`);
      }
      if (typeof reply?.error === 'string') throw new Error(reply.error);
      return { results: reply.results, site: reply.site } as SourceWriterReply;
    },
  };
  const disconnect = () => {
    if (g[KEY] !== writer) return;
    delete g[KEY];
    announce();
  };

  void fetch(base + PING_PATH, { headers, credentials: 'omit', cache: 'no-store' })
    .then((response) => {
      if (!response.ok) {
        console.warn(`[dialkit] the source writer at ${base} refused this page (${response.status}); Save changes stays off`);
        return;
      }
      if (g[KEY] === writer) return;
      g[KEY] = writer;
      announce();
    })
    .catch(() => {
      console.warn(`[dialkit] DIALKIT_WRITER points at ${base}, but nothing answered there; Save changes stays off. Is the dev server running?`);
    });
}

