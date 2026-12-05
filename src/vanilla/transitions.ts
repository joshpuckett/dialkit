import { SPRING_DEFAULTS, isPhysicsSpring, transitionModeOf, type SpringConfig, type EasingConfig, type TransitionConfig } from '../store/DialStore';
import { mountEasingVisualization } from '../easing-control';
import { formatEase, parseEase } from '../easing-geometry';
import { springParams, springProgress } from '../transition-math';
import { getActiveElement } from '../dom-root';
import { mountFolder, mountSegmentedControl, mountSlider, type SliderProps } from './controls';
import { element, svg, type Mounted } from './dom';
export interface SpringVisualizationProps {
  spring: SpringConfig;
  isSimpleMode: boolean;
}
const VIZ_WIDTH = 256;
const VIZ_HEIGHT = 140;
/** The curve covers the first two seconds, in 100 steps. */
const VIZ_SECONDS = 2;
const VIZ_STEPS = 100;
export function mountSpringVisualization(host: HTMLElement, initial: SpringVisualizationProps): Mounted<SpringVisualizationProps> {
  const root = svg('svg', { viewBox: `0 0 ${VIZ_WIDTH} ${VIZ_HEIGHT}`, class: 'dialkit-spring-viz', role: 'img', 'aria-label': 'Spring response curve' });
  // The dark theme's strokes; theme.css swaps them for the light theme.
  const grid = { stroke: 'rgba(255, 255, 255, 0.08)', 'stroke-width': 1 };
  for (let i = 1; i < 4; i++) {
    const x = VIZ_WIDTH / 4 * i, y = VIZ_HEIGHT / 4 * i;
    root.append(svg('line', { x1: x, y1: 0, x2: x, y2: VIZ_HEIGHT, ...grid }), svg('line', { x1: 0, y1: y, x2: VIZ_WIDTH, y2: y, ...grid }));
  }
  root.append(svg('line', { x1: 0, y1: VIZ_HEIGHT / 2, x2: VIZ_WIDTH, y2: VIZ_HEIGHT / 2, stroke: 'rgba(255, 255, 255, 0.15)', 'stroke-width': 1, 'stroke-dasharray': '4,4' }));
  const path = svg('path', { fill: 'none', stroke: 'rgba(255, 255, 255, 0.6)', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  root.append(path);
  host.append(root);
  let drawn = '';
  function update({ spring, isSimpleMode }: SpringVisualizationProps) {
    // The same parameter mapping and closed-form curve as timeline scrubbing,
    // so the preview is the physics that plays.
    const params = springParams(isSimpleMode ? { type: 'spring', visualDuration: spring.visualDuration, bounce: spring.bounce } : { type: 'spring', stiffness: spring.stiffness ?? SPRING_DEFAULTS.stiffness, damping: spring.damping, mass: spring.mass });
    const key = `${params.stiffness},${params.damping},${params.mass}`;
    if (key === drawn)
      return;
    drawn = key;
    const values = Array.from({ length: VIZ_STEPS + 1 }, (_, i) => springProgress(i / VIZ_STEPS * VIZ_SECONDS, params));
    const min = Math.min(...values), range = Math.max(...values) - min || 1;
    // The curve's own extremes fill the middle 60% of the height.
    path.setAttribute('d', values.map((v, i) => `${i ? 'L' : 'M'} ${i / VIZ_STEPS * VIZ_WIDTH} ${VIZ_HEIGHT - ((v - min) / range * VIZ_HEIGHT * 0.6 + VIZ_HEIGHT * 0.2)}`).join(' '));
  }
  update(initial);
  return {
    update, destroy() {
      root.remove();
    }
  };
}
export interface TransitionControlProps {
  /** @deprecated Unused: the editor's mode is read from `value`. */
  panelId?: string;
  /** @deprecated Unused: the editor's mode is read from `value`. */
  path?: string;
  label: string;
  value: TransitionConfig;
  onChange: (value: TransitionConfig) => void;
  /** Hide duration sliders when something else owns the duration (e.g. a timeline clip bar). */
  hideDuration?: boolean;
  /** Route duration edits through an external owner while keeping this control's layout. */
  durationControl?: {
    value: number;
    onChange: (value: number) => void;
    min?: number;
    max?: number;
    step?: number;
  };
}
type Mode = 'easing' | 'simple' | 'advanced';
type Part = { update(): void; destroy(): void };

function sameTransition(a: TransitionConfig, b: TransitionConfig): boolean {
  if (a === b)
    return true;
  if (a.type !== b.type)
    return false;
  if (a.type === 'easing' && b.type === 'easing')
    return a.duration === b.duration && a.ease.every((part, index) => part === b.ease[index]);
  const x = a as SpringConfig, y = b as SpringConfig;
  return x.visualDuration === y.visualDuration && x.bounce === y.bounce && x.stiffness === y.stiffness && x.damping === y.damping && x.mass === y.mass;
}
function sameDuration(a: TransitionControlProps['durationControl'], b: TransitionControlProps['durationControl']): boolean {
  return a === b || (!!a && !!b && a.value === b.value && a.min === b.min && a.max === b.max && a.step === b.step);
}

/**
 * A curve editor: easing, a spring set by time, or a spring set by physics.
 * Which of the three is showing is read from the value alone, so switching type
 * is writing that type's value, and the editor never disagrees with what it is
 * handed. `springOnly` leaves out easing.
 */
export function mountTransitionControl(host: HTMLElement, initial: TransitionControlProps, springOnly = false): Mounted<TransitionControlProps> {
  let props = initial;
  const folder = mountFolder(host, { title: props.label });
  const body = element('div');
  Object.assign(body.style, { display: 'flex', flexDirection: 'column', gap: '6px' });
  folder.body.append(body);
  // Each mode remembers its last value, so switching back restores earlier edits.
  const cache: {
    easing: EasingConfig;
    simple: SpringConfig;
    advanced: SpringConfig;
  } = {
    easing: { type: 'easing', duration: 0.3, ease: [1, -0.4, 0.5, 1] },
    simple: { type: 'spring', visualDuration: 0.3, bounce: 0.2 },
    advanced: { type: 'spring', stiffness: 200, damping: 25, mass: 1 },
  };
  const modeOf = (value: TransitionConfig): Mode => {
    if (springOnly)
      return value.type === 'spring' && isPhysicsSpring(value) ? 'advanced' : 'simple';
    return transitionModeOf(value);
  };
  // A slot only ever holds a value of its own kind.
  const remember = (value: TransitionConfig) => {
    if (value.type === 'easing') {
      if (!springOnly)
        cache.easing = value;
    }
    else
      cache[isPhysicsSpring(value) ? 'advanced' : 'simple'] = value;
  };
  remember(props.value);
  let mode = modeOf(props.value);
  const change = (value: TransitionConfig) => props.onChange(value);

  // The preview and the type switch stay mounted across modes: the preview
  // only swaps between easing and spring, and the switch keeps its focus and
  // slides its pill.
  let preview: (Part & { kind: 'easing' | 'spring' }) | undefined;
  const typeRow = element('div', 'dialkit-labeled-control');
  typeRow.append(element('span', 'dialkit-labeled-control-label', 'Type'));
  body.append(typeRow);
  const segmentProps = () => ({
    options: [...(springOnly ? [] : [{ value: 'easing' as const, label: 'Easing' }]), { value: 'simple' as const, label: 'Time' }, { value: 'advanced' as const, label: 'Physics' }],
    value: mode,
    onChange: (next: Mode) => change(cache[next]),
  });
  const segment = mountSegmentedControl<Mode>(typeRow, segmentProps());
  // The rows under the type switch belong to the mode and are rebuilt with it.
  let fields: Part[] = [];

  function mountPreview() {
    const kind = mode === 'easing' ? 'easing' : 'spring';
    if (preview?.kind === kind)
      return;
    preview?.destroy();
    if (kind === 'easing') {
      const vizProps = () => ({ easing: cache.easing, onChange: (ease: EasingConfig['ease']) => change({ ...cache.easing, ease }) });
      const viz = mountEasingVisualization(body, vizProps());
      preview = { kind, update: () => viz.update(vizProps()), destroy: viz.destroy };
    }
    else {
      const vizProps = () => ({ spring: cache[mode as 'simple' | 'advanced'], isSimpleMode: mode === 'simple' });
      const viz = mountSpringVisualization(body, vizProps());
      preview = { kind, update: () => viz.update(vizProps()), destroy: viz.destroy };
    }
    // Mounted last; it belongs above the type switch.
    body.insertBefore(body.lastElementChild!, typeRow);
  }
  function slider(label: string, key: string, fallback: number, min: number, max: number, step: number, duration = false) {
    const built = mode;
    const getProps = (): SliderProps => {
      const value = cache[built] as unknown as Record<string, number>;
      const external = duration ? props.durationControl : undefined;
      return {
        label, value: external?.value ?? value[key] ?? fallback, min: external?.min ?? min, max: external?.max ?? max, step: external?.step ?? step, unit: duration ? 's' : undefined,
        onChange: external?.onChange ?? (v => {
          const next = { ...cache[built], [key]: v };
          // A spring is set by time or by physics, never both.
          if (built === 'simple') {
            delete (next as SpringConfig).stiffness;
            delete (next as SpringConfig).damping;
            delete (next as SpringConfig).mass;
          }
          else if (built === 'advanced') {
            delete (next as SpringConfig).visualDuration;
            delete (next as SpringConfig).bounce;
          }
          change(next);
        })
      };
    };
    const control = mountSlider(body, getProps());
    fields.push({ update: () => control.update(getProps()), destroy: control.destroy });
  }
  function easeInput() {
    const row = element('div', 'dialkit-labeled-control');
    row.append(element('span', 'dialkit-labeled-control-label', 'Ease'));
    const input = element('input', 'dialkit-text-input');
    input.type = 'text';
    input.setAttribute('aria-label', 'Bézier coordinates');
    input.spellcheck = false;
    input.value = formatEase(cache.easing.ease);
    row.append(input);
    body.append(row);
    const commit = () => {
      const ease = parseEase(input.value);
      if (ease)
        change({ ...cache.easing, ease });
      input.value = formatEase(cache.easing.ease);
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape')
        input.value = formatEase(cache.easing.ease);
      if (event.key === 'Escape' || event.key === 'Enter') {
        event.preventDefault();
        input.blur();
      }
      // Typing here must not reach shortcuts or close a popover this sits in.
      event.stopPropagation();
    };
    input.addEventListener('blur', commit);
    input.addEventListener('keydown', keydown);
    fields.push({
      update() {
        const text = formatEase(cache.easing.ease);
        if (getActiveElement(input) !== input && input.value !== text)
          input.value = text;
      },
      destroy() {
        input.removeEventListener('blur', commit);
        input.removeEventListener('keydown', keydown);
        row.remove();
      },
    });
  }
  function mountFields() {
    fields.forEach(field => field.destroy());
    fields = [];
    if (mode === 'easing')
      easeInput();
    else if (mode === 'simple') {
      if (springOnly && !props.hideDuration)
        slider('Duration', 'visualDuration', SPRING_DEFAULTS.visualDuration, 0.1, 1, 0.05, true);
      slider('Bounce', 'bounce', SPRING_DEFAULTS.bounce, 0, 1, 0.05);
    }
    else {
      slider('Stiffness', 'stiffness', SPRING_DEFAULTS.stiffness, 1, 1000, 10);
      slider('Damping', 'damping', SPRING_DEFAULTS.damping, 1, 100, 1);
      slider('Mass', 'mass', SPRING_DEFAULTS.mass, 0.1, 10, 0.1);
    }
    if (!springOnly && !props.hideDuration && mode !== 'advanced')
      slider('Duration', mode === 'easing' ? 'duration' : 'visualDuration', SPRING_DEFAULTS.visualDuration, 0.1, mode === 'easing' ? 2 : 1, 0.05, true);
  }
  mountPreview();
  mountFields();
  return {
    update(next) {
      const previous = props;
      props = next;
      if (next.label !== previous.label)
        folder.update({ title: next.label });
      const layout = !next.hideDuration !== !previous.hideDuration;
      // Nothing to show differently: only the callbacks were replaced.
      if (!layout && sameTransition(next.value, previous.value) && sameDuration(next.durationControl, previous.durationControl))
        return;
      remember(next.value);
      const nextMode = modeOf(next.value);
      if (nextMode !== mode || layout) {
        mode = nextMode;
        mountPreview();
        preview!.update();
        segment.update(segmentProps());
        mountFields();
        return;
      }
      preview!.update();
      fields.forEach(field => field.update());
    }, destroy() {
      preview?.destroy();
      segment.destroy();
      fields.forEach(field => field.destroy());
      folder.destroy();
    }
  };
}
export interface SpringControlProps {
  /** @deprecated Unused: the editor's mode is read from `spring`. */
  panelId?: string;
  /** @deprecated Unused: the editor's mode is read from `spring`. */
  path?: string;
  label: string;
  spring: SpringConfig;
  onChange: (value: SpringConfig) => void;
}
export function mountSpringControl(host: HTMLElement, props: SpringControlProps): Mounted<SpringControlProps> {
  const convert = (p: SpringControlProps): TransitionControlProps => ({ label: p.label, value: p.spring, onChange: value => p.onChange(value as SpringConfig) });
  const mounted = mountTransitionControl(host, convert(props), true);
  return {
    update(next) {
      mounted.update(convert(next));
    }, destroy: mounted.destroy
  };
}
