// `dialkit`: DialKit's source writer for any dev setup without a DialKit plugin (the generic
// fallback; Vite, Next.js, webpack and Rspack have one-line plugins).
//
//   dialkit -- <dev command...>   Main form, put in the project's dev script ("dev": "dialkit -- webpack serve").
//                                 Starts the writer, runs the command with DIALKIT_WRITER="<port>:<token>" in its
//                                 environment, passes output and signals through, and exits when it exits.
//   dialkit                       Fallback: just the writer, until Ctrl-C. Nothing can hand the page a token
//                                 then, so it runs without one and accepts only one page origin: the first
//                                 that saves, or the one given with --origin.
//
// Options: --port <n>, --origin <url>, --root <dir> (default: the current directory), --no-save (or --save=false):
// no writer at all; with a command, just run it. DIALKIT_SAVE=0|false|off in the environment does the same and wins.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { WRITER_ENV, saveOffLine, saveOnLine, startSavedWriter, type Writer } from '../host';

const USAGE = `usage: dialkit [--no-save] [--port <n>] [--origin <url>] [--root <dir>] [-- <dev command...>]`;

function parse(argv: string[]) {
  const options: { port?: number; origin?: string; root: string; command: string[]; save?: boolean } = { root: process.cwd(), command: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) fail(`${arg} needs a value`);
      return v;
    };
    if (arg === '--') {
      options.command = argv.slice(i + 1);
      break;
    } else if (arg === '--port') {
      options.port = Number(value());
      if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) fail('--port must be a port number');
    } else if (arg === '--origin') options.origin = value();
    else if (arg === '--root') options.root = path.resolve(value());
    else if (arg === '--no-save') options.save = false;
    else if (arg === '--save') options.save = true;
    else if (arg.startsWith('--save=')) options.save = !/^(0|false|off|no)$/i.test(arg.slice(7));
    else if (arg === '-h' || arg === '--help') {
      console.log(USAGE);
      process.exit(0);
    } else fail(`unknown argument ${arg}\n${USAGE}`);
  }
  return options;
}

function fail(message: string): never {
  console.error(`[dialkit] ${message}`);
  process.exit(2);
}

async function main() {
  const options = parse(process.argv.slice(2));
  const wrapping = options.command.length > 0;
  let writer: Writer | null = null;
  try {
    writer = await startSavedWriter({ root: options.root, port: options.port, origin: options.origin, token: wrapping ? true : false, save: options.save, saveOptionName: '--no-save' });
  } catch (error) {
    // The dev command still runs: a missing writer only means no Save changes button.
    console.error(saveOffLine(`could not start the source writer: ${error instanceof Error ? error.message : error}`));
    if (!wrapping) process.exit(1);
  }

  if (!wrapping && !writer) process.exit(0); // saving is off: the line saying so is printed
  if (!wrapping) {
    console.log(saveOnLine(`source writer at http://127.0.0.1:${writer!.port} for ${options.root}`));
    console.log(`[dialkit] no token in this mode; it accepts ${options.origin ?? 'the first local page that saves'} only.`);
    console.log(`[dialkit] pages find it with ${WRITER_ENV}="${writer!.config}" (inlined by the bundler, or globalThis.${WRITER_ENV} = '${writer!.config}' in the page). Ctrl-C to stop.`);
    // The server is unref'd so it never holds a dev process open; here it is the process.
    const keepAlive = setInterval(() => {}, 1 << 30);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => {
      clearInterval(keepAlive);
      void writer!.close().then(() => process.exit(0));
    });
    return;
  }

  if (writer) console.log(saveOnLine(`source writer at http://127.0.0.1:${writer.port} for ${options.root}`));
  const [command, ...args] = options.command;
  const child = spawn(command, args, {
    stdio: 'inherit',
    // Off means off: an inherited DIALKIT_WRITER (a wrapper around a wrapper) is dropped too.
    env: writer ? { ...process.env, [WRITER_ENV]: writer.config } : Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== WRITER_ENV)),
    // npm scripts on Windows run .cmd shims, which need a shell.
    shell: process.platform === 'win32',
  });
  // Ctrl-C reaches the whole foreground process group, the child included; a signal sent to this process alone
  // (a process manager, `kill`) is passed on. Either way this process waits for the child and exits with it.
  const forward = (signal: NodeJS.Signals) => () => {
    if (child.exitCode === null && child.signalCode === null) child.kill(signal);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, forward(signal));
  child.on('error', (error) => {
    console.error(`[dialkit] could not run ${command}: ${error.message}`);
    process.exit(127);
  });
  child.on('exit', (code, signal) => {
    void writer?.close();
    if (signal) {
      // Exit the way the child did, so shells and process managers see the same thing.
      process.removeAllListeners(signal);
      process.kill(process.pid, signal);
    } else process.exit(code ?? 0);
  });
}

void main();
