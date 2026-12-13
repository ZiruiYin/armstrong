// Compares our list of sessions with the one Claude's own SDK gives, for every folder on this
// computer. It only reads. The SDK is large, so it is not installed here: point to a copy with
//   ARMSTRONG_SDK=<folder>/node_modules/@anthropic-ai/claude-agent-sdk node test/sessions.mjs
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildEnv } from '../scripts/tauri.mjs';

const { listSessions } = await import(pathToFileURL(path.join(process.env.ARMSTRONG_SDK, 'sdk.mjs')).href);
const folders = [...new Map((await listSessions()).filter((s) => s.cwd).map((s) => [s.cwd.toLowerCase(), s.cwd])).values()];

const out = spawnSync('cargo', ['test', '--locked', '--', '--ignored', '--nocapture', 'print_lists'], {
  cwd: 'src-tauri', encoding: 'utf8', maxBuffer: 1e8, env: { ...buildEnv(), ARMSTRONG_LIST: folders.join('|') },
});
const ours = new Map(out.stdout.split('\n').filter((l) => l.includes('LIST {')).map((l) => JSON.parse(l.slice(l.indexOf('{')))).map((l) => [l.cwd, l.sessions]));

const tidy = (t) => t.replace(/\s+/g, ' ').trim().slice(0, 100);
let different = 0, total = 0;
for (const cwd of folders) {
  const theirs = await listSessions({ dir: cwd, includeWorktrees: false, includeProgrammatic: false });
  const mine = ours.get(cwd) ?? [];
  total += theirs.length;
  const say = (what) => { different++; console.log(`${cwd}\n   ${what}`); };
  for (const t of theirs) {
    const m = mine.find((x) => x.id === t.sessionId);
    if (!m) say(`missing here: ${t.sessionId} ${tidy(t.summary)}`);
    else if (tidy(m.title) !== tidy(t.summary)) say(`title: ours "${tidy(m.title)}", theirs "${tidy(t.summary)}"`);
  }
  for (const m of mine) if (!theirs.some((t) => t.sessionId === m.id)) say(`only here: ${m.id} ${tidy(m.title)}`);
}
console.log(`${folders.length} folders, ${total} sessions, ${different} differences`);
process.exit(different ? 1 : 0);
