// node --import tsx --test scripts/test-adapters.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer, nextTick, reactive } from 'vue';
import { DialKitController } from '../src/lit/DialKitController.ts';
import { DialStore } from '../src/store/DialStore.ts';
import { createDialKit } from '../src/vanilla/createDialKit.ts';
import { createDialTimeline } from '../src/vanilla/createDialTimeline.ts';
import { useDialKitController } from '../src/vue/useDialKit.ts';

const clip = { at: 0, duration: 1, from: { x: 0 }, to: { x: 100 } };
for (const [name, create, change] of [
  ['panel', id => createDialKit(id, { tilt: { type: 'angle' } }), kit => kit.setValue('tilt', 45)],
  ['timeline', id => createDialTimeline(id, { clip }, { autoplay: false }), kit => kit.seek(0.5)],
]) {
  test(`vanilla ${name} drops an observer if its initial call throws`, t => {
    const kit = create(t.name);
    t.after(() => kit.destroy());
    let calls = 0;
    assert.throws(() => kit.subscribe(() => {
      if (++calls === 1) throw new Error('setup failed');
    }), /setup failed/);
    const seen = [];
    kit.subscribe(values => seen.push(values), false);
    change(kit);
    assert.equal(calls, 1);
    assert.deepEqual(seen, [kit.values]);
  });
}

test('a failed repeat subscription leaves the original timeline observer active', t => {
  const kit = createDialTimeline(t.name, { clip }, { autoplay: false });
  t.after(() => kit.destroy());
  const seen = [];
  const observe = values => {
    if (!values.time) throw new Error('setup failed');
    seen.push(values);
  };
  const stop = kit.subscribe(observe, false);
  assert.throws(() => kit.subscribe(observe), /setup failed/);
  kit.seek(0.5);
  stop();
  kit.seek(0.75);
  assert.equal(seen.length, 1);
});

const config = value => ({
  group: { size: { type: 'vector', default: [1, 1] }, meter: { type: 'monitor', read: () => value } },
});

test('Vue picks up a changed monitor callback without publishing a snapshot', async t => {
  const input = reactive(config(1));
  let kit;
  const { createApp } = createRenderer({ createComment: () => ({}), insert() {}, remove() {} });
  const app = createApp({
    setup() {
      kit = useDialKitController(t.name, input, { id: t.name });
      return () => null;
    },
  });
  app.mount({});
  t.after(() => app.unmount());
  const values = kit.values.value;
  const monitor = DialStore.getPanel(t.name).controls[0].children[1];
  assert.equal(monitor.spec.read(), 1);
  input.group.meter.read = () => 8;
  await nextTick();
  assert.equal(monitor.spec.read(), 8);
  assert.equal(kit.values.value, values);
  assert.deepEqual(values, { group: { size: [1, 1] } });
});

test('Lit reconnects with the latest monitor and retained edits, then releases the panel', t => {
  const host = { addController() {}, requestUpdate() {} };
  const kit = new DialKitController(host, t.name, config(1), { id: t.name });
  t.after(() => kit.hostDisconnected());
  kit.hostConnected();
  kit.hostConnected();
  kit.setValues({ group: { size: [2, 3] } });
  kit.hostDisconnected();
  assert.equal(DialStore.getPanel(t.name), undefined);
  kit.updateConfig(config(8));
  kit.hostConnected();
  assert.deepEqual(kit.values, { group: { size: [2, 3] } });
  assert.equal(DialStore.getPanel(t.name).controls[0].children[1].spec.read(), 8);
  kit.hostDisconnected();
  assert.equal(DialStore.getPanel(t.name), undefined);
});
