import { createSpringValue, prefersReducedMotion } from './animation';

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// Animate the actual panel. Only its outer box changes size. The live controls
// stay at their expanded width behind the rounded edge, including mid-reversal.
export function createPanelMorph(
  panel: HTMLElement, folder: HTMLElement, badge: SVGElement,
  initialOpen: boolean, layout: (expanded: boolean) => void,
) {
  const wrapper = panel.parentElement!;
  let open = initialOpen;
  let pending = 0;
  let endpoints: { bubble: DOMRect; card: DOMRect; origin: DOMRect } | undefined;
  const progress = createSpringValue(open ? 1 : 0, paint, { visualDuration: .22, bounce: 0 }, .002);

  function paint(value: number) {
    if (!endpoints) return;
    if (!progress.isAnimating() && value === Number(open)) {
      finish();
      return;
    }
    const { bubble, card, origin } = endpoints;
    const t = clamp(value);
    // Round up into a compact square before the last few pixels become a circle.
    const y = t * t;
    const width = mix(bubble.width, card.width, t);
    const height = mix(bubble.height, card.height, y);
    const x = mix(bubble.left, card.left, t) - origin.left;
    const top = mix(bubble.top, card.top, y) - origin.top;
    const radius = mix(Math.min(width, height) / 2, 14, clamp(t * 2.5));
    const style = panel.style;
    style.setProperty('width', width + 'px', 'important');
    style.height = height + 'px';
    style.borderRadius = radius + 'px';
    style.transform = `translate3d(${x}px, ${top}px, 0)`;
    style.setProperty('--dial-morph-progress', String(t));
    // Keep the margins intact as the controls fade, never miniaturize the UI.
    folder.style.transform = `scale(${Math.max(.9, width / card.width)})`;
    folder.style.opacity = String(clamp((t - .48) / .52) ** 2);
    badge.style.opacity = String(clamp((.56 - t) / .4));
  }

  function finish() {
    pending++;
    progress.stop();
    if (endpoints) {
      endpoints = undefined;
      window.removeEventListener('resize', finish);
      delete panel.dataset.morphing;
      wrapper.style.width = wrapper.style.height = '';
      folder.style.width = folder.style.opacity = folder.style.transform = '';
      panel.style.removeProperty('--dial-morph-progress');
      badge.remove();
    }
    panel.style.transform = '';
    layout(open);
  }

  function change(next: boolean) {
    open = next;
    if (prefersReducedMotion() || !panel.isConnected || !wrapper.classList.contains('dialkit-panel-wrapper')) {
      finish();
      return;
    }
    const id = ++pending;
    const from = panel.getBoundingClientRect();
    const scroll = panel.scrollTop;
    if (!endpoints) {
      // Honor the pressed bubble as the start, never as the card's target.
      panel.style.transform = '';
      layout(open);
    }
    // DialRoot restores a dragged position or chooses a corner synchronously
    // after the folder changes. Measure that destination before the next paint.
    queueMicrotask(() => {
      if (pending !== id) return;
      if (!panel.isConnected || !from.width || !panel.offsetWidth) return finish();
      if (!endpoints) {
        const to = panel.getBoundingClientRect();
        const card = open ? to : from;
        const bubble = open ? from : to;
        if (card.width <= bubble.width) return finish();
        layout(true);
        const contentWidth = folder.getBoundingClientRect().width;
        wrapper.style.width = to.width + 'px';
        wrapper.style.height = to.height + 'px';
        folder.style.width = contentWidth + 'px';
        panel.dataset.morphing = '';
        badge.style.marginTop = scroll + 'px';
        panel.append(badge);
        endpoints = { bubble, card, origin: wrapper.getBoundingClientRect() };
        window.addEventListener('resize', finish);
        progress.jump(Number(!open));
        panel.scrollTop = scroll;
      } else {
        endpoints.origin = wrapper.getBoundingClientRect();
        paint(progress.get());
      }
      progress.set(Number(open));
    });
  }
  return { change, finish };
}
