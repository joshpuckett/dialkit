// Run after npm run build. Exercises the version gallery end to end: save with
// capture and flash, thumbnails, rename, and the grid, in the plain-HTML bundle
// and (when served) every framework fixture.
// DIALKIT_PLAYWRIGHT may point to an existing Playwright installation.
// The plain-HTML half reads dist/ from DIALKIT_ROOT (default: the working
// directory), not from DIALKIT_FIXTURE_URL; point both at the same build.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const { chromium } = await import(process.env.DIALKIT_PLAYWRIGHT || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const root = process.env.DIALKIT_ROOT || process.cwd();
const [script, styles] = await Promise.all([readFile(resolve(root, 'dist/vanilla/browser.global.js'), 'utf8'), readFile(resolve(root, 'dist/vanilla/styles.css'), 'utf8')]);

// The gallery as a user meets it: New version, the all-versions toggle, a
// "Versions" listbox with one option per version, and the grid dialog.
// The shutter and the flying capture are effects without a role, so those two
// are found by class.
const gallery = target => {
  const strip = target.getByRole('listbox', { name: 'Versions', exact: true });
  const grid = target.getByRole('dialog', { name: 'Versions', exact: true });
  return {
    strip,
    grid,
    create: target.getByRole('button', { name: 'New version', exact: true }),
    toggle: target.getByRole('button', { name: /^All versions/ }),
    thumbs: strip.getByRole('option'),
    thumb: name => strip.getByRole('option', { name, exact: true }),
    // Each thumbnail's name, the text a double-click renames.
    labels: strip.getByTitle('Double-click to rename', { exact: true }),
    card: name => grid.getByRole('button', { name, exact: true }),
    // The grid has finished zooming out once its cards hold still.
    gridAtRest: () => grid.getByRole('button').first().click({ trial: true }),
    gridClosed: () => grid.waitFor({ state: 'detached' }),
  };
};

try {
  await page.setContent(`<!doctype html><style>${styles} body { margin: 0; background: #f2efe9; } #card { width: 200px; height: 200px; margin: 120px; }</style><div id="card"></div>`);
  await page.addScriptTag({ content: script });
  await page.evaluate(() => {
    const kit = DialKit.createDialKit('Card', { color: { type: 'color', default: '#ff5b2e' } });
    const paint = () => { document.getElementById('card').style.background = kit.values.color; };
    kit.subscribe(paint);
    window.kit = kit;
    window.root = DialKit.createDialRoot({ versions: 'thumbnails' });
  });
  const ui = gallery(page);

  // V3 always reserves the compact strip, including a single captured version.
  await ui.create.waitFor();
  assert.equal(await ui.strip.isVisible(), true);
  assert.equal(await ui.toggle.isVisible(), true);
  assert.equal(await ui.thumbs.count(), 1);
  assert.equal(await ui.toggle.getAttribute('data-total'), '1');

  await ui.create.click();
  // The shutter flashes opaque white over the page before the flight.
  const flash = await page.locator('.dialkit-appshot-shutter').evaluate(node => new Promise(resolve => {
    const check = () => {
      const style = getComputedStyle(node);
      if (Number(style.opacity) >= 0.99) resolve(style.backgroundColor);
      else requestAnimationFrame(check);
    };
    check();
  }));
  assert.equal(flash, 'rgb(255, 255, 255)');
  await page.locator('.dialkit-appshot').waitFor({ state: 'detached' });
  assert.equal(await ui.thumbs.count(), 2);
  assert.equal(await ui.thumbs.locator('img').count(), 2);
  assert.deepEqual(await ui.labels.allInnerTexts(), ['V1', 'V2']);

  // Inline rename.
  await ui.thumb('V2').dblclick();
  await page.keyboard.type('Ember');
  await page.keyboard.press('Enter');
  assert.equal(await ui.labels.nth(1).innerText(), 'Ember');
  assert.equal(await ui.thumb('Ember').count(), 1);

  // Edit V2, then pick V1 from the grid; values follow.
  await page.evaluate(() => kit.setValues({ color: '#2e6bff' }));
  await ui.toggle.click();
  assert.equal(await ui.toggle.getAttribute('aria-pressed'), 'true');
  await ui.gridAtRest();
  assert.equal(await ui.grid.getAttribute('data-theme'), 'dark');
  await ui.card('V1').click();
  await ui.gridClosed();
  assert.equal(await page.evaluate(() => kit.values.color), '#ff5b2e');
  assert.equal(await ui.toggle.getAttribute('aria-pressed'), 'false');

  // The toggle closes the grid too.
  await ui.toggle.click();
  await ui.gridAtRest();
  await ui.toggle.click();
  await ui.gridClosed();

  // With the grid open, a panel thumbnail zooms into its version.
  await ui.toggle.click();
  await ui.gridAtRest();
  await ui.thumb('Ember').click();
  await ui.gridClosed();
  assert.equal(await page.evaluate(() => kit.values.color), '#2e6bff');

  // In the v3 layout the gallery lives inside the collapsible panel header.
  // Deletion removes the click target before the header receives the event.
  assert.equal(await ui.strip.evaluate(strip => !!strip.closest('.dialkit-panel-toolbar')), true);
  await ui.strip.getByRole('button', { name: 'Delete Ember' }).press('Enter');
  assert.equal(await page.evaluate(() => kit.values.color), '#ff5b2e');
  assert.equal(await page.locator('.dialkit-folder-root').getAttribute('data-open'), 'true');

  assert.deepEqual(errors, []);
  await page.close();
  console.log('vanilla bundle: version gallery checks passed');

  // Every framework mounts the same gallery; check each packaged adapter.
  // Run node scripts/build-toolbar-fixtures.mjs and serve .toolbar-fixtures
  // on port 3011 (or set DIALKIT_FIXTURE_URL) to include them.
  const fixtures = process.env.DIALKIT_FIXTURE_URL || 'http://127.0.0.1:3011';
  if (await fetch(`${fixtures}/react.html`, { method: 'HEAD' }).then(r => r.ok, () => false)) {
    for (const name of ['react', 'solid', 'vue', 'svelte', 'lit', 'vanilla']) {
      const fixture = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const fixtureErrors = [];
      fixture.on('pageerror', error => fixtureErrors.push(error.message));
      await fixture.goto(`${fixtures}/${name}.html?versions=thumbnails`);
      const fui = gallery(fixture);
      const copy = fixture.getByRole('button', { name: 'Copy prompt', exact: true });
      await copy.waitFor();
      assert.equal(await fui.toggle.isVisible(), true, `${name}: V1 grid toggle`);
      assert.equal(await fui.thumb('V1').isVisible(), true, `${name}: V1 thumbnail`);
      await fui.create.click();
      const white = await fixture.locator('.dialkit-appshot-shutter').evaluate(node => getComputedStyle(node).backgroundColor);
      assert.equal(white, 'rgb(255, 255, 255)', `${name}: white flash`);
      await fixture.locator('.dialkit-appshot').waitFor({ state: 'detached' });
      assert.equal(await fui.thumbs.locator('img').count(), 2, `${name}: two thumbnails`);
      await fui.thumb('V2').press('F2');
      await fixture.keyboard.type('Ember');
      await fixture.keyboard.press('Enter');
      assert.equal(await fui.labels.nth(1).innerText(), 'Ember', `${name}: rename`);
      await fui.toggle.click();
      await fui.gridAtRest();
      assert.equal(await copy.isDisabled(), true, `${name}: copy disabled in grid`);
      await fui.card('V1').click();
      await fui.gridClosed();
      assert.equal(await fui.thumb('V1').getAttribute('aria-selected'), 'true', `${name}: V1 selected from grid`);
      assert.equal(await copy.isDisabled(), false, `${name}: copy enabled after grid`);
      assert.deepEqual(fixtureErrors, [], `${name}: no page errors`);
      await fixture.close();
      console.log(`${name}: version gallery checks passed`);
    }
  } else {
    console.log(`Framework fixtures not served at ${fixtures}; skipped.`);
  }
} finally {
  await browser.close();
}
