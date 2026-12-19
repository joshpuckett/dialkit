import assert from 'node:assert/strict';
import test from 'node:test';
import { sliderKeyValue } from '../src/control-keyboard.ts';
import { gradientCSS, parseGradient } from '../src/gradient.ts';
import { colorAt } from '../src/vanilla/gradient.ts';
import { bounds, normalizeControl, stepAngle } from '../src/value-controls.ts';
import { randomValue } from '../src/vanilla/randomize.ts';
import { rangeHandle, rangeHit, sliderHandle, withRangeEnd } from '../src/vanilla/handle-geometry.ts';
import { parseConfig } from '../src/store/config.ts';

test('randomizing a group follows the authored bounds, tuple lengths and selection values', t => {
  const { controlsByPath, defaultValues } = parseConfig({
    width: [12, 10, 19, 2],
    layers: { type: 'stepper', min: -3, max: 9, step: 3 },
    seed: { type: 'seed', min: 1250, max: 1400 },
    fade: { type: 'range', min: 12, max: 80, step: 4 },
    size: { type: 'vector', default: [1, 1], linked: true },
    tone: { type: 'vector', default: [60, 70, 80], min: [50, 45, 0], max: [90, 100, 110], step: 1 },
    inset: { type: 'vector', default: [1, 2, 3, 4], min: 0, max: 15, step: 1 },
    pos: { type: 'pad', x: [0, -5, 5, 2], y: [0, -1, 1, .25] },
    kind: { type: 'select', options: ['first', { label: 'Final', value: 'last' }] },
    empty: { type: 'select', options: [] },
  });
  const roll = path => randomValue(controlsByPath.get(path), defaultValues[path]);
  const draw = t.mock.method(Math, 'random', () => 1 - Number.EPSILON);
  assert.equal(roll('width'), 18);
  assert.equal(roll('layers'), 9);
  assert.equal(roll('seed'), 1400);
  assert.deepEqual(roll('size'), [1.16, 1.16]);
  assert.deepEqual(roll('tone'), [90, 100, 110]);
  assert.deepEqual(roll('inset'), [15, 15, 15, 15]);
  assert.deepEqual(roll('pos'), { x: 5, y: 1 });
  assert.equal(roll('kind'), 'last');
  assert.equal(roll('empty'), undefined);
  draw.mock.mockImplementationOnce(() => 0, draw.mock.callCount() + 1);
  assert.deepEqual(roll('fade'), [12, 80]);
});

test('group randomization preserves fill geometry and skips actions, media and playback', () => {
  const fill = 'radial-gradient(circle at 30% 65%, #abc, #123)';
  const randomized = parseGradient(randomValue({ type: 'color' }, fill));
  assert.equal(randomized.kind, 'radial');
  assert.deepEqual(randomized.center, [30, 65]);
  assert.equal(randomized.shape, 'circle');
  assert.equal(randomized.stops.length, 3);
  for (const type of ['action', 'text', 'image', 'transition', 'path', 'monitor', 'progress']) {
    const spec = ['progress', 'monitor'].includes(type) ? { type } : undefined;
    assert.equal(randomValue({ type, spec }, 0), undefined);
  }
});

test('angle scrubbing and keyboard offsets wrap through every position on uneven dials', () => {
  for (const step of [7, 22.5, 100, 360]) {
    const count = Math.ceil(360 / step);
    const move = (v, offset) => normalizeControl({ type: 'angle', step }, stepAngle(v, step, offset));
    let angle = 0;
    for (let i = 0; i < count; i++) {
      assert.equal(angle, i * step);
      const next = move(angle, 1);
      assert.equal(move(next, -1), angle);
      angle = next;
    }
    assert.equal(angle, 0);
    assert.equal(move(0, -1), (count - 1) * step);
    assert.equal(move(move(0, 10), -10), 0);
  }
});

test('vector arrow keys follow the same grid and endpoints as typed values', () => {
  const spec = { type: 'vector', default: [0, 0], step: 3, max: 10 };
  const { min, max, step, origin } = bounds(spec);
  const edit = (v, key) => {
    const next = sliderKeyValue(key, v, min, max, step, false, origin);
    return normalizeControl(spec, [next, 0])[0];
  };
  assert.equal(edit(0, 'ArrowLeft'), -3);
  assert.equal(edit(-3, 'ArrowRight'), 0);
  assert.equal(edit(0, 'Home'), min);
  assert.equal(edit(9, 'End'), 10);
  assert.equal(edit(10, 'ArrowLeft'), 9);
  assert.deepEqual(normalizeControl({ ...spec, min: [-2, -1] }, [0, 0]), [1, -1]);
  assert.equal(sliderKeyValue('ArrowRight', -2, -2, 10, 3), 1);
});

test('a single key press advances large integer controls by exactly one', () => {
  const max = Number.MAX_SAFE_INTEGER;
  assert.equal(sliderKeyValue('ArrowLeft', max - 1, 0, max, 1), max - 2);
  assert.equal(sliderKeyValue('ArrowRight', max - 2, 0, max, 1), max - 1);
});

test('gradient edits preserve exact angles and hard edges', () => {
  for (const degrees of ['360', '.0000001', '12.3']) {
    const gradient = parseGradient(`linear-gradient(${degrees}deg, #000 0%, #000 50%, #fff 50%, #fff 100%)`);
    assert.equal(gradient.angle, Number(degrees));
    assert.deepEqual(parseGradient(gradientCSS(gradient)), gradient);
    assert.equal(colorAt(gradient, 50), '#fff');
  }
});

test('radial and angular fills preserve centers and interpolate missing stops', () => {
  const radial = parseGradient('radial-gradient(circle at 30% 65%, #abc, rgb(10, 20, 30), #222 80%)');
  assert.equal(radial.kind, 'radial');
  assert.deepEqual(radial.center, [30, 65]);
  assert.equal(radial.shape, 'circle');
  assert.deepEqual(radial.stops.map(stop => stop.position), [0, 40, 80]);
  assert.deepEqual(parseGradient(gradientCSS(radial)), radial);
  const angular = parseGradient('conic-gradient(from -.25turn at top right, #abc 0deg, #111 90deg, #000 1turn)');
  assert.equal(angular.kind, 'conic');
  assert.equal(angular.angle, 270);
  assert.deepEqual(angular.center, [100, 0]);
  assert.deepEqual(angular.stops.map(stop => stop.position), [0, 25, 100]);
  assert.deepEqual(parseGradient(gradientCSS(angular)), angular);
  for (const css of ['radial-gradient(#abc, #222)', 'radial-gradient(ellipse, #abc, #222)', 'conic-gradient(#abc, #222)']) {
    const parsed = parseGradient(css);
    assert.deepEqual(parsed.center, [50, 50]);
    assert.deepEqual(parseGradient(gradientCSS(parsed)), parsed);
  }
  for (const css of [
    'radial-gradient(30deg, #fff, #000)', 'radial-gradient(circle at 101% 4%, #abc, #222)',
    'conic-gradient(from #abc, #222)', 'conic-gradient(#fff 270deg, #000 45deg)',
    'conic-gradient(at center, #111, #222 361deg)', 'linear-gradient(#abc 30deg, #222)',
  ]) assert.equal(parseGradient(css), undefined, css);
});

test('slider handles stand inside the fill, never closer than 6px to the start', () => {
  assert.equal(sliderHandle(0).px(200), 6);
  assert.equal(sliderHandle(50).px(200), 100);
  assert.equal(sliderHandle(100).px(200), 192.5);
  assert.equal(sliderHandle(2).px(200), 6);
  assert.match(sliderHandle(0).css, /^max\(6px, /);
});

test('range handles stay ordered on the track, and a press on one finds it', () => {
  for (const pair of [[0, 100], [20, 80], [50, 50], [0, 0], [100, 100]]) {
    const [left, right] = [0, 1].map(i => rangeHandle(pair, i, 0, 100).px(225));
    assert.ok(left >= 0 && right <= 225, `${pair} inside the track`);
    assert.ok(left < right, `${pair} start before end`);
  }
  for (const index of [0, 1])
    assert.equal(rangeHit([20, 80], 0, 100, 225, rangeHandle([20, 80], index, 0, 100).px(225)).index, index);
});

test('restoring one range end moves the other only when they would cross', () => {
  assert.deepEqual(withRangeEnd([20, 80], 0, 10), [10, 80]);
  assert.deepEqual(withRangeEnd([20, 80], 0, 90), [90, 90]);
  assert.deepEqual(withRangeEnd([20, 80], 1, 10), [10, 10]);
});

test('a range end stands where a slider handle stands for the same value, even near the ends', () => {
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  for (const v of [0, 2, 5, 20, 50, 80, 95, 98, 100]) {
    const slider = sliderHandle(v).px(270);
    // The other end far away, so the pills don't part.
    if (v >= 50) assert.ok(near(rangeHandle([0, v], 1, 0, 100).px(270), slider), `end at ${v}`);
    if (v <= 50) assert.ok(near(rangeHandle([v, 100], 0, 0, 100).px(270), slider), `start at ${v}`);
  }
  // A collapsed pair straddles the slider's handle, even at min.
  for (const v of [0, 50, 100]) {
    const [a, b] = [0, 1].map(i => rangeHandle([v, v], i, 0, 100).px(270));
    assert.ok(near((a + b) / 2, sliderHandle(v).px(270)) && near(b - a, 4), `collapsed at ${v}`);
  }
});
