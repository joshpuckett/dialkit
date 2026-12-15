// Version thumbnails: small WebP captures of the page, one per version. They
// live in memory and, when the panel persists its versions, next to them in
// the same storage under `<persist key>:thumbnails`.

import { DialStore } from '../store/DialStore';
import { callListeners, pageSingleton } from '../store/shared';
import { rasterizeViewport } from './capture';

export const BASE_VERSION = 'base';

export type Thumbnail = {
  src: string;
  width: number;
  height: number;
  capturedAt: number;
  /** The panel's values when captured (JSON), so a version whose values changed under it reads as missing. Older captures lack it. */
  values?: string;
};

export type Capture = {
  /** Full-resolution frame for on-screen motion. Not persisted. */
  canvas: HTMLCanvasElement;
  thumbnail: Thumbnail;
};

const THUMBNAIL_WIDTH = 720;
const THUMBNAIL_QUALITY = 0.8;
const IGNORE_SELECTOR = '.dialkit-root, .dialkit-version-overlay, [data-dialkit-ignore]';
// Thumbnails share a quota with the values they illustrate, so they never get to fill it.
const MAX_STORED_CHARS = 1_500_000;

export function versionKey(presetId: string | null): string {
  return presetId ?? BASE_VERSION;
}

type Listener = () => void;

class ThumbnailStoreImpl {
  private cache = new Map<string, Record<string, Thumbnail>>();
  private stale = new Map<string, Set<string>>();
  /** Stale versions to recapture once the page settles, kept across a remount under a new id. */
  private due = new Map<string, Set<string>>();
  private listeners = new Set<Listener>();

  constructor() {
    // Optional: an older DialKit store on the page lacks it.
    DialStore.subscribePanelMoves?.((from, to) => this.move(from, to));
  }

  /** A hot update remounted the panel under a new id (Solid, Svelte, Vue); its captures go with it. */
  private move(from: string, to: string): void {
    const cached = this.cache.get(cacheKey(from, to));
    if (cached) {
      this.cache.delete(cacheKey(from, to));
      this.cache.set(cacheKey(to), cached);
    }
    for (const byPanel of [this.stale, this.due]) {
      const keys = byPanel.get(from);
      byPanel.delete(from);
      if (keys) byPanel.set(to, keys);
    }
    if (cached) callListeners(this.listeners);
  }

  get(panelId: string, key: string): Thumbnail | undefined {
    return this.read(panelId)[key];
  }

  getAll(panelId: string): Record<string, Thumbnail> {
    return this.read(panelId);
  }

  set(panelId: string, key: string, thumbnail: Thumbnail): void {
    this.stale.get(panelId)?.delete(key);
    this.due.get(panelId)?.delete(key);
    const next = { ...this.read(panelId), [key]: thumbnail };
    this.write(panelId, next);
  }

  /** The version's values changed since its thumbnail was captured. */
  markStale(panelId: string, key: string): void {
    let keys = this.stale.get(panelId);
    if (!keys) this.stale.set(panelId, keys = new Set());
    keys.add(key);
  }

  isStale(panelId: string, key: string): boolean {
    return this.stale.get(panelId)?.has(key) ?? false;
  }

  /** Recapture this stale version once the page settles; a watcher started later for the panel picks it up. */
  markDue(panelId: string, key: string): void {
    let keys = this.due.get(panelId);
    if (!keys) this.due.set(panelId, keys = new Set());
    keys.add(key);
  }

  isDue(panelId: string, key: string): boolean {
    return this.due.get(panelId)?.has(key) ?? false;
  }

  delete(panelId: string, key: string): void {
    this.stale.get(panelId)?.delete(key);
    this.due.get(panelId)?.delete(key);
    const current = this.read(panelId);
    if (!(key in current)) return;
    const next = { ...current };
    delete next[key];
    this.write(panelId, next);
  }

  /** Drop thumbnails whose versions no longer exist. */
  prune(panelId: string, keys: string[]): void {
    const current = this.read(panelId);
    const keep = new Set(keys);
    if (Object.keys(current).every((key) => keep.has(key))) return;
    const next: Record<string, Thumbnail> = {};
    for (const key of keys) if (current[key]) next[key] = current[key];
    this.write(panelId, next);
  }

  /** The panel and its versions are gone for good, so its captures can go too. */
  forget(panelId: string): void {
    this.cache.delete(cacheKey(panelId));
    this.stale.delete(panelId);
    this.due.delete(panelId);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private read(panelId: string): Record<string, Thumbnail> {
    const key = cacheKey(panelId);
    const cached = this.cache.get(key);
    if (cached) return cached;
    let parsed: Record<string, Thumbnail> = {};
    try {
      const raw = storageFor(panelId)?.getItem(storageKey(panelId));
      if (raw) parsed = JSON.parse(raw);
    } catch { /* storage unavailable or corrupt */ }
    this.cache.set(key, parsed);
    return parsed;
  }

  private write(panelId: string, value: Record<string, Thumbnail>): void {
    // Keep the in-memory copy even when storage is full, so the session still works.
    this.cache.set(cacheKey(panelId), value);
    this.persist(panelId, value);
    callListeners(this.listeners);
  }

  private persist(panelId: string, value: Record<string, Thumbnail>): void {
    const storage = storageFor(panelId);
    if (!storage) return;
    const entries = Object.entries(value).sort((a, b) => b[1].capturedAt - a[1].capturedAt);
    // Over budget or on quota errors, drop the oldest captures from storage (not from memory).
    for (let keep = entries.length; keep >= 0; keep--) {
      const text = JSON.stringify(Object.fromEntries(entries.slice(0, keep)));
      if (text.length > MAX_STORED_CHARS && keep > 0) continue;
      try {
        storage.setItem(storageKey(panelId), text);
        return;
      } catch { /* try with fewer */ }
    }
  }
}

function storageFor(panelId: string): Storage | null {
  const config = DialStore.getPresetStorage(panelId);
  if (!config || typeof window === 'undefined') return null;
  try {
    return config.storage === 'sessionStorage' ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

function storageKey(panelId: string): string {
  return `${DialStore.getPresetStorage(panelId)!.key}:thumbnails`;
}

/** A panel moving to another storage slot has different thumbnails there. `slotOf` names the panel whose slot to use. */
function cacheKey(panelId: string, slotOf = panelId): string {
  return `${panelId}\0${DialStore.getPresetStorage(slotOf)?.key ?? ''}`;
}

export const ThumbnailStore = /* @__PURE__ */ pageSingleton('ThumbnailStore', () => new ThumbnailStoreImpl());

/**
 * Capture the visible viewport, excluding DialKit's own UI.
 * Resolves null when the page can't be rasterized (e.g. tainted canvas).
 */
export async function captureViewport(): Promise<Capture | null> {
  if (typeof window === 'undefined') return null;
  try {
    const canvas = await rasterizeViewport({
      ignore: IGNORE_SELECTOR,
      scale: Math.min(window.devicePixelRatio || 1, 2),
    });
    return { canvas, thumbnail: await toThumbnail(canvas, window.innerWidth, window.innerHeight) };
  } catch {
    return null;
  }
}

// Panels settling in the same frame see the same viewport. Only the save
// animation needs a full-resolution canvas.
let pendingThumbnail: Promise<Thumbnail | null> | undefined;
export function captureThumbnail(): Promise<Thumbnail | null> {
  if (pendingThumbnail) return pendingThumbnail;
  const width = window.innerWidth, height = window.innerHeight;
  const scale = Math.min(1, THUMBNAIL_WIDTH / width);
  pendingThumbnail = rasterizeViewport({ ignore: IGNORE_SELECTOR, scale })
    .then(canvas => toThumbnail(canvas, width, height))
    .catch(() => null);
  requestAnimationFrame(() => { pendingThumbnail = undefined; });
  return pendingThumbnail;
}

async function toThumbnail(canvas: HTMLCanvasElement, width: number, height: number): Promise<Thumbnail> {
  const scale = Math.min(1, THUMBNAIL_WIDTH / width);
  let out = canvas;
  if (canvas.width !== Math.round(width * scale)) {
    out = document.createElement('canvas');
    out.width = Math.round(width * scale);
    out.height = Math.round(height * scale);
    const ctx = out.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, out.width, out.height);
  }
  // Encoding WebP synchronously can block an entire disclosure animation.
  const src = await new Promise<string>((resolve, reject) => {
    out.toBlob(blob => {
      if (!blob) return reject(new Error('Thumbnail encoding failed'));
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    }, 'image/webp', THUMBNAIL_QUALITY);
  });
  return {
    src,
    width,
    height,
    capturedAt: Date.now(),
  };
}
