// The text of a release page: what FEATURES.md says under Changes about one version.
//   node scripts/notes.mjs v0.8.1
import fs from 'node:fs';

export function notesOf(version) {
  const [, changes = ''] = fs.readFileSync('FEATURES.md', 'utf8').split(/^## Changes$/m);
  const entry = changes.split(/^(?=- )/m).find((e) => e.startsWith(`- **${version}** (`));
  if (!entry) throw new Error(`FEATURES.md has no line under Changes about version ${version}.`);
  return entry
    .replace(/^- \*\*.*?\*\* \(.*?\):\s*/, '')
    .replace(/\n +(?! |- )/g, ' ') // GitHub shows every line break on a release page, so a sentence goes on one line.
    .replace(/^ +- /gm, '- ')
    .replace('\n- ', '\n\n- ')
    .trim()
    .replace(/^[a-z]/, (letter) => letter.toUpperCase());
}

if (process.argv[1] === import.meta.filename) console.log(notesOf(process.argv[2].replace(/^v/, '')));
