// What the writers and their browser clients agree on. Imports nothing, so the browser
// build stays tiny and the Node build can share it.

/** `globalThis[Symbol.for(SOURCE_WRITER_KEY)]` holds the page's writer while one is connected (see src/source-writer.ts). */
export const SOURCE_WRITER_KEY = 'dialkit.sourceWriter';
/** Dispatched on `window` whenever a writer appears or goes away. */
export const SOURCE_WRITER_EVENT = 'dialkit:source-writer';

/**
 * The one value a page needs to reach the standalone writer: `"<port>:<token>"`, or `"<port>"` for a writer that
 * runs without a token (bare CLI, pinned to one origin). Bundlers inline it as `process.env.DIALKIT_WRITER`:
 * withDialKit() sets it through Next's `env`, the webpack plugin defines it, `dialkit -- <dev command>` puts it in
 * the command's environment (for a bundler that inlines it).
 */
export const WRITER_ENV = 'DIALKIT_WRITER';
export const TOKEN_HEADER = 'x-dialkit-token';
export const APPLY_PATH = '/apply';
export const PING_PATH = '/ping';
/** Same limit the page's request is checked against (LIMITS.bytes in src/host/shared.ts), plus room for the envelope. */
export const MAX_BODY = 4_100_000;

export interface WriterConfig {
  port: number;
  token: string | null;
}

export function parseWriterConfig(value: unknown): WriterConfig | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{1,5})(?::([A-Za-z0-9_-]{16,128}))?$/.exec(value.trim());
  if (!m) return null;
  const port = Number(m[1]);
  if (port < 1 || port > 65535) return null;
  return { port, token: m[2] ?? null };
}

export function formatWriterConfig(config: WriterConfig): string {
  return config.token ? `${config.port}:${config.token}` : String(config.port);
}

/** localhost, *.localhost, 127.0.0.0/8, [::1]: the hostnames a page may have for the writer to accept it. */
export function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return h === 'localhost' || h.endsWith('.localhost') || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) || h === '::1' || /^0{0,4}(:0{0,4}){6}:0{0,3}1$/.test(h);
}
