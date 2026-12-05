import { LitElement, css, html } from 'lit';
import { DialKitController, DialTimelineController, type DialTheme } from 'dialkit/lit';

const params = new URLSearchParams(location.search);
const theme = (params.get('theme') ?? 'dark') as DialTheme;
const inline = params.has('inline');

class LitDemo extends LitElement {
  static styles = css`
    main { max-width: 720px; padding: 64px 40px 360px; }
    h1 { font-size: 36px; letter-spacing: -0.04em; font-weight: 500; margin: 8px 0; }
    p { color: #aaa; max-width: 480px; }
    .stage { height: 240px; display: grid; place-items: center; margin: 24px 0; background: #202020; border-radius: 20px; overflow: hidden; }
    .card { width: 140px; height: 140px; display: grid; place-items: center; color: #171717; font-weight: 600; }
    button { background: #333; color: #eee; border: 1px solid #444; padding: 8px 12px; border-radius: 8px; cursor: pointer; }
    aside { width: 300px; margin-top: 24px; }
  `;

  // Controllers register while this element is connected and re-render it on every change.
  dial = new DialKitController(this, 'Card', {
    radius: [24, 0, 64, 1],
    scale: [1, 0.5, 1.5, 0.01],
    visible: true,
    title: { type: 'text', default: 'Hello, Lit.' },
    accent: { type: 'color', default: '#a78bfa' },
    choice: { type: 'select', options: ['center', 'left', 'right'] },
    position: { type: 'pad', x: [0, -1, 1, 0.01], y: [0, -1, 1, 0.01] },
    spring: { type: 'spring', visualDuration: 0.3, bounce: 0.2 },
  }, { id: 'lit-card', shortcuts: { radius: { key: 'r' } } });

  timeline = new DialTimelineController(this, 'Card movement', {
    duration: 4,
    card: {
      move: { at: 0.5, duration: 2, from: { x: -80 }, to: { x: 80 } },
      pulse: { at: 0, from: { opacity: 0.4 }, steps: [{ duration: 1, to: { opacity: 1 } }, { duration: 1, to: { opacity: 0.4 } }] },
    },
  }, { autoplay: false });

  render() {
    const p = this.dial.values;
    const t = this.timeline.values;
    const transform = `translate(${t.card.move.current.x + p.position.x * 40}px, ${-p.position.y * 40}px) scale(${p.scale})`;
    return html`
      <main>
        <h1>A few dials. One controller.</h1>
        <p>Read straight from <code>this.dial.values</code> in render(). Hold R and scroll to change the radius; scrub the timeline to move the card.</p>
        <div class="stage">
          <div class="card" style="border-radius:${p.radius}px;background:${p.accent};transform:${transform};visibility:${p.visible ? 'visible' : 'hidden'};opacity:${t.card.pulse.current.opacity};text-align:${p.choice}">${p.title}</div>
        </div>
        <button @click=${() => this.dial.resetValues()}>Reset values</button>
        <button @click=${() => this.timeline.replay()}>Replay</button>
        ${inline
          ? html`<aside><dialkit-root mode="inline" theme=${theme}></dialkit-root></aside>`
          : html`<dialkit-root theme=${theme}></dialkit-root>`}
        <dialkit-timeline theme=${theme}></dialkit-timeline>
      </main>
    `;
  }
}
customElements.define('lit-demo', LitDemo);
