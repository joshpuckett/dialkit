# DialKit

Live controls for tuning interfaces. Adjust values, compare versions, and edit animation timing in your running app.

Works with React, Solid, Svelte, Vue, Lit, and plain JavaScript, with no runtime dependencies of its own.

<img src="https://joshpuckett.me/images/dialkit.png" alt="DialKit parameter panel" width="100%" />

[Quick start](#quick-start) · [Controls](#controls) · [Panel API](#panel-api) · [Timeline](#timeline) · [Save changes](#save-changes) · [Reference](https://github.com/joshpuckett/dialkit/blob/main/docs/reference.md)

## Quick start

| Adapter | Install | Import from | Requires |
| --- | --- | --- | --- |
| [React](#react) | `npm install dialkit motion` | `dialkit` | React 18+ |
| [Solid](#solid) | `npm install dialkit motion` | `dialkit/solid` | Solid 1.6+ |
| [Svelte](#svelte) | `npm install dialkit` | `dialkit/svelte` | Svelte 5.8+ |
| [Vue](#vue) | `npm install dialkit motion motion-v` | `dialkit/vue` | Vue 3.3+ |
| [Lit](#lit) | `npm install dialkit lit` | `dialkit/lit` | Lit 3+ |
| [Plain JavaScript](#plain-javascript) | `npm install dialkit` | `dialkit/vanilla` | — |

Then add one line to your project so the panel can save tuned values into your code. You do this once; after that a small helper starts and stops with your dev server.

| Setup | Add | In |
| --- | --- | --- |
| Vite, SvelteKit, TanStack Start, SolidStart, React Router | `plugins: [dialkit()]`, imported from `dialkit/vite` | `vite.config` |
| Nuxt, Astro | `vite: { plugins: [dialkit()] }`, imported from `dialkit/vite` | `nuxt.config`, `astro.config` |
| Next.js 15 and 16 | `export default withDialKit(nextConfig)`, imported from `dialkit/next` | `next.config` |
| webpack, Rspack | `plugins: [dialkit()]`, imported from `dialkit/webpack`; webpack also needs `mode: "development"` | Your webpack or Rspack config |
| Anything else | `dialkit -- <your dev command>` | The `dev` script in `package.json` |

The last row is a fallback that works only when your bundler passes `process.env.DIALKIT_WRITER` to browser code; see [setup](https://github.com/joshpuckett/dialkit/blob/main/docs/reference.md#setup).

For plain Vite:

```ts
import { defineConfig } from "vite";
import { dialkit } from "dialkit/vite";

export default defineConfig({
  plugins: [dialkit()],
});
```

When you start the dev server, the terminal prints `[dialkit] Save changes is on`. The helper runs only in development and adds nothing to production builds. You can skip this step: the panel then offers **Copy prompt** instead. See [setup](https://github.com/joshpuckett/dialkit/blob/main/docs/reference.md#setup) for every framework.

Register panels anywhere, and mount one root to display them all.

### React

```tsx
import { DialRoot, useDialKit } from "dialkit";
import "dialkit/styles.css";

export default function App() {
  const values = useDialKit("Card", {
    radius: [24, 0, 64],
    color: "#a78bfa",
  });

  return (
    <>
      <div style={{ borderRadius: values.radius, background: values.color }}>Card</div>
      <DialRoot />
    </>
  );
}
```

In the Next.js App Router, use DialKit in a client component.

### Solid

```tsx
import { createDialKit, DialRoot } from "dialkit/solid";
import "dialkit/styles.css";

export default function App() {
  const values = createDialKit("Card", { radius: [24, 0, 64] });

  return (
    <>
      <div style={{ "border-radius": `${values().radius}px` }}>Card</div>
      <DialRoot />
    </>
  );
}
```

### Svelte

```svelte
<script>
  import { createDialKit, DialRoot } from "dialkit/svelte";

  const values = createDialKit("Card", { radius: [24, 0, 64] });
</script>

<div style:border-radius={`${values.radius}px`}>Card</div>
<DialRoot />
```

`DialRoot` injects its own styles.

### Vue

```vue
<script setup>
import { DialRoot, useDialKit } from "dialkit/vue";
import "dialkit/styles.css";

const values = useDialKit("Card", { radius: [24, 0, 64] });
</script>

<template>
  <div :style="{ borderRadius: `${values.radius}px` }">Card</div>
  <DialRoot />
</template>
```

`values` is a computed ref, so use `values.value.radius` in script.

### Lit

```ts
import { LitElement, html } from "lit";
import { DialKitController } from "dialkit/lit";

class Card extends LitElement {
  dial = new DialKitController(this, "Card", { radius: [24, 0, 64] });

  render() {
    return html`
      <div style="border-radius: ${this.dial.values.radius}px">Card</div>
      <dialkit-root></dialkit-root>
    `;
  }
}
customElements.define("x-card", Card);
```

The controller registers the panel while the element is connected and re-renders it on every change. Importing `dialkit/lit` defines `<dialkit-root>` and `<dialkit-timeline>`. Both inject their own styles, work inside shadow roots, and take the [root settings](#panel-layout) as kebab-case attributes such as `default-open`.

### Plain JavaScript

```js
import { createDialKit, createDialRoot } from "dialkit/vanilla";
import "dialkit/vanilla/styles.css";

const card = document.querySelector("#card");
const root = createDialRoot();
const kit = createDialKit("Card", { radius: [24, 0, 64] });

kit.subscribe(values => {
  card.style.borderRadius = `${values.radius}px`;
});
```

`subscribe` runs immediately and on every change; `kit.values` reads a snapshot. Call `kit.destroy()` and `root.destroy()` on teardown.

Without a bundler, load `dist/vanilla/browser.global.js`, which exposes a `DialKit` global, and `dist/vanilla/styles.css`. See the [plain HTML example](https://github.com/joshpuckett/dialkit/tree/main/examples/vanilla).

### Tune, save, remove

DialKit is meant to be temporary:

1. Tune values in the running app.
2. Press **Save changes**. DialKit writes the values you changed into the file that declares the panel and leaves the rest of the file alone. Anything it can't write is copied as a prompt for your AI agent.
3. When you're done, remove DialKit: the panel calls, the root, the helper line, and the package.

Without the helper, step 2 is **Copy prompt**: it copies the values with an instruction your agent can apply, followed by a short request to add the helper line.

## Controls

Define controls with an object. Keys become labels, and returned values keep the same nesting.

| Control | Definition | Returned value |
| --- | --- | --- |
| Slider | `radius: [24, 0, 64]` or `[24, 0, 64, 2]` with a step | `number` |
| Inferred slider | `scale: 1.2` | `number` |
| Toggle | `visible: true` | `boolean` |
| Text | `title: "Hello"` | `string` |
| Color | `accent: "#a78bfa"` | CSS color string |
| Select | `layout: { type: "select", options: ["stack", "grid"] }` | Selected string |
| Image | `cover: { type: "image", options: ["/cover.jpg"] }` | URL or data URL |
| XY pad | `position: { type: "pad" }` | `{ x, y }` |
| Spring | `motion: { type: "spring", visualDuration: 0.3, bounce: 0.2 }` | `TransitionConfig` |
| Easing | `motion: { type: "easing", duration: 0.3, ease: [0.25, 0.1, 0.25, 1] }` | `TransitionConfig` |
| Action | `replay: { type: "action" }` | Calls `onAction(path)` |
| Folder | `shadow: { blur: [12, 0, 40] }` | Nested values |

Add `_collapsed: true` inside a folder to start it closed. Colors accept hex, RGB, HSL, OKLCH, and Display P3. Images accept local uploads up to 10 MB, which never leave the browser. See the [control reference](https://github.com/joshpuckett/dialkit/blob/main/docs/reference.md#controls) for every option.

## Panel API

```ts
useDialKit(name, config, options);                  // React, Vue
createDialKit(name, config, options);               // Solid, Svelte, vanilla
new DialKitController(host, name, config, options); // Lit
```

| Option | Purpose |
| --- | --- |
| `id` | Stable panel ID; mounts that share it share values |
| `persist` | Save values and versions to browser storage; defaults to `false` |
| `defaultCollapsed` | Start this panel closed, overriding the root's `defaultOpen` |
| `onAction` | Receive the path of a clicked action, such as `"replay"` |
| `shortcuts` | Assign keyboard shortcuts by control path |

### Update values from code

Use `useDialKitController` in React and Vue, or `createDialKitController` in Solid and Svelte. Lit's `DialKitController` and vanilla's `createDialKit` already return controllers.

```tsx
const dial = useDialKitController("Card", {
  radius: [24, 0, 64],
  shadow: { blur: [12, 0, 40] },
});

dial.setValue("radius", 32);
dial.setValues({ radius: 16, shadow: { blur: 8 } });
dial.resetValues();
dial.setOpen(false);
```

Read values with `dial.values`, or with `dial.values()` in Solid and `dial.values.value` in Vue.

### Versions and persistence

**New version** captures a thumbnail of your page and starts a new version that holds your latest edits. **V1** holds the base values. Click a thumbnail to switch, double-click its name to rename it, or open the grid to compare every version. [Save changes](#save-changes) writes the selected version's values into your code, and **Copy prompt** puts them on the clipboard with an instruction for applying them. Captures happen in the browser and never leave it.

In React, Solid, Svelte, and Vue, values, versions, and thumbnails survive a hot update of the panel's file; when you change a default there, values you haven't tuned take the new one. Values survive unmounts when the panel has a stable `id`. Add `persist: true` to keep values, versions, and thumbnails across reloads as well:

```tsx
useDialKit("Card", { radius: [24, 0, 64] }, { id: "card", persist: true });
```

This example saves to `localStorage` under `dialkit:card`. See [persistence](https://github.com/joshpuckett/dialkit/blob/main/docs/reference.md#persistence) for custom keys, session storage, and values-only saves.

## Panel layout

```tsx
<DialRoot position="top-right" theme="dark" />
```

Floating panels are draggable and collapse to an icon, and every registered panel appears as a section of the one root. Set `mode="inline"` to place the panel in your own layout:

```tsx
<aside style={{ width: 300 }}>
  <DialRoot mode="inline" />
</aside>
```

In vanilla, pass the container: `createDialRoot({ mode: "inline", target: aside })`. Inline panels and custom layouts also work inside shadow roots.

| Setting | Default | Options |
| --- | --- | --- |
| `position` | `"top-right"` | `"top-right"`, `"top-left"`, `"bottom-right"`, `"bottom-left"` |
| `theme` | `"system"` | `"system"`, `"light"`, `"dark"` |
| `mode` | `"popover"` | `"popover"`, `"inline"` |
| `defaultOpen` | `true` | Initial open state |
| `onOpenChange` | — | Open state callback; `@open-change` in Vue, `dialkit-open-change` event in Lit |
| `productionEnabled` | Development only | Render the editor in production builds; vanilla defaults to `true` |

`productionEnabled` hides only the editor. Code that reads its values keeps running.

## Shortcuts

```tsx
useDialKit("Card", { radius: [24, 0, 64], visible: true }, {
  shortcuts: {
    radius: { key: "r", mode: "fine" },
    visible: { key: "v" },
  },
});
```

Hold **R** and scroll to adjust the radius, or press **V** to toggle visibility. Shortcuts pause while you type in a field. Every control is also keyboard accessible: Tab to a slider and use the arrow keys, or press Enter to type a value. See the [keyboard reference](https://github.com/joshpuckett/dialkit/blob/main/docs/reference.md#keyboard) for interaction modes and the full key map.

## Timeline

Define animation clips in code, then scrub, zoom, move, and resize them in the dock, or edit their values and curves.

```tsx
import { DialTimeline, useDialTimeline } from "dialkit";
import "dialkit/styles.css";

export default function App() {
  const timeline = useDialTimeline("Card", {
    enter: {
      at: 0,
      duration: 0.6,
      from: { y: 24, opacity: 0 },
      to: { y: 0, opacity: 1 },
      transition: { type: "spring", bounce: 0.2 },
    },
  });

  const { opacity, y } = timeline.enter.current;

  return (
    <>
      <div style={{ opacity, transform: `translateY(${y}px)` }}>Card</div>
      <DialTimeline />
    </>
  );
}
```

| Adapter | Create | Read a clip | Dock |
| --- | --- | --- | --- |
| React | `useDialTimeline` | `timeline.enter.current` | `<DialTimeline />` |
| Solid | `createDialTimeline` | `timeline().enter.current` | `<DialTimeline />` |
| Svelte | `createDialTimeline` | `timeline.enter.current` | `<DialTimeline />` |
| Vue | `useDialTimeline` | `timeline.value.enter.current` in script | `<DialTimeline />` |
| Lit | `new DialTimelineController(this, name, config)` | `timeline.values.enter.current` | `<dialkit-timeline>` |
| Vanilla | `createDialTimeline` | `timeline.values.enter.current` | `createDialTimelineRoot()` |

Timelines support sequences, per-property tracks, groups, loops, versions, and persistence, and expose `play()`, `pause()`, `replay()`, and `seek(seconds)`. Mount one dock for all of them. It works without `DialRoot` and has the same production defaults.

The dock has an icon button for **Copy prompt** and, with the helper, one for **Save changes**. Save writes the tuned timings and values into the timeline's config. Before removing DialKit, replace the `current` bindings with your production animation; the Copy prompt includes a handoff note for that. Hiding the dock leaves the timeline running. The [timeline guide](https://github.com/joshpuckett/dialkit/blob/main/docs/timeline.md) covers timing, interpolation, loops, and the dock.

## Save changes

With the [helper line](#quick-start) in your project, the panel toolbar shows a wide **Save changes** button and an icon-only **Copy prompt** button. The timeline dock shows both as icons. Without the helper, the toolbar shows a single **Copy prompt** button.

Save changes writes the selected version's values into the file that declares the panel or timeline. It changes only the values that differ from your code and leaves the rest of the file as it was. Saved values become the new defaults, and in React, Solid, Svelte, and Vue the page keeps its values and versions through the hot update.

| Save reads | Meaning |
| --- | --- |
| **Save changes** (dimmed) | Every value already matches your code; the tooltip says "No changes to save" |
| **Saving…** | The values are being written |
| **Saved** | Every changed value was written |
| **Saved 3 of 4** | Some values couldn't be written, such as an uploaded image |
| **Couldn't save** | Nothing was written |

Values Save can't write are copied as a prompt for exactly those values, and the Copy icon shows a check. If the browser blocks that copy, the Copy icon is highlighted for up to ten seconds and one click copies it.

Saving is on by default. To turn it off for everyone, pass `save: false`, as in `dialkit({ save: false })`. To turn it off just for yourself, set `DIALKIT_SAVE=0` when you start the dev server. Either way the panel offers Copy prompt only. See [Save changes](https://github.com/joshpuckett/dialkit/blob/main/docs/reference.md#save-changes) for what it writes, what it leaves to Copy prompt, and troubleshooting.

## TypeScript and custom layouts

Each adapter exports its config and value types, and values are inferred from your config. Use `satisfies DialConfig` for a config defined separately.

Individual controls and `DialStore` are exported for building your own layout. In vanilla and Lit, `mountSlider(host, props)` and its siblings each return `update(props)` and `destroy()`. See [custom layouts](https://github.com/joshpuckett/dialkit/blob/main/docs/reference.md#custom-layouts).

## Contributing

Open an issue before a pull request and reference it in the PR. Keep each PR to one feature or fix, add dependencies only when necessary, and run `npm run typecheck` and `npm run build` before submitting.

Created by [Josh Puckett](https://joshpuckett.me), author of [Interface Craft](https://interfacecraft.dev/). [MIT License](https://github.com/joshpuckett/dialkit/blob/main/LICENSE).
