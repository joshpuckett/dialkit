# Contributing to DialKit

Thanks for contributing.

## Development setup

1. Fork and clone the repo.
2. Install dependencies with `npm i`.
3. Run `npm test`, `npm run typecheck` and `npm run build` before opening a PR.

## Runtime performance

`npm test` checks the store, bindings and timeline without a browser. After a build, use `node scripts/benchmark-browser.mjs` for mounted controls and timelines. See the [runtime audit](docs/runtime-audit.md) for the comparison method, measured costs and invariants.

## Browser checks

These checks use the built package. Install Playwright, Chrome and Playwright’s WebKit browser. Set `DIALKIT_PLAYWRIGHT` to Playwright’s `index.mjs` path if it lives outside the project.

Build and serve the disposable test fixtures in one terminal.

```sh
npm run build
node scripts/build-control-fixtures.mjs
node scripts/build-toolbar-fixtures.mjs
python3 -m http.server 3011 --bind 127.0.0.1 --directory .toolbar-fixtures
```

Run the checks from the project root in another terminal.

```sh
node scripts/test-controls-browser.mjs
DIALKIT_BROWSER=webkit node scripts/test-controls-browser.mjs
node scripts/test-toolbar-browser.mjs
node scripts/test-timeline-zoom-browser.mjs
node scripts/test-versions-browser.mjs
node scripts/test-vanilla-browser.mjs
```

The six adapters exercise live edits, resets, version thumbnails, keyboard controls, the timeline and pointer-centered zoom. The plain JavaScript test also loads the standalone bundle from disk and checks shortcuts, persistence, locks and cleanup. Override the server URL with `DIALKIT_FIXTURE_URL`.

For sticky headers, open [the multi-panel fixture](http://127.0.0.1:3011/control-fixtures/react.html?multiple&scroll). Scroll through both sections. The root header stays visible, each section’s title and toolbar pin below it, and the next section pushes the previous one away. Append `&inline` to test an embedded panel.

Collapse the second section, scroll the first to its top, then collapse it. The version/copy toolbar should fold with the properties, and the visible panel should start shrinking on the same frame, even when its contents exceed the viewport. The bottom edge stays fixed by default; append `&position=top-right` to check that the top edge stays fixed instead. Controls remain opaque and the title rows remain visible, with no empty intermediate panel.

Also collapse both sections while scrolled down, reverse a collapse before it finishes, and toggle the other section during a collapse. Each transition should continue from its current size and settle without a delayed scroll reset.

## Project notes

- `src/styles/theme.css` is copied to `dist/styles.css` during build via `tsup` `onSuccess`.
- `ButtonGroup` actions should remain vertically stacked.

## Pull request guidelines

- Keep PRs single-responsibility and small.
- Include a short summary of what changed and why.
- Add validation notes (for example: `npm run typecheck`, `npm run build`).
- Update `README.md` when behavior or API docs change.
