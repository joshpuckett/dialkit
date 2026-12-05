// DialKit's standalone source writer: a tiny HTTP server on 127.0.0.1 that runs the
// same Save changes host as the Vite plugin (src/host/shared.ts), for dev setups whose
// dev server is not Vite (Next.js, webpack, Rspack, a static server). Started by
// withDialKit() (dialkit/next), dialkit() (dialkit/webpack) or the `dialkit` CLI;
// never by the browser library.
//
// Who may write, in order of the checks below:
//   1. the TCP peer is this machine (the server also binds 127.0.0.1 only);
//   2. Host is 127.0.0.1 / localhost / [::1] with this port: a DNS-rebinding page sends its own hostname;
//   3. Origin is present and is a loopback origin (http or https, any port): a website the developer visits
//      cannot use the writer, and a request without Origin (curl, a script) is refused outright, because no
//      browser omits it on a cross-origin POST and nothing else needs to call this;
//   4. with a token (withDialKit, `dialkit -- <cmd>`), the x-dialkit-token header matches it. Without one (the
//      bare CLI, where nothing can hand the page a secret), the first loopback origin that writes is pinned, or
//      the one given with --origin, and every other origin is refused.
import crypto from 'node:crypto';
import http from 'node:http';
import { consoleLogger, isLoopback, parseRequest, saveOffLine, saveOffReason, saveRequest, type Logger, type Reply } from '../host/shared';
import { createFsHost, type FsHostOptions } from './host';
import { APPLY_PATH, MAX_BODY, PING_PATH, TOKEN_HEADER, formatWriterConfig, isLoopbackHostname } from './protocol';

export interface WriterOptions extends FsHostOptions {
  /** Project root: nothing outside it (after resolving symlinks) is read or written. */
  root: string;
  /** Port on 127.0.0.1; 0 or undefined picks a free one. A busy port is an error, never silently replaced. */
  port?: number;
  /** The secret the page must send. `true` (default) makes a random one; `false` runs without (bare CLI). */
  token?: string | boolean;
  /** Without a token: the only origin allowed (e.g. 'http://localhost:8080'). Unset: the first loopback origin that writes. */
  origin?: string;
  logger?: Logger;
  /**
   * `false`: start nothing (resolves to null) and say so in one line. DIALKIT_SAVE=0|false|off in the environment
   * wins over this option.
   */
  save?: boolean;
  /** @internal How the caller spells the option, for that line. */
  saveOptionName?: string;
  /** @internal Interface to listen on (tests only: the peer check is what refuses other machines then). */
  listenHost?: string;
}

export interface Writer {
  port: number;
  token: string | null;
  /** The value pages need, as `process.env.DIALKIT_WRITER`: "<port>:<token>" or "<port>". */
  config: string;
  close(): Promise<void>;
}

/** An Origin header the writer accepts: http(s), a loopback hostname, nothing but scheme://host[:port]. */
export function loopbackOrigin(origin: string | undefined): string | null {
  if (!origin || origin === 'null') return null;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin !== origin) return null;
  return isLoopbackHostname(url.hostname) ? url.origin : null;
}

function validHost(host: string | undefined, port: number): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}` || h === `[::1]:${port}`;
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export async function startWriter(options: WriterOptions): Promise<Writer | null> {
  const logger = options.logger ?? consoleLogger;
  const off = saveOffReason(options.save, options.saveOptionName ?? 'startWriter({ save: false })');
  if (off) {
    logger.info(saveOffLine(off));
    return null;
  }
  const token = options.token === false ? null : typeof options.token === 'string' ? options.token : crypto.randomBytes(24).toString('base64url');
  if (token !== null && !/^[A-Za-z0-9_-]{16,128}$/.test(token)) throw new Error('dialkit writer: the token must be 16-128 characters of [A-Za-z0-9_-]');
  let pinned = options.origin ? loopbackOrigin(options.origin) : null;
  if (options.origin && !pinned) throw new Error(`dialkit writer: --origin must be a loopback origin like http://localhost:8080 (got ${options.origin})`);
  let port = 0;
  let queue: Promise<unknown> = Promise.resolve();

  const server = http.createServer((req, res) => {
    const origin = req.headers.origin;
    const allowed = loopbackOrigin(origin);
    const cors: Record<string, string> = allowed ? { 'access-control-allow-origin': allowed, vary: 'Origin' } : { vary: 'Origin' };
    const send = (status: number, body: Reply | { ok: true } | null, extra: Record<string, string> = {}) => {
      res.writeHead(status, { ...cors, ...extra, 'cache-control': 'no-store', ...(body ? { 'content-type': 'application/json' } : {}) });
      res.end(body ? JSON.stringify(body) : undefined);
    };
    const refuse = (status: number, error: string, log?: string) => {
      if (log) logger.warn(`[dialkit] refused a request: ${log}`);
      // Only a loopback origin gets a readable reason; any other gets no CORS headers, so its page learns nothing.
      send(status, { error });
      req.resume();
    };

    const address = req.socket.remoteAddress;
    if (!isLoopback(address)) return refuse(403, 'the writer only accepts requests from this computer', `peer ${address ?? 'unknown'} is not this computer`);
    if (!validHost(req.headers.host, port)) return refuse(421, 'wrong Host', `Host ${JSON.stringify(req.headers.host ?? '')} (possible DNS rebinding)`);
    const url = req.url?.split('?')[0];

    // A no-Origin GET of / answers so a developer or an agent can check the writer is up (curl), and says nothing else.
    if (req.method === 'GET' && url === '/' && !origin) {
      res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
      res.end('dialkit source writer\n');
      return;
    }
    if (!allowed) return refuse(403, 'origin not allowed', origin ? `Origin ${origin} is not a local page` : `no Origin header on ${req.method} ${url}`);
    if (!token && pinned && allowed !== pinned) return refuse(403, `this writer only accepts ${pinned}; restart it with --origin ${allowed} to use it from this page`, `Origin ${allowed} (pinned to ${pinned})`);

    if (req.method === 'OPTIONS') {
      if (url !== APPLY_PATH && url !== PING_PATH) return refuse(404, 'not found');
      // Chrome's Private Network Access asks with Access-Control-Request-Private-Network; only local origins get here.
      const pna: Record<string, string> = req.headers['access-control-request-private-network'] === 'true' ? { 'access-control-allow-private-network': 'true' } : {};
      return send(204, null, {
        'access-control-allow-methods': 'GET, POST',
        'access-control-allow-headers': `content-type, ${TOKEN_HEADER}`,
        'access-control-max-age': '600',
        ...pna,
      });
    }
    if (token) {
      const sent = req.headers[TOKEN_HEADER];
      if (typeof sent !== 'string' || !sameSecret(sent, token)) return refuse(403, 'the writer refused the request: its token does not match this page (reload the page after restarting the dev server)', `wrong or missing token from ${allowed}`);
    }
    if (req.method === 'GET' && url === PING_PATH) return send(200, { ok: true });
    if (req.method !== 'POST' || url !== APPLY_PATH) return refuse(404, 'not found');
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return refuse(415, 'expected application/json');

    const chunks: Buffer[] = [];
    let size = 0;
    let aborted = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY && !aborted) {
        aborted = true;
        send(413, { error: 'invalid request: too large' }, { connection: 'close' });
        req.destroy();
      } else if (!aborted) chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return send(400, { error: 'invalid request: not JSON' });
      }
      const request = parseRequest((body as { request?: unknown } | null)?.request);
      if (typeof request === 'string') return send(200, { error: `invalid request: ${request}` });
      if (!token && !pinned) {
        pinned = allowed;
        logger.info(`[dialkit] writer now only accepts ${allowed} (the first page that saved); restart it to change`);
      }
      // One at a time, as on the Vite socket. The reply is sent in the same tick as the last write.
      queue = queue
        .then(() => saveRequest(request, createFsHost(options.root, options), logger))
        .then((reply) => send(200, reply))
        .catch((error) => {
          logger.error(`[dialkit] Save changes failed: ${error instanceof Error ? error.message : error}`);
          send(500, { error: 'the writer failed; see the dev server terminal' });
        });
    });
  });
  server.keepAliveTimeout = 5_000;
  server.requestTimeout = 30_000;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, options.listenHost ?? '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  port = (server.address() as { port: number }).port;
  // Never what keeps a process alive: it lives exactly as long as the dev server that started it.
  server.unref();
  return {
    port,
    token,
    config: formatWriterConfig({ port, token }),
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    }),
  };
}
