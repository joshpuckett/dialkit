import type { ControlMeta, DialValue } from '../store/types';
import { resolvePadAxis, snapPadAxis } from '../dial-pad';
import { anchors, bounds, normalizeControl, type Bounds } from '../value-controls';
import { gradientCSS, parseGradient } from '../gradient';

const random = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));
const gradients = [
  'linear-gradient(110deg, #594479, #a77fde 48%, #ffbb90)',
  'linear-gradient(130deg, #283568, #da6979 55%, #ffce82)',
  'linear-gradient(110deg, #183c54, #3caca2 55%, #e2ee9a)',
  'linear-gradient(120deg, #75352d, #d96a32, #f5dc8b)',
];

function sample({ min, max, step }: Bounds) {
  return min + random(0, Math.floor((max - min) / step + 1e-9)) * step;
}

/** Draw within the declared domain. Leave freeform text, media, actions,
 * readouts and animation definitions alone. The store validates the batch. */
export function randomValue(c: ControlMeta, current: DialValue): DialValue | undefined {
  const spec = c.spec;
  if (spec) {
    switch (spec.type) {
      case 'monitor': case 'progress': return;
      case 'anchor': return anchors[random(0, anchors.length - 1)];
      case 'vector': {
        // Unbounded axes use a useful neighborhood of the author's default,
        // not the +/- 1,000,000 safety limits of the numeric editor.
        const ratio = 0.78 + Math.random() * 0.38;
        return normalizeControl(spec, spec.default.map((value, i) => {
          const axis = bounds(spec, i);
          if (spec.linked && value !== 0) return value * ratio;
          const span = Math.max(1, Math.abs(value), axis.step * 10);
          if (spec.min === undefined) axis.min = value - span;
          if (spec.max === undefined) axis.max = value + span;
          return sample(axis);
        }));
      }
      case 'range': {
        const axis = bounds(spec);
        return normalizeControl(spec, [sample(axis), sample(axis)]);
      }
      default: return normalizeControl(spec, sample(bounds(spec)));
    }
  }
  switch (c.type) {
    case 'slider':
      return sample({ min: c.min ?? 0, max: c.max ?? 1, step: c.step || .01 });
    case 'toggle': return Math.random() > 0.5;
    case 'color': {
      const fill = parseGradient(current);
      if (fill) {
        const palette = parseGradient(gradients[random(0, gradients.length - 1)])!;
        return gradientCSS({ ...fill, stops: palette.stops, angle: palette.angle });
      }
      return ['#ffb19a', '#7ad8ec', '#bdb0fb', '#fbc165'][random(0, 3)];
    }
    case 'pad': {
      const x = resolvePadAxis(c.pad?.x), y = resolvePadAxis(c.pad?.y);
      return { x: snapPadAxis(sample(x), x), y: snapPadAxis(sample(y), y) };
    }
    case 'select': {
      const options = c.options;
      if (!options?.length) return;
      const option = options[random(0, options.length - 1)];
      return typeof option === 'string' ? option : option.value;
    }
  }
}
