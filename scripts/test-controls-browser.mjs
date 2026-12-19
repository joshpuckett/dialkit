// After a build, run scripts/build-control-fixtures.mjs and serve .toolbar-fixtures on port 3011.
// Read the host's rendered output, so an updated control with a stale binding fails too.
import assert from 'node:assert/strict';
const { chromium, webkit } = await import(process.env.DIALKIT_PLAYWRIGHT || 'playwright');
const browser = process.env.DIALKIT_BROWSER === 'webkit'
  ? await webkit.launch()
  : await chromium.launch({ channel: 'chrome' });
const base = process.env.DIALKIT_CONTROL_URL || `${process.env.DIALKIT_FIXTURE_URL || 'http://127.0.0.1:3011'}/control-fixtures`;

async function check(framework) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1100 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const slider = name => page.getByRole('slider', { name, exact: true });
  const output = page.locator('output[aria-label="Values"]');
  const values = async () => JSON.parse(await output.textContent());
  try {
    await page.goto(`${base}/${framework}.html?values`);
    await button('Open panel').click();
    await slider('Fade start').waitFor();
    const initial = await values();
    assert.deepEqual(initial.fade, [20, 80]);
    assert.ok(!('meter' in initial));

    await slider('Fade start').press('ArrowRight');
    await slider('Fade end').press('ArrowLeft');
    assert.deepEqual((await values()).fade, [21, 79]);
    const fadeStart = slider('Fade start'), fadeEnd = slider('Fade end');
    const track = page.locator('.dialkit-range-row');
    await fadeStart.press('PageUp');
    await fadeEnd.press('PageDown');
    await track.hover();
    const rangeCursor = () => track.evaluate(el => getComputedStyle(el).cursor);
    assert.equal(await rangeCursor(), 'grab');
    await page.mouse.down();
    assert.equal(await rangeCursor(), 'grabbing');
    await page.mouse.up();
    for (const handle of [fadeStart, fadeEnd]) {
      await handle.hover();
      assert.equal(await rangeCursor(), 'ew-resize');
      assert.equal(await handle.getAttribute('data-target'), '');
      assert.equal(await track.locator('[data-target]').count(), 1);
    }
    for (const [expected, dx] of [[69, -30], [0, 30], [100, -30]]) {
      if (expected === 100) await fadeEnd.press('End');
      await fadeStart.press(expected === 0 ? 'Home' : 'End');
      if (expected === 0) await fadeEnd.press('Home');
      assert.deepEqual((await values()).fade, [expected, expected]);
      // Keys spring the ends there; wait for the band to settle.
      await page.waitForFunction(() => document.querySelector('.dialkit-range-row .dialkit-slider-fill').getBoundingClientRect().width === 0);
      await page.waitForFunction(() => !document.querySelector('.dialkit-range-row').getAnimations().length);
      await page.waitForTimeout(300);
      const [left, right, row] = await Promise.all([fadeStart.boundingBox(), fadeEnd.boundingBox(), track.boundingBox()]);
      assert.equal((await track.locator('.dialkit-slider-fill').boundingBox()).width, 0);
      assert.ok(Math.abs(right.x - left.x - 4) < 0.1);
      const center = (left.x + right.x + left.width) / 2;
      // The pair straddles where a slider's handle stands at the value (handle-geometry.ts).
      const sliderCentre = Math.max(6, row.width * expected / 100 + 15 * Math.min(expected, 100 - expected) / 100 - 7.5);
      assert.ok(Math.abs(center - row.x - sliderCentre) <= 1.1, `${center - row.x} near ${sliderCentre}`);
      const box = dx < 0 ? left : right;
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y);
      await page.mouse.up();
      const [a, b] = (await values()).fade;
      assert.ok(dx < 0 ? a < expected && b === expected : a === expected && b > expected);
    }
    await slider('Tilt').press('ArrowLeft');
    assert.equal((await values()).tilt, 359);
    await slider('Tilt').press('Enter');
    const edit = page.getByRole('textbox', { name: 'Tilt', exact: true });
    await edit.fill('42');
    await edit.press('Escape');
    assert.equal((await values()).tilt, 359);
    await slider('Tilt').press('Enter');
    await edit.fill('405');
    await edit.press('Enter');
    assert.equal((await values()).tilt, 45);

    await slider('Size X').press('ArrowRight');
    assert.deepEqual((await values()).size, [1.01, 1.01]);
    await button('Unlink Size axes').click();
    await slider('Size Y').press('ArrowLeft');
    assert.deepEqual((await values()).size, [1.01, 1]);

    const y = slider('Size Y');
    await y.click();
    const yInput = page.getByRole('textbox', { name: 'Size Y', exact: true });
    await yInput.fill('1.12');
    await yInput.press('Enter');
    assert.deepEqual((await values()).size, [1.01, 1.12]);
    const field = await y.boundingBox();
    await page.mouse.move(field.x + 5, field.y + field.height / 2);
    await page.mouse.down();
    await page.mouse.move(field.x + 15, field.y + field.height / 2, { steps: 4 });
    await page.mouse.up();
    assert.equal(await yInput.count(), 0);
    assert.deepEqual((await values()).size, [1.01, 1.17]);
    await y.click();
    await yInput.fill('1');
    await yInput.press('Enter');

    const fill = button('Pick fill color');
    const picker = page.getByRole('dialog', { name: 'Fill color picker' });
    const mode = name => picker.getByRole('radio', { name, exact: true });
    const css = picker.getByRole('textbox', { name: 'CSS color' });
    async function checkPickerRows() {
      const rows = await picker.locator([
        '.dialkit-labeled-control', '.dialkit-gradient-strip', '.dialkit-value-row',
        '.dialkit-color-plane', '.dialkit-color-track-row', '.dialkit-color-css-row',
      ].join(', ')).evaluateAll(nodes => nodes.filter(n => n.offsetHeight).map(n => {
        const { top, bottom, height } = n.getBoundingClientRect();
        return { top, bottom, height, field: n.classList.contains('dialkit-color-plane') };
      }));
      assert.ok(rows.length >= 6);
      rows.forEach((row, i) => {
        if (!row.field) assert.equal(row.height, 36);
        if (i) assert.equal(row.top, rows[i - 1].bottom, 'adjacent picker rows touch');
      });
    }
    await page.setViewportSize({ width: 1280, height: 680 });
    // A tiled gradient paints the last stop beneath the opposite border.
    assert.ok(await fill.evaluate(el => {
      const style = getComputedStyle(el);
      return style.backgroundOrigin.startsWith('border-box') && style.backgroundRepeat.startsWith('no-repeat');
    }), 'The gradient should cover the border without repeating');
    await fill.click();
    assert.equal(await mode('Linear').getAttribute('aria-checked'), 'true');
    assert.equal(await css.inputValue(), '#2b3a67');
    const knob = picker.locator('.dialkit-angle-knob');
    await knob.waitFor();
    await picker.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
    await checkPickerRows();
    const switchY = (await mode('Linear').boundingBox()).y;
    await mode('Radial').click();
    await checkPickerRows();
    assert.equal(await knob.count(), 0);
    await slider('Center X').press('ArrowLeft');
    assert.match((await values()).fill, /^radial-gradient\(ellipse at 49% 50%,/);
    await mode('Angular').click();
    await checkPickerRows();
    await slider('Center Y').press('ArrowRight');
    assert.match((await values()).fill, /^conic-gradient\(from 90deg at 49% 51%,/);
    assert.equal((await mode('Angular').boundingBox()).y, switchY);
    const dial = await knob.boundingBox();
    await page.mouse.click(dial.x + dial.width / 2, dial.y + dial.height - 3);
    assert.match((await values()).fill, /^conic-gradient\(from 180deg at 49% 51%,/);
    await slider('Angle').press('Enter');
    const angleInput = picker.getByRole('textbox', { name: 'Angle', exact: true });
    await angleInput.fill('450');
    await angleInput.press('Enter');
    await mode('Linear').click();
    assert.equal(await slider('Center X').count(), 0);
    assert.equal((await values()).fill, initial.fill, 'switching back should restore the authored CSS');
    const handle = await slider('Fill stop 1 position').boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 38, handle.y + handle.height / 2);
    assert.notEqual((await values()).fill, initial.fill);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal((await values()).fill, initial.fill, 'cancel must preserve the original shorthand');
    await picker.locator('.dialkit-gradient-track').click();
    assert.match((await values()).fill, / 50%/);
    await button('Remove color stop').click();
    await button('Add color stop').click();
    await slider('Fill stop 2 position').press('ArrowRight');
    assert.match((await values()).fill, / 51%/);
    await css.fill('#ff3355');
    await css.press('Enter');
    assert.match((await values()).fill, /#ff3355 51%/);
    await slider('Opacity').press('Home');
    assert.match((await values()).fill, /#2b3a67 0%, #ff335500 51%, #ffcf8b 100%/);
    await slider('Opacity').press('End');
    assert.equal(await page.locator('.dialkit-color-plane').count(), 1);
    const edited = (await values()).fill;
    await mode('Solid').click();
    await checkPickerRows();
    assert.equal((await values()).fill, '#ff3355');
    await mode('Angular').click();
    assert.match((await values()).fill, /from 90deg at 49% 51%, #2b3a67 0%, #ff3355 51%, #ffcf8b 100%/);
    await mode('Linear').click();
    assert.equal((await values()).fill, edited);
    await button('Remove color stop').click();
    assert.doesNotMatch((await values()).fill, / 51%/);
    await slider('Angle').press('End');
    assert.match((await values()).fill, /^linear-gradient\(359deg,/);
    await slider('Angle').press('ArrowRight');
    assert.match((await values()).fill, /^linear-gradient\(0deg,/);
    await mode('Linear').press('Escape');
    await picker.waitFor({ state: 'detached' });
    const raw = page.getByRole('textbox', { name: 'Fill color value', exact: true });
    await raw.fill('#2255aa');
    await raw.press('Enter');
    await fill.click();
    await mode('Linear').click();
    assert.match((await values()).fill, /^linear-gradient\(90deg, #2255aa 0%, #2255aa00 100%\)$/);
    const pasted = 'linear-gradient(to right, #fff, oklch(62% 0.12 50) 42%, #111)';
    await css.fill(pasted);
    await css.press('Enter');
    assert.equal((await values()).fill, pasted);
    for (const [name, cssValue] of [
      ['Radial', 'radial-gradient(circle at 30% 60%, #fff, #111)'],
      ['Angular', 'conic-gradient(from 30deg at 40% 70%, #fff 0deg, #111 270deg)'],
      ['Linear', pasted],
    ]) {
      await css.fill(cssValue);
      await css.press('Enter');
      assert.equal((await values()).fill, cssValue);
      assert.equal(await mode(name).getAttribute('aria-checked'), 'true');
      assert.ok(await fill.evaluate(el => getComputedStyle(el).backgroundImage.startsWith(el.title.split('(')[0])));
    }
    await css.fill('linear-gradient(bad)');
    await css.press('Enter');
    assert.equal((await values()).fill, pasted);
    assert.equal(await css.getAttribute('aria-invalid'), 'true');
    await css.press('Escape');
    await page.setViewportSize({ width: 1280, height: 1100 });

    await button('Roll Pattern').click();
    assert.notEqual((await values()).pattern, initial.pattern);
    await button('Increase Count').click();
    assert.equal((await values()).count, 1);
    await button('Origin center').press('ArrowUp');
    assert.equal((await values()).origin, 'top');
    const grid = page.locator('.dialkit-anchor-grid').first();
    await grid.scrollIntoViewIfNeeded();
    const pad = await grid.boundingBox();
    // Each dot owns its full cell, including the corners between visible dots.
    assert.equal(pad.width, pad.height);
    const cell = pad.width / 3;
    assert.ok(cell > 10);
    const origins = ['top left', 'top', 'top right', 'left', 'center', 'right', 'bottom left', 'bottom', 'bottom right'];
    for (const [i, origin] of origins.entries()) {
      const x = pad.x + (i % 3) * cell;
      const y = pad.y + Math.floor(i / 3) * cell;
      await page.mouse.click(x + cell - 1, y + 1);
      assert.equal((await values()).origin, origin);
    }
    const pointAt = (x, y) => page.mouse.move(pad.x + pad.width * x, pad.y + pad.height * y);
    await pointAt(.5, .15);
    await page.mouse.down();
    await pointAt(.5, .5);
    assert.equal((await values()).origin, 'center');
    await pointAt(.85, .85);
    await page.mouse.up();
    assert.equal((await values()).origin, 'bottom right');
    await page.mouse.down();
    await pointAt(.15, .15);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal((await values()).origin, 'bottom right');
    await button('Origin top').click();
    assert.equal((await values()).origin, 'top');
    await page.locator('.dialkit-monitor-row').scrollIntoViewIfNeeded();
    await page.locator('.dialkit-monitor-row path[d]').first().waitFor({ state: 'attached' });
    assert.ok(!('meter' in await values()));

    await button('Play Travel').click();
    // Wait until the displayed percentage is above zero so Home changes it.
    await page.waitForFunction(el => JSON.parse(el.textContent).travel >= 0.01, await output.elementHandle());
    await slider('Travel').press('Home');
    await button('Play Travel').waitFor();
    assert.equal((await values()).travel, 0);
    // Locking a playing control should pause it at its current position.
    await button('Play Travel').click();
    await page.waitForFunction(el => JSON.parse(el.textContent).travel > 0, await output.elementHandle());
    const travel = slider('Travel');
    await travel.evaluate(el => el.closest('.dialkit-value-control').setAttribute('aria-disabled', 'true'));
    await button('Play Travel').waitFor();
    assert.ok((await values()).travel < 1);
    await travel.evaluate(el => el.closest('.dialkit-value-control').removeAttribute('aria-disabled'));
    await travel.press('Home');
    await page.getByRole('group', { name: /^Position:/ }).press('ArrowRight');
    assert.deepEqual((await values()).position, { x: 0.26, y: -0.5 });

    await slider('Offset.xyz X').press('ArrowLeft');
    assert.deepEqual((await values())['motion.v3']['offset.xyz'], [-3, 3, 6]);
    await slider('Inset L').press('ArrowRight');
    assert.deepEqual((await values())['motion.v3'].inset, [1, 2, 3, 5]);
    await slider('Sequence').press('ArrowLeft');
    assert.equal((await values())['motion.v3'].sequence, Number.MAX_SAFE_INTEGER - 2);
    await slider('Turn').press('ArrowLeft');
    assert.equal((await values())['motion.v3'].turn, 357);
    await slider('Turn').press('ArrowRight');
    assert.equal((await values())['motion.v3'].turn, 0);

    // Read the edited SVG path from the host, including the escaped folder key.
    const route = async () => (await values())['motion.v3'].route;
    const path = page.getByRole('group', { name: 'Route path', exact: true });
    const surface = path.locator('.dialkit-path-surface');
    const anchors = path.locator('.dialkit-path-grip[data-kind="point"]');
    await path.scrollIntoViewIfNeeded();
    assert.equal(await route(), 'M 16 102 C 100 102 157 30 254 30');
    await anchors.first().press('ArrowRight');
    assert.notEqual(await route(), initial['motion.v3'].route);
    const nudged = await route();
    await path.getByRole('radio', { name: 'Draw' }).click();
    const area = await surface.boundingBox();
    const move = (x, y, steps) => page.mouse.move(area.x + area.width * x, area.y + area.height * y, { steps });
    await move(.08, .65, 1);
    await page.mouse.down();
    await move(.35, .2, 10);
    await move(.65, .8, 10);
    await move(.92, .35, 10);
    await page.mouse.up();
    assert.equal(await surface.getAttribute('data-mode'), 'edit');
    assert.notEqual(await route(), nudged);
    assert.match(await route(), /^M .+ C .+/);
    assert.ok(await anchors.count() > 2);

    // A late-mounted, rotated artwork owns the editing surface, not the panel.
    const jump = page.getByRole('group', { name: 'Jump path', exact: true });
    await page.evaluate(() => {
      const target = document.createElement('div');
      target.id = 'jump-area';
      target.style.cssText = 'position:fixed;left:200px;top:300px;width:540px;height:268px;transform:rotate(6deg)';
      document.body.append(target);
    });
    assert.deepEqual(await jump.getByRole('radio').allTextContents(), ['Edit', 'Draw']);
    const editPath = jump.getByRole('radio', { name: 'Edit' });
    assert.equal(await editPath.evaluate(el => el.tabIndex), 0);
    await editPath.click();
    await page.locator('#jump-area .dialkit-path-overlay').waitFor();
    await editPath.click();
    assert.equal(await page.locator('#jump-area .dialkit-path-overlay').count(), 0);
    await jump.getByRole('radio', { name: 'Draw' }).click();
    const overlay = page.locator('#jump-area .dialkit-path-overlay');
    await overlay.waitFor();
    assert.equal(await jump.locator('svg.dialkit-path-surface').count(), 0);
    const go = async (x, y) => {
      const [px, py] = await overlay.evaluate((el, xy) => {
        const p = new DOMPoint(...xy).matrixTransform(el.getScreenCTM());
        return [p.x, p.y];
      }, [x, y]);
      await page.mouse.move(px, py, { steps: 6 });
    };
    await go(30, 110);
    await page.mouse.down();
    await go(135, 25);
    await go(240, 110);
    await page.mouse.up();
    const drawn = (await values())['motion.v3'].jump;
    assert.ok(Math.abs(parseFloat(drawn.split(' ')[1]) - 60) < 2);
    assert.equal(await overlay.getAttribute('data-mode'), 'edit');
    const anchor = overlay.locator('[data-kind=point]').first();
    await anchor.press('ArrowRight');
    assert.equal(await anchor.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
    assert.equal(await anchor.locator('circle').evaluate(el => getComputedStyle(el).vectorEffect), 'non-scaling-stroke');
    assert.notEqual((await values())['motion.v3'].jump, drawn);
    await page.keyboard.press('Escape');
    assert.equal(await overlay.count(), 0);
    await page.locator('#jump-area').evaluate(el => el.remove());

    // Dragging beyond either endpoint must move the handle, not rescale the axes.
    const curve = page.locator('.dialkit-easing-viz');
    const handles = curve.locator('.dialkit-easing-handle');
    await curve.scrollIntoViewIfNeeded();
    assert.match(await curve.evaluate(el => getComputedStyle(el).backgroundImage), /radial-gradient/);
    const ends = () => curve.locator('.dialkit-easing-endpoint').evaluateAll(nodes => nodes.map(n => n.cx.baseVal.value));
    const [start, end] = await ends();
    const box = await curve.boundingBox();
    assert.ok(box.height <= 150);
    assert.ok(end - start >= box.width - 49);
    for (const index of [0, 1]) {
      const handle = handles.nth(index);
      const bounds = await handle.boundingBox();
      assert.equal(bounds.width, 24);
      assert.equal(bounds.height, 24);
      await handle.hover();
      await page.mouse.down();
      const dy = index ? -9 : 9;
      await page.mouse.move(bounds.x + 32, bounds.y + 12 + dy, { steps: 4 });
      const moved = await handle.boundingBox();
      assert.ok(Math.abs(moved.y - bounds.y - dy) < 1, 'Overshoot handle must follow the pointer');
      await curve.evaluate(graph => {
        const fields = graph.parentElement;
        const bottom = fields.lastElementChild.querySelector('.dialkit-slider') ?? fields.lastElementChild;
        const radius = getComputedStyle(fields).borderTopLeftRadius;
        const topStyle = getComputedStyle(graph);
        const bottomStyle = getComputedStyle(bottom);
        if (getComputedStyle(fields).overflow !== 'visible' || topStyle.overflow !== 'visible' ||
            radius === '0px' || topStyle.borderTopLeftRadius !== radius || topStyle.borderTopRightRadius !== radius ||
            bottomStyle.borderBottomLeftRadius !== radius || bottomStyle.borderBottomRightRadius !== radius)
          throw new Error('Dragging must preserve rounded corners without clipping the tangent');
      });
      assert.notDeepEqual((await values()).transition.ease, initial.transition.ease);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      assert.deepEqual((await values()).transition.ease, initial.transition.ease);
    }
    const coordinates = page.getByRole('textbox', { name: 'Bézier coordinates' });
    await coordinates.fill('0.25, 0, 0.75, 1');
    await coordinates.press('Enter');
    await handles.nth(1).press('ArrowLeft');
    assert.deepEqual((await values()).transition.ease, [0.25, 0, 0.74, 1]);
    assert.deepEqual(await ends(), [start, end]);
    const [bottom, top] = await curve.locator('.dialkit-easing-endpoint').evaluateAll(nodes => nodes.map(n => n.cy.baseVal.value));
    assert.ok(bottom - top > 90);

    await button('Reset values').click();
    assert.deepEqual(await values(), initial);
    assert.equal(await anchors.count(), 2);
    assert.equal(await slider('Size X').getAttribute('aria-valuenow'), '1');
    assert.deepEqual(errors, []);
    console.log(`${framework}: control edits, monitor and reset passed`);
  } catch (error) {
    console.error(framework, errors, error);
    process.exitCode = 1;
  } finally {
    await page.close();
  }
}

try {
  for (const framework of ['react', 'solid', 'vue', 'svelte', 'lit', 'vanilla']) await check(framework);
} finally {
  await browser.close();
}
