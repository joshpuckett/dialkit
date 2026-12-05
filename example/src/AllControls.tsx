import { StrictMode, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { DialRoot, DialTimeline, useDialKitController, useDialTimeline } from 'dialkit';
import type { TimelineConfig } from 'dialkit';
import 'dialkit/styles.css';
import './all-controls.css';

/* ─────────────────────────────────────────────────────────
 * EVERY CONTROL, ONE PAGE
 *
 * One panel with at least one of each control type, and one
 * timeline with each kind of clip. Everything on the page
 * reads from them, so a control that stops working shows.
 *
 * Panel     slider (ranged, inferred, stepped) · toggle · text
 *           color · select · image · XY pad · spring · easing
 *           actions (two, stacked) · folder · nested folder
 *           shortcuts: R + scroll (radius), V (visible)
 *
 * Timeline  card.enter   spring clip (from → to)
 *           card.settle  bare window (progress only)
 *           path         sequence of three steps
 *           bob          per-property tracks, looping
 *
 * Add ?selftest to the address to have the page drive its own
 * controls and list what passed (see all-controls-selftest.ts).
 * ───────────────────────────────────────────────────────── */

const PHOTOS = [
  { value: '/photos/one.avif', label: 'Photo 01' },
  { value: '/photos/two.avif', label: 'Photo 02' },
  { value: '/photos/three.avif', label: 'Photo 03' },
];

const timelineConfig = {
  duration: 4,
  card: {
    enter: {
      at: 0.2,
      duration: 0.7,
      from: { y: 40, opacity: 0, scale: 0.92 },
      to: { y: 0, opacity: 1, scale: 1 },
      transition: { type: 'spring', bounce: 0.3 },
    },
    settle: { at: 1, duration: 0.8 },
  },
  path: {
    at: 1.2,
    from: { x: -60, y: 0 },
    transition: { type: 'easing', duration: 0.6, ease: [0.65, 0, 0.35, 1] },
    steps: [
      { duration: 0.6, to: { x: 0, y: 24 } },
      { duration: 0.6, to: { x: 60, y: 0 } },
      { duration: 0.6, to: { x: -60 } },
    ],
  },
  bob: {
    at: 0,
    loop: true,
    props: {
      y: { from: -6, steps: [{ duration: 0.6, to: 6 }, { duration: 0.6, to: -6 }] },
      scale: { from: 0.9, delay: 0.12, steps: [{ duration: 0.8, to: 1.1 }, { duration: 0.8, to: 0.9 }] },
    },
  },
} satisfies TimelineConfig;

function AllControls() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [actions, setActions] = useState<string[]>([]);
  const timelineRef = useRef<{ replay(): void } | null>(null);
  const dialRef = useRef<{ resetValues(): void } | null>(null);

  const dial = useDialKitController('Every control', {
    radius: [24, 0, 64],
    scale: 1,
    columns: [2, 1, 4, 1],
    visible: true,
    title: 'Made of light.',
    notes: { type: 'text', default: '', placeholder: 'Add some notes…' },
    accent: '#a78bfa',
    layout: { type: 'select', options: ['stack', 'row', 'grid'] },
    cover: { type: 'image', options: PHOTOS },
    position: { type: 'pad' },
    spring: { type: 'spring', visualDuration: 0.3, bounce: 0.2 },
    easing: { type: 'easing', duration: 0.3, ease: [0.25, 0.1, 0.25, 1] },
    replay: { type: 'action' },
    reset: { type: 'action' },
    shadow: {
      blur: [24, 0, 60],
      opacity: [0.25, 0, 1],
      offset: { _collapsed: true, x: [0, -40, 40], y: [12, -40, 40] },
    },
  }, {
    id: 'all-controls',
    shortcuts: { radius: { key: 'r' }, visible: { key: 'v' } },
    onAction: (path) => {
      setActions((list) => [...list, path]);
      if (path === 'replay') timelineRef.current?.replay();
      if (path === 'reset') dialRef.current?.resetValues();
    },
  });
  const timeline = useDialTimeline('Every clip', timelineConfig, { id: 'all-clips', loop: true });
  timelineRef.current = timeline;
  dialRef.current = dial;

  // The page's own hands on the panel and timeline, for the self-test and the console.
  useEffect(() => {
    Object.assign(window, { allControls: { dial, timeline } });
  });
  useEffect(() => {
    if (new URLSearchParams(location.search).has('selftest')) void import('./all-controls-selftest').then((test) => test.run());
  }, []);

  const v = dial.values;
  const enter = timeline.card.enter.current;
  const card: CSSProperties = {
    borderRadius: v.radius,
    borderColor: v.accent,
    boxShadow: `${v.shadow.offset.x}px ${v.shadow.offset.y}px ${v.shadow.blur}px rgba(0, 0, 0, ${v.shadow.opacity})`,
    opacity: v.visible ? enter.opacity : 0.15,
    transform: `translate(${v.position.x * 40}px, ${v.position.y * 40 + enter.y}px) scale(${v.scale * enter.scale})`,
  };
  const body: CSSProperties = v.layout === 'row'
    ? { display: 'flex', gap: 12, alignItems: 'center' }
    : v.layout === 'grid'
      ? { display: 'grid', gridTemplateColumns: `repeat(${v.columns}, 1fr)`, gap: 12 }
      : { display: 'flex', flexDirection: 'column', gap: 12 };

  return (
    <main className="all" data-theme={theme}>
      <header>
        <h1>Every control</h1>
        <button onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>Switch theme</button>
      </header>

      <section className="all-stage">
        <div className="all-card" style={card}>
          <div style={body}>
            {v.cover && <img className="all-cover" src={v.cover} alt="" style={{ borderRadius: v.radius / 2 }} />}
            <div>
              <strong style={{ color: v.accent }}>{v.title}</strong>
              {v.notes && <p>{v.notes}</p>}
            </div>
          </div>
          <div className="all-settle"><span style={{ width: `${timeline.card.settle.progress * 100}%`, background: v.accent }} /></div>
        </div>

        <div className="all-dots">
          <span className="all-dot" style={{ background: v.accent, transform: `translate(${timeline.path.current.x}px, ${timeline.path.current.y}px)` }} />
          <span className="all-dot all-dot-ring" style={{ borderColor: v.accent, transform: `translateY(${timeline.bob.current.y}px) scale(${timeline.bob.current.scale})` }} />
        </div>
      </section>

      <pre className="all-values" id="all-values">{JSON.stringify({ ...v, actions, time: Number(timeline.time.toFixed(2)), playing: timeline.playing }, null, 1)}</pre>

      <DialRoot position="top-right" theme={theme} />
      <DialTimeline theme={theme} />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><AllControls /></StrictMode>);
