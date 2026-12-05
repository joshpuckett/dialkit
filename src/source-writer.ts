// How the page finds the dev server's source writer: the dialkit/vite plugin's client (over
// Vite's HMR socket) or the standalone writer's HTTP client (dialkit/next, dialkit/webpack,
// the `dialkit` CLI). The Vite client can't import DialKit, since that would load a second
// copy, and may run before or after it, so the two meet on a global and a window event.
import type { ApplyRequest, ApplyResultEntry } from './source/types';
import { SOURCE_WRITER_EVENT, SOURCE_WRITER_KEY } from './writer/protocol';
import { startHttpSourceWriter } from './writer/client';

export type { ApplyEdit as SourceApplyEdit, ApplyRequest as SourceApplyRequest, ApplyResultEntry as SourceApplyResultEntry, WireControl } from './source/types';
export { SOURCE_WRITER_EVENT, SOURCE_WRITER_KEY };

/** What the writer reports back: the core's result without the file contents, paths relative to the project root. */
export interface SourceWriterReply {
  results: ApplyResultEntry[];
  site?: { file: string; line: number };
}

export interface SourceWriter {
  apply(request: ApplyRequest): Promise<SourceWriterReply>;
}

export function getSourceWriter(): SourceWriter | null {
  const writer = (globalThis as Record<symbol, unknown>)[Symbol.for(SOURCE_WRITER_KEY)] as SourceWriter | undefined;
  return writer && typeof writer.apply === 'function' ? writer : null;
}

type EventTargetLike = { addEventListener(type: string, listener: () => void): void; removeEventListener(type: string, listener: () => void): void };

export function subscribeSourceWriter(listener: () => void): () => void {
  // The standalone writer's client looks for its writer the first time a toolbar asks (inert unless the
  // project opted in, never in production, never off a loopback hostname). A real call, not a side-effect
  // import, so tree shaking keeps it exactly where DialKit's toolbar is.
  startHttpSourceWriter();
  const target = (globalThis as { window?: EventTargetLike }).window;
  if (!target) return () => {};
  target.addEventListener(SOURCE_WRITER_EVENT, listener);
  return () => target.removeEventListener(SOURCE_WRITER_EVENT, listener);
}
