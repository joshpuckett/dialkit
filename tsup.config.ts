import { defineConfig } from 'tsup';
import { solidPlugin } from 'esbuild-plugin-solid';
import { execFileSync } from 'node:child_process';

// The Svelte and Lit entries import a generated copy of the theme, so it must exist first (also under --watch).
execFileSync(process.execPath, ['scripts/gen-theme-css.js'], { stdio: 'inherit' });

const externalPackageStorePlugin = {
  name: 'external-package-store',
  setup(build: { onResolve: (options: { filter: RegExp }, callback: () => { path: string; external: boolean }) => void }) {
    build.onResolve({ filter: /^(\.\.?\/)+store\/DialStore$/ }, () => ({
      path: 'dialkit/store',
      external: true,
    }));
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

export default defineConfig([
  // Store build. Framework entries bundle their own copy of the store code, and
  // pageSingleton (store/shared.ts) makes every copy use the same instance.
  {
    entry: { index: 'src/store/DialStore.ts' },
    outDir: 'dist/store',
    format: ['esm', 'cjs'],
    dts: true,
    splitting: false,
    sourcemap: true,
  },
  // Framework-neutral timeline runtime. Svelte consumes this as a package
  // subpath because svelte-package preserves imports instead of bundling it.
  {
    entry: { index: 'src/timeline/index.ts' },
    outDir: 'dist/timeline',
    format: ['esm', 'cjs'],
    dts: true,
    splitting: false,
    sourcemap: true,
    esbuildPlugins: [externalPackageStorePlugin],
  },
  // Shared modules referenced by the packaged Svelte components.
  {
    entry: {
      icons: 'src/icons.ts',
      'copy-instruction': 'src/copy-instruction.ts',
      'dropdown-position': 'src/dropdown-position.ts',
      'panel-drag': 'src/panel-drag.ts',
      'panel-size': 'src/panel-size.ts',
      'color-control': 'src/color-control.ts',
      'image-control': 'src/image-control.ts',
      'dial-pad-control': 'src/dial-pad-control.ts',
      'dial-pad': 'src/dial-pad.ts',
      'easing-control': 'src/easing-control.ts',
      'easing-geometry': 'src/easing-geometry.ts',
      'control-keyboard': 'src/control-keyboard.ts',
      'dropdown-keyboard': 'src/dropdown-keyboard.ts',
      'text-autosize': 'src/text-autosize.ts',
      'shortcut-utils': 'src/shortcut-utils.ts',
      'pointer-gesture': 'src/pointer-gesture.ts',
      'version-gallery': 'src/version-gallery.ts',
      'dom-root': 'src/dom-root.ts',
      'truncated-title': 'src/truncated-title.ts',
      'source-actions': 'src/source-actions.ts',
    },
    format: ['esm'],
    dts: true,
    splitting: false,
    sourcemap: true,
    esbuildPlugins: [externalPackageStorePlugin],
  },
  // Dependency-free DOM adapter, including a single script for plain HTML.
  {
    entry: { index: 'src/vanilla/index.ts' },
    outDir: 'dist/vanilla',
    format: ['esm', 'cjs'],
    dts: true,
    splitting: false,
    sourcemap: true,
  },
  {
    entry: { browser: 'src/vanilla/index.ts' },
    outDir: 'dist/vanilla',
    format: ['iife'],
    globalName: 'DialKit',
    define: { 'import.meta': '{}' },
    splitting: false,
    sourcemap: true,
  },
  // React build
  {
    entry: ['src/index.ts'],
    format: ['esm', 'cjs'],
    dts: true,
    splitting: false,
    sourcemap: true,
    external: ['react', 'react-dom', 'motion'],
    esbuildOptions(options) {
      options.banner = {
        js: '"use client";',
      };
    },
    onSuccess: 'node scripts/copy-styles.mjs',
  },
  // Solid build
  {
    entry: { index: 'src/solid/index.ts' },
    outDir: 'dist/solid',
    format: ['esm'],
    dts: {
      compilerOptions: {
        jsx: 'preserve',
        jsxImportSource: 'solid-js',
      },
    },
    splitting: false,
    sourcemap: true,
    external: ['solid-js', 'solid-js/web', 'solid-js/store', 'motion'],
    tsconfig: 'tsconfig.solid.json',
    esbuildPlugins: [solidPlugin()],
  },
  // Vue build
  {
    entry: { index: 'src/vue/index.ts' },
    outDir: 'dist/vue',
    format: ['esm'],
    dts: true,
    splitting: false,
    sourcemap: true,
    external: ['vue', 'motion-v'],
    tsconfig: 'tsconfig.vue.json',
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
  // Lit build: ESM only, Lit itself stays external.
  {
    entry: { index: 'src/lit/index.ts' },
    outDir: 'dist/lit',
    format: ['esm'],
    dts: true,
    splitting: false,
    sourcemap: true,
    external: [/^lit(\/|$)/, /^@lit\//, /^lit-html(\/|$)/, /^lit-element(\/|$)/],
    tsconfig: 'tsconfig.lit.json',
  },
]);
