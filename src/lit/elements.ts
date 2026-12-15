import { ReactiveElement } from 'lit';
import { createDialRoot, type DialMode, type DialPosition, type DialTheme } from '../vanilla/DialRoot';
import { createDialTimelineRoot, type DialTimelineHandle } from '../vanilla/DialTimeline';
import type { DialVersions } from '../versions/gallery';
import { isDevDefault } from '../env';
import { DEFAULT_THEME } from '../theme';
import { ensureDocumentStyles, ensureShadowStyles } from './styles';

export type { DialMode, DialPosition, DialTheme, DialVersions };
export type DialKitOpenChangeEvent = CustomEvent<{ open: boolean }>;
export type DialKitVisibilityChangeEvent = CustomEvent<{ visible: boolean }>;

/** Presence means true, except the literal `"false"`, so `default-open="false"` reads naturally in HTML. */
export const booleanAttribute = {
  fromAttribute: (value: string | null) => value !== null && value !== 'false',
  toAttribute: (value: boolean) => (value ? '' : null),
};

/** Like `booleanAttribute`, but an absent attribute leaves the property unset. */
const optionalBooleanAttribute = {
  fromAttribute: (value: string | null) => (value === null ? undefined : value !== 'false'),
  toAttribute: (value: boolean | undefined) => (value ? '' : null),
};

// Composed, so a listener outside the host component's shadow root hears it.
const emit = <T>(target: EventTarget, type: string, detail: T) =>
  target.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));

/**
 * `<dialkit-root>`: the parameter panel. Popover mode mounts under `document.body` like every
 * other adapter; inline mode fills this element, even inside a shadow root. Fires `dialkit-open-change`.
 */
export class DialRoot extends ReactiveElement {
  static properties = {
    position: { type: String },
    mode: { type: String },
    theme: { type: String },
    versions: { type: String },
    defaultOpen: { attribute: 'default-open', converter: booleanAttribute },
    productionEnabled: { attribute: 'production-enabled', converter: booleanAttribute },
  };
  declare position: DialPosition;
  declare mode: DialMode;
  declare theme: DialTheme;
  /** @deprecated Ignored: panels always show the version gallery. */
  declare versions: DialVersions | undefined;
  declare defaultOpen: boolean;
  declare productionEnabled: boolean;
  private root?: ReturnType<typeof createDialRoot>;
  private readonly onOpenChange = (open: boolean) => emit(this, 'dialkit-open-change', { open });

  constructor() {
    super();
    this.position = 'top-right';
    this.mode = 'popover';
    this.theme = DEFAULT_THEME;
    this.versions = undefined;
    this.defaultOpen = true;
    this.productionEnabled = isDevDefault;
  }

  /** Light DOM: a slot-less shadow root would hide the inline panel. */
  protected createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    // Re-insertion schedules no update, so mount here; the first mount happens in updated().
    if (this.hasUpdated) this.sync();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.root?.destroy();
    this.root = undefined;
  }

  /** Every property applies in place, so the panel keeps its open state and dragged position. */
  protected updated() {
    this.sync();
  }

  private sync() {
    if (!this.isConnected) return;
    const inline = this.mode === 'inline';
    // Unknown elements default to display: inline.
    this.style.display = inline ? 'block' : 'contents';
    if (this.productionEnabled) {
      ensureDocumentStyles();
      const tree = this.getRootNode();
      if (inline && tree instanceof ShadowRoot) ensureShadowStyles(tree);
    }
    else if (!this.root)
      return;
    const options = {
      position: this.position,
      mode: this.mode,
      theme: this.theme,
      versions: this.versions,
      defaultOpen: this.defaultOpen,
      productionEnabled: this.productionEnabled,
      target: inline ? this : undefined,
      onOpenChange: this.onOpenChange,
    };
    if (this.root) this.root.update(options);
    else this.root = createDialRoot(options);
  }
}

/**
 * `<dialkit-timeline>`: the timeline dock, mounted under `document.body`. Fires `dialkit-visibility-change`.
 * Leave `visible` unset for uncontrolled visibility, or bind it to control the dock from the host.
 */
export class DialTimeline extends ReactiveElement {
  static properties = {
    theme: { type: String },
    visible: { converter: optionalBooleanAttribute },
    defaultVisible: { attribute: 'default-visible', converter: booleanAttribute },
    defaultOpen: { attribute: 'default-open', converter: booleanAttribute },
    productionEnabled: { attribute: 'production-enabled', converter: booleanAttribute },
  };
  declare theme: DialTheme;
  declare visible: boolean | undefined;
  declare defaultVisible: boolean;
  declare defaultOpen: boolean;
  declare productionEnabled: boolean;
  private dock?: DialTimelineHandle;
  private readonly onVisibilityChange = (visible: boolean) => emit(this, 'dialkit-visibility-change', { visible });

  constructor() {
    super();
    this.theme = DEFAULT_THEME;
    this.visible = undefined;
    this.defaultVisible = true;
    this.defaultOpen = true;
    this.productionEnabled = isDevDefault;
  }

  protected createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    if (this.hasUpdated) this.sync();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.dock?.destroy();
    this.dock = undefined;
  }

  protected updated() {
    this.sync();
  }

  setVisible(visible: boolean) {
    this.dock?.setVisible(visible);
  }

  private sync() {
    if (!this.isConnected) return;
    this.style.display = 'contents';
    if (this.productionEnabled) ensureDocumentStyles();
    else if (!this.dock) return;
    const options = {
      theme: this.theme,
      visible: this.visible,
      defaultVisible: this.defaultVisible,
      defaultOpen: this.defaultOpen,
      productionEnabled: this.productionEnabled,
      onVisibilityChange: this.onVisibilityChange,
    };
    if (this.dock) this.dock.update(options);
    else this.dock = createDialTimelineRoot(options);
  }
}

/** Registers both elements. Importing `dialkit/lit` already does this; call it for a custom registry. */
export function defineDialKitElements(registry: CustomElementRegistry | undefined = globalThis.customElements) {
  if (!registry) return;
  for (const [tag, element] of [['dialkit-root', DialRoot], ['dialkit-timeline', DialTimeline]] as const) {
    const existing = registry.get(tag);
    if (!existing) registry.define(tag, element);
    else if (existing !== element && isDevDefault)
      console.warn(`DialKit: <${tag}> is already defined by another copy of dialkit. Import dialkit/lit from one package instance only.`);
  }
}
defineDialKitElements();

declare global {
  interface HTMLElementTagNameMap {
    'dialkit-root': DialRoot;
    'dialkit-timeline': DialTimeline;
  }
  interface HTMLElementEventMap {
    'dialkit-open-change': DialKitOpenChangeEvent;
    'dialkit-visibility-change': DialKitVisibilityChangeEvent;
  }
}
