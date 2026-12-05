// dialkit/vite: the Vite dev server half of Save changes. It writes values tuned in the
// panel into the file that declares it. Dev only: nothing in `vite build` output.
//
// How the browser half reaches the page: a dev-only transform adds one import of
// the client to each project module (client environment only) that imports DialKit,
// so it arrives wherever DialKit does, including pages a framework renders on its own
// server (SvelteKit, Nuxt, Astro, React Router, TanStack Start, SolidStart), which
// never run `transformIndexHtml`. That hook stays for pages Vite serves itself, where
// DialKit may come from a classic script that no transform sees.
//
// Which files may be written, the save itself and the terminal lines are shared with the
// standalone writer (src/host/shared.ts). Particular to Vite: candidates come from the
// module graph, Vite's resolved output/cache/public dirs are excluded, and an import
// through one of Vite's `resolve.alias` entries resolves with Vite's own resolver.
import path from 'node:path';
import MagicString from 'magic-string';
import type { Plugin, ResolvedConfig, ViteDevServer } from 'vite';
import { createSourceHost, isLoopback, isObj, parseRequest, projectFiles, saveOffLine, saveOffReason, saveOnLine, saveRequest, type Logger, type Reply as SaveReply } from '../host';
import { APPLY_EVENT, RESULT_EVENT, clientCode } from './client';

/** The client's module id. The plugin adds it by itself; importing it by hand is only needed when DialKit is loaded from outside the project (node_modules, a CDN). */
export const SOURCE_WRITER_ID = 'virtual:dialkit/source-writer';
const RESOLVED_ID = '\0' + SOURCE_WRITER_ID;
const LOGGED = Symbol.for('dialkit.vite.logged');

export interface DialkitPluginOptions {
  /**
   * Save tuned values to source. On by default. `false` turns the feature off: no socket handler, no client in the
   * page (DialKit shows Copy prompt only), no module transform. The `DIALKIT_SAVE` environment variable wins over
   * this: `0`, `false` or `off` turns it off for one developer without touching shared config.
   */
  save?: boolean;
  /**
   * Accept save requests from other machines. Off by default: with `vite --host`, anything on the network can
   * reach the dev server's socket, and a client that sends no Origin header needs no token. Turn this on only on
   * a network you trust.
   */
  allowRemote?: boolean;
}

export { isLoopback };

/** The first patched releases for GHSA-vg6x-rcgg-rjx6 (any site could connect to the HMR socket before them). */
export const MIN_VITE = '5.4.12 (5.x) or 6.0.9 and later';

/** Vite versions whose HMR socket has no token check: any website the developer visits could drive the writer. */
export function isVulnerableVite(version: string): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!m) return true;
  const [major, minor, patch] = m.slice(1).map(Number);
  if (major < 5) return true;
  if (major === 5) return minor < 4 || (minor === 4 && patch < 12);
  if (major === 6) return minor === 0 && patch < 9;
  return false;
}

// A DialKit entry in compiled module code: `from 'dialkit'`, `import 'dialkit/styles.css'`, `import('dialkit/vue')`.
// A false positive (the text inside a string) only loads the client, which does nothing without DialKit.
const DIALKIT_IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*(['"])dialkit(?:\/(?!vite\1)[^'"\s]*)?\1/;
const STYLE_OR_ASSET = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss|json|wasm)(?:$|\?)|[?&](?:raw|url|inline|worker_file|sharedworker)\b/;
const CLIENT_IMPORT = `import ${JSON.stringify(SOURCE_WRITER_ID)};`;

/**
 * Where the client import can go without changing what the module means: after a hashbang, leading comments and
 * the directive prologue ('use client', 'use strict'), which must stay first. Returns the offset and whether a
 * directive precedes it (then a `;` keeps an unterminated directive from running into the import).
 */
export function insertionPoint(code: string): { at: number; afterDirective: boolean } {
  let i = code.startsWith('#!') ? code.indexOf('\n') + 1 || code.length : 0;
  let at = i;
  let afterDirective = false;
  for (;;) {
    const ws = /[\s﻿]*/y;
    ws.lastIndex = i;
    ws.exec(code);
    i = ws.lastIndex;
    if (code.startsWith('//', i)) { const e = code.indexOf('\n', i); i = e < 0 ? code.length : e; continue; }
    if (code.startsWith('/*', i)) { const e = code.indexOf('*/', i + 2); if (e < 0) return { at, afterDirective }; i = e + 2; continue; }
    const directive = /(['"])(?:(?!\1)[^\\\n]|\\.)*\1[ \t]*(?:;|(?=\r?\n|\/\/|\/\*|$))/y;
    directive.lastIndex = i;
    const m = directive.exec(code);
    // A string followed by `.`/`(`/`+` is an expression statement, not a directive: stop there.
    if (!m) return { at, afterDirective };
    i = at = directive.lastIndex;
    afterDirective = true;
  }
}

type Graph = { fileToModulesMap: Map<string, unknown> };
type Resolver = { resolveId(id: string, importer?: string): Promise<{ id: string } | null> };
type Reply = SaveReply & { id: string };
/** The `ws` socket Vite hands to 'connection' listeners (Vite 5 through 8). */
type RawSocket = { readyState: number; send(data: string): void; on(event: 'message', listener: (raw: unknown) => void): void };
type RawRequest = { socket?: { remoteAddress?: string } };

export function dialkit(options: DialkitPluginOptions = {}): Plugin[] {
  // Decided once the Vite version is known: no client and no handler on an unsafe server. One plugin instance can
  // serve more than one Vite server (Nuxt, Vitest), so everything else is read from the server or environment at hand.
  let enabled = false;
  // HTML pages a server transformed: a classic inline <script> is in no module graph.
  const pages = new Set<string>();
  const cacheDirs = new Set<string>();
  // One line per process however many Vite servers this plugin instance serves.
  let stateLogged = false;
  const html: Plugin = {
    name: 'dialkit:html',
    apply: 'serve',
    transformIndexHtml(_html, context) {
      if (!enabled) return;
      if (context.filename) pages.add(context.filename);
      const base = context.server?.config.base || '/';
      // First in <head>, so the writer is there before the app's own scripts run. Same URL as the transform's
      // import resolves to, so a page that gets both still runs the client once.
      const src = `${base.replace(/\/?$/, '/')}@id/__x00__${SOURCE_WRITER_ID}`;
      return [{ tag: 'script', attrs: { type: 'module', src }, injectTo: 'head-prepend' }];
    },
  };
  // Its own plugin with `enforce: 'post'`: after the framework plugins have compiled .svelte/.vue/.astro/JSX to JS,
  // and before Vite's import analysis (always last in dev), which resolves the bare id added here. A hook-level
  // `order: 'post'` would sort after import analysis and leave the id unresolved.
  const client: Plugin = {
    name: 'dialkit:client',
    apply: 'serve',
    enforce: 'post',
    transform(code, id, opts) {
      if (!enabled || id.startsWith('\0') || isServerSide(this, opts)) return null;
      const file = id.split('?')[0];
      if (/[\\/]node_modules[\\/]/.test(file) || STYLE_OR_ASSET.test(id) || [...cacheDirs].some((dir) => file.startsWith(dir + path.sep))) return null;
      if (!code.includes('dialkit') || code.includes(SOURCE_WRITER_ID) || !DIALKIT_IMPORT.test(code)) return null;
      // On the first line, after any prologue: no line moves, so stack traces and breakpoints stay put.
      const { at, afterDirective } = insertionPoint(code);
      const s = new MagicString(code);
      s.appendLeft(at, afterDirective && code[at - 1] !== ';' ? `;${CLIENT_IMPORT}` : CLIENT_IMPORT);
      return { code: s.toString(), map: s.generateMap({ hires: true, source: file, includeContent: true }) };
    },
  };
  return [
    {
      name: 'dialkit',
      apply: 'serve',
      // Pre: SvelteKit warns about every plugin with `transformIndexHtml` in its own configResolved.
      configResolved: {
        order: 'pre',
        async handler(resolved) {
          // SvelteKit renders every page itself and never runs the hook; drop it rather than be listed as unsupported.
          if (resolved.plugins.some((plugin) => plugin.name?.startsWith('vite-plugin-sveltekit'))) delete html.transformIndexHtml;
          const log = (level: 'info' | 'warn', line: string) => {
            // Once per plugin instance, and once per process: React Router loads the config (and the plugin) twice.
            const logged = ((globalThis as Record<symbol, Set<string> | undefined>)[LOGGED] ??= new Set());
            if (!stateLogged && !logged.has(line)) resolved.logger[level](line);
            stateLogged = true;
            logged.add(line);
          };
          const off = saveOffReason(options.save, 'dialkit({ save: false })');
          if (off) {
            // Off means nothing runs: `enabled` stays false, so no client, no transform and no handler.
            log('info', saveOffLine(off));
            return;
          }
          if (resolved.cacheDir) cacheDirs.add(path.resolve(resolved.root, resolved.cacheDir));
          // The running server's version: `this.meta.viteVersion` (Vite 7+), else the `vite` package this plugin
          // resolves. The token itself is checked on the resolved config too, since a linked or nested install can
          // resolve a different copy of `vite` than the one serving.
          const meta = (this as { meta?: { viteVersion?: string } } | undefined)?.meta;
          const version = meta?.viteVersion ?? (await import('vite')).version;
          const hasToken = typeof (resolved as { webSocketToken?: unknown }).webSocketToken === 'string';
          const skipToken = (resolved as { legacy?: { skipWebSocketTokenCheck?: boolean } }).legacy?.skipWebSocketTokenCheck === true;
          if (isVulnerableVite(version) || !hasToken) {
            const which = isVulnerableVite(version) ? `Vite ${version}` : 'this Vite server, which has no HMR token,';
            log('warn', saveOffLine(`${which} lets any website you visit connect to the dev server's HMR socket (GHSA-vg6x-rcgg-rjx6); update Vite to ${MIN_VITE}`));
          } else if (skipToken) {
            log('warn', saveOffLine('legacy.skipWebSocketTokenCheck is set, so any website you visit could connect to the dev server\'s HMR socket'));
          } else {
            enabled = true;
            log('info', saveOnLine(`the Vite dev server saves tuned values into source files under ${resolved.root}`));
          }
        },
      },
      resolveId(id) {
        return id === SOURCE_WRITER_ID ? RESOLVED_ID : null;
      },
      load(id, opts) {
        if (id !== RESOLVED_ID) return null;
        // Never runs on the server: an explicit import from shared code builds to nothing there.
        return enabled && !isServerSide(this, opts) ? clientCode : 'export {};';
      },
      configureServer(server) {
        if (!enabled) return;
        let queue = Promise.resolve();
        // The raw socket, not `server.ws.on(APPLY_EVENT)`: from Vite 6 on, custom-event listeners get a client
        // wrapper without the socket, and the peer address is what decides whether a request is local.
        const ws = server.ws as unknown as { on(event: 'connection', listener: (socket: RawSocket, request: RawRequest) => void): void };
        ws.on('connection', (socket, request) => {
          const address = request?.socket?.remoteAddress;
          socket.on('message', (raw) => {
            let message: unknown;
            try {
              message = JSON.parse(String(raw));
            } catch {
              return;
            }
            if (!isObj(message) || message.type !== 'custom' || message.event !== APPLY_EVENT) return;
            const reply = (payload: Reply) => {
              if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'custom', event: RESULT_EVENT, data: payload }));
            };
            queue = queue
              .then(() => handleSave(server, message.data, reply, address, options, pages))
              .catch((error) => server.config.logger.error(`[dialkit] Save changes failed: ${error instanceof Error ? error.message : error}`));
          });
        });
      },
    },
    client,
    html,
    // An explicit import of the client id builds to an empty module.
    {
      name: 'dialkit:source-writer-build',
      apply: 'build',
      resolveId(id) {
        return id === SOURCE_WRITER_ID ? RESOLVED_ID : null;
      },
      load(id) {
        return id === RESOLVED_ID ? 'export {};' : null;
      },
    },
  ];
}

export default dialkit;

async function handleSave(server: ViteDevServer, data: unknown, reply: (payload: Reply) => void, address: string | undefined, options: DialkitPluginOptions, pages: Set<string>): Promise<void> {
  const id = isObj(data) && typeof data.id === 'string' && data.id.length <= 64 ? data.id : null;
  if (!id) return;
  const config = server.config;
  if (!options.allowRemote && !isLoopback(address)) {
    const from = address ? `another machine (${address})` : 'an address the server could not determine';
    reply({ id, error: `the dev server only saves values sent from this computer; this request came from ${from}. To allow it on a trusted network, use dialkit({ allowRemote: true }).` });
    config.logger.warn(`[dialkit] refused a save request from ${address ?? 'an unknown address'} (not this computer)`, { timestamp: true });
    return;
  }
  const request = parseRequest(isObj(data) ? data.request : undefined);
  if (typeof request === 'string') {
    reply({ id, error: `invalid request: ${request}` });
    return;
  }
  const logger: Logger = {
    info: (message) => config.logger.info(message, { timestamp: true }),
    warn: (message) => config.logger.warn(message, { timestamp: true }),
    error: (message) => config.logger.error(message, { timestamp: true }),
  };
  // The reply leaves in the same tick as the last write, before the watcher sees the change.
  reply({ id, ...(await saveRequest(request, createViteHost(server, config, pages, await workspaceRootOf(config.root)), logger)) });
}

async function workspaceRootOf(root: string): Promise<string | null> {
  try {
    const { searchForWorkspaceRoot } = await import('vite');
    return searchForWorkspaceRoot(root);
  } catch {
    return null;
  }
}

// ---------- the Vite host: the module graph, never paths from the page ----------

function createViteHost(server: ViteDevServer, config: ResolvedConfig, pages: Set<string>, workspaceRoot: string | null) {
  // The project root, and the workspace (or package) root above it: a framework's Vite root can be a source folder
  // (Nuxt's app/), and a monorepo app imports its panels from sibling packages. Both still come only from the graph.
  const files = projectFiles({
    root: config.root,
    extraRoots: [workspaceRoot],
    exclude: [config.build?.outDir, config.cacheDir, config.publicDir],
  });
  const graphFiles = () => moduleGraphs(server).flatMap((graph) => [...graph.fileToModulesMap.keys()]);
  return createSourceHost(files, {
    candidates: () => [...pages, ...graphFiles()],
    unsupported: graphFiles,
    async resolve(specifier, importer) {
      // Relative and root-relative imports as Vite resolves them; a bare specifier only through one of Vite's own
      // aliases (`@/`, `~/`, `$lib`), so resolving a package never reaches the dependency optimizer.
      if (!/^[./]/.test(specifier) && !matchesAlias(config, specifier)) return null;
      const resolved = await resolver(server).resolveId(specifier, importer);
      return resolved?.id.split('?')[0] ?? null;
    },
  });
}

type AliasEntry = { find: string | RegExp };

/** `specifier` is rewritten by one of the resolved config's `resolve.alias` entries (Vite normalizes them to a list). */
function matchesAlias(config: ResolvedConfig, specifier: string): boolean {
  const alias = (config.resolve as { alias?: unknown } | undefined)?.alias;
  const entries: AliasEntry[] = Array.isArray(alias) ? alias : isObj(alias) ? Object.keys(alias).map((find) => ({ find })) : [];
  return entries.some(({ find }) => {
    if (find instanceof RegExp) {
      find.lastIndex = 0;
      return find.test(specifier);
    }
    return typeof find === 'string' && (specifier === find || specifier.startsWith(find.endsWith('/') ? find : find + '/'));
  });
}

// Vite 6+ keeps a graph per environment; Vite 5 has the one `server.moduleGraph`.
function moduleGraphs(server: ViteDevServer): Graph[] {
  const environments = (server as { environments?: Record<string, { moduleGraph?: Graph }> }).environments;
  if (environments) {
    const graphs = Object.values(environments).map((environment) => environment.moduleGraph).filter((graph): graph is Graph => !!graph);
    if (graphs.length) return graphs;
  }
  return [server.moduleGraph as unknown as Graph];
}

/** SSR, or any environment that runs on the server (Vite 6+ environments; Vite 5 passes `ssr`). */
function isServerSide(context: unknown, opts: { ssr?: boolean } | undefined): boolean {
  if (opts?.ssr) return true;
  const environment = (context as { environment?: { config?: { consumer?: string } } } | undefined)?.environment;
  return !!environment && environment.config?.consumer !== 'client';
}

function resolver(server: ViteDevServer): Resolver {
  const environments = (server as { environments?: Record<string, { pluginContainer?: Resolver }> }).environments;
  return environments?.client?.pluginContainer ?? (server.pluginContainer as unknown as Resolver);
}
