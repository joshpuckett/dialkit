// node --import tsx --test scripts/test-runtime.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer, nextTick, reactive } from 'vue';
import { createPanelBinding, DialStore, resolveDialValues } from '../src/store/DialStore.ts';
import { applyPanelToSource, createSourceApplyControl } from '../src/source-apply.ts';
import { SOURCE_WRITER_KEY } from '../src/source-writer.ts';
import { computeClipState, computeStaticTimeline, formatClock, parseTimelineConfig } from '../src/timeline-core.ts';
import { TimelineStore } from '../src/store/TimelineStore.ts';
import { createDialTimeline } from '../src/vanilla/createDialTimeline.ts';
import { useDialKitController } from '../src/vue/useDialKit.ts';

function panel(t, config, options) {
  const binding = createPanelBinding({ id: t.name, retainOnUnmount: false, name: t.name, config, options });
  binding.connect();
  t.after(() => binding.disconnect());
  return binding;
}

const settings = {
  card: { position: { x: [1, 0, 10, 1], y: [2, 0, 10, 1] }, enabled: true },
  text: { title: 'Hello', _collapsed: true },
  start: { type: 'action' },
};

test('a batch publishes once, copies changed folders and leaves old snapshots intact', t => {
  const kit = panel(t, settings);
  const first = kit.getValues();
  const flat = kit.getFlatValues();
  let calls = 0;
  t.after(kit.subscribe(() => calls++));
  kit.setValues({ card: { position: { x: 3.1, y: 20 }, enabled: false }, start: 'ignored', missing: 1 });
  const next = kit.getValues();
  assert.equal(calls, 1);
  assert.deepEqual(next, resolveDialValues(settings, kit.getFlatValues()));
  assert.deepEqual(next.card, { position: { x: 3, y: 10 }, enabled: false });
  assert.equal(next.text, first.text);
  assert.deepEqual(first.card, { position: { x: 1, y: 2 }, enabled: true });
  assert.equal(flat['card.position.y'], 2);
  kit.setValue('card.position.x', 3.2);
  kit.setValue('start', 42);
  kit.setValue('missing', true);
  assert.equal(calls, 1);
  assert.equal(kit.getValues(), next);
});

test('resolved edits and reverts leave unrelated controls alone until a flat read', t => {
  const kit = panel(t, settings);
  const first = kit.getFlatValues();
  const live = DialStore.getPanel(kit.id).values;
  const title = live['text.title'];
  let reads = 0;
  Object.defineProperty(live, 'text.title', {
    enumerable: true, configurable: true, get() { reads++; return title; },
  });
  const before = kit.getValues();
  assert.equal(DialStore.hasEdits(kit.id), false);
  reads = 0;
  for (const x of [5, 7, 1]) {
    kit.setValue('card.position.x', x);
    const next = kit.getValues();
    assert.equal(next.card.position.x, x);
    assert.equal(next.text, before.text);
    assert.equal(DialStore.hasEdits(kit.id), x !== 1);
  }
  assert.equal(reads, 0);
  const snapshot = kit.getFlatValues();
  assert.equal(kit.getFlatValues(), snapshot);
  assert.equal(reads, 1);
  assert.notEqual(snapshot, first);
  assert.deepEqual(structuredClone(snapshot), first);
  kit.setValue('card.position.x', 9);
  assert.equal(snapshot['card.position.x'], 1);
  assert.equal(kit.getFlatValues()['card.position.x'], 9);
});

test('missed edits survive a metadata change and keep both dirty checks accurate', t => {
  const kit = panel(t, settings);
  const source = createSourceApplyControl(kit.id, () => ({ hookName: 'useDialKit' }));
  const clean = () => [!DialStore.hasEdits(kit.id), source.view().save.disabled];
  assert.deepEqual(clean(), [true, true]);
  kit.setValue('card.position.x', 4);
  kit.setValue('card.position.y', 9);
  kit.setValue('card.position.x', 1);
  assert.deepEqual(clean(), [false, false]);
  kit.setValue('text.title', 'Later');
  DialStore.renamePreset(kit.id, null, 'Renamed');
  kit.setValue('card.position.y', 2);
  assert.deepEqual(clean(), [false, false]);
  DialStore.keepEdits(kit.id);
  assert.deepEqual(clean(), [true, false]);
  kit.setValue('text.title', 'Hello');
  assert.deepEqual(clean(), [false, true]);
});

test('missed updates and nested writes never apply a delta to the wrong snapshot', t => {
  const kit = panel(t, settings);
  const first = kit.getValues();
  kit.setValue('text.title', 'Changed');
  kit.setValue('card.enabled', false);
  const next = kit.getValues();
  assert.deepEqual(next, resolveDialValues(settings, kit.getFlatValues()));
  assert.equal(first.text.title, 'Hello');
  const seen = [];
  t.after(kit.subscribe(() => kit.setValue('card.position.y', 8)));
  t.after(kit.subscribe(() => seen.push(kit.getValues())));
  kit.setValue('card.position.x', 7);
  assert.equal(seen.length, 2);
  assert.equal(seen[0], seen[1]);
  assert.deepEqual(seen[0].card.position, { x: 7, y: 8 });
});

test('ambiguous dotted keys update every location that reads the same flat path', t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const config = { card: { width: [5, 0, 10] }, 'card.width': [5, 0, 10] };
  const kit = panel(t, config);
  assert.equal(warn.mock.callCount(), 1);
  const first = kit.getValues();
  kit.setValue('card.width', 7);
  assert.deepEqual(kit.getValues(), { card: { width: 7 }, 'card.width': 7 });
  assert.equal(first.card.width, 5);
});

test('an easing supplied by the caller cannot mutate the published curve', t => {
  const kit = panel(t, { motion: { type: 'spring' } });
  const curve = { type: 'easing', duration: 1, ease: [0, 0, 1, 1] };
  kit.setValue('motion', curve);
  const old = kit.getValues();
  curve.ease[0] = 0.5;
  curve.duration = 2;
  kit.setValue('motion', curve);
  assert.deepEqual(old.motion, { type: 'easing', duration: 1, ease: [0, 0, 1, 1] });
  assert.deepEqual(kit.getValues().motion, curve);
});

test('config changes rebuild paths, preserve tuning, and remove cleared shortcuts', t => {
  const kit = panel(t, settings, { shortcuts: { 'card.position.x': { key: 'x' } } });
  assert.equal(DialStore.resolveShortcutTarget('x').path, 'card.position.x');
  kit.setValue('card.position.x', 6);
  kit.getValues();
  const config = { card: { position: { x: [4, 0, 10], y: [5, 0, 10] } }, theme: { dark: false } };
  kit.stage({ config, options: {} });
  assert.equal(kit.getValues().theme.dark, false);
  kit.update();
  assert.equal(DialStore.resolveShortcutTarget('x'), null);
  assert.deepEqual(kit.getValues().card.position, { x: 6, y: 5 });
  config.theme.wide = true;
  kit.update({}, { force: true });
  kit.setValue('theme.wide', false);
  assert.deepEqual(kit.getValues(), resolveDialValues(config, kit.getFlatValues()));
});

test('version edits and source edits have independent baselines', t => {
  const kit = panel(t, settings);
  const { id } = kit;
  const control = createSourceApplyControl(id, () => ({ hookName: 'useDialKit' }));
  const clean = () => control.view().save.disabled;
  assert.ok(clean());
  kit.setValue('card.position.x', 6);
  kit.setValue('card.position.y', 9);
  kit.setValue('card.position.y', 2);
  assert.ok(DialStore.hasEdits(id) && !clean());
  const version = DialStore.saveNewPreset(id);
  assert.ok(!DialStore.hasEdits(id) && !clean());
  kit.setValue('card.position.x', 7);
  // A save of 6 finishes after the user has already moved on to 7.
  DialStore.markApplied(id, { 'card.position.x': 6 });
  assert.ok(DialStore.hasEdits(id) && !clean());
  DialStore.clearActivePreset(id);
  assert.equal(kit.getValues().card.position.x, 1);
  DialStore.loadPreset(id, version);
  assert.equal(kit.getValues().card.position.x, 7);
  assert.ok(!DialStore.hasEdits(id) && !clean());
  kit.resetValues();
  assert.equal(kit.getValues().card.position.x, 6);
  assert.ok(!DialStore.hasEdits(id) && clean());
});

test('synchronous saves refresh versions, defaults and selection even after a quota retry', t => {
  const original = globalThis.window;
  const items = new Map();
  const key = 'card';
  globalThis.window = { sessionStorage: {
    getItem: key => items.get(key) ?? null,
    removeItem: key => items.delete(key),
    setItem(key, text) {
      if (items.has(key + ':thumbnails')) throw new Error('Quota exceeded');
      items.set(key, text);
    },
  } };
  t.after(() => {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  });
  const persist = { key, storage: 'sessionStorage' };
  const kit = panel(t, settings, { persist });
  const { id } = kit;
  const read = () => JSON.parse(items.get(key));
  const seen = [];
  t.after(kit.subscribe(() => seen.push(read().values['text.title'])));
  const title = 'Hello "world"\n🌇';
  kit.setValue('text.title', title);
  assert.deepEqual(seen, [title]);
  DialStore.renamePreset(id, null, 'Original');
  const version = DialStore.saveNewPreset(id);
  DialStore.renamePreset(id, version, 'Version "2"');
  assert.equal(read().presets[0].name, 'Version "2"');
  kit.setValue('card.position.x', 4);
  DialStore.keepEdits(id);
  // Access to storage can disappear while metadata changes in memory.
  const storage = globalThis.window.sessionStorage;
  delete globalThis.window.sessionStorage;
  DialStore.renamePreset(id, version, 'After reconnect');
  globalThis.window.sessionStorage = storage;
  items.set(key + ':thumbnails', 'full');
  kit.setValue('card.position.x', 6);
  assert.equal(items.has(key + ':thumbnails'), false);
  const saved = read();
  assert.equal(saved.version, 1);
  assert.equal(saved.baseName, 'Original');
  assert.equal(saved.activePresetId, version);
  assert.equal(saved.presets[0].name, 'After reconnect');
  assert.equal(saved.presets[0].values['text.title'], title);
  assert.equal(saved.presets[0].values['card.position.x'], 4);
  assert.equal(saved.values['card.position.x'], 6);
  assert.equal(saved.baseValues['card.position.x'], 1);
  DialStore.markApplied(id, { 'card.position.x': 6 });
  kit.setValue('card.position.x', 8);
  assert.equal(read().defaults['card.position.x'], 6);
  assert.equal(read().presets[0].values['card.position.x'], 6);
  DialStore.clearActivePreset(id);
  kit.setValue('card.position.x', 9);
  assert.equal(read().activePresetId, null);
  assert.equal(read().presets[0].values['card.position.x'], 8);
  kit.update({ options: { persist: { ...persist, presets: false } } });
  kit.setValue('text.title', 'Done');
  assert.deepEqual(read(), { version: 1, values: kit.getFlatValues(), defaults: DialStore.getDefaults(id) });
});

test('deleting the active version restores its neighbor, leaving other selections and edits intact', t => {
  const kit = panel(t, settings);
  const { id } = kit;
  const save = x => {
    kit.setValue('card.position.x', x);
    return DialStore.saveNewPreset(id);
  };
  const second = save(2);
  const third = save(3);
  const fourth = save(4);
  DialStore.loadPreset(id, third);
  kit.setValue('card.position.x', 7);
  DialStore.deletePreset(id, third);
  assert.equal(DialStore.getActivePresetId(id), second);
  assert.equal(kit.getValues().card.position.x, 2);
  assert.equal(DialStore.hasEdits(id), false);
  kit.setValue('card.position.x', 8);
  DialStore.deletePreset(id, fourth);
  assert.equal(DialStore.getActivePresetId(id), second);
  assert.equal(kit.getValues().card.position.x, 8);
  assert.equal(DialStore.hasEdits(id), true);
  DialStore.deletePreset(id, second);
  assert.equal(DialStore.getActivePresetId(id), null);
  assert.equal(kit.getValues().card.position.x, 1);
});

test('Vue tracks new controls before the watcher runs and after subsequent edits', async t => {
  const config = reactive(structuredClone(settings));
  let kit;
  // Mount the real composable with a comment as its only rendered node.
  const { createApp } = createRenderer({ createComment: () => ({}), insert() {}, remove() {} });
  const app = createApp({
    setup() {
      kit = useDialKitController(t.name, config);
      return () => null;
    },
  });
  app.mount({});
  t.after(() => app.unmount());
  const initial = kit.values.value;
  kit.setValue('card.position.x', 8);
  assert.equal(kit.values.value.text, initial.text);
  config.card.size = [5, 0, 10];
  assert.equal(kit.values.value.card.size, 5);
  assert.equal(kit.getValues().card.size, 5);
  await nextTick();
  kit.setValue('card.size', 9);
  assert.equal(kit.values.value.card.size, 9);
  assert.equal(kit.values.value.card.position.x, 8);
  delete config.card.position;
  await nextTick();
  assert.equal(kit.values.value.card.position, undefined);
});

test('same-task remounts keep edits and versions, a later mount starts fresh', async t => {
  const kit = panel(t, settings);
  kit.setValue('text.title', 'Edited');
  DialStore.saveNewPreset(kit.id);
  kit.disconnect();
  kit.connect();
  assert.equal(kit.getValues().text.title, 'Edited');
  assert.equal(DialStore.getPresets(kit.id).length, 1);
  kit.disconnect();
  await Promise.resolve();
  kit.connect();
  assert.equal(kit.getValues().text.title, 'Hello');
  assert.equal(DialStore.getPresets(kit.id).length, 0);
});

const linear = { type: 'easing', duration: 1, ease: [0, 0, 1, 1] };
const clip = { at: 0, duration: 1, from: { x: 0 }, to: { x: 100 }, transition: linear };

test('clip edits respect group and key boundaries, including across skipped reads and resets', t => {
  const parsed = parseTimelineConfig({ layer: { a: clip, aa: clip }, b: { ...clip, loop: true } });
  const kit = panel(t, parsed.dialConfig);
  const read = () => computeStaticTimeline(parsed, kit.getFlatValues());
  const initial = read();
  kit.setValue('layer.a.to.x', 60);
  const changed = read();
  assert.notEqual(changed.clips[0], initial.clips[0]);
  assert.equal(changed.clips[1], initial.clips[1]);
  assert.equal(changed.clips[2], initial.clips[2]);
  assert.equal(read(), changed);
  kit.setValue('layer.aa.to.x', 40);
  kit.setValue('layer.a.to.x', 20);
  assert.deepEqual(read().clips.map(c => c.to.x), [20, 40, 100]);
  kit.resetValues();
  assert.deepEqual(read(), initial);
});

test('looping clips follow a growing timeline and keep their identity between unrelated edits', t => {
  const parsed = parseTimelineConfig({ duration: 2, spin: { ...clip, loop: true }, end: clip, other: clip });
  const kit = panel(t, parsed.dialConfig);
  const read = () => computeStaticTimeline(parsed, kit.getFlatValues());
  const initial = read();
  kit.setValue('end.at', 2);
  const grown = read();
  assert.equal(grown.duration, 3);
  assert.equal(grown.clips[0].end, 3);
  assert.equal(initial.clips[0].end, 2);
  kit.setValue('other.to.x', 50);
  assert.equal(read().clips[0], grown.clips[0]);
  kit.setValue('end.at', 0);
  assert.equal(read().clips[0].end, 2);
});

test('sequence boundaries, held values and independently looping delayed tracks', () => {
  const parsed = parseTimelineConfig({
    duration: 6,
    sequence: { at: 1, from: { x: 0, y: 1 }, steps: [
      { duration: 1, to: { x: 10, y: 2 }, transition: linear },
      { duration: 1, to: { y: 4 }, transition: linear },
    ] },
    tracks: { at: 0, loop: true, props: {
      x: { from: 0, to: 10, duration: 1, transition: linear },
      y: { from: 0, to: 20, duration: 2, delay: 1, transition: linear },
    } },
  });
  const [sequence, tracks] = computeStaticTimeline(parsed, {}).clips;
  assert.deepEqual(computeClipState(sequence, 0).current, { x: 0, y: 1 });
  assert.deepEqual(computeClipState(sequence, 1.5).current, { x: 5, y: 1.5 });
  assert.equal(computeClipState(sequence, 2).step, 1);
  assert.deepEqual(computeClipState(sequence, 2.5).current, { x: 10, y: 3 });
  assert.deepEqual(computeClipState(tracks, 0.5).current, { x: 5, y: 0 });
  const wrapped = computeClipState(tracks, 0.5, 6.5).current;
  assert.equal(wrapped.x, 5);
  assert.ok(Math.abs(wrapped.y - 15) < 1e-5);
});

test('cached frames match fresh samples across spring tails, waiting tracks, edits and reverse seeks', t => {
  const spring = { type: 'spring', bounce: 0.7 };
  const config = {
    duration: 8,
    layer: { late: { ...clip, at: 5 }, early: clip },
    marker: { at: 2, duration: 0.5 },
    sequence: { at: 0.1, from: { x: 0 }, steps: [
      { duration: 0.4, to: { x: 50 }, transition: linear },
      { duration: 0.5, to: { x: 100 }, transition: spring },
    ] },
    tracks: { at: 0, props: {
      x: { from: 0, to: 100, duration: 0.5, delay: 0.5, transition: spring },
      y: { from: 0, to: 100, duration: 0.7, transition: linear },
    } },
  };
  const timeline = createDialTimeline(t.name, config, { autoplay: false });
  t.after(() => timeline.destroy());
  function verify() {
    const frame = timeline.values;
    const fresh = computeStaticTimeline(parseTimelineConfig(config), DialStore.getValues(timeline.id));
    for (const item of fresh.clips) {
      const actual = item.group ? frame[item.group][item.childKey] : frame[item.key];
      assert.deepEqual(actual, computeClipState(item, frame.time), item.key + ' at ' + frame.time);
    }
    return frame;
  }
  const initial = verify();
  timeline.seek(0.5);
  const middle = verify();
  assert.equal(middle.layer.late, initial.layer.late);
  DialStore.updateValue(timeline.id, 'layer.early.to.x', 60);
  const edited = verify();
  assert.equal(edited.tracks, middle.tracks);
  assert.equal(middle.layer.early.to.x, 100);
  assert.equal(edited.layer.early.to.x, 60);
  for (const time of [1, 1.01, 1.2, 2, 2.5, 5, 6, 8, 5.9, 3, 1.1, 1, 0.9, 0]) {
    timeline.seek(time);
    verify();
  }
});

test('a matching playhead after a loop still advances a repeating clip', t => {
  const original = globalThis.window;
  let frame;
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  globalThis.window = { requestAnimationFrame(callback) { frame = callback; return 1; } };
  const timeline = createDialTimeline(t.name, {
    duration: 2, spin: { ...clip, loop: true },
  }, { loop: { from: 0.5 } });
  t.after(() => {
    timeline.destroy();
    frame?.(now);
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  });
  frame(now += 500);
  const first = timeline.values;
  frame(now += 1500);
  const second = timeline.values;
  assert.equal(first.time, 0.5);
  assert.equal(second.time, first.time);
  assert.equal(first.spin.current.x, 50);
  assert.equal(second.spin.current.x, 0);
});

test('preview speed scales every running timeline without changing seeks or authored duration', t => {
  let frame;
  const originalWindow = globalThis.window;
  const originalRate = TimelineStore.getPlaybackRate();
  const ids = ['preview-one', 'preview-two'];
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  globalThis.window = { requestAnimationFrame(callback) { frame = callback; return 1; } };
  t.after(() => {
    for (const id of ids) TimelineStore.unregister(id);
    frame?.(now);
    TimelineStore.setPlaybackRate(originalRate);
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  });
  const advance = ms => { now += ms; frame(now); };
  const times = () => ids.map(id => TimelineStore.getTransport(id).time);
  TimelineStore.setPlaybackRate(0.25);
  for (const id of ids)
    TimelineStore.register({ id, name: id, duration: 2, loop: false, loopStart: 0, clips: [] }, { autoplay: true });
  advance(1000);
  assert.deepEqual(times(), [0.25, 0.25]);
  TimelineStore.pause(ids[1]);
  TimelineStore.seek(ids[1], 1.5);
  TimelineStore.setPlaybackRate(0.05);
  for (const rate of [0, -1, NaN, Infinity]) TimelineStore.setPlaybackRate(rate);
  advance(1000);
  assert.deepEqual(times(), [0.3, 1.5]);
  TimelineStore.setPlaybackRate(1);
  TimelineStore.replay(ids[1]);
  advance(500);
  assert.deepEqual(times(), [0.8, 0.5]);
  assert.equal(TimelineStore.getTransport(ids[0]).duration, 2);
});

test('a scrub owns playback even when a pause subscriber acquires a second hold', t => {
  const timeline = createDialTimeline(t.name, { clip });
  t.after(() => timeline.destroy());
  let endNested;
  const stop = timeline.subscribe(() => {
    stop();
    endNested = TimelineStore.beginScrub(timeline.id);
    timeline.play();
  }, false);
  const end = TimelineStore.beginScrub(timeline.id);
  assert.equal(timeline.values.playing, false);
  end();
  end();
  assert.equal(timeline.values.playing, false);
  endNested();
  assert.equal(timeline.values.playing, true);
});

test('a throwing timeline subscriber cannot block later listeners', t => {
  const timeline = createDialTimeline(t.name, { clip }, { autoplay: false });
  t.after(() => timeline.destroy());
  const reported = t.mock.method(console, 'error', () => {});
  let seen;
  timeline.subscribe(() => { throw new Error('failed observer'); }, false);
  timeline.subscribe(values => { seen = values; }, false);
  timeline.seek(0.5);
  assert.equal(reported.mock.callCount(), 1);
  assert.equal(seen, timeline.values);
  assert.equal(seen.clip.current.x, 50);
});

const controls = {
  fade: { type: 'range', default: [10, 90], min: 0, max: 100, step: 5, unit: '%' },
  tilt: { type: 'angle', default: 5 },
  stretch: { type: 'vector', default: [1, 2], linked: true, min: [0, 0], max: [2, 4], step: [.01, .1] },
  fill: { type: 'color', default: 'linear-gradient(90deg, #fafafa, #000)' },
  travel: { type: 'progress', duration: 2 },
  pattern: { type: 'seed', min: 2, max: 100 },
  dots: { type: 'stepper', default: 3 },
  origin: { type: 'anchor' },
};

test('compound controls resolve as leaves before mounting, on edits, in versions and on reset', t => {
  const config = { cover: controls, ordinary: [10, 0, 20] };
  const initial = resolveDialValues(config, {});
  const kit = panel(t, config);
  assert.deepEqual(initial, kit.getValues());
  assert.deepEqual(initial.cover.fade, [10, 90]);
  assert.equal(initial.cover.pattern, 2);
  assert.equal(initial.ordinary, 10);
  const fill = 'linear-gradient(165deg, rgb(45, 100, 127), oklch(62% 0.12 50) 34%, #fed)';
  const input = [3, 1.26];
  const version = DialStore.saveNewPreset(kit.id);
  kit.setValues({ cover: {
    fade: [102, 42], tilt: -50, stretch: input, fill, travel: 1.4, pattern: 30.8, dots: -2, origin: 'top right',
  } });
  input[0] = 0;
  const edited = kit.getValues();
  assert.deepEqual(edited.cover, { fade: [40, 100], tilt: 310, stretch: [2, 1.3], fill, travel: 1, pattern: 31, dots: 0, origin: 'top right' });
  assert.deepEqual(initial.cover.stretch, [1, 2]);
  DialStore.clearActivePreset(kit.id);
  assert.deepEqual(kit.getValues(), initial);
  DialStore.loadPreset(kit.id, version);
  assert.deepEqual(kit.getValues(), edited);
  kit.update({ config: { ...config, cover: { ...controls, stretch: { ...controls.stretch, max: [1.5, 4] } } } });
  assert.deepEqual(kit.getValues().cover.stretch, [1.5, 1.3]);
  kit.resetValues();
  assert.deepEqual(kit.getValues(), initial);
});

test('switching versions while Save changes is in flight leaves the new selection intact', async t => {
  const kit = panel(t, { fade: controls.fade });
  const writer = Symbol.for(SOURCE_WRITER_KEY);
  const previous = globalThis[writer];
  t.after(() => {
    if (previous === undefined) delete globalThis[writer];
    else globalThis[writer] = previous;
  });
  globalThis[writer] = { apply: async () => ({ results: [{ path: 'fade', status: 'written' }] }) };
  const version = DialStore.saveNewPreset(kit.id);
  kit.setValue('fade', [30, 60]);
  const saving = applyPanelToSource(kit.id, { hookName: 'useDialKit' });
  kit.setValue('fade', [40, 60]);
  DialStore.clearActivePreset(kit.id);
  assert.equal((await saving).status, 'applied');
  assert.deepEqual(DialStore.getDefaults(kit.id).fade, [30, 60]);
  assert.deepEqual(kit.getValues().fade, [10, 90]);
  assert.equal(DialStore.hasEdits(kit.id), false);
  DialStore.loadPreset(kit.id, version);
  assert.deepEqual(kit.getValues().fade, [40, 60]);
});

test('Save changes preserves reversed ranges, fine vector edits and large seeds', async t => {
  const { applyToSource } = await import('../src/source/index.ts');
  const { parseConfig } = await import('../src/store/config.ts');
  const config = {
    fade: { type: 'range', default: [80, 20] },
    offset: { type: 'vector', default: [900000, 0], step: [0.0000001, 1e-13] },
    seed: { type: 'seed', default: 42, max: Number.MAX_SAFE_INTEGER },
  };
  const source = `import { useDialKit } from 'dialkit'; useDialKit('Card', ${JSON.stringify(config)});`;
  const { defaultValues, controlsByPath } = parseConfig(config);
  const changes = { fade: [40, 80], offset: [900000.0000001, 1e-13], seed: Number.MAX_SAFE_INTEGER - 1 };
  const kit = panel(t, config);
  kit.setValues(changes);
  assert.deepEqual(kit.getValues(), changes);
  const edits = Object.entries(kit.getFlatValues()).map(([path, value]) => ({ path, value, expected: defaultValues[path], control: controlsByPath.get(path) }));
  const result = await applyToSource({ kind: 'panel', name: 'Card', defaults: defaultValues, edits }, {
    candidates: () => ['Card.tsx'], read: () => source, resolve: () => null,
  });
  assert.deepEqual(result.results.filter(r => r.status !== 'written'), []);
  const written = JSON.parse(result.files[0].text.split("'Card', ")[1].slice(0, -2));
  assert.deepEqual(parseConfig(written).defaultValues, changes);
});

test('solid, linear, radial and angular fills share a picker and version as CSS strings', async t => {
  const { parseConfig } = await import('../src/store/config.ts');
  const fill = 'linear-gradient(to right, #abc, #def)';
  const radial = 'radial-gradient(circle at 25% 50%, #123, #def)';
  const angular = 'conic-gradient(from 90deg, #abc, #def)';
  const config = {
    cover: fill, tint: '#123', explicit: controls.fill, legacy: { type: 'gradient' },
    radial, angular,
    ink: { type: 'color', allowGradient: false, default: '#fff' },
    code: { type: 'text', default: fill }, caption: 'linear-gradient(bad)',
  };
  const { controls: rows } = parseConfig(config);
  assert.deepEqual(rows.map(row => row.type), [...Array(7).fill('color'), 'text', 'text']);
  const kit = panel(t, config);
  const initial = kit.getValues();
  assert.match(initial.legacy, /^linear-gradient/);
  const version = DialStore.saveNewPreset(kit.id);
  kit.setValues({ cover: '#abc', tint: fill, explicit: 'transparent', legacy: '#f00', radial: angular, angular: radial });
  const edited = kit.getValues();
  assert.deepEqual(edited, { ...initial, cover: '#abc', tint: fill, explicit: 'transparent', legacy: '#f00', radial: angular, angular: radial });
  t.mock.method(console, 'warn', () => {});
  kit.setValues({ cover: 'linear-gradient(bad)', ink: fill, tint: 'url(x)' });
  kit.setValues({ ink: radial });
  kit.setValues({ ink: angular });
  assert.equal(kit.getValues(), edited);
  DialStore.clearActivePreset(kit.id);
  assert.deepEqual(kit.getValues(), initial);
  DialStore.loadPreset(kit.id, version);
  assert.deepEqual(kit.getValues(), edited);
  kit.resetValues();
  assert.deepEqual(kit.getValues(), initial);
});

test('Save changes preserves color and text identity across fill changes', async () => {
  const { applyToSource } = await import('../src/source/index.ts');
  const { parseConfig } = await import('../src/store/config.ts');
  const gradient = 'linear-gradient(60deg, #123, #456)';
  const config = { a: '#abc', b: gradient, c: 'A caption', d: { type: 'gradient' }, e: 'radial-gradient(#abc, #def)' };
  const source = `import { useDialKit } from 'dialkit'; useDialKit('Fills', ${JSON.stringify(config)});`;
  const { defaultValues, controlsByPath } = parseConfig(config);
  const next = { a: gradient, b: '#f0c', c: gradient, d: '#f00', e: 'conic-gradient(#000, #fff)' };
  const edits = Object.entries(next).map(([path, value]) => ({
    path, value, expected: defaultValues[path], control: controlsByPath.get(path),
  }));
  const result = await applyToSource({ kind: 'panel', name: 'Fills', defaults: defaultValues, edits }, {
    candidates: () => ['Fills.tsx'], read: () => source, resolve: () => null,
  });
  assert.deepEqual(result.results.filter(r => r.status !== 'written'), []);
  const text = result.files[0].text;
  assert.match(text, /"a":\s*"linear-gradient/);
  assert.match(text, /"b":\s*"#f0c"/);
  assert.match(text, /"c":\s*\{\s*type:\s*["']text["']/);
  assert.match(text, /"d":\s*\{[^}]*"#f00"/);
  assert.match(text, /"e":\s*"conic-gradient/);
});

test('bad inputs do not poison snapshots and gradient stops round-trip', async () => {
  const { normalizeControl } = await import('../src/value-controls.ts');
  const { parseGradient, gradientCSS } = await import('../src/gradient.ts');
  for (const [name, v] of Object.entries({ fade: [0, NaN], stretch: [1, 2, 3], tilt: Infinity, origin: 'far', travel: {}, pattern: '2', dots: false })) {
    assert.equal(normalizeControl(controls[name], v), undefined);
  }
  const gradient = parseGradient('linear-gradient(to right, rgb(30, 40, 50), #abc, transparent 70%, #fff)');
  assert.deepEqual(gradient.stops.map(s => s.position), [0, 35, 70, 100]);
  assert.deepEqual(parseGradient(gradientCSS(gradient)), gradient);
  assert.equal(parseGradient('linear-gradient(#fff 80%, #000 30%)'), undefined);
  assert.equal(normalizeControl(controls.tilt, 720), 0);
  assert.deepEqual(normalizeControl({ type: 'vector', default: [0, 0, 0] }, [1.01, -1.01, 0]), [1.01, -1.01, 0]);
});

test('an incomplete or non-finite pad update cannot reset either tuned axis', t => {
  t.mock.method(console, 'warn', () => {});
  const kit = panel(t, { artwork: { position: { type: 'pad' }, _collapsed: true } });
  kit.setValue('artwork.position', { x: 0.25, y: -0.5 });
  const tuned = kit.getValues();
  assert.deepEqual(tuned, { artwork: { position: { x: 0.25, y: -0.5 } } });
  for (const position of [{ x: 1 }, { x: 1, y: NaN }, [0.5, 0.25], null]) {
    kit.setValues({ artwork: { position } });
    assert.equal(kit.getValues(), tuned);
  }
});

test('monitor reads the current closure and never writes, subscribes or serializes a sample', t => {
  let reads = 0, updates = 0;
  const config = n => ({ group: { live: { type: 'monitor', read: () => { reads++; return n; } }, count: 1 } });
  const kit = panel(t, config(5));
  t.after(kit.subscribe(() => updates++));
  assert.deepEqual(kit.getValues(), { group: { count: 1 } });
  assert.deepEqual(kit.getFlatValues(), { 'group.count': 1 });
  const monitor = DialStore.getPanel(kit.id).controls[0].children[0].spec;
  assert.equal(reads, 0);
  assert.equal(monitor.read(), 5);
  kit.update({ config: config(12) });
  kit.setValue('group.live', 99);
  assert.equal(monitor.read(), 12);
  assert.equal(updates, 0);
});

test('Save changes writes scalar and tuple defaults without replacing the declaration or monitor', async () => {
  const { applyToSource } = await import('../src/source/index.ts');
  const { parseConfig } = await import('../src/store/config.ts');
  const source = `import { useDialKit } from 'dialkit';
    const p = useDialKit('Fan', { ...UNRELATED, ${JSON.stringify(controls).slice(1, -1)}, fps: { type: 'monitor', read: () => 60 } });`;
  const { defaultValues, controlsByPath } = parseConfig(controls);
  const changes = { fade: [0, 95], stretch: [1, 1.4], tilt: 30, dots: 8, travel: .75, pattern: 10, origin: 'left', fill: 'linear-gradient(30deg, #abc, #cef)' };
  const edits = Object.entries(changes).map(([path, value]) => ({ path, value, expected: defaultValues[path], control: controlsByPath.get(path) }));
  const result = await applyToSource({ kind: 'panel', name: 'Fan', defaults: defaultValues, edits }, {
    candidates: () => ['Fan.tsx'], read: () => source, resolve: () => null,
  });
  assert.deepEqual(result.results.filter(r => r.status !== 'written'), []);
  const text = result.files[0].text;
  assert.match(text, /"default":\[0,\s*95\]/);
  assert.match(text, /"default":\[1,\s*1\.4\]/);
  assert.match(text, /read: \(\) => 60/);
});

test('cubic paths are string leaves across bindings, versions, resets and Copy prompt', async t => {
  const { buildCopyInstruction } = await import('../src/copy-instruction.ts');
  const initial = 'M0 100 C25 75 75 25 100 0';
  const edited = 'M 0 100 C 30.5 72 42 40 53 40 C 70 40 80 65 100 50';
  const config = { motion: { curve: { type: 'path', default: initial } }, caption: initial };
  const kit = panel(t, config);
  assert.deepEqual(resolveDialValues(config, {}), { motion: { curve: initial }, caption: initial });
  const preset = DialStore.saveNewPreset(kit.id);
  kit.setValues({ motion: { curve: edited } });
  assert.equal(kit.getValues().motion.curve, edited);
  t.mock.method(console, 'warn', () => {});
  for (const bad of [null, 4, [1, 2], '', 'M 1 2 L 3 4', edited + ' Z']) {
    kit.setValue('motion.curve', bad);
    assert.equal(kit.getValues().motion.curve, edited);
  }
  DialStore.clearActivePreset(kit.id);
  assert.equal(kit.getValues().motion.curve, initial);
  DialStore.loadPreset(kit.id, preset);
  assert.equal(kit.getValues().motion.curve, edited);
  const prompt = buildCopyInstruction('useDialKit', t.name, kit.getFlatValues());
  assert.ok(prompt.includes('"motion.curve": "' + edited + '"'));
  kit.resetValues();
  assert.equal(kit.getValues().motion.curve, initial);
});

test('Save changes writes and inserts cubic defaults without losing the editor dimensions', async () => {
  const { parseRequest } = await import('../src/host/shared.ts');
  const { applyToSource } = await import('../src/source/index.ts');
  const { parseConfig } = await import('../src/store/config.ts');
  const path = { type: 'path', width: 480, height: 320, canvas: '#artwork' };
  const config = { a: path, b: { ...path, default: 'M0 0 C60 0 400 250 480 320' } };
  const edited = 'M0 0 C120 0 350 280 480 320';
  const { controlsByPath, defaultValues } = parseConfig(config);
  const source = `import { useDialKit } from 'dialkit'; useDialKit('Curves', ${JSON.stringify(config)});`;
  const host = { candidates: () => ['Card.tsx'], read: () => source, resolve: () => null };
  const edits = Object.entries(defaultValues).map(([path, expected]) => ({
    path, expected, value: edited, control: controlsByPath.get(path),
  }));
  const req = parseRequest({ kind: 'panel', name: 'Curves', defaults: defaultValues, edits });
  assert.deepEqual(req.edits[0].control.pathConfig, path);
  const result = await applyToSource(req, host);
  assert.deepEqual(result.results.map(r => r.status), ['written', 'written']);
  const text = result.files[0].text;
  assert.equal(text.split(edited).length - 1, 2);
  assert.equal(text.split('"width":480').length - 1, 2);
  assert.equal(text.split('"height":320').length - 1, 2);
  assert.equal(text.split('#artwork').length - 1, 2);
  req.edits[0].value = 'M0 0 L10 10';
  const rejected = await applyToSource(req, host);
  assert.equal(rejected.results.find(r => r.path === 'a').status, 'skipped');
});

test('clock text with tenths carries into the next minute instead of showing 60 seconds', () => {
  assert.equal(formatClock(59.96, true), '01:00.0');
  assert.equal(formatClock(119.99, true), '02:00.0');
  assert.equal(formatClock(59.94, true), '00:59.9');
  assert.equal(formatClock(61.24, true), '01:01.2');
  assert.equal(formatClock(59.96), '00:59');
});
