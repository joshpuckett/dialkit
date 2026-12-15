// The strip stays keyboard navigable even as a drag reveals more versions.
export function bindStrip(strip: HTMLElement, rename: (target: Element) => void) {
  let drag: { id: number; start: number; left: number } | null = null;
  let moved = false;
  const events = new AbortController();
  const opts = { signal: events.signal };
  strip.addEventListener(
    'dblclick',
    (e) => {
      const frame = (e.target as Element).closest('[role=option]');
      if (frame) rename(frame);
    },
    opts,
  );
  strip.addEventListener(
    'pointerdown',
    (e) => {
      if ((e.target as HTMLElement).closest('input, .dialkit-version-thumb-delete')) return;
      moved = false;
      if (e.pointerType === 'mouse' && e.button === 0 && strip.scrollWidth > strip.clientWidth)
        drag = { id: e.pointerId, start: e.clientX, left: strip.scrollLeft };
    },
    opts,
  );
  strip.addEventListener(
    'pointermove',
    (e) => {
      if (!drag || e.pointerId !== drag.id || !(e.buttons & 1)) return;
      const d = e.clientX - drag.start;
      if (Math.abs(d) < 4 && !moved) return;
      moved = true;
      strip.setPointerCapture(drag.id);
      strip.classList.add('dragging');
      strip.scrollLeft = drag.left - d;
    },
    opts,
  );
  const end = () => {
    drag = null;
    strip.classList.remove('dragging');
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    strip.addEventListener(type, end, opts);
  strip.addEventListener(
    'click',
    (e) => {
      if (moved && e.detail) {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
      moved = false;
    },
    { ...opts, capture: true },
  );
  strip.addEventListener(
    'keydown',
    (e) => {
      if (!(e.target as HTMLElement).matches('[role=option]')) return;
      if (e.key === 'F2') {
        e.preventDefault();
        rename(e.target as Element);
        return;
      }
      const nodes = Array.from(strip.querySelectorAll<HTMLElement>('[role=option]'));
      const i = nodes.indexOf(e.target as HTMLElement);
      const dest = (
        { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: nodes.length - 1 } as Record<string, number>
      )[e.key];
      if (dest === undefined) return;
      e.preventDefault();
      nodes[dest]?.focus();
    },
    opts,
  );

  return () => events.abort();
}
