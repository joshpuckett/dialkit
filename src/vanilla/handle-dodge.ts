import { observeSize } from './dom';
import type { HandlePlace } from './handle-geometry';

export interface HandleDodge {
  /** Whether a handle at `place` sits under the text or the shown lock icon, and so should fade. */
  covers(place: HandlePlace): boolean;
  /** Whether `place` comes within `clearance` px of the text (not the lock icon). */
  nearText(place: HandlePlace, clearance: number): boolean;
  stop(): void;
}

type Zone = readonly [number, number];

/**
 * Keeps track of where a track's text (`texts`: its label, its value) and its row's lock
 * icon sit along `host`. They are measured once after something moves them (a resize, a
 * change in a text's length, the pointer entering or leaving the row, where the lock icon
 * shows on hover), never on every frame of a drag. `onMove` runs after such a change, so the
 * caller can check its handles again.
 */
export function createHandleDodge(host: HTMLElement, texts: readonly (Text | Element)[], clearance: number, onMove: () => void): HandleDodge {
  let width = 0;
  // The text's zones, then the lock icon's (null when it has no size, e.g. while hidden).
  let zones: { text: Zone[]; pin: Zone | null } | null = null;
  const lengths = texts.map(node => node.textContent?.length ?? 0);
  // Measures the text itself, not its box: a value's box is wider than its digits.
  const range = document.createRange();
  const rectOf = (node: Text | Element) => {
    if (node instanceof Element)
      return node.getBoundingClientRect();
    range.selectNodeContents(node);
    return range.getBoundingClientRect();
  };

  // The lock icon is a child of the row the track sits in (or of a subrow inside it).
  let pin: Element | null = null;
  // Where the hover listeners went: the pin's row may outlive the pin, which the lock
  // tools rebuild on a config update.
  let pinHost: Element | null = null;
  const findPin = () => {
    for (let el = host.parentElement; el; el = el.parentElement) {
      const found = el.querySelector(':scope > .dialkit-pin');
      if (found || el.matches('.dialkit-lock-row'))
        return found;
    }
    return null;
  };
  const moved = () => {
    zones = null;
    onMove();
  };
  // A text change found mid-paint (a drag, a spring) is measured after the next frame is
  // drawn, when layout is clean, not right after the caller's style writes; until then the
  // old zones stand.
  let frame = 0, timer: ReturnType<typeof setTimeout> | undefined;
  const cancelLater = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    frame = 0;
  };
  const movedLater = () => {
    if (frame)
      return;
    frame = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        frame = 0;
        if (host.isConnected)
          moved();
      });
    });
  };
  // The icon only counts while it shows: on hover or focus, or while locked.
  const pinShown = () => !!pin && !!pinHost && (pinHost.matches(':hover, :focus-within') || pin.getAttribute('aria-pressed') === 'true');
  const unwatchPin = () => {
    pinHost?.removeEventListener('pointerenter', moved);
    pinHost?.removeEventListener('pointerleave', moved);
    pin = pinHost = null;
  };
  const watchPin = () => {
    unwatchPin();
    pin = findPin();
    pinHost = pin?.parentElement ?? null;
    pinHost?.addEventListener('pointerenter', moved);
    pinHost?.addEventListener('pointerleave', moved);
  };
  // Zones measured for the current lock icon: a replaced one is found again and measured afresh.
  const currentZones = () => {
    if (pin && !pin.isConnected)
      zones = null;
    return zones ??= measure();
  };

  const measure = () => {
    // Searched again only on a re-measure, after a resize or text change: the icon may be
    // mounted after the track.
    if (!pin?.isConnected)
      watchPin();
    const origin = host.getBoundingClientRect().left;
    const zone = (rect: DOMRect | undefined): Zone | null => rect && rect.width > 0 ? [rect.left - origin, rect.right - origin] : null;
    return {
      text: texts.map(node => zone(rectOf(node))).filter(z => z !== null),
      pin: zone(pin?.getBoundingClientRect()),
    };
  };

  const stops = [
    observeSize(host, next => {
      width = next;
      moved();
    }),
    ...texts.map(node => {
      const box = node instanceof Element ? node : node.parentElement;
      return box ? observeSize(box, moved) : () => {};
    }),
  ];

  // The current zones, or null while the host has no size.
  const current = () => {
    if (!width || !host.isConnected)
      return null;
    // A different number of characters moves the text without resizing its box.
    texts.forEach((node, i) => {
      const length = node.textContent?.length ?? 0;
      if (length !== lengths[i]) {
        lengths[i] = length;
        movedLater();
      }
    });
    return zones ??= measure();
  };
  const near = (zone: Zone | null, x: number, pad: number) => !!zone && x > zone[0] - pad && x < zone[1] + pad;

  return {
    covers(place) {
      const now = current();
      if (!now)
        return false;
      const x = place.px(width);
      return now.text.some(zone => near(zone, x, clearance)) || (pinShown() && near(now.pin, x, clearance));
    },
    nearText(place, pad) {
      const now = current();
      if (!now)
        return false;
      const x = place.px(width);
      return now.text.some(zone => near(zone, x, pad));
    },
    stop() {
      cancelLater();
      stops.forEach(stop => stop());
      unwatchPin();
    },
  };
}
