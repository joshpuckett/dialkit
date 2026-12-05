import { warnOnce } from './shared';
import type { ControlMeta, PanelConfig, ShortcutConfig } from './types';

// Finding the control a keyboard shortcut drives. Panels are searched in the
// order given, so the first registered panel wins a shared key.

/** A registered panel with its controls indexed by path. */
export type ShortcutSource = {
  panel: PanelConfig;
  controls: Map<string, ControlMeta>;
};

export type ShortcutTarget = {
  panelId: string;
  path: string;
  control: ControlMeta;
};

/** `modifier` is whatever is held; only a shortcut declaring exactly it matches. */
export function findShortcutTarget(sources: Iterable<ShortcutSource>, key: string, modifier?: string): ShortcutTarget | null {
  for (const { panel, controls } of sources) {
    for (const [path, shortcut] of Object.entries(panel.shortcuts)) {
      if (!shortcut.key) continue; // skip keyless shortcuts
      if (shortcut.key.toLowerCase() !== key.toLowerCase()) continue;
      const scMod = shortcut.modifier ?? undefined;
      if (scMod !== modifier) continue;

      const control = controls.get(path);
      if (control) {
        return { panelId: panel.id, path, control };
      }
    }
  }
  return null;
}

export function findScrollOnlyTargets(sources: Iterable<ShortcutSource>): Array<ShortcutTarget & { shortcut: ShortcutConfig }> {
  const results: Array<ShortcutTarget & { shortcut: ShortcutConfig }> = [];
  for (const { panel, controls } of sources) {
    for (const [path, shortcut] of Object.entries(panel.shortcuts)) {
      if ((shortcut.interaction ?? 'scroll') !== 'scroll-only') continue;
      const control = controls.get(path);
      if (control) {
        results.push({ panelId: panel.id, path, control, shortcut });
      }
    }
  }
  return results;
}

/** Reports each key that panel `id` shares with another shortcut, its own other paths included. */
export function warnShortcutConflicts(sources: Iterable<ShortcutSource>, id: string, shortcuts?: Record<string, ShortcutConfig>): void {
  const panels = [...sources].map((source) => source.panel);
  for (const [path, shortcut] of Object.entries(shortcuts ?? {})) {
    if (!shortcut.key) continue;
    for (const panel of panels) {
      for (const [otherPath, other] of Object.entries(panel.shortcuts)) {
        if (panel.id === id && otherPath === path) continue;
        if (other.key?.toLowerCase() === shortcut.key.toLowerCase() && other.modifier === shortcut.modifier) {
          warnOnce(`Shortcut "${shortcut.key}" is used by both "${otherPath}" and "${path}"; the first registered wins.`);
        }
      }
    }
  }
}
