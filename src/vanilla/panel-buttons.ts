import { TimelineStore } from '../store/TimelineStore';
import { ICON_SPEED } from '../icons';
import { element, icon } from './dom';
import { prefersReducedMotion as reduced } from './animation';

export const dice = [
  'M6.125 2.125h3.75c3.25 0 4 .75 4 4v3.75c0 3.25-.75 4-4 4h-3.75c-3.25 0-4-.75-4-4v-3.75c0-3.25.75-4 4-4Z',
  'M5.25 5.25h.01M10.75 5.25h.01M8 8h.01M5.25 10.75h.01M10.75 10.75h.01',
];
const faces = ['', '4', '08', '048', '0268', '02468', '023568'];
export function tool(label: string, paths: string | readonly string[], run: () => void) {
  const button = element('button', 'dialkit-tool');
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(icon(paths));
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    run();
  });
  return button;
}
export function showDie(glyph: SVGElement, n: number) {
  const point = (i: number) => [5.25, 8, 10.75][i];
  glyph.lastElementChild!.setAttribute(
    'd',
    [...faces[n]].map((i) => 'M' + point(+i % 3) + ' ' + point(Math.floor(+i / 3)) + 'h.01').join(''),
  );
}

export function rollDie(glyph: SVGElement) {
  return glyph.animate(
    [
      { transform: 'rotate(0)' },
      { transform: 'translateY(-2px) rotate(72deg) scale(.83)', offset: 0.27 },
      { transform: 'translateY(.5px) rotate(188deg) scale(1.04)', offset: 0.73 },
      { transform: 'rotate(180deg)' },
    ],
    { duration: 320, easing: 'cubic-bezier(.27,.6,.35,1)' },
  );
}
export function die(button: HTMLElement) {
  let last = 5,
    timer = 0;
  const glyph = icon(dice, 'dialkit-die');
  glyph.lastElementChild!.setAttribute('stroke-width', '1.95');
  button.replaceChildren(glyph);
  const show = (n: number) => showDie(glyph, n);
  const roll = () => {
    clearTimeout(timer);
    last = 1 + ((last + Math.floor(Math.random() * 5)) % 6);
    button.setAttribute('aria-description', 'Rolled ' + last);
    if (reduced()) {
      show(last);
      return;
    }
    glyph.getAnimations().forEach((a) => a.cancel());
    rollDie(glyph);
    show(1 + ((last + 1) % 6));
    timer = window.setTimeout(() => {
      show(1 + ((last + 3) % 6));
      timer = window.setTimeout(() => show(last), 75);
    }, 75);
  };
  button.addEventListener('click', roll);
  return () => {
    clearTimeout(timer);
    button.removeEventListener('click', roll);
  };
}

// A single button follows the toolbar when the panel changes between layouts.
export function mountSpeedButton() {
  const rates = [1, 0.25, 0.05];
  const speed = element('button', 'dialkit-speed');
  const readout = element('span', 'dialkit-speed-readout');
  readout.setAttribute('aria-hidden', 'true');
  speed.append(icon(ICON_SPEED), readout);
  let shown = NaN;
  function showSpeed() {
    const rate = TimelineStore.getPlaybackRate();
    if (rate === shown) return;
    shown = rate;
    const percent = Math.round(rate * 100) + '%';
    speed.style.setProperty('--speed-angle', (rate >= 1 ? 81 : rate <= 0.05 ? -81 : 0) + 'deg');
    speed.title = 'Playback speed ' + percent + ' · Cycle 100%, 25%, 5%';
    speed.setAttribute('aria-label', 'Playback speed ' + rate + '×');
    readout.textContent = percent;
  }
  speed.onclick = (event) => {
    event.stopPropagation();
    const index = rates.indexOf(TimelineStore.getPlaybackRate());
    TimelineStore.setPlaybackRate(rates[(index + 1) % rates.length]);
    readout.getAnimations().forEach((animation) => animation.cancel());
    readout.animate(
      [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }],
      900,
    );
    if (!reduced()) {
      readout.animate(
        { transform: ['translateY(4px)', 'translateY(-4px)'] },
        {
          duration: 900,
          easing: 'cubic-bezier(.2,0,0,1)',
        },
      );
    }
  };
  showSpeed();
  const stopSpeed = TimelineStore.subscribeGlobal(showSpeed);

  return {
    element: speed,
    destroy() {
      stopSpeed();
      speed.remove();
    },
  };
}
