// Turns src/styles/theme.css into the gitignored theme modules the Svelte and Lit entries import.
import { readFileSync, writeFileSync } from 'fs';

const css = readFileSync('src/styles/theme.css', 'utf8');
const escaped = css.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$');
const module = `// Auto-generated from src/styles/theme.css — do not edit\nexport const themeCSS = \`${escaped}\`;\n`;
for (const target of ['src/svelte/theme-css.ts', 'src/lit/theme-css.ts']) {
  let current;
  try { current = readFileSync(target, 'utf8'); } catch {}
  // Leave an unchanged file alone so watchers see no spurious change.
  if (current !== module) writeFileSync(target, module);
}
