// The standalone writer's source host: the project's files on disk, never paths from the page.
// The rules for which files may be read or written, and the save itself, are the shared ones
// (src/host/shared.ts, also behind dialkit/vite). What is particular to this host:
//   - candidates come from a capped directory walk under root (no module graph here);
//   - a relative import resolves Node/TypeScript style, and a non-relative one through the
//     project's tsconfig.json / jsconfig.json `paths` and `baseUrl` (`@/components/x`, the
//     Next.js default). Whatever resolves still has to pass the project-file rules.
import fs from 'node:fs';
import path from 'node:path';
import { SOURCE_FILE, UNSUPPORTED_SOURCE, createSourceHost, isObj, projectFiles, type WritingHost } from '../host/shared';

/** Walk limits: a request never lists more than this, however large the project is. */
const WALK = { files: 20_000, depth: 40 };
/** Build output and caches by convention; dot-directories and node_modules are skipped everywhere. */
const OUTPUT_DIRS: ReadonlySet<string> = new Set(['dist', 'build', 'out', 'coverage', 'storybook-static']);
/** Extensions tried for an extensionless import, in Node/TypeScript order. */
const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte'];

export interface FsHostOptions {
  /** Extra directories (relative to root) never read or written: a custom build output, say. */
  exclude?: string[];
}

export function createFsHost(root: string, options: FsHostOptions = {}): WritingHost {
  const files = projectFiles({ root, exclude: options.exclude, skipNames: OUTPUT_DIRS });
  let walked: { sources: string[]; unsupported: string[] } | null = null;
  // Every source file under root, without following directory symlinks (a link may point outside root or loop);
  // file symlinks are listed and then judged on their real path by the project-file rules.
  const walk = () => {
    if (walked) return walked;
    const found = { sources: [] as string[], unsupported: [] as string[] };
    let count = 0;
    const visit = (dir: string, depth: number) => {
      if (count >= WALK.files || depth > WALK.depth) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (count >= WALK.files) return;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!files.skipDir(entry.name) && !files.isExcluded(full)) visit(full, depth + 1);
        } else if (entry.isFile() || entry.isSymbolicLink()) {
          if (SOURCE_FILE.test(entry.name)) (count++, found.sources.push(full));
          else if (UNSUPPORTED_SOURCE.test(entry.name)) (count++, found.unsupported.push(full));
        }
      }
    };
    visit(files.realRoot, 0);
    return (walked = found);
  };
  const firstFile = (base: string) => fileCandidates(base).find((file) => files.isProjectFile(file)) ?? null;
  let aliases: PathAliases | undefined;
  return createSourceHost(files, {
    candidates: () => walk().sources,
    unsupported: () => walk().unsupported,
    resolve(specifier, importer) {
      const clean = specifier.split(/[?#]/)[0];
      if (clean.startsWith('.')) return firstFile(path.resolve(path.dirname(importer), clean));
      if (clean.startsWith('/')) return firstFile(path.join(files.realRoot, clean));
      aliases ??= readPathAliases(root);
      for (const base of aliasTargets(aliases, clean)) {
        const file = firstFile(base);
        if (file) return file;
      }
      return null;
    },
  });
}

/** What an import of `base` may mean on disk: as written, with an extension, as a directory index, TS's `.js` for `.ts`. */
function fileCandidates(base: string): string[] {
  const tries = [base, ...EXTENSIONS.map((ext) => base + ext), ...EXTENSIONS.map((ext) => path.join(base, 'index' + ext))];
  const js = /\.(m|c)?jsx?$/.exec(base);
  if (js) {
    const stem = base.slice(0, -js[0].length);
    const flavour = js[1] ?? '';
    tries.push(`${stem}.${flavour}ts`, `${stem}.${flavour}tsx`, `${stem}.tsx`);
  }
  return tries;
}

// ---------- tsconfig.json / jsconfig.json paths ----------

interface PathAliases {
  /** Absolute; bare specifiers also resolve against it, as TypeScript does. */
  baseUrl?: string;
  paths?: Record<string, unknown>;
  /** Where `paths` targets are relative to without a baseUrl: the directory of the config that set them. */
  pathsDir?: string;
}

/** The project's own config only (root/tsconfig.json, else root/jsconfig.json), following relative `extends`. */
function readPathAliases(root: string): PathAliases {
  for (const name of ['tsconfig.json', 'jsconfig.json']) {
    const file = path.join(root, name);
    if (fs.existsSync(file)) return compilerPaths(file, 0);
  }
  return {};
}

function compilerPaths(file: string, depth: number): PathAliases {
  let json: unknown;
  try {
    json = parseJsonc(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
  if (!isObj(json)) return {};
  const dir = path.dirname(file);
  let out: PathAliases = {};
  // Relative `extends` only: a package's base config (`@tsconfig/next`) holds no project paths.
  const parents = (Array.isArray(json.extends) ? json.extends : [json.extends]).filter((ext): ext is string => typeof ext === 'string' && ext.startsWith('.'));
  for (const ext of parents) {
    const parent = path.resolve(dir, ext);
    const target = fs.existsSync(parent) ? parent : `${parent}.json`;
    if (depth < 5 && fs.existsSync(target)) out = { ...out, ...compilerPaths(target, depth + 1) };
  }
  const options = isObj(json.compilerOptions) ? json.compilerOptions : {};
  if (typeof options.baseUrl === 'string') out.baseUrl = path.resolve(dir, options.baseUrl);
  if (isObj(options.paths)) out = { ...out, paths: options.paths, pathsDir: dir };
  return out;
}

/** Where a non-relative specifier may point: matching `paths` patterns (longest prefix first), then baseUrl. */
function aliasTargets(aliases: PathAliases, specifier: string): string[] {
  const out: string[] = [];
  const base = aliases.baseUrl ?? aliases.pathsDir;
  if (aliases.paths && base) {
    const matches: Array<{ prefix: number; targets: string[] }> = [];
    for (const [pattern, targets] of Object.entries(aliases.paths)) {
      if (!Array.isArray(targets)) continue;
      const star = pattern.indexOf('*');
      let captured: string | null = null;
      if (star < 0) captured = pattern === specifier ? '' : null;
      else {
        const prefix = pattern.slice(0, star);
        const suffix = pattern.slice(star + 1);
        if (specifier.length >= prefix.length + suffix.length && specifier.startsWith(prefix) && specifier.endsWith(suffix)) captured = specifier.slice(prefix.length, specifier.length - suffix.length);
      }
      if (captured === null) continue;
      const value = captured;
      matches.push({
        prefix: star < 0 ? Infinity : star,
        targets: targets.filter((t): t is string => typeof t === 'string').map((t) => path.resolve(base, t.replace('*', value))),
      });
    }
    matches.sort((a, b) => b.prefix - a.prefix);
    for (const match of matches) out.push(...match.targets);
  }
  if (aliases.baseUrl) out.push(path.resolve(aliases.baseUrl, specifier));
  return out;
}

/** JSON with comments and trailing commas, as tsconfig.json allows. */
function parseJsonc(text: string): unknown {
  let out = '';
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === ',' && /^\s*[}\]]/.test(text.slice(i + 1).replace(/^(\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/, ''))) {
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return JSON.parse(out.replace(/^﻿/, ''));
}
