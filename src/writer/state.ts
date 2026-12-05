// Starts the writer on the address this project used last time (node_modules/.cache/dialkit/writer.json), so a
// restarted dev server comes back on the same port and token: bundles stay valid (no new define, no cache
// invalidation) and an open page keeps working. Shared by withDialKit() and the CLI.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { startWriter, type Writer, type WriterOptions } from './server';
import { consoleLogger, saveOffLine, saveOffReason } from '../host/shared';

interface Saved { port: number; token: string }

function stateFile(root: string): string | null {
  const modules = path.join(root, 'node_modules');
  return fs.existsSync(modules) ? path.join(modules, '.cache', 'dialkit', 'writer.json') : null;
}

function readSaved(file: string | null): Saved | null {
  if (!file) return null;
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Saved>;
    if (typeof saved.port === 'number' && typeof saved.token === 'string' && /^[A-Za-z0-9_-]{32}$/.test(saved.token)) return saved as Saved;
  } catch { /* none yet */ }
  return null;
}

function save(file: string | null, state: Saved): void {
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(state) + '\n', { mode: 0o600 });
  } catch { /* read-only node_modules: a new address next time */ }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * `options.port` set: that port or an error. Unset: the saved port (retried for ~1.5s, since a restarting dev server
 * can overlap the old process), else a free one. With `options.token === false` no token is made or saved.
 */
export async function startSavedWriter(options: WriterOptions): Promise<Writer | null> {
  const off = saveOffReason(options.save, options.saveOptionName ?? '{ save: false }');
  if (off) {
    (options.logger ?? consoleLogger).info(saveOffLine(off));
    return null;
  }
  const file = stateFile(options.root);
  const saved = readSaved(file);
  const tokenless = options.token === false;
  const token = tokenless ? false : typeof options.token === 'string' ? options.token : saved?.token ?? crypto.randomBytes(24).toString('base64url');
  const wanted = options.port || saved?.port;
  let writer: Writer | null = null;
  for (let attempt = 0; wanted && !writer && attempt < 10; attempt++) {
    try {
      writer = await startWriter({ ...options, save: true, port: wanted, token });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
      if (attempt === 9 && options.port) throw new Error(`port ${options.port} is in use`);
      await sleep(150);
    }
  }
  writer ??= await startWriter({ ...options, save: true, port: 0, token });
  if (!writer) return null;
  save(file, { port: writer.port, token: writer.token ?? saved?.token ?? crypto.randomBytes(24).toString('base64url') });
  return writer;
}
