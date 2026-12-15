// After npm run build: node scripts/benchmark-browser.mjs [path/to/browser.global.js]
// Like the browser tests, uses Playwright and Chrome. Measures synchronous JS and DOM
// work with a subscriber reading each update, excluding layout, paint and app renders.
import { resolve } from 'node:path';
const { chromium, webkit } = await import(process.env.DIALKIT_PLAYWRIGHT || 'playwright');
const browser = process.env.DIALKIT_BROWSER === 'webkit'
  ? await webkit.launch()
  : await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(new Error(message.text()));
  });
  // A private origin with real web storage. No network or dev server required.
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('http://dialkit.test/');
  await page.addStyleTag({ path: resolve('dist/vanilla/styles.css') });
  await page.addScriptTag({ path: resolve(process.argv[2] ?? 'dist/vanilla/browser.global.js') });
  const results = await page.evaluate(() => {
    const { createDialKit, createDialRoot, createDialTimeline, createDialTimelineRoot, DialStore } = window.DialKit;
    // Exercise Save's dirty state without writing to the filesystem.
    window[Symbol.for('dialkit.sourceWriter')] = { apply() { throw new Error('Unexpected save'); } };
    const rows = [];
    function measure(task, iterations, update) {
      const sample = () => {
        const start = performance.now();
        for (let i = 0; i < iterations; i++) update(i);
        return performance.now() - start;
      };
      sample();
      const elapsed = Array.from({ length: 7 }, sample).sort((a, b) => a - b)[3];
      rows.push({ task, iterations, medianMs: +elapsed.toFixed(2) });
    }

    for (const [count, persist] of [[25, false], [250, false], [1000, false], [2000, false], [250, true]]) {
      const config = {};
      for (let i = 0; i < count; i++) {
        const folder = config['group' + Math.floor(i / 25)] ??= {};
        folder['n' + i] = [0, 0, 100, 1];
      }
      const group = 'group' + (count / 25 - 1);
      const key = 'n' + (count - 1);
      const panel = createDialKit('Benchmark', config, persist ? { id: 'stored', persist: true } : {});
      const root = createDialRoot();
      let last;
      panel.subscribe(values => { last = values[group][key]; });
      for (let i = 0; i < 5; i++) DialStore.saveNewPreset(panel.id);
      const path = group + '.' + key;
      measure('slider, ' + count + ' controls, 6 versions' + (persist ? ', persisted' : ''), 1000, i => panel.setValue(path, i % 100));
      if (last !== 99 || [...root.element.querySelectorAll('[role=slider]')].at(-1).ariaValueNow !== '99') {
        throw new Error('Slider update lost');
      }
      if (persist && JSON.parse(localStorage.getItem('dialkit:stored')).values[path] !== last) {
        throw new Error('Persisted slider update lost');
      }
      if (!persist && count === 250) {
        // Repeatedly cross both the active-version and source baselines.
        measure('edit and revert, 250 controls', 1000, i => panel.setValue(path, 1 - i % 2));
        if (last !== 0 || DialStore.hasEdits(panel.id)) throw new Error('Revert lost');
      }
      root.destroy();
      panel.destroy();
    }

    for (const props of [1, 8]) {
      const config = { duration: 4 };
      const from = Object.fromEntries(Array.from({ length: props }, (_, i) => ['p' + i, 0]));
      const to = Object.fromEntries(Object.keys(from).map(key => [key, 100]));
      for (let i = 0; i < 100; i++) {
        config['clip' + i] = { at: 0, duration: 2, from, to, transition: { type: 'easing', ease: [.3, 0, .2, 1], duration: 2 } };
      }
      const timeline = createDialTimeline('Benchmark', config, { autoplay: false });
      const dock = createDialTimelineRoot();
      let last;
      timeline.subscribe(values => { last = values.clip99; });
      const scenario = '100 clips, ' + props + (props === 1 ? ' property' : ' properties');
      measure('seek, ' + scenario, 1000, i => timeline.seek((i % 200) / 100));
      if (!(last.current.p0 > 99)) throw new Error('Seek lost');
      measure('edit, ' + scenario, 200, i => DialStore.updateValue(timeline.id, 'clip99.at', (i % 100) / 100));
      if (last.at !== 0.99 || !(last.current.p0 > 0 && last.current.p0 < 100)) throw new Error('Edit lost');
      if (props === 8) {
        // Leave the clip editor open, as when dragging a property slider.
        const bar = dock.element.querySelector('[data-clip-key="clip99"]');
        bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        const editor = document.querySelector('.dialkit-timeline-popover');
        if (!editor) throw new Error('Clip editor did not open');
        measure('edit property in open clip editor', 200, i => DialStore.updateValue(timeline.id, 'clip99.to.p0', (i % 20) * 10));
        if (last.to.p0 !== 190 || !editor.querySelector('[role=slider][aria-valuenow="190"]')) throw new Error('Property edit lost');
        editor.querySelector('.dialkit-timeline-popover-close').click();

        // A sequence of short animations. Most clips are waiting or settled.
        for (let i = 0; i < 100; i++) {
          config['clip' + i].at = i * 0.04;
          config['clip' + i].duration = 0.2;
        }
        timeline.updateConfig(config);
        DialStore.resetValues(timeline.id);
        timeline.seek(0);
        if (last.started || last.current.p0 !== 0) throw new Error('Staggered start lost');
        measure('seek, 100 staggered clips, 8 properties', 1000, i => timeline.seek((i % 200) / 50));
        if (!last.active || !(last.current.p0 > 0 && last.current.p0 < 100)) throw new Error('Staggered seek lost');
      }
      dock.destroy();
      timeline.destroy();
    }
    return rows;
  });
  if (errors.length) throw errors[0];
  console.log(browser.browserType().name(), browser.version(), process.argv[2] ?? 'dist/vanilla/browser.global.js');
  console.table(results);
} finally {
  await browser.close();
}
