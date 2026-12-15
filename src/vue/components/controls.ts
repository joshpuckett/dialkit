import { defineComponent, type PropType } from 'vue';
import {
  mountButtonGroup,
  mountColorControl,
  mountControlRenderer,
  mountDialPad,
  mountEasingVisualization,
  mountImageControl,
  mountPathControl,
  mountPresetManager,
  mountSelectControl,
  mountSlider,
  mountSpringControl,
  mountSpringVisualization,
  mountTextControl,
  mountToggle,
  mountTransitionControl,
  mountVersionGallery,
  type ButtonGroupProps,
  type ControlRendererProps,
  type EasingVisualizationProps,
  type SelectOption,
  type TransitionControlProps,
} from '../../vanilla/index';
import type {
  ControlMeta,
  DialPadAxis,
  DialPadConfig,
  DialPadValue,
  DialValue,
  EasingConfig,
  ImageOption,
  PathConfig,
  Preset,
  ShortcutConfig,
  SpringConfig,
  TransitionConfig,
} from '../../store/DialStore';
import { island, plain } from '../island';

// Every control here is the plain renderer's, mounted in a host element. A component
// declares its props and events, and hands the control all of them on every change.

export const Slider = defineComponent({
  name: 'DialKitSlider',
  props: {
    label: { type: String, required: true },
    value: { type: Number, required: true },
    min: { type: Number, required: false },
    max: { type: Number, required: false },
    step: { type: Number, required: false },
    unit: { type: String, required: false },
    shortcut: { type: Object as PropType<ShortcutConfig>, default: undefined },
    shortcutActive: { type: Boolean, default: false },
  },
  emits: ['change'],
  setup(props, { emit }) {
    const onChange = (value: number) => emit('change', value);
    return island('slider', mountSlider, () => ({ ...plain(props), onChange }));
  },
});

export const Toggle = defineComponent({
  name: 'DialKitToggle',
  props: {
    label: { type: String, required: true },
    checked: { type: Boolean, required: true },
    shortcut: { type: Object as PropType<ShortcutConfig>, default: undefined },
    shortcutActive: { type: Boolean, default: false },
  },
  emits: ['change'],
  setup(props, { emit }) {
    const onChange = (value: boolean) => emit('change', value);
    return island('toggle', mountToggle, () => ({ ...plain(props), onChange }));
  },
});

export const TextControl = defineComponent({
  name: 'DialKitTextControl',
  props: {
    label: { type: String, required: true },
    value: { type: String, required: true },
    placeholder: { type: String, required: false },
  },
  emits: ['change'],
  setup(props, { emit }) {
    const onChange = (value: string) => emit('change', value);
    return island('text', mountTextControl, () => ({ ...plain(props), onChange }));
  },
});

export const SelectControl = defineComponent({
  name: 'DialKitSelectControl',
  props: {
    label: { type: String, required: true },
    value: { type: String, required: true },
    options: { type: Array as PropType<SelectOption[]>, required: true },
  },
  emits: ['change'],
  setup(props, { emit }) {
    const onChange = (value: string) => emit('change', value);
    return island('select', mountSelectControl, () => ({ ...plain(props), onChange }));
  },
});

export const ColorControl = defineComponent({
  name: 'DialKitColorControl',
  props: { label: { type: String, required: true }, value: { type: String, required: true }, allowGradient: { type: Boolean, default: true } },
  emits: ['change'],
  setup(props, { emit }) {
    const onChange = (value: string) => emit('change', value);
    return island('color', mountColorControl, () => ({ ...plain(props), onChange }));
  },
});

export const ImageControl = defineComponent({
  name: 'DialKitImageControl',
  props: { options: Array as PropType<ImageOption[]>, label: { type: String, required: true }, value: { type: String, required: true } },
  emits: ['change'],
  setup(props, { emit }) {
    const onChange = (value: string) => emit('change', value);
    return island('image', mountImageControl, () => ({ ...plain(props), onChange }));
  },
});

export const DialPad = defineComponent({
  name: 'DialPad',
  props: {
    label: { type: String, required: true },
    value: { type: Object as PropType<DialPadValue>, required: true },
    x: Array as unknown as PropType<DialPadAxis>,
    y: Array as unknown as PropType<DialPadAxis>,
    labels: Object as PropType<DialPadConfig['labels']>,
  },
  emits: ['change'],
  setup(props, { emit }) {
    const onChange = (value: DialPadValue) => emit('change', value);
    return island('pad', mountDialPad, () => ({ ...plain(props), onChange }));
  },
});

export const PathControl = defineComponent({
  name: 'DialKitPathControl',
  props: {
    label: { type: String, required: true },
    value: { type: String, required: true },
    spec: { type: Object as PropType<PathConfig>, required: true },
  },
  emits: ['change'],
  setup(props, { emit }) {
    const onChange = (value: string) => emit('change', value);
    return island('path', mountPathControl, () => ({ ...plain(props), onChange }));
  },
});

export const ButtonGroup = defineComponent({
  name: 'DialKitButtonGroup',
  props: {
    buttons: { type: Array as PropType<ButtonGroupProps['buttons']>, required: true },
  },
  setup(props) {
    return island('button-group', mountButtonGroup, () => plain(props));
  },
});

export const SpringControl = defineComponent({
  name: 'DialKitSpringControl',
  props: {
    panelId: { type: String, required: true },
    path: { type: String, required: true },
    label: { type: String, required: true },
    spring: { type: Object as PropType<SpringConfig>, required: true },
  },
  emits: ['change'],
  setup(props, { emit }) {
    const onChange = (value: SpringConfig) => emit('change', value);
    return island('spring', mountSpringControl, () => ({ ...plain(props), onChange }));
  },
});

export const SpringVisualization = defineComponent({
  name: 'DialKitSpringVisualization',
  props: {
    spring: { type: Object as PropType<SpringConfig>, required: true },
    isSimpleMode: { type: Boolean, required: true },
  },
  setup(props) {
    return island('spring-viz', mountSpringVisualization, () => plain(props));
  },
});

export const TransitionControl = defineComponent({
  name: 'DialKitTransitionControl',
  props: {
    panelId: { type: String, required: true },
    path: { type: String, required: true },
    label: { type: String, required: true },
    value: { type: Object as PropType<TransitionConfig>, required: true },
    hideDuration: { type: Boolean, default: false },
    durationControl: Object as PropType<TransitionControlProps['durationControl']>,
  },
  emits: ['change'],
  setup(props, { emit }) {
    const onChange = (value: TransitionConfig) => emit('change', value);
    return island('transition', mountTransitionControl, () => ({ ...plain(props), onChange }));
  },
});

export const EasingVisualization = defineComponent({
  name: 'DialKitEasingVisualization',
  props: {
    easing: { type: Object as PropType<EasingConfig>, required: true },
    onChange: Function as PropType<EasingVisualizationProps['onChange']>,
  },
  setup(props) {
    return island('easing', mountEasingVisualization, () => plain(props));
  },
});

export const PresetManager = defineComponent({
  name: 'DialKitPresetManager',
  props: {
    panelId: { type: String, required: true },
    presets: { type: Array as PropType<Preset[]>, required: true },
    activePresetId: { type: String as PropType<string | null>, required: false, default: null },
  },
  setup(props) {
    return island('presets', mountPresetManager, () => plain(props));
  },
});

/** The shared version gallery (see versions/gallery.ts). */
export const VersionGallery = defineComponent({
  name: 'DialKitVersionGallery',
  props: {
    panelId: { type: String, required: true },
    theme: String as PropType<'light' | 'dark' | 'system'>,
  },
  setup(props) {
    return island('versions', mountVersionGallery, () => plain(props));
  },
});

export const ControlRenderer = defineComponent({
  name: 'DialKitControlRenderer',
  props: {
    panelId: { type: String, required: true },
    controls: { type: Array as PropType<ControlMeta[]>, required: true },
    values: { type: Object as PropType<Record<string, DialValue>>, required: true },
    transitionDuration: Object as PropType<ControlRendererProps['transitionDuration']>,
  },
  setup(props) {
    return island('controls', mountControlRenderer, () => plain(props));
  },
});
