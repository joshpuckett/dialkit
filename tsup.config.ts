import { defineConfig } from 'tsup';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, sep } from 'node:path';
import { solidPlugin } from 'esbuild-plugin-solid';

// The Svelte and Lit entries import a generated copy of the theme, so it must exist first (also under --watch).
execFileSync(process.execPath, ['scripts/gen-theme-css.js'], { stdio: 'inherit' });

// Solid's JSX compiles through its own Babel preset. Only the Solid adapter's files:
// the React adapter's JSX is esbuild's.
const solidJsx = {
  name: 'solid-jsx',
  setup(build: Parameters<ReturnType<typeof solidPlugin>['setup']>[0]) {
    return solidPlugin().setup({
      ...build,
      onLoad: (_options, callback) => build.onLoad({ filter: /[\\/]src[\\/]solid[\\/].*\.[tj]sx$/ }, callback),
    });
  },
};

// The Node entries import the shared Save changes module as `../host`; it stays a separate file,
// in the same format as the importing build.
const nodeHostExternal = {
  name: 'node-host-external',
  setup(build: { initialOptions: { format?: string }; onResolve: (options: { filter: RegExp }, callback: () => { path: string; external: boolean }) => void }) {
    const ext = build.initialOptions.format === 'cjs' ? 'cjs' : 'js';
    build.onResolve({ filter: /^\.\.\/host$/ }, () => ({ path: `../host/index.${ext}`, external: true }));
  },
};

// Every browser entry. They build together with code splitting, so the store, the
// timeline runtime and the plain renderer exist once in dist (chunk-*.js) and each
// entry is only its own glue. `dialkit/store`, `dialkit/timeline` and `dialkit/vanilla`
// are also what the packaged Svelte components import.
const esmEntries = {
  index: 'src/index.ts',
  'store/index': 'src/store/DialStore.ts',
  'timeline/index': 'src/timeline/index.ts',
  'vanilla/index': 'src/vanilla/index.ts',
  'solid/index': 'src/solid/index.ts',
  'vue/index': 'src/vue/index.ts',
  'lit/index': 'src/lit/index.ts',
};
// The entries that also ship CommonJS.
const cjsEntries = {
  index: esmEntries.index,
  'store/index': esmEntries['store/index'],
  'timeline/index': esmEntries['timeline/index'],
  'vanilla/index': esmEntries['vanilla/index'],
};
const frameworkExternals = [
  'react', 'react-dom', /^react\//, /^react-dom\//,
  'solid-js', /^solid-js\//,
  'vue',
  /^lit(\/|$)/, /^@lit\//, /^lit-html(\/|$)/, /^lit-element(\/|$)/,
];
/** Type declarations for one entry, checked with that adapter's own tsconfig. */
const declarations = (entry: Record<string, string>, tsconfig?: string, compilerOptions?: Record<string, string>, formats: ('esm' | 'cjs')[] = ['esm']) => ({
  entry,
  format: formats,
  dts: compilerOptions ? { only: true, compilerOptions } : { only: true },
  ...(tsconfig ? { tsconfig } : {}),
});

export default defineConfig([
  {
    entry: esmEntries,
    format: ['esm'],
    splitting: true,
    sourcemap: true,
    external: frameworkExternals,
    esbuildPlugins: [solidJsx],
    // Runs after the chunks are written: stylesheets, and the React entry's "use client".
    onSuccess: 'node scripts/copy-styles.mjs && node scripts/mark-client-entry.mjs',
  },
  {
    entry: cjsEntries,
    format: ['cjs'],
    splitting: true,
    // Split CommonJS is compiled as modules first, so `import.meta` must be gone before then.
    define: { 'import.meta': '{}' },
    sourcemap: true,
    external: frameworkExternals,
    // tsup's split CommonJS pass inserts absolute output paths into both
    // file and sources. Keep source indices, contents and mappings intact.
    plugins: [{
      name: 'relative-cjs-maps',
      async buildEnd({ writtenFiles }) {
        for (const { name } of writtenFiles) {
          if (!name.endsWith('.cjs.map')) continue;
          const map = JSON.parse(await readFile(name, 'utf8'));
          const portable = (path: string) => isAbsolute(path)
            ? relative(dirname(name), path).split(sep).join('/')
            : path;
          if (map.file) map.file = portable(map.file);
          map.sources = map.sources.map(portable);
          await writeFile(name, JSON.stringify(map));
        }
      },
    }],
    onSuccess: 'node scripts/mark-client-entry.mjs',
  },
  declarations({ index: esmEntries.index, 'store/index': esmEntries['store/index'], 'timeline/index': esmEntries['timeline/index'], 'vanilla/index': esmEntries['vanilla/index'] }, undefined, undefined, ['esm', 'cjs']),
  declarations({ 'solid/index': esmEntries['solid/index'] }, 'tsconfig.solid.json', { jsx: 'preserve', jsxImportSource: 'solid-js' }),
  declarations({ 'vue/index': esmEntries['vue/index'] }, 'tsconfig.vue.json'),
  declarations({ 'lit/index': esmEntries['lit/index'] }, 'tsconfig.lit.json'),
  // Dependency-free single script for plain HTML.
  {
    entry: { browser: 'src/vanilla/index.ts' },
    outDir: 'dist/vanilla',
    format: ['iife'],
    globalName: 'DialKit',
    define: { 'import.meta': '{}' },
    splitting: false,
    sourcemap: true,
  },
  // Save changes, Node side. dist/host holds the source rewriter (with the parser bundled, so users
  // install nothing more), the shared host rules and the standalone writer, once. The entries users
  // import (dialkit/vite, dialkit/next, dialkit/webpack, dialkit/writer) and the `dialkit` CLI are
  // thin and load it from there (nodeHostExternal). Node only, dev server only.
  {
    entry: { 'host/index': 'src/host/index.ts' },
    format: ['esm', 'cjs'],
    platform: 'node',
    target: 'node18',
    dts: false,
    splitting: false,
    sourcemap: true,
    noExternal: ['@babel/parser'],
    tsconfig: 'tsconfig.vite.json',
  },
  {
    entry: {
      'vite/index': 'src/vite/index.ts',
      'next/index': 'src/next/index.ts',
      'webpack/index': 'src/webpack/index.ts',
      'writer/index': 'src/writer/index.ts',
    },
    format: ['esm', 'cjs'],
    platform: 'node',
    target: 'node18',
    dts: true,
    splitting: false,
    sourcemap: true,
    external: ['vite'],
    noExternal: ['magic-string'],
    tsconfig: 'tsconfig.vite.json',
    esbuildPlugins: [nodeHostExternal],
  },
  {
    entry: { 'writer/cli': 'src/writer/cli.ts' },
    format: ['esm'],
    platform: 'node',
    target: 'node18',
    splitting: false,
    sourcemap: true,
    tsconfig: 'tsconfig.vite.json',
    banner: { js: '#!/usr/bin/env node' },
    esbuildPlugins: [nodeHostExternal],
  },
]);
