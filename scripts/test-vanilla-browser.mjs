// Run after npm run build. Playwright is test tooling only, never an adapter dependency.
// DIALKIT_PLAYWRIGHT may point to an existing Playwright installation.
// Load the standalone files from disk. Keep the file origin for persistence and reloads.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const { chromium } = await import(process.env.DIALKIT_PLAYWRIGHT || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
// Tall enough that the open panel, with its version gallery, ends above the timeline dock.
const page = await browser.newPage({ viewport: { width: 1280, height: 1200 } });
const errors = [];
const remoteRequests = [];
page.on('request', request => { if (/^https?:/.test(request.url())) remoteRequests.push(request.url()); });
page.on('pageerror', error => errors.push(error.message));
const dir = await mkdtemp(resolve(tmpdir(), 'dialkit-vanilla-'));
const url = pathToFileURL(resolve(dir, 'fixture.html'));
const dist = pathToFileURL(resolve(process.env.DIALKIT_ROOT || '.', 'dist/vanilla')).href;
try {
  await writeFile(url, `<!doctype html><meta charset="utf-8">
    <link rel="stylesheet" href="${dist}/styles.css">
    <script src="${dist}/browser.global.js"></script>
    <main style="width:360px;margin-left:380px">
      <h1>Controls</h1>
      <button id="open">Open panel</button>
      <button id="close">Close panel</button>
      <output aria-label="Last action"></output>
    </main>`);
  await page.addInitScript(() => window.addEventListener('DOMContentLoaded', () => {
    const { createDialKit, createDialRoot, createDialTimeline, createDialTimelineRoot } = window.DialKit;
    const params = new URLSearchParams(location.search);
    const theme = params.get('theme') ?? undefined;
    const inline = params.has('inline');
    const kit = createDialKit('Card', {
      radius: [24, 0, 64, 1], visible: true, title: 'Title', accent: '#a78bfa',
      choice: { type: 'select', options: ['center', 'left', 'right'] },
      cover: { type: 'image', options: [{ label: 'Coral', value: 'data:image/svg+xml,' +
        encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="coral"/></svg>') }] },
      position: { type: 'pad' },
      motion: {
        _collapsed: true, spring: { type: 'spring', visualDuration: .3, bounce: .2 },
        transition: { type: 'easing', duration: .5, ease: [.25, -.6, .6, 1.6] },
      },
      actions: { _collapsed: true, replay: { type: 'action' } },
    }, {
      id: 'vanilla-test', persist: true, shortcuts: { radius: { key: 'r' } },
      onAction(path) { document.querySelector('output').textContent = path; timeline.replay(); },
    });
    const root = createDialRoot(inline ? { theme, mode: 'inline', target: document.querySelector('main') } : { theme });
    const timeline = createDialTimeline('Motion', {
      duration: 4,
      card: {
        move: { at: .5, duration: 2, from: { x: -80 }, to: { x: 80 }, transition: { type: 'easing', duration: 2, ease: [.25, .1, .25, 1] } },
        pulse: { at: 0, from: { opacity: .4 }, steps: [{ duration: 1, to: { opacity: 1 } }, { duration: 1, to: { opacity: .4 } }] },
      },
    }, { autoplay: false });
    const dock = createDialTimelineRoot({ theme });
    document.querySelector('#open').onclick = () => kit.setOpen(true);
    document.querySelector('#close').onclick = () => kit.setOpen(false);
    window.fixture = { kit, root, timeline, dock };
    window.addEventListener('pagehide', () => { dock.destroy(); root.destroy(); timeline.destroy(); kit.destroy(); }, { once: true });
  }));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(url.href);
  await page.waitForFunction(() => window.fixture);
  const themes = () => page.evaluate(() => [fixture.root, fixture.dock].map(view => view.element.dataset.theme));
  assert.deepEqual(await themes(), ['dark', 'dark']);
  const values = () => page.evaluate(() => window.fixture.kit.values);
  // The panel's version gallery: one thumbnail per version in a "Versions" listbox.
  const gallery = page.getByRole('listbox', { name: 'Versions', exact: true });
  const version = name => gallery.getByRole('option', { name, exact: true });
  const selected = name => gallery.getByRole('option', { name, exact: true, selected: true }).waitFor();
  await page.getByRole('slider', { name: 'Radius', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal((await values()).radius, 25);
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'Radius value' }).fill('42');
  await page.keyboard.press('Enter');
  assert.equal((await values()).radius, 42);
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('A\nmultiline title');
  assert.equal((await values()).title, 'A\nmultiline title');
  await page.getByRole('radio', { name: 'Off', exact: true }).click();
  assert.equal((await values()).visible, false);
  await page.getByRole('button', { name: 'Choice Center', exact: true }).click();
  await page.getByRole('option', { name: 'Left', exact: true }).click();
  assert.equal((await values()).choice, 'left');
  await page.getByRole('group', { name: /^Position:/ }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal((await values()).position.x, .01);
  await page.getByRole('button', { name: 'Pick accent color' }).click();
  await page.getByRole('textbox', { name: 'CSS color', exact: true }).fill('oklch(0.65 0.18 285 / 0.6)');
  await page.keyboard.press('Enter');
  assert.equal((await values()).accent, 'oklch(0.65 0.18 285 / 0.6)');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Choose cover image/ }).click();
  await page.getByRole('button', { name: 'Coral', exact: true }).click();
  assert.ok((await values()).cover.startsWith('data:image/'));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.getByRole('radio', { name: 'Physics', exact: true }).first().click();
  await page.getByRole('slider', { name: 'Stiffness', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal((await values()).motion.spring.stiffness, 201);
  await page.getByRole('radio', { name: 'Time', exact: true }).first().click();
  assert.equal((await values()).motion.spring.visualDuration, .3);
  await page.getByRole('button', { name: /^Bézier handle 1:/ }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal((await values()).motion.transition.ease[0], .26);
  await page.getByRole('radio', { name: 'Time', exact: true }).nth(1).click();
  await page.getByRole('radio', { name: 'Easing', exact: true }).nth(1).click();
  assert.equal((await values()).motion.transition.ease[0], .26);
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.getByRole('button', { name: 'Actions', exact: true }).click();
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  assert.equal(await page.getByRole('status', { name: 'Last action' }).textContent(), 'actions.replay');
  await page.evaluate(() => window.fixture.timeline.pause());
  // Edits made before saving go with the new version, and the version they
  // were made on keeps what it held. After that, each version keeps its own.
  await page.getByRole('button', { name: 'New version', exact: true }).click();
  await selected('V2');
  // New version stays disabled until the capture has flown into its thumbnail.
  await page.getByRole('button', { name: 'New version', exact: true, disabled: false }).waitFor();
  const galleryWrites = await page.evaluate(() => {
    const observer = new MutationObserver(() => {});
    observer.observe(document.querySelector('.dialkit-versions'), {
      subtree: true, attributes: true, childList: true, characterData: true,
    });
    window.fixture.kit.setValue('radius', 50);
    const count = observer.takeRecords().length;
    observer.disconnect();
    return count;
  });
  assert.equal(galleryWrites, 0, 'a slider edit leaves the version gallery untouched');
  await version('V1').click();
  await selected('V1');
  assert.equal((await values()).radius, 24);
  await version('V2').click();
  await selected('V2');
  assert.equal((await values()).radius, 50);
  // Follow the same surface through a reversal. Its controls keep their layout
  // width while the frame shrinks and the docked edge stays fixed.
  const motion = await page.evaluate(async () => {
    const panel = document.querySelector('.dialkit-panel-inner');
    const controls = panel.querySelector('.dialkit-folder-root');
    // Let the selected version finish changing the height of its gallery.
    await Promise.allSettled(panel.getAnimations({ subtree: true })
      .filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished));
    const before = panel.getBoundingClientRect();
    const deadline = performance.now() + 3000;
    const frame = () => {
      if (performance.now() > deadline) throw new Error('Panel did not settle');
      return new Promise(resolve => requestAnimationFrame(resolve));
    };
    const layoutWidth = controls.offsetWidth;
    window.fixture.kit.setOpen(false);
    await frame();
    while (panel.hasAttribute('data-morphing') && panel.offsetWidth >= before.width - 2) await frame();
    const middle = panel.getBoundingClientRect();
    const sameLayout = controls.offsetWidth === layoutWidth;
    window.fixture.kit.setOpen(true);
    await frame();
    while (panel.hasAttribute('data-morphing')) await frame();
    return {
      single: document.querySelectorAll('.dialkit-panel-inner').length === 1 && panel.contains(controls),
      shrank: middle.width > 42 && middle.width < before.width && middle.height < before.height,
      anchored: Math.abs(middle.right - before.right) < 1,
      restored: panel.offsetWidth === before.width && panel.offsetHeight === Math.round(before.height),
      sameLayout,
    };
  });
  assert.deepEqual(motion, { single: true, shrank: true, anchored: true, restored: true, sameLayout: true });
  await page.getByRole('button', { name: 'Close panel', exact: true }).click();
  assert.equal(await page.locator('.dialkit-panel-inner').getAttribute('data-collapsed'), 'true');
  await page.getByRole('button', { name: 'Open panel', exact: true }).click();
  await page.locator('h1').click();
  await page.keyboard.down('r'); await page.keyboard.press('ArrowRight'); await page.keyboard.up('r');
  assert.equal((await values()).radius, 51);
  // No double keyboard handling with two roots.
  await page.evaluate(() => { window.extraRoot = DialKit.createDialRoot({ position: 'top-left' }); });
  await page.keyboard.down('r'); await page.keyboard.press('ArrowRight'); await page.keyboard.up('r');
  assert.equal((await values()).radius, 52);
  await page.evaluate(() => window.extraRoot.destroy());
  await page.getByRole('button', { name: 'Actions', exact: true }).click();
  // Moving the collapsed panel must not turn the drag's release into a click.
  await page.getByRole('button', { name: 'Close panel', exact: true }).click();
  const bubble = page.locator('.dialkit-panel-inner');
  await page.locator('.dialkit-panel-inner[data-bubble]:not([data-morphing])').waitFor();
  const bubbleBox = await bubble.boundingBox();
  await page.mouse.move(bubbleBox.x + 21, bubbleBox.y + 21); await page.mouse.down(); await page.mouse.move(80, 120, { steps: 8 }); await page.mouse.up();
  assert.equal(await bubble.getAttribute('data-collapsed'), 'true');
  assert.ok((await page.locator('.dialkit-panel').boundingBox()).x < 100);
  await bubble.click();
  assert.equal(await bubble.getAttribute('data-collapsed'), 'false');
  await page.getByRole('button', { name: 'Close panel', exact: true }).click();
  await page.getByRole('button', { name: 'Open panel', exact: true }).click();
  // Return the panel to its original corner before using the canvas.
  await page.evaluate(() => { window.fixture.root.destroy(); window.fixture.root = DialKit.createDialRoot({ theme: 'dark' }); });
  // Timeline transport, clip editing, dragging, and resizing use the same store.
  const ruler = await page.locator('.dialkit-timeline-ruler').boundingBox();
  await page.mouse.click(ruler.x + ruler.width / 2, ruler.y + ruler.height / 2);
  assert.ok(Math.abs(await page.evaluate(() => window.fixture.timeline.values.time) - 2) < .02);
  await page.getByRole('button', { name: 'Edit Move', exact: true }).click();
  await page.getByRole('dialog', { name: 'Edit Move', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close editor', exact: true }).click();
  let bar = await page.getByRole('button', { name: 'Edit Move', exact: true }).boundingBox();
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2); await page.mouse.down(); await page.mouse.move(bar.x + bar.width / 2 + 40, bar.y + bar.height / 2, { steps: 5 }); await page.mouse.up();
  assert.ok(await page.evaluate(() => window.fixture.timeline.values.card.move.at) > .5);
  const handle = page.getByRole('button', { name: 'Edit Move', exact: true }).locator('[data-edge="end"]');
  const edge = await handle.boundingBox();
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2); await page.mouse.down(); await page.mouse.move(edge.x + edge.width / 2 - 35, edge.y + edge.height / 2, { steps: 5 }); await page.mouse.up();
  assert.ok(await page.evaluate(() => window.fixture.timeline.values.card.move.duration) < 2);
  // Rewind moves the transport only. Reset restores the active version in place.
  const actions = page.locator('.dialkit-timeline-actions');
  const rewind = actions.getByRole('button', { name: 'Rewind', exact: true });
  const reset = actions.getByRole('button', { name: 'Reset timeline', exact: true });
  const versions = actions.getByRole('button', { name: 'Versions', exact: true });
  const editedAt = await page.evaluate(() => window.fixture.timeline.values.card.move.at);
  await rewind.click();
  assert.equal(await page.evaluate(() => window.fixture.timeline.values.time), 0);
  assert.equal(await page.evaluate(() => window.fixture.timeline.values.playing), false);
  assert.equal(await page.evaluate(() => window.fixture.timeline.values.card.move.at), editedAt);
  await versions.click();
  const create = page.locator('.dialkit-preset-dropdown .dialkit-preset-create');
  await create.waitFor();
  assert.ok(await create.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientHeight >= el.scrollHeight));
  assert.ok(await create.evaluate(el => el.closest('.dialkit-preset-dropdown').clientWidth > document.querySelector('.dialkit-timeline-actions .dialkit-preset-trigger').clientWidth));
  await create.click();
  assert.equal(await versions.textContent(), 'V2');
  await page.evaluate(() => window.fixture.timeline.seek(1.2));
  assert.ok(await reset.isEnabled());
  await reset.click();
  assert.ok(await reset.isDisabled());
  assert.equal(await versions.textContent(), 'V2');
  assert.equal(await page.evaluate(() => window.fixture.timeline.values.card.move.at), .5);
  assert.equal(await page.evaluate(() => window.fixture.timeline.values.card.move.duration), 2);
  assert.equal(await page.evaluate(() => window.fixture.timeline.values.time), 1.2);
  await versions.click();
  await page.locator('.dialkit-preset-dropdown').getByRole('menuitemradio', { name: 'V1', exact: true }).click();
  assert.equal(await versions.textContent(), 'V1');
  await page.evaluate(() => window.fixture.timeline.play());
  await rewind.click();
  assert.equal(await page.evaluate(() => window.fixture.timeline.values.playing), true);
  await page.evaluate(() => window.fixture.timeline.pause());
  await page.getByRole('button', { name: 'Collapse timeline', exact: true }).click();
  await page.getByRole('button', { name: 'Expand timeline', exact: true }).click();
  // Sequence boundaries and independent property tracks remain editable.
  const pulse = page.getByRole('button', { name: 'Edit Pulse', exact: true });
  const boundary = await pulse.locator('[data-boundary="0"]').boundingBox();
  await page.mouse.move(boundary.x + 2, boundary.y + boundary.height / 2); await page.mouse.down(); await page.mouse.move(boundary.x + 32, boundary.y + boundary.height / 2, { steps: 5 }); await page.mouse.up();
  assert.ok(await page.evaluate(() => DialKit.DialStore.getValue(window.fixture.timeline.id, 'card.pulse.step1.duration')) > 1);
  await pulse.locator('[data-step="step1"]').click();
  await page.getByRole('dialog', { name: /Edit Pulse/ }).waitFor();
  await page.getByRole('button', { name: 'Close editor', exact: true }).click();
  await page.evaluate(() => { window.trackTimeline = DialKit.createDialTimeline('Tracks', { duration: 5, float: { at: 0, loop: true, props: { y: { from: -9, to: 9, duration: 1 }, scale: { from: .9, to: 1.1, duration: 2 } } } }, { autoplay: false }); });
  await page.getByRole('button', { name: 'Edit Float', exact: true }).click();
  const track = page.getByRole('button', { name: 'Edit Float · Y', exact: true });
  const trackBox = await track.boundingBox();
  await page.mouse.move(trackBox.x + trackBox.width / 2, trackBox.y + trackBox.height / 2); await page.mouse.down(); await page.mouse.move(trackBox.x + trackBox.width / 2 + 40, trackBox.y + trackBox.height / 2, { steps: 5 }); await page.mouse.up();
  assert.ok(await page.evaluate(() => DialKit.DialStore.getValue(window.trackTimeline.id, 'float.y.delay')) > 0);
  assert.ok(await page.locator('.dialkit-timeline-clip-ghost').count() > 0);
  await page.evaluate(() => window.trackTimeline.destroy());
  // Zoom and reset work without changing the timeline values.
  // Start beside the playhead: as in every adapter, a press on its flag scrubs.
  await page.keyboard.down('Alt');
  await page.mouse.move(ruler.x + ruler.width * 0.75, ruler.y + ruler.height / 2); await page.mouse.down(); await page.mouse.move(ruler.x + ruler.width * 0.75 + 100, ruler.y + ruler.height / 2, { steps: 5 }); await page.mouse.up();
  await page.keyboard.up('Alt');
  assert.equal(await page.locator('.dialkit-timeline-horizontal-scroll').isVisible(), true);
  await page.keyboard.down('Shift'); await page.mouse.click(ruler.x + ruler.width / 2, ruler.y + ruler.height / 2); await page.keyboard.up('Shift');
  assert.equal(await page.locator('.dialkit-timeline-horizontal-scroll').isVisible(), false);
  await page.evaluate(() => window.fixture.dock.setVisible(false));
  assert.equal(await page.locator('.dialkit-timeline').isVisible(), false);
  // Plain JS named this button "Toggle timeline" in 2.x; 3.0 names it by what a press does, as the frameworks always did.
  await page.getByRole('button', { name: /^(Toggle|Show) timeline$/ }).click();
  assert.equal(await page.locator('.dialkit-timeline').isVisible(), true);
  // Persistence and fresh mount use the same public value shape.
  await page.reload(); await page.waitForFunction(() => window.fixture);
  assert.equal((await values()).radius, 52);
  await page.screenshot({ path: '/tmp/dialkit-vanilla.png' });
  await page.evaluate(() => { Object.values(window.fixture).forEach(value => value.destroy()); });
  assert.equal(await page.locator('.dialkit-root').count(), 0);
  assert.equal(await page.evaluate(() => DialKit.DialStore.getPanels().length + DialKit.TimelineStore.getTimelines().length), 0);
  await page.keyboard.down('r'); await page.mouse.wheel(0, -100); await page.keyboard.up('r');
  // Root membership and inline/light rendering tolerate dynamic registration.
  await page.goto(url.href + '?inline&theme=light'); await page.waitForFunction(() => window.fixture);
  assert.deepEqual(await themes(), ['light', 'light']);
  await page.evaluate(() => { window.second = DialKit.createDialKit('Second', { speed: 1 }); });
  assert.equal(await page.locator('.dialkit-panel').getAttribute('data-multiple'), 'true');
  await page.getByRole('button', { name: 'Second', exact: true }).click();
  await page.evaluate(() => window.second.setOpen(true));
  assert.equal(await page.getByRole('slider', { name: 'Speed', exact: true }).isVisible(), true);
  await page.evaluate(() => window.second.destroy());
  assert.equal(await page.locator('.dialkit-panel-inline').count(), 1);
  await page.screenshot({ path: '/tmp/dialkit-vanilla-inline.png', fullPage: true });
  await page.evaluate(() => Object.values(window.fixture).forEach(value => value.destroy()));
  // A second root shares the same locks. A literal dot in a key must
  // never turn it into a field of a different control during reset.
  page.setDefaultTimeout(4000);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => {
    window.locks = DialKit.createDialKit('Options', {
      size: [5, 0, 10, 1], 'size.x': [2, 0, 10, 1],
      entry: { type: 'spring', visualDuration: 0.3, bounce: 0.2 },
      run: { type: 'action' },
    });
    window.left = DialKit.createDialRoot({ position: 'top-left' });
    window.right = DialKit.createDialRoot({ position: 'top-right', theme: 'dark' });
  });
  const roots = page.locator('.dialkit-root');
  const palette = () => roots.evaluateAll(nodes => nodes.map(node => {
    const style = getComputedStyle(node);
    return ['--surface', '--dial-surface', '--dial-text-secondary', '--dial-border']
      .map(token => style.getPropertyValue(token).trim());
  }));
  const dark = await palette();
  assert.equal(dark.length, 2);
  assert.deepEqual(dark[0], dark[1], 'the default matches explicit dark');
  await page.emulateMedia({ colorScheme: 'light' });
  assert.deepEqual(await palette(), dark, 'a light system does not change the default');
  await page.evaluate(() => window.left.update({ theme: 'system' }));
  await page.evaluate(() => window.right.update({ theme: 'light' }));
  const light = await palette();
  assert.deepEqual(light[0], light[1], 'explicit system follows the light preference');
  assert.notDeepEqual(light[0], dark[0]);
  await page.emulateMedia({ colorScheme: 'dark' });
  assert.deepEqual(await palette(), [dark[0], light[1]]);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.evaluate(() => window.left.update({ theme: undefined }));
  assert.deepEqual(await palette(), [dark[0], light[1]], 'clearing the theme restores dark');
  const left = roots.first(), right = roots.last();
  const pin = (root, name) => root.getByRole('button', { name, exact: true });
  const field = (root, name) => root.getByRole('slider', { name, exact: true });
  const toggleLock = async (root, label, button) => {
    await field(root, label).hover({ position: { x: 12, y: 16 } });
    await pin(root, button).click();
  };
  assert.equal(await pin(left, 'Lock Run').count(), 0);
  await field(left, 'Size.x').press('ArrowRight');
  await toggleLock(left, 'Size.x', 'Lock Size.x');
  await pin(right, 'Unlock Size.x').waitFor();
  await field(right, 'Size.x').press('ArrowRight');
  await field(right, 'Size').press('ArrowRight');
  const resetOptions = pin(right, 'Reset Options to original values');
  await resetOptions.click();
  assert.deepEqual(await page.evaluate(() => [locks.values.size, locks.values['size.x']]), [5, 3]);
  assert.ok(await resetOptions.isDisabled());
  await toggleLock(right, 'Size.x', 'Unlock Size.x');
  await resetOptions.click();
  await field(left, 'Bounce').press('ArrowRight');
  await toggleLock(left, 'Bounce', 'Lock Entry Bounce');
  assert.ok(await resetOptions.isDisabled());
  await right.getByRole('radio', { name: 'Physics' }).click();
  assert.ok(await resetOptions.isEnabled(), 'a hidden field cannot block the visible editor');
  await resetOptions.click();
  assert.equal(await page.evaluate(() => locks.values.entry.bounce), .2);
  await pin(left, 'Unlock Entry Bounce').waitFor();
  await page.evaluate(() => {
    window.left.destroy();
    window.right.destroy();
    window.locks.destroy();
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(remoteRequests, []);
  console.log('Vanilla browser integration passed (controls, presets, shortcuts, timeline, persistence, cleanup).');
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}
