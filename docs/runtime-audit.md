# DialKit v3 runtime audit

The biggest cost of an edit was the work repeated by each subscriber. Moving one slider could walk the whole config, compare every control twice, serialize the entire panel for the thumbnail watcher, and rewrite every version card. The store-only benchmark missed most of that work.

## Packaged V3 in six mini apps

On December 14, 2026 the Bloom poster took **8.4 → 6.6 ms** for 1,000 React radius edits. Adding 1,000 unrelated sliders increased the baseline to 78.6 ms and the packaged build to 7.0 ms. The improvement depends on panel size. An ordinary poster edit was 1.2–1.9× faster across these apps.

Each cell gives the median time in milliseconds for 1,000 updates, before → after. The initial build used the working tree's 2.3.0 package with the weekend V3 renderer and styles from the release demo. The second used only the 3.0.0 tarball for DialKit code and styles. Both mounted the same production app, poster artwork, controls, version strip and timeline.

| Framework | Poster | +250 sliders | +1,000 sliders | Speedup at +1,000 |
| --- | ---: | ---: | ---: | ---: |
| React | 8.4 → 6.6 | 23.8 → 6.3 | 78.6 → 7.0 | 11.2× |
| Solid | 12.0 → 6.3 | 59.1 → 6.2 | 213.2 → 6.2 | 34.4× |
| Vue | 7.4 → 5.6 | 24.0 → 5.5 | 80.2 → 5.9 | 13.6× |
| Svelte | 9.7 → 7.9 | 25.9 → 7.6 | 82.2 → 8.5 | 9.7× |
| Lit | 6.9 → 4.8 | 21.4 → 4.5 | 76.7 → 5.0 | 15.3× |
| Plain JavaScript | 8.2 → 4.7 | 22.8 → 4.7 | 78.4 → 5.2 | 15.1× |

Headless Chrome 159.0.8154.59 ran one warm-up and seven samples per cell with persistence disabled. Each edit had to update both the slider's accessible value and the poster's inline radius before the next write. This measures JavaScript and DOM updates, including framework work. It excludes browser layout, paint, real pointer latency and regeneration of artwork for unrelated controls. The extra sliders are in groups of 25.

The poster measurements used a local launch demo. For a repeatable comparison using only repository files, run the standalone benchmark below.

## Earlier standalone measurements

These are median milliseconds per batch on macOS arm64 in headless Chrome 159.0.8154.59. The baseline was the browser bundle at `07ece3f`. Both runs used the same benchmark and styles. Lower is faster.

| Workload | Operations | Before | After |
| --- | ---: | ---: | ---: |
| Slider, 25 controls | 1,000 | 13.5 | 2.4 |
| Slider, 250 controls | 1,000 | 68.3 | 3.1 |
| Slider, 1,000 controls | 1,000 | 323.0 | 5.2 |
| Slider, 250 controls with local storage | 1,000 | 97.2 | 35.7 |
| Seek, 100 clips with one property each | 1,000 | 5.3 | 5.0 |
| Seek, 100 clips with eight properties each | 1,000 | 41.7 | 19.6 |
| Edit one clip, 100 clips with one property each | 200 | 18.4 | 4.0 |
| Edit one clip, 100 clips with eight properties each | 200 | 80.9 | 31.3 |

The panel has six versions, folders of 25 sliders, a subscriber reading resolved values and a stub writer to exercise the Save button. The timeline has a mounted dock, a subscriber and shared cubic Bézier timing within each clip. Each test warms up once and takes the median of seven runs. Assertions check the final values, slider DOM and persisted state.

These measurements cover synchronous JavaScript and DOM updates in the plain JavaScript bundle. The other adapters share the renderer, store and timeline engine. Their own reactivity costs, application renders, input latency, layout and paint need separate measurements. The single-property seek difference is too small to draw a conclusion. The standalone bundle grew by 808 bytes after gzip.

To repeat the comparison, save the baseline's `dist/vanilla/browser.global.js` before rebuilding. With Playwright and Chrome available, run the following commands from the checkout containing the benchmark. Set `DIALKIT_PLAYWRIGHT` to the path to Playwright's `index.mjs` if needed.

```sh
npm run build
node scripts/benchmark-browser.mjs /path/to/baseline/browser.global.js
node scripts/benchmark-browser.mjs
node --import tsx scripts/benchmark-store.mjs
```

## What changed and what must stay true

- **Publication.** A valid batch publishes once, after coercion. An unchanged write publishes nothing. Snapshots keep their identity between changes. Treat returned snapshots as read-only, since unchanged folders can be shared. Incoming transition objects and their easing arrays are copied so editing the input cannot rewrite history.
- **Incremental reads.** Each publication carries a revision. A subscriber that saw the immediately preceding revision of the same values record can visit just the edited paths. A missed notification, nested write, reset, version switch or config change can fall back to a full read. Bundled adapters share revisions on the same page.
- **Snapshot copies.** The store copies a public flat snapshot on its first read per revision. Resolved values copy each changed folder once and share unchanged folders. Solid keeps its own mutable values and batches changes to the affected leaves. Vue also updates only the affected paths.
- **Versions and Save.** The selected version and source defaults have separate sets of changed paths. A slider edit marks its thumbnail stale without mutating the gallery DOM. Captures still record serialized values for validation after a reload. Group reset buttons reflect only unlocked, edited controls.
- **Playback.** A track selects one step and samples its curve once for all its properties. At an exact boundary the next step applies. Held properties, independent delays, spring tails and continuous loop phase must survive seeking and edits. The compiler and dock share a clip index and match complete path segments. A scrub takes ownership before notifying listeners and releases playback only after the final hold ends.
- **Lifecycle.** Same-task remounts can restore tuning. A later unretained mount starts fresh. Removing shortcuts through a binding clears the previous registration. Subscriber exceptions are isolated so one failing timeline observer cannot prevent the next from seeing the frame.

## Remaining costs

1. **Persistence is synchronous.** Saved defaults and version metadata are reused during a drag. Every changed write still serializes the current values and updates web storage so reloads and other tabs see the edit.
2. **Full snapshot reads cost more on large panels.** A subscriber that requests every flat snapshot pays for a copy on each publication. Large flat folders also need new resolved objects when a child changes.
3. **Application work can dominate playback.** Recreating a large inline config can require a full comparison. Reusing a stable config avoids this in React. Drawing to a canvas or forcing layout on every edit can also outweigh the cost of DialKit's updates.

Run `npm test` for the store and timeline invariants. The [browser checks](../CONTRIBUTING.md#browser-checks) exercise the packaged adapters. The plain JavaScript integration test also checks that an ordinary edit produces zero gallery mutations.
