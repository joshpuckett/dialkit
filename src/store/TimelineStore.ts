import { callListeners, pageSingleton } from './shared';

// Playback transport + registry for DialKit timelines.
// Clip values (at/duration/from/to) live in DialStore under the timeline's
// panel id — this store only owns time: the clock, play state, and the
// track/clip structure the dock UI renders.

export type TimelineClipTrackMeta = {
  prop: string;
  /** Step folder keys when the track is a sequence. */
  stepKeys?: string[];
};

export type TimelineClipMeta = {
  key: string; // config path; also the DialStore path prefix, e.g. "cardEnter" or "circle.path"
  label: string;
  color: string;
  /** Code-defined playback behavior; intentionally not exposed as a dial. */
  loop: 'off' | 'repeat';
  /** Group key when the clip lives inside a nested layer, e.g. "circle". */
  group?: string;
  /** Step folder keys for sequence clips, e.g. ["step1", "step2"]. */
  stepKeys?: string[];
  /** Independent property tracks of a props clip — full rows when expanded. */
  tracks?: TimelineClipTrackMeta[];
};

export type TimelineMeta = {
  id: string; // same id as the DialStore panel
  name: string;
  duration: number; // seconds
  loop: boolean;
  /** Loop wraps back to this time, not 0 — clips before it play once
   * (intro-then-idle). 0 loops the whole timeline. */
  loopStart: number;
  clips: TimelineClipMeta[]; // one row each
};

export type TimelineTransport = {
  time: number;
  playing: boolean;
  duration: number;
  /** Loop passes in units of the current span — keeps looping clips
   * phase-continuous across timeline wraps, so it turns fractional when an edit
   * changes the span. Reset by seek/replay so scrubbing stays deterministic. */
  wraps: number;
};

type Listener = () => void;

type Scrub = {
  /** The timeline being scrubbed: it can move to a new id with its transport (see `release`). */
  id: string;
  /** Gestures currently holding the transport. */
  holds: number;
  /** Play again when the last hold ends. */
  resume: boolean;
};

/** An unregistered timeline's playback, kept for the rest of the task in case it comes straight back. */
type ReleasedTimeline = {
  /** The meta the passes in `transport.wraps` were counted against. */
  meta: TimelineMeta;
  transport: TimelineTransport;
  scrub: Scrub | undefined;
};

/** Length of the repeating span — the whole timeline unless a loop region
 * narrows it. Degenerate regions (start ≥ duration) fall back to the whole
 * timeline so a bad `from` never stalls the clock. */
export function loopSpan(duration: number, loopStart: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  if (!Number.isFinite(loopStart)) loopStart = 0;
  const start = Math.min(Math.max(0, loopStart), duration);
  return duration - start > 0 ? duration - start : duration;
}

/** Folds an over-run playhead back into the loop region, reporting how many
 * spans were crossed so continuous time (wraps × span + time) never jumps. */
export function foldLoopTime(
  time: number,
  duration: number,
  loopStart = 0
): { time: number; wraps: number } {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) {
    return { time: 0, wraps: 0 };
  }
  if (time < duration) return { time, wraps: 0 };
  const span = loopSpan(duration, loopStart);
  const base = duration - span;
  const over = time - base;
  return { time: base + (over % span), wraps: Math.floor(over / span) };
}

export const TIMELINE_CLIP_COLORS = [
  '#E8E8E8', // neutral white — slightly off-white so the pure-white selection ring still reads
];

const EMPTY_TRANSPORT: TimelineTransport = Object.freeze({ time: 0, playing: false, duration: 0, wraps: 0 });

class TimelineStoreClass {
  private timelines: Map<string, TimelineMeta> = new Map();
  private transports: Map<string, TimelineTransport> = new Map();
  private scrubs: Map<string, Scrub> = new Map();
  /** Playback of timelines unregistered in the current task, held out of sight
   * until a registration takes it back or the microtask drops it. */
  private released: Map<string, ReleasedTimeline> = new Map();
  private listeners: Map<string, Set<Listener>> = new Map();
  private globalListeners: Set<Listener> = new Set();
  private registrationCounts: Map<string, number> = new Map();
  private listCache: TimelineMeta[] | null = null;
  private rafId: number | null = null;
  private lastTick = 0;

  /**
   * `adoptFrom` names the id this timeline's panel state was adopted from, when a
   * hot update remounted it under a new generated id (see `subscribePanelMoves`
   * in the panel store): playback released under that id continues under this one.
   */
  register(meta: TimelineMeta, options: { autoplay: boolean; adoptFrom?: string }): void {
    const existing = this.timelines.get(meta.id);
    if (existing && existing.name !== meta.name) {
      console.warn(
        `[dialkit] Timeline id "${meta.id}" is already registered by "${existing.name}"; ` +
        `"${meta.name}" will share and overwrite that transport.`
      );
    }
    this.registrationCounts.set(meta.id, (this.registrationCounts.get(meta.id) ?? 0) + 1);
    const returning = !existing && this.restoreReleased(meta.id, options.adoptFrom);
    this.applyMeta(meta, options.autoplay, returning);
  }

  update(meta: TimelineMeta): void {
    if (!this.timelines.has(meta.id)) return;
    this.applyMeta(meta, false);
  }

  unregister(id: string): void {
    const nextCount = (this.registrationCounts.get(id) ?? 1) - 1;
    if (nextCount > 0) {
      this.registrationCounts.set(id, nextCount);
      return;
    }

    this.registrationCounts.delete(id);
    this.release(id);
    this.timelines.delete(id);
    this.transports.delete(id);
    this.scrubs.delete(id);
    // Keep listener sets: subscribers (e.g. a mounted dock) may outlive the
    // registration — HMR tears down and re-registers the same id, and their
    // subscriptions must survive it. Cleanup happens via unsubscribe closures.
    if (this.listeners.get(id)?.size === 0) this.listeners.delete(id);
    this.listCache = null;
    this.notifyGlobal();
  }

  /**
   * Keeps an unregistering timeline's playhead, play state, loop passes and any
   * scrub in progress until the current task's synchronous work is done. A hot
   * update unregisters a timeline and registers it again in one run (React with
   * the same id; Solid, Svelte and Vue under a new one, which the panel store
   * reports as a move), and it must not send the playhead back to the start or
   * start a paused timeline playing. This is the window the panel store keeps
   * values for, and for the same reason: a microtask is the shortest that spans
   * the run. A timeline that registers in a later task starts fresh.
   */
  private release(id: string): void {
    const meta = this.timelines.get(id);
    const transport = this.transports.get(id);
    if (!meta || !transport) return;
    const held: ReleasedTimeline = { meta, transport, scrub: this.scrubs.get(id) };
    this.released.set(id, held);
    queueMicrotask(() => {
      if (this.released.get(id) === held) this.released.delete(id);
    });
  }

  /** Puts back what `release` kept for `id`, or for the id its state was adopted from. */
  private restoreReleased(id: string, adoptFrom: string | undefined): boolean {
    const from = this.released.has(id) ? id : adoptFrom;
    const held = from === undefined ? undefined : this.released.get(from);
    if (from === undefined || !held) return false;
    this.released.delete(from);
    this.timelines.set(id, { ...held.meta, id });
    this.transports.set(id, held.transport);
    if (held.scrub) {
      held.scrub.id = id;
      this.scrubs.set(id, held.scrub);
    }
    return true;
  }

  play(id: string): void {
    const transport = this.transports.get(id);
    if (!transport || transport.duration <= 0 || transport.playing) return;
    const scrub = this.scrubs.get(id);
    if (scrub) {
      scrub.resume = true;
      return;
    }
    // Play from the top when the playhead is parked at the end
    const restart = transport.time >= transport.duration;
    this.transports.set(id, {
      ...transport,
      time: restart ? 0 : transport.time,
      wraps: restart ? 0 : transport.wraps,
      playing: true,
    });
    this.notify(id);
    this.ensureLoop();
  }

  pause(id: string): void {
    const scrub = this.scrubs.get(id);
    if (scrub) scrub.resume = false;
    const transport = this.transports.get(id);
    if (!transport || !transport.playing) return;
    this.transports.set(id, { ...transport, playing: false });
    this.notify(id);
  }

  replay(id: string): void {
    const transport = this.transports.get(id);
    if (!transport || transport.duration <= 0) return;
    const scrub = this.scrubs.get(id);
    if (scrub) scrub.resume = true;
    this.transports.set(id, { ...transport, time: 0, wraps: 0, playing: !scrub });
    this.notify(id);
    if (!scrub) this.ensureLoop();
  }

  /**
   * A scrub owns the playhead until the returned function runs: playback stops,
   * and a host's play/pause/replay during it decide what happens afterwards
   * instead of fighting the gesture. Safe to call the returned function twice.
   */
  beginScrub(id: string): () => void {
    let scrub = this.scrubs.get(id);
    if (!scrub) {
      const transport = this.transports.get(id);
      scrub = { id, holds: 0, resume: Boolean(transport?.playing) };
      if (transport?.playing) {
        this.transports.set(id, { ...transport, playing: false });
        this.notify(id);
      }
      this.scrubs.set(id, scrub);
    }
    const held = scrub;
    held.holds++;
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      if (--held.holds > 0 || this.scrubs.get(held.id) !== held) return;
      this.scrubs.delete(held.id);
      if (held.resume) this.play(held.id);
    };
  }

  seek(id: string, time: number): void {
    const transport = this.transports.get(id);
    if (!transport || !Number.isFinite(time)) return;
    const clamped = Math.min(transport.duration, Math.max(0, time));
    // Scrubbing pins the deterministic first-pass state
    this.transports.set(id, { ...transport, time: clamped, wraps: 0 });
    this.notify(id);
  }

  getTransport(id: string): TimelineTransport {
    return this.transports.get(id) ?? EMPTY_TRANSPORT;
  }

  getTimeline(id: string): TimelineMeta | undefined {
    return this.timelines.get(id);
  }

  getTimelines(): TimelineMeta[] {
    if (!this.listCache) {
      this.listCache = Array.from(this.timelines.values());
    }
    return this.listCache;
  }

  subscribe(id: string, listener: Listener): () => void {
    if (!this.listeners.has(id)) {
      this.listeners.set(id, new Set());
    }
    this.listeners.get(id)!.add(listener);
    return () => {
      const listeners = this.listeners.get(id);
      listeners?.delete(listener);
      if (listeners?.size === 0 && !this.timelines.has(id)) {
        this.listeners.delete(id);
      }
    };
  }

  subscribeGlobal(listener: Listener): () => void {
    this.globalListeners.add(listener);
    return () => {
      this.globalListeners.delete(listener);
    };
  }

  /** `returning` is a timeline taking back the playback `release` kept: its subscribers hear of it whatever the meta. */
  private applyMeta(meta: TimelineMeta, autoplay: boolean, returning = false): void {
    const duration = Number.isFinite(meta.duration) ? Math.max(0, meta.duration) : 0;
    const loopStart = Number.isFinite(meta.loopStart)
      ? Math.min(duration, Math.max(0, meta.loopStart))
      : 0;
    const safeMeta = { ...meta, duration, loopStart };
    const previous = this.timelines.get(meta.id);
    const existing = this.transports.get(meta.id);
    if (
      !returning &&
      previous && existing &&
      previous.name === meta.name &&
      previous.duration === duration &&
      previous.loop === meta.loop &&
      previous.loopStart === loopStart &&
      previous.clips === meta.clips
    ) {
      return;
    }
    this.timelines.set(meta.id, safeMeta);

    if (existing) {
      // Structure changed or remounted — keep the playhead, clamp to the new length.
      // Passes are measured in spans, so a new span rescales them: looping clips
      // read wraps × span + time, and that must not jump because a bar was edited.
      const previousSpan = previous ? loopSpan(previous.duration, previous.loopStart) : 0;
      const span = loopSpan(duration, loopStart);
      const playing = duration > 0 && existing.playing;
      this.transports.set(meta.id, {
        time: Math.min(existing.time, duration),
        playing,
        duration,
        wraps: span > 0 && previousSpan > 0 ? (existing.wraps * previousSpan) / span : existing.wraps,
      });
      if (returning && playing) this.ensureLoop();
    } else {
      const playing = duration > 0 && autoplay;
      this.transports.set(meta.id, { time: 0, playing, duration, wraps: 0 });
      if (playing) this.ensureLoop();
    }

    this.listCache = null;
    this.notify(meta.id);
    this.notifyGlobal();
  }

  private ensureLoop(): void {
    if (this.rafId !== null || typeof window === 'undefined') return;
    this.lastTick = performance.now();
    this.rafId = window.requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    // This frame is spent, so a listener that starts playback below can
    // schedule the next one.
    this.rafId = null;
    // Advance by wall time. A backgrounded tab lands at the state it would
    // have reached, rather than silently slowing the animation on return.
    const dt = Math.max(0, (now - this.lastTick) / 1000);
    this.lastTick = now;

    for (const [id, transport] of this.transports) {
      if (!transport.playing) continue;

      const meta = this.timelines.get(id);
      const duration = meta?.duration ?? transport.duration;
      if (!Number.isFinite(duration) || duration <= 0) {
        this.transports.set(id, { time: 0, playing: false, duration: 0, wraps: 0 });
        this.notify(id);
        continue;
      }
      let time = transport.time + dt;
      let playing = true;
      let wraps = transport.wraps;

      if (time >= duration) {
        if (meta?.loop) {
          const folded = foldLoopTime(time, duration, meta.loopStart);
          time = folded.time;
          wraps += folded.wraps;
        } else {
          time = duration;
          playing = false;
        }
      }

      this.transports.set(id, { time, playing, duration, wraps });
      this.notify(id);
    }

    // Read this after notifying: a listener may have started or stopped playback.
    for (const transport of this.transports.values()) {
      if (transport.playing) {
        this.rafId ??= window.requestAnimationFrame(this.tick);
        break;
      }
    }
  };

  private notify(id: string): void {
    callListeners(this.listeners.get(id));
  }

  private notifyGlobal(): void {
    callListeners(this.globalListeners);
  }
}

// PURE lets bundlers drop the timeline entirely for panel-only users.
export const TimelineStore = /* @__PURE__ */ pageSingleton('TimelineStore', () => new TimelineStoreClass());
