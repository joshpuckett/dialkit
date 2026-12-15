# DialKit reference

[Quick start](https://github.com/joshpuckett/dialkit#quick-start) · [Timeline guide](https://github.com/joshpuckett/dialkit/blob/main/docs/timeline.md)

Import APIs and types from the entry for your adapter: `dialkit`, `dialkit/solid`, `dialkit/svelte`, `dialkit/vue`, `dialkit/lit`, or `dialkit/vanilla`.

## Controls

A `DialConfig` maps keys to control definitions. Keys become labels, with camelCase converted to words. Nested objects become folders; their values retain the same paths.

### Sliders

```ts
import type { DialConfig } from "dialkit";

const config = {
  radius: [24, 0, 64],       // [default, min, max]
  spacing: [16, 0, 64, 2],   // [default, min, max, step]
  scale: 1.2,               // Infer the range and step
} satisfies DialConfig;
```

When a tuple omits its step, DialKit uses `0.01` for ranges up to 1, `0.1` up to 10, `1` up to 100, and `10` above 100. Bare numbers use these ranges:

| Starting value | Minimum | Maximum | Step |
| --- | --- | --- | --- |
| 0–1 | 0 | 1 | 0.01 |
| Greater than 1, up to 10 | 0 | Value × 3 | 0.1 |
| Greater than 10, up to 100 | 0 | Value × 3 | 1 |
| Greater than 100 | 0 | Value × 3 | 10 |
| Negative | Value × 3 | −Value × 3 | 1 |

Click or drag to adjust a slider. Focus it and press Enter to type a value, or hover over its number briefly and click. Values are clamped to the range.

### Ranges, angles and vectors

```ts
const config = {
  fade: { type: "range", default: [20, 80], min: 0, max: 100, step: 1, unit: "%" },
  tilt: { type: "angle", default: 35 },
  scale2D: { type: "vector", default: [1, 1], min: 0, max: 3, linked: true },
  scale3D: { type: "vector", default: [1, 1, 1], min: 0, max: 3, linked: true },
  rotation: { type: "vector", default: [0, 30, 0], min: -180, max: 180, step: 1, unit: "°" },
  light: {
    type: "vector", default: [135, 16], labels: ["∠", "D"],
    min: [0, 0], max: [360, 64], step: [1, 0.5], unit: ["°", "px"]
  },
  origin: { type: "anchor", default: "top right" }
} satisfies DialConfig;
```

- `range` returns a sorted `[start, end]` pair. Drag either edge or move the whole band. The default spans the bounds, which start at 0 and 100. The default step is 1, or 0.01 for spans of 1 or less.
- `angle` returns degrees from 0 up to 360, wrapping in either direction. Turn the knob, hold Shift for 15° increments, or scrub the number. The default step is 1°.
- `vector` returns a numeric tuple with the same length as `default`. Two values give `[x, y]`, three give `[x, y, z]`, and four give `[x, y, z, w]`. Supply the full tuple when updating it in code.
  - Use `labels` to rename axes. Each of `min`, `max`, `unit` and `step` accepts one setting or an array in axis order. The default range is −1,000,000 to 1,000,000 with step 0.01.
  - Click a coordinate to type or drag horizontally to scrub. Set `linked: true` to start linked or `linked: false` to start independent. Omit `linked` to hide the button. Linked edits preserve proportions or apply a shared offset when the edited axis starts at zero.
- `anchor` selects from a 3×3 grid. Click a point or drag across the grid for a live preview. Press Escape while dragging to restore the starting point. Values are `"center"`, `"top"`, `"right"`, `"bottom"`, `"left"` and the four corners, e.g. `"bottom left"`. Use it for CSS `transformOrigin` or `objectPosition`. Use `pad` for a continuous XY surface.

### Bezier paths

Use a `path` control to draw an open Bézier curve. The same configuration works in React, Vue, Svelte, Solid, Lit and vanilla JavaScript.

```ts
const config = {
  trail: {
    type: "path",
    width: 270, height: 134,
    default: "M 16 102 C 100 102 157 30 254 30"
  }
} satisfies DialConfig;
```

The value is a string you can pass to an SVG path's `d` attribute or to `new Path2D(values.trail)`. Use a matching SVG `viewBox`, such as `0 0 270 134`. The optional `width` and `height` define the coordinate system. They default to 270 and 134. Omitting `default` creates a smooth starting curve.

To edit directly on the artwork, set `canvas` to a CSS selector for a positioned HTML container, such as `{ type: 'path', canvas: '#stage', width: 640, height: 360 }`. Put the canvas or SVG inside that container. The overlay fills it, so use a matching coordinate space and aspect ratio. **Edit** shows the handles and **Draw** lets you sketch a replacement. Click the selected tool again or press Escape to dismiss the overlay. During a drag, Escape cancels the gesture first. The optional CSS properties `--dial-path-ink` and `--dial-path-handle` control contrast. Omit `canvas` for an inline editor.

- **Draw** a freehand stroke. On release, DialKit fits cubic segments and returns to Edit.
- **Edit** by dragging square anchors or round tangent handles. Hold Alt to adjust one tangent independently. Click the curve to insert an anchor. Double-click an anchor to remove it.
- **Keyboard** controls include arrows to move a focused point, Shift for larger steps, Enter to insert an anchor, and Delete to remove one. Escape cancels a drag.

The supported SVG subset is one absolute `M` coordinate pair followed by one or more absolute cubic `C` segments. Repeated cubic coordinate sets can share a command. Relative commands, lines, arcs and closed paths are unsupported. Invalid writes leave the current path unchanged.

### Progress and numeric controls

```ts
const config = {
  travel: { type: "progress", default: 0.4, duration: 2, loop: false },
  pattern: { type: "seed", default: 42 },
  count: { type: "stepper", default: 4, min: 1, max: 12 },
  playhead: { type: "monitor", read: () => player.currentTime, min: 0, max: 4, decimals: 2, unit: "s" }
} satisfies DialConfig;
```

- `progress` displays a percentage slider and a play/pause button. Its value runs from 0 to 1. `duration` is in seconds and defaults to 1. Playback starts at the current value, restarts from the end, and can loop.
- `seed` rolls a different integer between `min` and `max` inclusive, by default 0–999999. Feed that seed to your own generator. `stepper` uses integer bounds and steps, by default 0–10 in steps of 1. Double-click a numeric field or press Enter to type.
- `monitor` samples `read()` while visible, every 50 ms by default. Set `interval` in milliseconds (minimum 16), `decimals` and `unit` to customize the readout. Omit bounds to fit the last 60 samples. Samples stay in the row and never enter values, presets, or saved defaults.

### Text and selects

```ts
import type { DialConfig } from "dialkit";

const config = {
  title: "Hello",
  notes: { type: "text", default: "", placeholder: "Add a note…" },
  layout: {
    type: "select",
    options: [
      { value: "stack", label: "Stacked" },
      { value: "grid", label: "Grid" },
    ],
    default: "stack",
  },
} satisfies DialConfig;
```

Text fields grow up to five lines, then scroll. Enter inserts a line break. Use the explicit `text` form when a string should remain text, including strings that look like colors.

Select options accept strings or `{ value, label }` objects. The default is the first option's value, or `""` for an empty list. Empty selects are disabled.

### Colors

```ts
import type { DialConfig } from "dialkit";

const config = {
  accent: "#a78bfa",
  highlight: "oklch(0.7 0.2 145 / 0.8)",
  cover: "linear-gradient(130deg, #283568, #da6979 55%, #ffce82)",
  glow: "radial-gradient(circle at 30% 60%, #ffce82, transparent)",
  sweep: "conic-gradient(from 45deg, #283568, #ffce82, #283568)",
  ink: { type: "color", default: "color(display-p3 1 0.35 0.15)", allowGradient: false },
} satisfies DialConfig;
```

DialKit recognizes hex, RGB, HSL, OKLCH, Display P3, and supported CSS gradients as fills. Hex accepts 3, 4, 6, or 8 digits. An explicit `{ type: "color", default: ... }` accepts the same values plus `transparent`. Use the returned CSS string as a `background`. Set `allowGradient: false` for solid-only properties like text color.

| Fill | CSS output | Controls |
| --- | --- | --- |
| Solid | CSS color | Uses the selected stop when switching from a gradient |
| Linear | `linear-gradient()` | Turn the angle knob to set the direction |
| Radial | `radial-gradient()` | Move the center with the X and Y fields |
| Angular | `conic-gradient()` | Move the center and turn the knob to set the starting angle |

Choosing a gradient from a solid color creates a fade to transparency. Switch modes while the picker is open to keep your stops, angle and center. Select a stop to edit its color and opacity, then drag it or use the arrow keys to reposition it. Click the ramp or **+** to insert a stop. Delete removes the selected stop while keeping at least two. Hold Shift while dragging the angle knob to snap to 15° increments.

Paste a whole gradient into the row's value field or the picker. Use absolute colors with optional ascending positions from 0% to 100%. Angular gradients also accept stop angles. Linear gradients accept angles or cardinal directions such as `to right`. Radial gradients accept `circle` or `ellipse`. Radial and angular centers default to `50% 50%` and accept percentages or position keywords. The earlier `type: "gradient"` declaration still opens this picker.

The picker offers Hex, OKLCH, and Display P3 output, with hue and opacity controls. Converting to a smaller gamut reduces chroma while preserving lightness and hue. RGB and HSL text is accepted as entered; subsequent picker edits use hex. Named colors, CSS variables, relative colors, and `calc()` expressions are not parsed.

### Images

```ts
import type { DialConfig } from "dialkit";

const config = {
  cover: {
    type: "image",
    options: [
      { value: "/images/coast.jpg", label: "Coast" },
      { value: "/images/mountains.jpg", label: "Mountains" },
    ],
  },
  avatar: { type: "image" },
} satisfies DialConfig;
```

Options accept URLs or `{ value, label }` objects. `default` selects the initial URL; otherwise the first option is selected. An image control without options starts empty. Removing an image returns `""`.

Upload or drop an image up to 10 MB. DialKit reads it locally as a data URL and sends nothing to a server. Uploaded choices last for the control's lifetime. The selected value can be saved in a preset or persisted, subject to browser storage limits.

### XY pads

```ts
import type { DialConfig } from "dialkit";

const config = {
  position: { type: "pad" },
  timing: {
    type: "pad",
    x: [0.3, 0.1, 1, 0.01],
    y: [0.2, 0, 1, 0.01],
    labels: { x: "Duration", y: "Bounce" },
  },
} satisfies DialConfig;
```

Each axis uses `[default, min, max, step?]`. Omitted axes default to `[0, -1, 1, 0.01]`; an explicit tuple without a step divides its range into 200 intervals. Values are clamped and snapped to the step. Labels do not change the returned `{ x, y }` keys.

X increases to the right; Y increases upward. Clicks near grid intersections snap to them. Hold Shift while dragging to lock an axis. Home or a double-click restores the configured defaults; Escape cancels an active drag.

### Transitions

```ts
import type { DialConfig } from "dialkit";

const config = {
  spring: { type: "spring", visualDuration: 0.3, bounce: 0.2 },
  physics: { type: "spring", stiffness: 200, damping: 25, mass: 1 },
  easing: { type: "easing", duration: 0.3, ease: [0.25, 0.1, 0.25, 1] },
} satisfies DialConfig;
```

All three definitions open the same transition editor:

| Mode | Parameters |
| --- | --- |
| Easing | Duration and four Bézier coordinates; handles can be dragged or edited by keyboard |
| Time | `visualDuration` and `bounce` |
| Physics | `stiffness`, `damping`, and `mass` |

Switching modes restores the previous edits for that mode while the editor remains mounted. The returned type is `TransitionConfig`, a union of `SpringConfig` and `EasingConfig`, because users can switch between them.

### Actions and folders

```tsx
const values = useDialKit("Card", {
  replay: { type: "action", label: "Replay animation" },
  shadow: {
    _collapsed: true,
    blur: [12, 0, 40],
    reset: { type: "action" },
  },
}, {
  onAction(path) {
    if (path === "replay") replayAnimation();
    if (path === "shadow.reset") resetShadow();
  },
});
```

Actions call `onAction` with their full dot path. They are not writable values. Action buttons stack vertically, including inside `ButtonGroup`.

Folders can nest. `_collapsed: true` starts a folder closed; it is UI metadata and is omitted from resolved values. Use `defaultCollapsed` in panel options to close the entire panel.

## Controllers

Use `useDialKitController` in React and Vue, `createDialKitController` in Solid, Svelte, and vanilla, or `new DialKitController(host, ...)` in Lit. Vanilla's `createDialKit` is an alias for its controller factory.

| Member | Behavior |
| --- | --- |
| `values` | Resolved values: object in React/Svelte, accessor in Solid, computed ref in Vue, snapshot getter in Lit and vanilla |
| `getValues()` | Read the latest resolved snapshot |
| `setValue(path, value)` | Update one control using a dot path |
| `setValues(values)` | Apply a nested partial object in one update |
| `resetValues()` | Restore current config defaults and clear the active preset |
| `setOpen(open)` | Open or close this panel; opening also reveals its containing root |
| `getOpen()` | Read open state; `undefined` means the root default has not been initialized |

Treat snapshots from `getValues()` as read-only. Successive snapshots can share unchanged folders. Use `setValue` or `setValues` to make edits.

Programmatic edits update the active preset, or the base values when V1 is selected. Values follow the same rules as the controls: sliders clamp to their range and snap to their step, and a value of the wrong type is ignored with a console warning. Configs are plain data, and a change is detected when a new config object serializes differently, so pass a new object rather than mutating one in place. When a default changes, values still at the old default take the new one and tuned values are kept; this applies to hot updates, `updateConfig`, and persisted values loaded after a reload, though data saved before DialKit 2.3 keeps every value. Saved versions follow the same rule, so a version whose value equals the old default takes the new one. `setValues` does not trigger actions. Update an XY pad as a pair: `setValue("position", { x: 0.5, y: -0.25 })`.

### Vanilla lifecycle

Vanilla controllers additionally expose:

| Member | Behavior |
| --- | --- |
| `id` | The registered panel ID |
| `subscribe(callback, immediate?)` | Receive snapshots; calls immediately by default and returns an unsubscribe function |
| `updateConfig(config, options?)` | Reconcile new definitions while retaining compatible edits; pass options to change them too |
| `destroy()` | Release this registration and its subscriptions; safe to call twice |

Snapshots are plain objects. Read them again after updates or use a subscription. Destroying a root removes the UI; destroy its controllers separately to release their registrations.

Lit controllers also expose `id` and `updateConfig(config, options?)`. They register when the host connects, unregister when it disconnects, and request a host update on every change, so they need no `subscribe` or `destroy`.

## Persistence

Pass a stable `id` to reconnect to a panel across mounts. Without one, a panel keeps its values, versions, and thumbnails across a hot update of its file in React, Solid, Svelte, and Vue, but starts fresh when it is unmounted and mounted again, including when another panel of the same name takes its place. Solid, Svelte, and Vue give the updated component a new instance, so there the state carries over to the like-named panel that mounts in its place when the edit kept at least one of its controls and changed no control's type; adding or removing controls is fine. Multiple registrations with the same ID share values. Keep their configs consistent; the most recent one is used, and a difference logs a warning.

`persist: true` saves values, presets, and the active preset to `localStorage` under `dialkit:${id}`. Without an `id` it saves under `dialkit:${name}` and warns, because generated IDs change with your component tree. Data that DialKit 2.1 saved for a panel without an `id` moves to the new key the first time the panel loads. Saves from another tab appear live. Use the object form to customize storage:

```tsx
const values = useDialKit("Card", { radius: [24, 0, 64] }, {
  id: "card",
  persist: {
    key: "my-app:card",
    storage: "sessionStorage",
    presets: false,
  },
});
```

`storage` defaults to `"localStorage"`; `presets` defaults to `true`. With `presets: false`, only values are persisted. Open state is retained in memory for stable IDs but is never written to storage.

**New version** saves and selects a new version. Edits made since selecting the current version go with the new one, and the current version keeps what it had; if you switch away instead, it keeps the edits. Selecting **V1** restores the editable base values. Hover a thumbnail and click × to delete it. Deleting the selected version selects the previous version in the strip. Deleting any other version keeps the current selection and edits. Version names are unique, so a name already in use gets a number added. [Save changes](#save-changes) writes the selected version's values into your code, and **Copy prompt** places them on the clipboard with a configuration-update instruction. The root's `versions` option, including `versions="menu"`, is deprecated and ignored: panels always show the version gallery.

For custom preset interfaces, use `DialStore.savePreset`, `loadPreset`, `deletePreset`, `renamePreset`, `getPresets`, `getActivePresetId`, and `clearActivePreset`. `renamePreset(id, null, name)` renames V1. `hasEdits(id)` says whether the visible values differ from what the selected version holds, and `keepEdits(id)` makes them part of it.

### Panel tools

- Hover a folder or any row inside it for **Reset** and **Randomize**. Each action applies one batch to the folder and its nested controls. The panel header resets all groups. These buttons keep the current version selected. The controller's `resetValues()` returns to V1.
- Use the lock beside a label to protect a value from gestures, keyboard shortcuts, randomization and the panel's reset buttons. You can also lock individual transition fields. An explicit controller update or version switch can still change a locked value. Locks last while the panel is mounted.
- Randomization follows the configured ranges and steps. It skips actions, freeform text, images, monitors, paths, transitions and progress playback.
- The speed button cycles through 1×, 0.25× and 0.05×. It affects timelines and progress playback across the page without changing clip durations.

### Version thumbnails

The strip starts with V1. Drag the strip to scroll through more versions. With a thumbnail focused, use the arrow keys, Home or End to move, Enter to select and F2 to rename. Double-clicking the thumbnail also starts a rename.

Panels show versions as captured thumbnails with a **New version** button and a toggle for the all-versions grid. With `persist`, thumbnails are stored under `${key}:thumbnails` in the same storage; otherwise they last for the session. Elements with `data-dialkit-ignore` are left out of captures. Reduced motion skips the capture flight and the grid zoom.

To place the gallery yourself, render `VersionGallery` with a `panelId`, or `mountVersionGallery(host, { panelId })` in vanilla and Lit.

## Save changes

**Save changes** writes the values you tuned into the source file that declares the panel or timeline. A web page is not allowed to change files on your computer, so saving needs a small helper that runs alongside your dev server. You add one line to your project once; after that the helper starts and stops with your dev server, and the button is there whenever DialKit is.

Saving is on by default. Without the helper, or with saving turned off, the panel offers **Copy prompt**, which copies the values with an instruction for an AI agent to apply. When no helper is connected, the copied prompt ends with a short paragraph asking the agent to add the helper line for your setup, unless saving was turned off on purpose.

### Setup

Add the line for your setup, then restart the dev server.

**Vite**, and frameworks that use Vite through `vite.config`: SvelteKit, TanStack Start, SolidStart, and React Router.

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { dialkit } from "dialkit/vite";

export default defineConfig({
  plugins: [dialkit()],
});
```

Keep your framework's own plugins in the list; `dialkit()` can go anywhere in it. It needs Vite 5.4.12 or later on 5.x, 6.0.9 or later on 6.x, or Vite 7 or 8. On older versions the helper turns itself off and prints one warning; see [Security](#security).

**Nuxt** and **Astro** take Vite plugins under `vite` in their own config:

```ts
// nuxt.config.ts
import { dialkit } from "dialkit/vite";

export default defineNuxtConfig({
  vite: { plugins: [dialkit()] },
});
```

```js
// astro.config.mjs
import { defineConfig } from "astro/config";
import { dialkit } from "dialkit/vite";

export default defineConfig({
  vite: { plugins: [dialkit()] },
});
```

**Next.js** 15 and 16, App Router or Pages Router, with Turbopack or webpack. Wrap the config you export:

```ts
// next.config.ts
import type { NextConfig } from "next";
import { withDialKit } from "dialkit/next";

const nextConfig: NextConfig = {
  // your config
};

export default withDialKit(nextConfig);
```

In a CommonJS `next.config.js`, use `const { withDialKit } = require("dialkit/next")` and `module.exports = withDialKit(nextConfig)`. `withDialKit` also accepts a config function. The helper starts only with `next dev`; `next build` and `next start` get your config unchanged.

**webpack** 5 and **Rspack**:

```js
// webpack.config.js or rspack.config.js
import { dialkit } from "dialkit/webpack";

export default {
  // ...
  plugins: [dialkit()],
};
```

The helper starts when the compiler watches in development mode, and stops with it. `rspack dev` and `rspack serve` use development mode unless your config sets another. `webpack serve` uses production mode unless the config says otherwise, so set `mode: "development"` in your webpack config; without it the helper does not start, and the terminal says so. A production build, or a build that doesn't watch, gets nothing.

`withDialKit(nextConfig, options)` and `dialkit(options)` from `dialkit/webpack` also accept `root`, the folder the helper may write under (default: the folder `next dev` runs in, or the compiler's `context`), and `port`, a fixed port for the helper on `127.0.0.1` (default: the port the project used last, or a free one).

**Anything else**: the `dialkit` command is a fallback for setups without a plugin, and it works only in some of them. Put it in front of your dev command, in the `dev` script of `package.json`. If the script was `"dev": "my-dev-server --port 8080"`, it becomes:

```json
"dev": "dialkit -- my-dev-server --port 8080"
```

The helper starts first, runs your command, and stops when it exits. It hands the page its address only through the `DIALKIT_WRITER` environment variable of your dev command. The page finds it only if your bundler makes `process.env.DIALKIT_WRITER` available to browser code, or if the page sets `globalThis.DIALKIT_WRITER` to that value itself. Vite doesn't pass it, and webpack and Rspack don't without a plugin, so use their plugins above. If the page can't see the variable, there is no **Save changes** button and the panel offers Copy prompt only.

### Check that it works

Start the dev server. The terminal prints one line from DialKit:

- `[dialkit] Save changes is on: …` followed by where it saves. The panel shows **Save changes**.
- `[dialkit] Save changes is off (<why>); the panel offers Copy prompt only.` The reason names what turned it off: the option as your setup spells it, such as `dialkit({ save: false })` or `--no-save`; `DIALKIT_SAVE=0`; with Vite, a version that is too old or `legacy.skipWebSocketTokenCheck`; with webpack or Rspack, `the compiler's mode is not "development"`; or `could not start the source writer` followed by the error.

No line at all means the helper line is not in the config that is running. After each save the terminal prints `[dialkit] saved 2 values to src/App.tsx`, followed by anything it skipped and why.

### Turn it off

Pass `save: false` to turn saving off for everyone who uses the project:

| Setup | Off |
| --- | --- |
| Vite, Nuxt, Astro | `dialkit({ save: false })` |
| Next.js | `withDialKit(nextConfig, { save: false })` |
| webpack, Rspack | `dialkit({ save: false })` |
| `dialkit` command | `dialkit --no-save -- <dev command>` |

To turn it off only for yourself, without changing shared config, set `DIALKIT_SAVE` to `0`, `false`, or `off` when you start the dev server, for example `DIALKIT_SAVE=0 npm run dev`. The variable wins over the option. Off means no helper runs at all, and the panel shows Copy prompt only.

### Remove it

When you remove DialKit, remove the helper too: delete `dialkit()` or `withDialKit(…)` and its import from your config (for Next.js, export `nextConfig` directly again), or take `dialkit --` out of your dev script. Nothing else was added to your project.

### Toolbar

With the helper, the panel shows **Save** and **Copy** together above the version strip. Without the helper, **Copy** takes the full row. The timeline dock has its own version menu.

| Save reads | Meaning |
| --- | --- |
| **Save changes** | Ready; pressing it writes every value that differs from your code |
| **Save changes**, dimmed | Every value matches your code; the tooltip says "No changes to save" |
| **Saving…** | The values are being written; it shows for a moment even when the write is instant |
| **Saved** | Every changed value was written |
| **Saved 3 of 4** | Some values were written and the rest couldn't be |
| **Couldn't save** | Nothing was written |

Save writes the values of the selected version. When it can't write some or all values, a prompt for exactly those values is copied automatically and the Copy icon shows a check. If the browser blocks that automatic copy, the Copy icon is highlighted for up to ten seconds, its tooltip says what it will copy, and one click copies it. Save's tooltip, the browser console, and the terminal give the reason for each value that wasn't written. The Save button disappears if the dev server stops; restart it and reload the page.

### Finding the declaration

Save changes looks for the call that declares the panel or timeline, such as `useDialKit`, `createDialKit`, `new DialKitController`, or `useDialTimeline`, by that function's name and the panel's name, or by a literal `id` option when there is one. With Vite it looks in the files the page has loaded; the other helpers search the project folder. It never writes outside the project (with Vite, the workspace that contains it) or inside `node_modules`, hidden folders, or build output. The name and `id` must be readable without running your code: string literals, or constants that hold them.

If two declarations share a name and can't be told apart by their defaults, nothing is written, and the reason asks you to give one of them a unique `id`. Before writing, Save checks that the file still matches what the page loaded. A value you edited in the file since then is not overwritten.

Save can write these file types: `.js`, `.jsx`, `.ts`, `.tsx`, `.mjs`, `.cjs`, `.mts`, `.cts`, `.svelte`, `.vue`, and inline `<script>` blocks in `.html`. It can't write `.astro`, `.md`, `.mdx`, or other template files. To save a panel declared in one of those, move its config into a script or component file.

### What is written

Save changes writes only the values that differ from your code. Each one is changed where it is written, and the rest of the file stays as it was.

| In source | Save changes |
| --- | --- |
| A literal at the call site | Changes the literal |
| A config in a `const`, including `satisfies DialConfig` | Edits that object |
| A config imported from another file | Follows relative imports and aliases such as `@/…`, and edits the object there. Vite resolves aliases through its own `resolve.alias`; the other helpers through `paths` and `baseUrl` in the project's `tsconfig.json` or `jsconfig.json` |
| A constant used only for this value and not exported | Changes the constant where it is defined |
| A constant that is exported, imported, or read anywhere else | Never replaces the name. For a number it writes the difference beside it, such as `at: INTRO_END + 0.2`; an existing `+ 0.3` or `- 0.1` is adjusted, and setting the value back restores plain `INTRO_END`. Any other value is not saved and goes to Copy prompt |
| A number computed with a name, such as `BASE * 2` | Keeps the expression and writes the difference, such as `BASE * 2 + 1` |
| Any other expression, such as a ternary or a template string | Replaces it with a literal, unless that would remove a name other code reads; then the value goes to Copy prompt |
| A value supplied by a spread | Edits the spread object when only this config reads it; otherwise adds an explicit key after the spread |
| A key the source leaves out | Adds it, such as a select's `default`, a pad axis, or a step's `transition` in a timeline. The key stays even if you later set the value back |

A config object used by several declarations is edited once, which changes all of them. Bare numbers stay bare, such as `scale: 1.2`, so after a save their inferred slider range centres on the saved value.

### What is not written

These always go to Copy prompt instead:

- Uploaded images (`data:` URLs).
- Configs built by code rather than written as an object, such as one returned by a function, passed in as a parameter, or imported from a package.
- Values that can't be worked out without running your code, such as one computed from a function parameter.
- Values other than numbers that come from a shared constant, such as a colour constant that other code also reads.
- Transitions and other control objects held in a constant that other code or another DialKit value also uses: neither a field inside them nor a change of their shape is written.
- Folders, clips, or steps that come from a spread Save can't follow, or that another DialKit config also uses.
- Action buttons, which hold no value.
- Panels declared in file types Save can't write.

### After saving

Saved values become the defaults in your code and are written into the selected version, so it shows no unsaved edits. Other versions keep their values: select one and save again to switch to it. `resetValues()` returns to what the file now says.

React, Solid, Svelte, and Vue apply the edit as a hot update and keep the panel's values and versions, thumbnails included. Lit and plain JavaScript pages reload instead. The saved values come back from the file, but unsaved edits in other panels on the page are lost unless those panels use `persist`.

Known limits:

- In Nuxt, a panel declared in the root `app.vue` loses its values on the hot update. Declare it in a component.
- In SolidStart, render DialKit on the client only.

### Security

- **Only your computer.** The Vite helper accepts saves only from this computer. The other helpers listen on `127.0.0.1` and accept only pages opened at a loopback address, such as `localhost`, `127.0.0.1`, or `[::1]`, that carry a key the helper gave them. A website you visit can't use them.
- **Only in development.** The helper runs with the dev server and nowhere else. Production builds contain nothing of it.
- **Only your source files.** It reads and writes source files inside the project (with Vite, the workspace that contains it) and refuses any other path.
- **Vite version.** Vite before 5.4.12 on 5.x, and before 6.0.9 on 6.x, lets any website you visit talk to the dev server's socket. On those versions the helper turns itself off and prints one warning, and it does the same when `legacy.skipWebSocketTokenCheck` is set or the server has no socket token. Update Vite to use Save changes.
- **Other devices.** When you expose a Vite dev server with `--host`, other machines on the network can open the page, but they can't save. To let them, on a network you trust, use `dialkit({ allowRemote: true })`. This option exists only for Vite.

### Troubleshooting

No **Save changes** button, only Copy prompt:

- **The helper line is missing.** Check the terminal when the dev server starts. No `[dialkit]` line means the config that is running doesn't include it, or the dev server wasn't restarted after you added it.
- **Saving is turned off.** The terminal says `Save changes is off` and why. Look for `save: false` in the config, `--no-save` in the dev script, or `DIALKIT_SAVE` in your environment.
- **Vite is too old.** The terminal prints a warning with the version it needs. Update Vite.
- **The page isn't on localhost.** With Next.js, webpack, Rspack, or the `dialkit` command, Save appears only on pages opened at `localhost`, `127.0.0.1`, or `[::1]`, not at a network address. With Vite, a page opened from another device shows Save, but saving is refused unless you set `allowRemote`.
- **webpack or Rspack isn't in development mode.** The helper starts only for a watching compiler in development mode; otherwise the terminal says `Save changes is off (the compiler's mode is not "development")`. `webpack serve` needs `mode: "development"` in the config.
- **The `dialkit` command can't reach the page.** Your bundler doesn't pass `process.env.DIALKIT_WRITER` to browser code. Use the plugin for your setup if there is one.
- **DialKit is loaded from outside your project with Vite**, such as from a CDN or only from another package. Import the helper's client yourself in a client entry: `import "virtual:dialkit/source-writer";`. It builds to an empty module in production.

Save is there but reads **Couldn't save** or **Saved 3 of 4**: hover it, or check the terminal, for the reason. The usual ones are a file type Save can't write, two panels with the same name (add an `id`), or a file edited since the page loaded it (reload and save again).

## Panel state

`defaultOpen` on the root supplies the initial state. A panel's `defaultCollapsed` overrides it when specified. Use `setOpen` for later changes.

For code that only has a panel ID:

```ts
import { DialStore } from "dialkit";

DialStore.setPanelOpen("card", true);
DialStore.togglePanelOpen("card");
DialStore.getPanelOpen("card");
```

`Folder` also accepts controlled `open` and `onOpenChange` (`@open-change` in Vue), or an initial `defaultOpen`. Inline roots fill their container, ignore `position`, and disable collapse-to-icon interaction.

## Lit elements

Importing `dialkit/lit` defines `<dialkit-root>` and `<dialkit-timeline>`. Call `defineDialKitElements(registry)` to register them in a scoped registry as well.

| Element | Attributes | Event |
| --- | --- | --- |
| `<dialkit-root>` | `position`, `mode`, `theme`, `default-open`, `production-enabled`; `versions` is deprecated and ignored | `dialkit-open-change` with `detail.open` |
| `<dialkit-timeline>` | `theme`, `visible`, `default-visible`, `default-open`, `production-enabled` | `dialkit-visibility-change` with `detail.visible` |

Boolean attributes are true when present, except for the value `"false"`. Events bubble and cross shadow boundaries. A `theme` change applies in place; other changes remount the element's UI. `<dialkit-timeline>` also has `setVisible(visible)`.

The elements add the theme to the document, and an inline `<dialkit-root>` inside a shadow root adds it to that root too. For custom layouts in your own shadow root, add `dialKitStyles` to `static styles`. Under a nonce-based CSP, set `window.litNonce` as you would for Lit.

## Keyboard

| Control | Keys |
| --- | --- |
| Panel or folder | Enter or Space toggles the focused header |
| Slider | Arrows adjust one step; Shift + Arrow or Page Up/Down adjusts ten; Home/End goes to the bounds |
| Numeric editor | Enter opens it from a slider; Enter commits, Escape cancels, Tab commits and advances |
| XY pad | Arrows adjust axes; Shift + Arrow adjusts ten steps; Home resets; Escape cancels a drag |
| Select or preset menu | Enter, Space, or Up/Down opens; arrows, Home/End, and typing navigate; Enter/Space selects; Escape closes |
| Segmented control | Arrows select a segment; Home/End selects the first/last |
| Color picker | Tab moves between controls; arrows adjust the focused control; Escape closes |
| Image picker | Arrows move through images; Enter/Space selects; Escape closes |
| Bézier handles | Arrows move by 0.01; Shift + Arrow by 0.1; Escape cancels a drag |
| Timeline playhead | Left/Right moves by 1 ms; Shift + Left/Right by 0.1 s; Home/End goes to the start/end. A zoomed view follows it |
| Timeline clip | Enter or Space opens its editor, or expands a clip with property tracks; Escape closes the editor and returns focus to the clip |
| Timeline resize handle | Up/Down resizes the dock by 20 px, up to the height of its content |

Menus return focus to their trigger on selection or Escape. Tab and Shift + Tab resume the owning panel's tab order.

### Assigned shortcuts

Shortcut keys use control paths, including nested paths such as `"shadow.blur"`:

```ts
const shortcuts = {
  radius: { key: "r", mode: "fine" },
  "shadow.blur": { key: "b", modifier: "alt", interaction: "drag" },
  visible: { key: "v" },
};
```

| Option | Values | Default |
| --- | --- | --- |
| `key` | A trigger key; optional for `scroll-only` | — |
| `modifier` | `"alt"`, `"shift"`, `"meta"` | None |
| `interaction` | `"scroll"`, `"drag"`, `"move"`, `"scroll-only"` | `"scroll"` |
| `mode` | `"fine"`, `"normal"`, `"coarse"` | `"normal"` |

For sliders, hold the key and scroll, drag horizontally, or move the pointer according to `interaction`. `scroll-only` needs no key. Arrow keys also adjust a slider while its assigned key is held. Toggles flip on the assigned key press.

`normal` uses the slider's step. `fine` uses 1% of its range and `coarse` uses 10%, never less than the step. Shortcut badges show the assigned key and interaction. A shortcut fires only with exactly its declared modifier, so Ctrl+K doesn't trigger a plain `k` shortcut. Shortcuts are disabled while typing in a field, and a focused button or keyboard-operated control keeps the keys it acts on (Enter, Space, Tab, Escape, arrows, Home, End, Page Up, Page Down). If two controls use the same key and modifier, the first registered wins and a warning is logged.

## Custom layouts

Adapters export individual controls, including `Slider`, `Toggle`, `TextControl`, `SelectControl`, `ColorControl`, `ImageControl`, `DialPad`, `TransitionControl`, `Folder`, and `ButtonGroup`. `ControlRenderer` renders a control metadata tree. Keep custom controls inside an element with `class="dialkit-root"` and set `data-theme` to `"system"`, `"light"`, or `"dark"`.

In vanilla and Lit, each control takes a host element and props:

```js
import { mountSlider } from "dialkit/vanilla";
import "dialkit/vanilla/styles.css";

const host = document.querySelector(".dialkit-root");
const props = { label: "Radius", value: 24, min: 0, max: 64, step: 1, onChange };
const slider = mountSlider(host, props);

function onChange(value) {
  props.value = value;
  slider.update(props);
}

// When removing the control: slider.destroy();
```

The matching component name (`Slider` here) aliases the mount function in vanilla. For global assigned shortcuts in a custom vanilla layout without a root, mount `mountShortcutListener()` and destroy it with the layout.

Vue also exports `vDialKit` for mounting a root with a directive, such as `<aside v-dial-kit="'inline'" />`.

## Types

Types are exported from the same entry as the adapter. TypeScript infers values from inline configs; use `satisfies` to preserve types for a separate config:

```ts
import type { DialConfig, ResolvedValues } from "dialkit";

const config = {
  radius: [24, 0, 64],
  position: { type: "pad" },
} satisfies DialConfig;

type Values = ResolvedValues<typeof config>;
```

The public types include control configs, `TransitionConfig`, `DialKitController`, `DialKitValueUpdates`, `ControlMeta`, `PanelConfig`, and `Preset`. Timeline config and value types are exported alongside them.
