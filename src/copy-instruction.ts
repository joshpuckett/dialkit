import type { DialValue } from './store/DialStore';

// The copy-for-agent export shared by the panel toolbar and the timeline dock.
// `paths` limits it to some values (those Save changes could not write).
// `values` may be shaped for copying (normalizeTimelineValuesForCopy drops some
// keys and derives durations), so a path it dropped falls back to `rawValues`,
// and a transition brings its bar's duration along.
export function buildCopyInstruction(
  hookName: string,
  panelName: string,
  values: Record<string, DialValue>,
  paths?: string[],
  rawValues: Record<string, DialValue> = values
): string {
  const pick = (path: string) => (path in values ? values[path] : rawValues[path]);
  const shownPaths = paths?.flatMap((path) => path.endsWith('.transition') ? [path, path.replace(/transition$/, 'duration')] : [path]);
  const shown = shownPaths
    ? Object.fromEntries([...new Set(shownPaths)].filter((path) => pick(path) !== undefined).map((path) => [path, pick(path)]))
    : values;
  const jsonStr = JSON.stringify(shown, null, 2);

  if (hookName === 'useDialTimeline' || hookName === 'createDialTimeline') {
    return `Update the ${hookName} configuration for "${panelName}" with these values:

\`\`\`json
${jsonStr}
\`\`\`

Apply these values as the new defaults in the ${hookName} call. Keep the existing \`clip.current\` bindings while this timeline is being authored; do not convert the animation or remove DialKit yet.

Add this comment immediately above the ${hookName} call as a production handoff note:

\`\`\`tsx
// TODO(production): DialKit's clip.current values are the scrubbable authoring preview.
// Replace them with equivalent real Motion animations using the tuned timeline
// timings and transitions, then remove ${hookName} and <DialTimeline />.
\`\`\``;
  }

  return `Update the ${hookName} configuration for "${panelName}" with these values:

\`\`\`json
${jsonStr}
\`\`\`

Apply these values as the new defaults in the ${hookName} call.`;
}

// Added to a prompt the person copies while no save helper is connected, so
// the agent that receives the values also sets the helper up for next time.
export const SAVE_HELPER_HINT = `DialKit can also write values like these straight into the source file, through a one-line helper in the project's dev config. If this project has no \`dialkit/vite\`, \`dialkit/next\`, \`dialkit/webpack\` or \`dialkit --\` line yet, add the one that matches its setup (see the Quick start table in \`node_modules/dialkit/README.md\`) and tell me, so the panel's Save changes button is there next time. Skip this if the helper is already set up, or if saving was turned off on purpose with \`save: false\`, \`--no-save\` or \`DIALKIT_SAVE\`.`;

/** False when the clipboard is unavailable or the write was refused. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
