import { SOURCE_WRITER_EVENT, SOURCE_WRITER_KEY } from '../writer/protocol';

export const APPLY_EVENT = 'dialkit:apply';
export const RESULT_EVENT = 'dialkit:apply-result';
const TIMEOUT_MS = 20_000;

/**
 * The browser half of the writer. It talks over Vite's own HMR socket and
 * imports nothing: DialKit finds it through the global and the event, whichever
 * of the two loads first. What the socket guarantees is limited: from Vite
 * 5.4.12 / 6.0.9 a browser connection must carry the page's token (so other
 * websites cannot connect), but a client that sends no Origin header (any
 * program on the network, with `vite --host`) needs none. The plugin refuses
 * older Vite versions and, by default, any request whose peer is not this machine.
 */
export const clientCode = `const KEY = Symbol.for(${JSON.stringify(SOURCE_WRITER_KEY)});
const announce = () => window.dispatchEvent(new Event(${JSON.stringify(SOURCE_WRITER_EVENT)}));
const hot = import.meta.hot;
if (hot && typeof window !== 'undefined') {
  const pending = new Map();
  let seq = 0;
  const prefix = Math.random().toString(36).slice(2, 8);
  const settle = (id, fn, value) => {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    clearTimeout(entry.timer);
    entry[fn](value);
  };
  const writer = {
    apply(request) {
      return new Promise((resolve, reject) => {
        const id = prefix + '-' + ++seq;
        const timer = setTimeout(() => settle(id, 'reject', new Error('the dev server did not answer')), ${TIMEOUT_MS});
        pending.set(id, { resolve, reject, timer });
        hot.send(${JSON.stringify(APPLY_EVENT)}, { id, request });
      });
    },
  };
  hot.on(${JSON.stringify(RESULT_EVENT)}, (reply) => {
    if (!reply || typeof reply.id !== 'string') return;
    if (typeof reply.error === 'string') settle(reply.id, 'reject', new Error(reply.error));
    else settle(reply.id, 'resolve', { results: reply.results, site: reply.site });
  });
  const connect = () => {
    if (globalThis[KEY] === writer) return;
    globalThis[KEY] = writer;
    announce();
  };
  hot.on('vite:ws:disconnect', () => {
    for (const id of [...pending.keys()]) settle(id, 'reject', new Error('the dev server disconnected'));
    if (globalThis[KEY] !== writer) return;
    delete globalThis[KEY];
    announce();
  });
  hot.on('vite:ws:connect', connect);
  connect();
}
`;
