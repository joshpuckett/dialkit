// dialkit/writer: the standalone source writer, for dev servers that are not Vite. Most projects
// never import this: dialkit/next, dialkit/webpack and the `dialkit` CLI start it.
export { startWriter, loopbackOrigin, WRITER_ENV, SAVE_ENV, parseWriterConfig, formatWriterConfig } from '../host';
export type { Writer, WriterOptions, WriterConfig } from '../host';
