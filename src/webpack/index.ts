// dialkit/webpack: Save changes for webpack and Rspack in one line.
//
//   import { dialkit } from 'dialkit/webpack';
//   export default { plugins: [dialkit()] };
//
// When the compiler watches in development (webpack serve, rspack serve/dev, --watch), it
// starts DialKit's standalone source writer and defines process.env.DIALKIT_WRITER so the
// browser client finds it; the writer stops with the compiler. A production build, or any
// build that does not watch, gets nothing: no writer, no port, nothing defined.
import path from 'node:path';
import { WRITER_ENV, saveOffLine, saveOffReason, saveOnLine, startSavedWriter, type Writer } from '../host';

export interface DialkitWebpackOptions {
  /**
   * Save tuned values to source. On by default. `false`: no writer, nothing defined; the panel offers Copy prompt
   * only. DIALKIT_SAVE=0|false|off in the environment wins over this option.
   */
  save?: boolean;
  /** Project root the writer may write under. Default: the compiler's `context` (where the config lives, usually). */
  root?: string;
  /** Fixed port for the writer on 127.0.0.1. Default: the one this project used last, else a free one. */
  port?: number;
}

type Tap = { tap(name: string, fn: (...args: unknown[]) => void): void };
type AsyncTap = Tap & { tapPromise(name: string, fn: (...args: unknown[]) => Promise<void>): void };
/** The part of a webpack 5 or Rspack compiler this plugin uses. */
interface CompilerLike {
  options: { mode?: string; context?: string };
  webpack?: { DefinePlugin?: new (definitions: Record<string, string>) => { apply(compiler: CompilerLike): void } };
  hooks: { watchRun: AsyncTap; watchClose: Tap; shutdown?: AsyncTap };
}

const NAME = 'dialkit';
const WRITERS = Symbol.for('dialkit.webpack.writers');

/** One writer per project root per process, however many compilers (a multi-config build) ask for it. */
function writerFor(root: string, options: DialkitWebpackOptions): { promise: Promise<Writer | null>; users: number } {
  const g = globalThis as Record<symbol, Map<string, { promise: Promise<Writer | null>; users: number }> | undefined>;
  const writers = (g[WRITERS] ??= new Map());
  let entry = writers.get(root);
  if (!entry) {
    const promise = startSavedWriter({ root, port: options.port, save: true })
      .then((writer) => {
        if (writer) console.log(saveOnLine(`source writer at http://127.0.0.1:${writer.port} for ${root}`));
        return writer;
      })
      .catch((error) => {
        console.warn(saveOffLine(`could not start the source writer: ${error instanceof Error ? error.message : error}`));
        return null;
      });
    entry = { promise, users: 0 };
    writers.set(root, entry);
  }
  entry.users++;
  return entry;
}

function release(root: string): void {
  const writers = (globalThis as Record<symbol, Map<string, { promise: Promise<Writer | null>; users: number }> | undefined>)[WRITERS];
  const entry = writers?.get(root);
  if (!entry || --entry.users > 0) return;
  writers!.delete(root);
  void entry.promise.then((writer) => writer?.close());
}

let offLogged = false;

export function dialkit(options: DialkitWebpackOptions = {}) {
  return {
    name: NAME,
    apply(compiler: CompilerLike) {
      let started = false;
      let root: string | null = null;
      // watchRun runs before every compilation in watch mode, and only then; by now the mode default is applied.
      compiler.hooks.watchRun.tapPromise(NAME, async () => {
        if (started) return;
        started = true;
        // webpack serve with no `mode` falls back to production: say why there is no Save button, once.
        const off = saveOffReason(options.save, 'dialkit({ save: false })')
          ?? (compiler.options.mode !== 'development' ? 'the compiler\'s mode is not "development"' : null);
        if (off) {
          if (!offLogged) console.log(saveOffLine(off));
          offLogged = true;
          return;
        }
        const Define = compiler.webpack?.DefinePlugin;
        if (!Define) {
          console.warn(saveOffLine('this compiler has no DefinePlugin; dialkit/webpack needs webpack 5 or Rspack'));
          return;
        }
        root = path.resolve(options.root ?? compiler.options.context ?? process.cwd());
        const writer = await writerFor(root, options).promise;
        if (!writer) return;
        // Applied here, before the first compilation (and before Rspack creates its native compiler), so the value
        // is the writer's real address. The writer keeps its address across restarts, so caches stay valid.
        new Define({ [`process.env.${WRITER_ENV}`]: JSON.stringify(writer.config) }).apply(compiler);
      });
      const stop = () => {
        if (root) release(root);
        root = null;
      };
      compiler.hooks.watchClose.tap(NAME, stop);
      compiler.hooks.shutdown?.tapPromise(NAME, async () => stop());
    },
  };
}

export default dialkit;
