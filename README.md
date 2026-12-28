# DialKit

Tune your interface while it runs. Drag a slider to change a corner radius, edit a gradient, or scrub an animation. Compare versions, then save the values you like back to your code.

[Live demo](https://dialkit.dev/#demo) · [Quick start](#quick-start) · [Controls](#controls) · [Save changes](#save-changes) · [Timeline](#timeline) · [API reference][api] · [Agent guide](https://dialkit.dev/agent)

![Bloom poster with three color versions in the DialKit panel](./docs/dialkit-bloom.png)

## Quick start

Install DialKit 3 with your project’s package manager.

```sh
npm install dialkit@3
```

Mount one root for the app. Use the component’s current values as defaults, then bind the returned values to its styles or animation.

### React

```tsx
"use client"

import { DialRoot, useDialKit } from "dialkit"
import "dialkit/styles.css"

export default function App() {
  const values = useDialKit("Card", {
    radius: [24, 0, 64],
    color: "#a78bfa",
  })

  return (
    <>
      <div style={{ padding: 24, borderRadius: values.radius, background: values.color }}>
        Card
      </div>
      <DialRoot />
    </>
  )
}
```

Start your dev server. In **Card**, drag **Radius** or click the **Color** swatch. The card should update as you edit. Keep `"use client"` in the Next.js App Router.

### Frameworks

All six adapters share the same control definitions. [See the setup code for your framework](https://dialkit.dev/#usage).

| Framework | Import from | Register a panel | Read the radius |
| --- | --- | --- | --- |
| React 18+ | `dialkit` | `const values = useDialKit("Card", config)` | `values.radius` |
| Solid 1.6+ | `dialkit/solid` | `const values = createDialKit("Card", config)` | `values().radius` |
| Svelte 5.8+ | `dialkit/svelte` | `const values = createDialKit("Card", config)` | `values.radius` |
| Vue 3.3+ | `dialkit/vue` | `const values = useDialKit("Card", config)` | `values.value.radius` in script, `values.radius` in templates |
| Lit 3+ | `dialkit/lit` | `dial = new DialKitController(this, "Card", config)` | `this.dial.values.radius` |
| JavaScript | `dialkit/vanilla` | `const dial = createDialKit("Card", config)` | `dial.values.radius` |

React, Solid and Vue use `<DialRoot />` and `dialkit/styles.css`. Svelte’s `<DialRoot />` and Lit’s `<dialkit-root>` include styles.

### Plain JavaScript

For an existing `<div id="card">Card</div>` in a bundled app, subscribe to updates.

```js
import { createDialKit, createDialRoot } from "dialkit/vanilla"
import "dialkit/vanilla/styles.css"

const card = document.querySelector("#card")
card.style.background = "#a78bfa"
card.style.padding = "24px"
const root = createDialRoot()
const dial = createDialKit("Card", { radius: [24, 0, 64] })

dial.subscribe(values => {
  card.style.borderRadius = values.radius + "px"
})
```

The callback runs immediately and on each edit. Call `dial.destroy()` and `root.destroy()` on teardown. Without a bundler, load `dist/vanilla/styles.css` and `dist/vanilla/browser.global.js` from the package and use `window.DialKit`.

## Controls

Keys become labels. Read values by the same keys, including nested folders. A number creates a slider with an inferred range. Use `[default, min, max, step?]` to set the slider bounds.

| Control | Config entry | Result |
| --- | --- | --- |
| Slider | `radius: [24, 0, 64, 1]` | Number |
| Toggle | `visible: true` | Boolean |
| Text | `title: "Bloom"` | String |
| Select | `layout: { type: "select", options: ["stack", "grid"] }` | Selected string |
| Color or gradient | `fill: "linear-gradient(120deg, #283568, #ffce82)"` | CSS background |
| Image | `cover: { type: "image", options: ["/cover.jpg"] }` | URL, data URL or `""` |
| Pad | `position: { type: "pad" }` | `{ x, y }` |
| Range | `fade: { type: "range", default: [20, 80] }` | Ordered pair |
| Angle | `tilt: { type: "angle", default: 35 }` | Degrees |
| Vector | `scale: { type: "vector", default: [1, 1, 1], linked: true }` | 2–4 numbers, matching `default` |
| Anchor | `origin: { type: "anchor", default: "center" }` | CSS position |
| Stepper | `count: { type: "stepper", min: 1, max: 8 }` | Integer |
| Seed | `pattern: { type: "seed", default: 42 }` | Randomizable integer |
| Progress | `travel: { type: "progress", duration: 2 }` | 0–1 with playback |
| Monitor | `scroll: { type: "monitor", read: () => window.scrollY }` | Read-only graph, omitted from values |
| Path | `trail: { type: "path" }` | SVG path string |
| Spring | `enter: { type: "spring", visualDuration: 0.5, bounce: 0.2 }` | `TransitionConfig` |
| Easing | `exit: { type: "easing", duration: 0.6, ease: [0.25, 0.1, 0.25, 1] }` | `TransitionConfig` |
| Action | `replay: { type: "action" }` | Calls `onAction("replay")` |
| Folder | `shadow: { blur: [12, 0, 40], _collapsed: true }` | `values.shadow.blur` |

- A vector returns one number per axis. Use `default: [1, 1]` for 2D scale (XY), `[1, 1, 1]` for 3D (XYZ), or four values for XYZW. Set `linked: true` to scale proportionally.
- Bind fills to `background` so gradients work. For text color, use `{ type: "color", allowGradient: false }`.
- Pair a [path][paths] with progress to animate along a curve. Set `canvas: "#stage"` to draw directly on a positioned element.
- In TypeScript, import `DialConfig` from your adapter and use `satisfies DialConfig` on a separate config object.

See the [interactive controls](https://dialkit.dev/#api) or the [API reference][api] for gestures, defaults and options.

## Panels and versions

The panel opens at the top right. Use `position` to move it or `mode="inline"` to embed it in your layout. In inline mode, scrolling over the controls can scroll the surrounding page or container. Both the panel and timeline default to dark mode. Set `theme="light"` for light mode or `theme="system"` to follow the system preference.

Pass options as the third argument to the hook or factory, or after the config in Lit.

```tsx
const values = useDialKit("Card", {
  radius: [24, 0, 64],
  replay: { type: "action" },
}, {
  id: "card",
  persist: true,
  shortcuts: { radius: { key: "r" } },
  onAction: path => console.log(path),
})
```

- Hold **R** and scroll to adjust Radius. On a focused slider, use the arrow keys or press Enter to type.
- Hover a label to lock a control. Hover a folder to randomize it or reset it to its defaults. Both skip locked controls and keep the selected version.
- **New version** moves your edits into a new version. Switching thumbnails directly keeps edits with the version you leave. Double-click a thumbnail to rename it. **All versions** opens the grid.
- A stable `id` keeps values across remounts. Add [`persist: true`][storage] to keep values, versions and thumbnails across reloads.

For edits from code, use `useDialKitController` in React or Vue and `createDialKitController` in Solid or Svelte. Lit and plain JavaScript already use controllers. Call `dial.setValue("radius", 32)` or `dial.setValues({ radius: 32, color: "#283568" })`. Treat [controller snapshots][controllers] as read-only.

## Save changes

**Copy** puts a prompt with the current values on the clipboard. It works without a plugin.

**Save** writes changes from the selected version back to your panel or timeline config. Add the helper to your existing config and restart the dev server.

| Build tool | Import | Setup |
| --- | --- | --- |
| Vite | `import { dialkit } from "dialkit/vite"` | Add `dialkit()` to `plugins` |
| Nuxt or Astro | `import { dialkit } from "dialkit/vite"` | Add `dialkit()` to `vite.plugins` |
| Next.js 15 or 16 | `import { withDialKit } from "dialkit/next"` | `export default withDialKit(nextConfig)` |
| webpack or Rspack | `import { dialkit } from "dialkit/webpack"` | Add `dialkit()` to `plugins` in development mode |

Save is disabled until a value differs from your code. DialKit copies a prompt for edits it can’t write. [Setup and troubleshooting][save]

## Timeline

Mount one `DialTimeline` dock and bind each clip’s `current` values to your UI. The dock works independently of `DialRoot`.

```tsx
"use client"

import { DialTimeline, useDialTimeline } from "dialkit"
import "dialkit/styles.css"

export default function Card() {
  const timeline = useDialTimeline("Card", {
    enter: {
      at: 0,
      duration: 0.7,
      from: { y: 24, opacity: 0 },
      to: { y: 0, opacity: 1 },
      transition: { type: "spring", bounce: 0.2 },
    },
  })
  const { y, opacity } = timeline.enter.current

  return (
    <>
      <div style={{ opacity, transform: `translateY(${y}px)` }}>Card</div>
      <DialTimeline />
    </>
  )
}
```

Times are in seconds. Drag a clip to move it, drag its edges to resize it, or click to edit the curve. The panel’s speed button cycles through 100%, 25% and 5% for timelines and progress controls without changing saved durations.

Use `play()`, `pause()`, `replay()` and `seek(seconds)` for playback. The [timeline guide][timeline] covers all six adapters, sequences, tracks and loops.

## Production

Framework adapters hide the editor when they detect a production build. Plain JavaScript shows it by default. Set `productionEnabled` on the root and dock to override this. Hiding the editor leaves bindings and playback running.

[Contributing](https://github.com/joshpuckett/dialkit/blob/main/CONTRIBUTING.md) · [MIT license](https://github.com/joshpuckett/dialkit/blob/main/LICENSE) · Created by [Josh Puckett](https://joshpuckett.me), author of [Interface Craft](https://interfacecraft.dev/).

[api]: https://github.com/joshpuckett/dialkit/blob/main/docs/reference.md
[paths]: https://github.com/joshpuckett/dialkit/blob/main/docs/reference.md#bezier-paths
[controllers]: https://github.com/joshpuckett/dialkit/blob/main/docs/reference.md#controllers
[storage]: https://github.com/joshpuckett/dialkit/blob/main/docs/reference.md#persistence
[save]: https://github.com/joshpuckett/dialkit/blob/main/docs/reference.md#save-changes
[timeline]: https://github.com/joshpuckett/dialkit/blob/main/docs/timeline.md
