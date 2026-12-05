// The React entry is a client module ("use client") for React Server Components.
// The entries build together and share chunks, so the directive is added to this
// one file afterwards, not to every output. It goes on the first line, in front of
// what is there, so the source map's line numbers still hold.
import { readFile, writeFile } from 'node:fs/promises';

const directive = '"use client";';
for (const file of ['dist/index.js', 'dist/index.cjs']) {
  let code;
  try {
    code = await readFile(file, 'utf8');
  } catch {
    continue; // This format has not been built yet.
  }
  if (!code.startsWith(directive)) await writeFile(file, directive + code);
}
