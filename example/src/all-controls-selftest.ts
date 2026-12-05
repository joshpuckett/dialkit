/* ─────────────────────────────────────────────────────────
 * SELF-TEST FOR THE EVERY-CONTROL PAGE  (all.html?selftest)
 *
 * The page drives its own panel and timeline through the DOM,
 * the way a person would (keys, pointer presses and drags,
 * clicks), and checks that the values the app reads changed.
 * Results are listed bottom-left and in the tab title, so the
 * same run can be read in any browser.
 *
 * The events are scripted, so this shows that every control is
 * wired and responds in this browser's engine. It does not show
 * how a control feels under a real hand.
 * ───────────────────────────────────────────────────────── */

type Values = Record<string, any>;
type Hands = {
  dial: { values: Values; getOpen(): boolean };
  timeline: { time: number; playing: boolean; seek(time: number): void; pause(): void; play(): void };
};
type Result = { name: string; pass: boolean; detail: string };

const hands = () => (window as unknown as { allControls: Hands }).allControls;
const values = () => hands().dial.values;
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Polls until `check` is true or `ms` has passed, so a slow frame does not fail a test. */
async function until(check: () => unknown, ms = 1500): Promise<boolean> {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    if (check()) return true;
    await frame();
  }
  return Boolean(check());
}

function find<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error(`missing ${selector}`);
  return node;
}
const byLabel = <T extends Element = HTMLElement>(label: string, root: ParentNode = document) => find<T>(`[aria-label="${label}"]`, root);
function byText(selector: string, text: string, root: ParentNode = document): HTMLElement {
  const node = [...root.querySelectorAll<HTMLElement>(selector)].find((item) => item.textContent?.trim().toLowerCase() === text.toLowerCase());
  if (!node) throw new Error(`missing ${selector} "${text}"`);
  return node;
}

function key(target: EventTarget, name: string, init: KeyboardEventInit = {}) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }));
  target.dispatchEvent(new KeyboardEvent('keyup', { key: name, bubbles: true, cancelable: true, ...init }));
}
function pointer(target: EventTarget, type: string, x: number, y: number, buttons = 1) {
  target.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'mouse', isPrimary: true, bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, buttons }));
}
/** Press, move in steps and release, with a frame between moves as a hand would give. */
async function drag(node: Element, from: [number, number], to: [number, number]) {
  const box = node.getBoundingClientRect();
  const at = (point: [number, number]): [number, number] => [box.left + box.width * point[0], box.top + box.height * point[1]];
  const [x0, y0] = at(from);
  const [x1, y1] = at(to);
  pointer(node, 'pointerdown', x0, y0);
  for (let step = 1; step <= 6; step++) {
    await frame();
    pointer(window, 'pointermove', x0 + ((x1 - x0) * step) / 6, y0 + ((y1 - y0) * step) / 6);
  }
  await frame();
  pointer(window, 'pointerup', x1, y1, 0);
  node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x1, clientY: y1 }));
}
function type(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  field.focus();
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, text);
  field.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
}

let started = false;

export async function run(): Promise<void> {
  // StrictMode runs the page's effect twice in development; one run is enough.
  if (started) return;
  started = true;
  const results: Result[] = [];
  const list = document.createElement('ol');
  list.id = 'selftest';
  list.style.cssText = 'position:fixed;left:12px;top:64px;z-index:2147483647;margin:0;padding:10px 12px 10px 30px;max-height:calc(100vh - 80px);overflow:auto;border-radius:10px;background:#111;color:#eee;font:11px/1.45 ui-monospace,Menlo,monospace;box-shadow:0 4px 24px rgba(0,0,0,.3)';
  document.body.append(list);
  const report = (result: Result) => {
    results.push(result);
    const item = document.createElement('li');
    item.style.color = result.pass ? '#7ee787' : '#ff7b72';
    item.textContent = `${result.pass ? 'PASS' : 'FAIL'}  ${result.name}${result.detail ? `  (${result.detail})` : ''}`;
    list.append(item);
    const passed = results.filter((entry) => entry.pass).length;
    document.title = `selftest ${passed}/${results.length}`;
  };
  const test = async (name: string, body: () => Promise<string | void>) => {
    try {
      report({ name, pass: true, detail: (await body()) ?? '' });
    } catch (error) {
      report({ name, pass: false, detail: error instanceof Error ? error.message : String(error) });
    }
    await frame();
  };
  const expect = (condition: unknown, message: string) => {
    if (!condition) throw new Error(message);
  };

  await until(() => document.querySelector('.dialkit-panel [role="slider"]') && document.querySelector('.dialkit-timeline-dock'), 5000);
  await wait(300);
  const panel = find('.dialkit-panel');
  const dock = find('.dialkit-timeline');
  hands().timeline.pause();

  await test('slider: arrow key', async () => {
    const slider = byLabel('Radius', panel);
    const before = values().radius;
    slider.focus();
    key(slider, 'ArrowRight');
    expect(await until(() => values().radius > before), `radius stayed ${before}`);
    return `${before} → ${values().radius}`;
  });

  await test('slider: pointer drag', async () => {
    const slider = byLabel('Scale', panel);
    const before = values().scale;
    await drag(slider, [0.3, 0.5], [0.85, 0.5]);
    expect(await until(() => values().scale !== before), `scale stayed ${before}`);
    return `${before} → ${values().scale}`;
  });

  await test('slider: stepped', async () => {
    const slider = byLabel('Columns', panel);
    slider.focus();
    key(slider, 'ArrowRight');
    expect(await until(() => values().columns === 3), `columns is ${values().columns}, wanted 3`);
  });

  await test('toggle', async () => {
    byText('[role="radio"]', 'Off', panel).click();
    expect(await until(() => values().visible === false), 'did not turn off');
    byText('[role="radio"]', 'On', panel).click();
    expect(await until(() => values().visible === true), 'did not turn back on');
  });

  await test('text', async () => {
    const row = byText('.dialkit-text-label', 'Title', panel).closest('label')!;
    type(find<HTMLTextAreaElement>('textarea', row), 'Typed by the test');
    expect(await until(() => values().title === 'Typed by the test'), `title is "${values().title}"`);
  });

  await test('color: typed value', async () => {
    const field = byLabel<HTMLInputElement>('Accent color value', panel);
    type(field, '#ff5500');
    field.dispatchEvent(new Event('change', { bubbles: true }));
    key(field, 'Enter');
    field.blur();
    expect(await until(() => String(values().accent).toLowerCase() === '#ff5500'), `accent is ${values().accent}`);
  });

  await test('color: picker opens and closes', async () => {
    const swatch = byLabel('Pick accent color', panel);
    const count = () => document.querySelectorAll('.dialkit-color-plane').length;
    swatch.click();
    expect(await until(() => count() > 0), 'picker did not open');
    key(document.activeElement ?? document.body, 'Escape');
    expect(await until(() => count() === 0, 2500), 'picker did not close on Escape');
  });

  await test('select', async () => {
    find('.dialkit-select-trigger', panel).click();
    expect(await until(() => document.querySelector('.dialkit-select-option')), 'menu did not open');
    byText('.dialkit-select-option', 'row').click();
    expect(await until(() => values().layout === 'row'), `layout is ${values().layout}`);
  });

  await test('image', async () => {
    find('.dialkit-image-control', panel).click();
    const option = () => document.querySelector<HTMLElement>('.dialkit-image-option[aria-label="Photo 02"]');
    expect(await until(option), 'image menu did not open');
    option()!.click();
    expect(await until(() => String(values().cover).includes('two')), `cover is ${values().cover}`);
  });

  await test('pad: arrow key', async () => {
    const surface = find('.dialkit-pad-surface', panel);
    surface.focus();
    key(surface, 'ArrowRight');
    expect(await until(() => values().position.x > 0), `x is ${values().position.x}`);
  });

  await test('pad: pointer drag', async () => {
    const before = { ...values().position };
    await drag(find('.dialkit-pad-surface', panel), [0.5, 0.5], [0.2, 0.25]);
    expect(await until(() => values().position.x < before.x && values().position.y !== before.y), `stayed ${JSON.stringify(values().position)}`);
    return JSON.stringify(values().position);
  });

  await test('spring: switch to physics', async () => {
    const folder = byLabel('Spring', panel).closest('.dialkit-folder')!;
    byText('[role="radio"]', 'Physics', folder).click();
    expect(await until(() => typeof values().spring.stiffness === 'number'), `spring is ${JSON.stringify(values().spring)}`);
    const slider = byLabel('Stiffness', folder);
    const before = values().spring.stiffness;
    slider.focus();
    key(slider, 'ArrowRight');
    expect(await until(() => values().spring.stiffness !== before), 'stiffness slider did nothing');
  });

  await test('easing: drag a curve handle', async () => {
    const folder = byLabel('Easing', panel).closest('.dialkit-folder')!;
    const before = JSON.stringify(values().easing.ease);
    const handle = folder.querySelector<HTMLElement>('.dialkit-easing-viz [role="slider"], .dialkit-easing-handle');
    expect(handle, 'no curve handle');
    handle!.focus();
    key(handle!, 'ArrowRight');
    key(handle!, 'ArrowUp');
    expect(await until(() => JSON.stringify(values().easing.ease) !== before), `ease stayed ${before}`);
    return JSON.stringify(values().easing.ease);
  });

  await test('folder: close and open', async () => {
    const header = byLabel('Shadow', panel);
    const folder = header.closest<HTMLElement>('.dialkit-folder')!;
    header.click();
    expect(await until(() => folder.dataset.open === 'false'), 'did not close');
    header.click();
    expect(await until(() => folder.dataset.open === 'true'), 'did not reopen');
  });

  await test('nested folder starts closed, opens, and its slider works', async () => {
    const header = byLabel('Offset', panel);
    const folder = header.closest<HTMLElement>('.dialkit-folder')!;
    expect(folder.dataset.open === 'false', 'did not start closed');
    header.click();
    expect(await until(() => folder.dataset.open === 'true'), 'did not open');
    const slider = byLabel('Y', folder);
    const before = values().shadow.offset.y;
    slider.focus();
    key(slider, 'ArrowRight');
    expect(await until(() => values().shadow.offset.y > before), 'nested slider did nothing');
  });

  await test('shortcut: V toggles', async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    const before = values().visible;
    key(document.body, 'v', { code: 'KeyV' });
    expect(await until(() => values().visible !== before), 'V did nothing');
    key(document.body, 'v', { code: 'KeyV' });
    await until(() => values().visible === before);
  });

  await test('shortcut: hold R and scroll', async () => {
    const before = values().radius;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', code: 'KeyR', bubbles: true, cancelable: true }));
    await frame();
    for (let tick = 0; tick < 4; tick++) {
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true, cancelable: true }));
      document.body.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true, cancelable: true }));
      await frame();
    }
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'r', code: 'KeyR', bubbles: true, cancelable: true }));
    expect(await until(() => values().radius !== before), `radius stayed ${before}`);
    return `${before} → ${values().radius}`;
  });

  await test('action: Replay reaches the app', async () => {
    byText('.dialkit-button', 'Replay', panel).click();
    expect(await until(() => document.getElementById('all-values')!.textContent!.includes('"replay"')), 'onAction was not called');
    hands().timeline.pause();
  });

  await test('new version, then back to V1', async () => {
    const options = () => panel.querySelectorAll('[aria-label="Versions"] [role="option"]');
    const before = options().length;
    find('.dialkit-versions-button', panel).click();
    expect(await until(() => options().length === before + 1, 6000), `still ${options().length} version(s)`);
    // Saving photographs the page and flies the picture into the strip; the strip takes clicks once it lands.
    const landed = () => !document.querySelector('.dialkit-appshot') && options()[before]?.getAttribute('aria-selected') === 'true';
    expect(await until(landed, 6000), 'the new version never became the selected one');
    await wait(150);
    const typed = values().title;
    byLabel('V1', panel).click();
    expect(await until(() => byLabel('V1', panel).getAttribute('aria-selected') === 'true', 4000), 'V1 was not selected');
    return `${options().length} versions, title "${typed}" → "${values().title}"`;
  });

  await test('action: Reset restores defaults', async () => {
    byText('.dialkit-button', 'Reset', panel).click();
    expect(await until(() => values().radius === 24 && values().title === 'Made of light.' && values().layout === 'stack'), `radius ${values().radius}, title "${values().title}", layout ${values().layout}`);
  });

  await test('panel: collapse to the bubble and open again', async () => {
    const header = byLabel('Every control', panel);
    const card = find('.dialkit-panel-inner', panel);
    header.click();
    expect(await until(() => card.dataset.collapsed === 'true' && card.getBoundingClientRect().width < 60), 'did not collapse');
    card.click();
    expect(await until(() => card.dataset.collapsed === 'false' && card.getBoundingClientRect().width > 200), 'did not reopen');
  });

  await test('theme switch reaches panel and dock', async () => {
    byText('button', 'Switch theme').click();
    expect(await until(() => [...document.querySelectorAll<HTMLElement>('.dialkit-root')].every((root) => root.dataset.theme === 'dark')), 'roots are not dark');
    byText('button', 'Switch theme').click();
    await until(() => find('.dialkit-root').dataset.theme === 'light');
  });

  await test('timeline: play advances, pause holds', async () => {
    hands().timeline.seek(0);
    await frame();
    byLabel('Play', dock).click();
    expect(await until(() => hands().timeline.playing && hands().timeline.time > 0.15, 3000), `time ${hands().timeline.time}, playing ${hands().timeline.playing}`);
    byLabel('Pause', dock).click();
    expect(await until(() => !hands().timeline.playing), 'did not pause');
    const held = hands().timeline.time;
    await wait(200);
    expect(hands().timeline.time === held, 'time moved while paused');
    return `paused at ${held.toFixed(2)}s`;
  });

  await test('timeline: scrub on the ruler', async () => {
    const ruler = find('.dialkit-timeline-ruler', dock);
    await drag(ruler, [0.2, 0.5], [0.6, 0.5]);
    expect(await until(() => Math.abs(hands().timeline.time - 2.4) < 0.4), `time is ${hands().timeline.time.toFixed(2)}, wanted about 2.4`);
    return `${hands().timeline.time.toFixed(2)}s`;
  });

  await test('timeline: playhead arrow key', async () => {
    const playhead = byLabel('Timeline current time', dock);
    const before = hands().timeline.time;
    playhead.focus();
    key(playhead, 'ArrowLeft');
    expect(await until(() => hands().timeline.time < before), 'playhead did not move');
  });

  await test('timeline: seek from the app moves the stage', async () => {
    hands().timeline.seek(0.2);
    await until(() => Math.abs(hands().timeline.time - 0.2) < 0.01);
    const card = find('.all-card');
    const before = getComputedStyle(card).opacity;
    hands().timeline.seek(1);
    expect(await until(() => getComputedStyle(card).opacity !== before), `card opacity stayed ${before}`);
    return `opacity ${before} → ${getComputedStyle(card).opacity}`;
  });

  await test('timeline: drag a clip later', async () => {
    const clip = [...dock.querySelectorAll<HTMLElement>('.dialkit-timeline-clip')][1] ?? find('.dialkit-timeline-clip', dock);
    const left = () => clip.getBoundingClientRect().left;
    const before = left();
    await drag(clip, [0.5, 0.5], [0.5 + 60 / clip.getBoundingClientRect().width, 0.5]);
    expect(await until(() => Math.abs(left() - before) > 20), `clip moved ${(left() - before).toFixed(1)}px`);
    return `moved ${(left() - before).toFixed(0)}px`;
  });

  await test('timeline: clip editor opens and closes', async () => {
    const clip = find('.dialkit-timeline-clip', dock);
    const box = clip.getBoundingClientRect();
    pointer(clip, 'pointerdown', box.left + box.width / 2, box.top + box.height / 2);
    pointer(window, 'pointerup', box.left + box.width / 2, box.top + box.height / 2, 0);
    clip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const popover = () => document.querySelector('.dialkit-timeline-popover');
    expect(await until(popover, 2500), 'editor did not open');
    key(document.activeElement ?? document.body, 'Escape');
    expect(await until(() => !popover(), 2500), 'editor did not close on Escape');
  });

  await test('timeline: hide and show from the panel', async () => {
    byLabel('Hide timeline', panel).click();
    expect(await until(() => dock.hidden || getComputedStyle(dock).display === 'none'), 'dock stayed');
    byLabel('Show timeline', panel).click();
    expect(await until(() => !dock.hidden && getComputedStyle(dock).display !== 'none'), 'dock did not return');
  });

  const failed = results.filter((entry) => !entry.pass);
  const summary = document.createElement('li');
  summary.style.cssText = 'list-style:none;margin:6px 0 0 -18px;font-weight:600;color:#fff';
  summary.textContent = failed.length ? `${failed.length} of ${results.length} FAILED` : `ALL ${results.length} PASSED`;
  list.append(summary);
  document.title = failed.length ? `selftest FAILED ${failed.length}/${results.length}` : `selftest passed ${results.length}/${results.length}`;
  Object.assign(window, { selftest: { done: true, results, userAgent: navigator.userAgent } });
}
