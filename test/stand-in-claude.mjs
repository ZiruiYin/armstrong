// Stands in for Claude in tests: same files, same exits, no account and no network.
// Typing: "work 3" is busy for 3 seconds, "ask" waits for an answer, "/clear" begins a new session,
// "/exit" leaves, "learn name" adds a global skill, "pages 900" shows that many lines in full screen
// and scrolls them itself until you type q ("pages 900 slow 500" takes 500 ms to answer), and anything else is answered.
// "park 4" goes to the background and works for 4 seconds there, as after ← in an empty box: this one only shows it then.
// "/background 4" does the same, and leaves. "stop" with its number, as an argument, ends it.
// With -p it is asked one thing: about its commands, or to make a prompt of what you said out loud. There "slow",
// "odd", "tool" and "limit" are things that can go wrong.
// When it is started to listen, it writes down words as if you spoke: see hearing-claude.mjs.
// In a folder called "talking", and when it is only looked at, it has a screen like Claude's: see talking-claude.mjs.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { hear } from './hearing-claude.mjs';
import { hints, talk } from './talking-claude.mjs';

const args = process.argv.slice(2);
const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const root = process.env.CLAUDE_CONFIG_DIR;

if (args[0] === 'plugin') {
  // The project's path as someone typed it: with other capitals, or the real name of a linked folder.
  const here = fs.realpathSync.native(process.cwd());
  const only = (id, projectPath) => ({ id, scope: 'project', enabled: false, projectPath });
  console.log(JSON.stringify([
    { id: 'release-kit@market', scope: 'user', enabled: true },
    { id: 'own@builtin', scope: 'user', enabled: true },
    only('this-project@market', process.platform === 'win32' ? here.toUpperCase() : here),
    only('other-project@market', path.join(here, 'elsewhere')),
  ]));
  process.exit();
}

const start = (more) => spawn(process.execPath, [process.argv[1], ...more], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
if (args[0] === '--away') {
  // Claude has a program of its own for this, so what it starts is not below the shell of a tab.
  start(args.slice(1));
  process.exit();
}
if (args[0] === 'stop') {
  for (const f of fs.globSync(path.join(root, 'sessions', '*.json').replaceAll('\\', '/'))) {
    const { pid, jobId } = JSON.parse(fs.readFileSync(f, 'utf8') || '{}');
    if (jobId !== args[1]) continue;
    process.kill(pid);
    fs.rmSync(f, { force: true });
  }
  process.exit();
}

if (args[0] === '--version') {
  console.log('9.9.9 (Claude Code)');
  process.exit();
}
if (args[0] === '-p' && after('--output-format') === 'json') {
  let text = '';
  for await (const part of process.stdin.setEncoding('utf8')) text += part;
  const between = (tag) => new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(text)?.[1];
  const [said, draft] = [between('said'), between('draft')];
  const reply = (more) => { console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, ...more })); process.exit(); };
  const chosen = JSON.parse(fs.readFileSync(after('--settings'), 'utf8'));
  const safe = after('--permission-mode') === 'dontAsk' && after('--max-turns') === '1' && args.includes('--no-session-persistence') && chosen.permissions?.ask?.[0] === '*' && chosen.disableAllHooks;
  if (!safe || !said || args.some((a) => a.includes(said))) reply({ is_error: true, result: `NOT SAFE: ${args.join(' ')}` });
  if (said === 'slow') await new Promise((r) => setTimeout(r, 30_000));
  if (said === 'tool') reply({ subtype: 'error_max_turns', is_error: true, errors: ['Reached maximum number of turns (1)'] });
  if (said === 'limit') reply({ is_error: true, result: 'You reached your limit.' });
  if (said === 'odd') reply({ result: 'ODD <answer>' });
  const from = after('--resume');
  const known = from && fs.globSync(path.join(root, 'projects', '*', `${from}.jsonl`).replaceAll('\\', '/')).flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(JSON.parse));
  const last = known?.findLast((l) => l.type === 'user' && typeof l.message.content === 'string' && !l.message.content.startsWith('<'))?.message.content;
  reply({ result: `<structure>\n- Goal: ${said}\n- Knows: ${last ?? 'nothing'}\n</structure>\n<prompt>\nSHAPED ${said}${draft ? `\nKEPT ${draft}` : ''}\n</prompt>` });
}
if (args[0] === '-p') {
  const asked = JSON.parse(await new Promise((r) => readline.createInterface({ input: process.stdin }).once('line', r)));
  console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: asked.request_id, response: { commands: hints() } } }));
  process.exit();
}

const resumed = after('--resume');
let id = after('--session-id') ?? resumed ?? crypto.randomUUID();
const startedAt = Date.now();
const cwd = fs.realpathSync.native(process.cwd()); // Claude follows links too.
const folder = path.join(root, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
const file = () => path.join(folder, `${id}.jsonl`);
const record = path.join(root, 'sessions', `${process.pid}.json`);
fs.mkdirSync(path.dirname(record), { recursive: true });
fs.mkdirSync(folder, { recursive: true });

const jobId = after('--job');
let parkedJobId;
const report = (status) => fs.writeFileSync(record, JSON.stringify({ pid: process.pid, sessionId: id, cwd, startedAt, status, name: 'folder-1', nameSource: 'derived', jobId, parkedJobId }));
const note = (line) => fs.appendFileSync(file(), `${JSON.stringify({ sessionId: id, cwd, ...line })}\n`);
const leave = () => { fs.rmSync(record, { force: true }); process.exit(); };

if (jobId) {
  // Like Claude, it has only a name of its own until something is said.
  note({ type: 'ai-title', aiTitle: 'In the background' });
  note({ type: 'agent-name', agentName: 'In the background' });
  report('idle');
  await new Promise((r) => setTimeout(r, 1200));
  report('busy');
  fs.appendFileSync(file(), fs.readFileSync(path.join(folder, `${after('--from')}.jsonl`), 'utf8').split('\n').filter((l) => l && !l.includes('"continued-in"')).map((l) => `${l}\n`).join(''));
  note({ type: 'user', message: { role: 'user', content: 'said in the background' } });
  await new Promise((r) => setTimeout(r, after('--works') * 1000));
  report('idle');
  await new Promise(() => setInterval(() => undefined, 1000));
}
/** Goes on in the background. Gives back its number there. */
function moveAway(seconds) {
  const next = crypto.randomUUID();
  const number = next.slice(0, 8);
  note({ type: 'continued-in', continuedInSessionId: next });
  start(['--away', '--job', number, '--session-id', next, '--from', id, '--works', seconds]);
  return number;
}

if (resumed && !fs.existsSync(path.join(folder, `${resumed}.jsonl`))) {
  console.log(`No conversation found with session ID: ${resumed}`);
  process.exit(1);
}
if (resumed && args.includes('--fork-session')) fs.copyFileSync(path.join(folder, `${resumed}.jsonl`), file());

// Claude asks about a folder it is given, until you said yes to a Claude inside it.
const notes = path.join(root, '.claude.json');
const noted = JSON.parse(fs.readFileSync(notes, 'utf8'));
const trusted = (dir) => !!noted.projects[dir.replaceAll('\\', '/')]?.hasTrustDialogAccepted;
const added = after('--add-dir');
const asks = added ? !trusted(added) : path.basename(process.cwd()) === 'global' && !trusted(process.cwd());
if (asks) {
  console.log(added ? `ASKS AGAIN about ${added}` : 'Do you TRUST this folder?');
  const answer = readline.createInterface({ input: process.stdin });
  const said = await new Promise((r) => answer.once('line', r));
  answer.close();
  if (!said.includes('yes')) process.exit();
  if (!added) {
    noted.projects[process.cwd().replaceAll('\\', '/')] = { hasTrustDialogAccepted: true };
    fs.writeFileSync(notes, JSON.stringify(noted));
  }
}

const settings = after('--settings');
const chosen = settings ? JSON.parse(fs.readFileSync(settings, 'utf8')) : {};
if (chosen.voice) {
  const safe = chosen.disableAllHooks && chosen.permissions?.ask?.[0] === '*' && chosen.voice.mode === 'hold' && chosen.voice.autoSubmit === false && chosen.tui === 'default';
  if (!safe) process.exit(1);
  report('idle');
  hear({ root });
  await new Promise(() => undefined);
}
if (path.basename(process.cwd()) === 'talking' || chosen.disableAllHooks) {
  const earlier = resumed ? fs.readFileSync(file(), 'utf8').split('\n').filter(Boolean).map(JSON.parse) : [];
  talk({ session: () => id, newSession: () => { id = crypto.randomUUID(); report('idle'); }, file, report, leave, settings: chosen, earlier });
  await new Promise(() => undefined);
}
console.log(`STAND-IN ready: ${resumed ? 'resumed' : 'new'} ${id}`);
if (settings) console.log(`SETTINGS ${fs.readFileSync(settings, 'utf8')}`);
if (added) console.log(`GLOBAL ${fs.readdirSync(path.join(added, '.claude', 'skills')).sort().join(' ')}`);
if (resumed) for (const l of fs.readFileSync(file(), 'utf8').split('\n').filter(Boolean).map(JSON.parse)) if (l.type === 'user') console.log(`EARLIER ${l.message.content}`);

/** Like Claude in full screen: it keeps the text, draws a part of it, and moves when it is asked. */
function pages(all, slow) {
  let top = Infinity;
  let left = false; // Keys that came before q may still be waiting for an answer: they get none.
  const draw = (by) => {
    if (left) return;
    const view = process.stdout.rows - 5;
    top = Math.max(0, Math.min(top + by, all - view));
    const seen = Array.from({ length: view }, (_, i) => (top + i < all ? `LINE ${top + i + 1} of ${all}` : ''));
    const lines = [...seen, '', '-----', '> ', '-----', 'hints'];
    // Like Claude, it fills each line with spaces to the width of the screen.
    process.stdout.write(`\x1b[?2026h${lines.map((l, i) => `\x1b[${i + 1};1H${l.padEnd(process.stdout.columns)}`).join('')}\x1b[?2026l`);
  };
  const hear = (data) => (slow ? setTimeout(answer, slow, data) : answer(data));
  const answer = (data) => {
    if (left) return;
    if (data.includes('q')) {
      left = true;
      process.stdin.off('data', hear);
      process.stdout.off('resize', again);
      process.stdout.write('\x1b[?1006l\x1b[?1003l\x1b[?1049l');
      rl.line = '';
      rl.cursor = 0;
      console.log('LEFT the pages');
      return rl.prompt();
    }
    const times = (key) => String(data).split(key).length - 1;
    const half = Math.floor((process.stdout.rows - 5) / 2);
    if (times('\x1b[1;5H')) top = 0;
    if (times('\x1b[1;5F')) top = Infinity;
    draw((times(/\x1b\[<65;\d+;\d+M/) - times(/\x1b\[<64;\d+;\d+M/)) * 3 + (times('\x1b[6~') - times('\x1b[5~')) * half);
  };
  // Like Claude, it draws everything again a moment after the size changed.
  const again = () => setTimeout(draw, 150, 0);
  process.stdout.write('\x1b[?1049h\x1b[?1003h\x1b[?1006h');
  process.stdin.on('data', hear);
  process.stdout.on('resize', again);
  draw(0);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
rl.prompt();
report('idle'); // Only now is it listening.
rl.on('line', async (line) => {
  const text = line.replace(/\x1b/g, '').trim();
  if (text === '/exit') return leave();
  if (parkedJobId) return; // It only shows the other one.
  const [, how, seconds] = /^(park|\/background) (\d+)$/.exec(text) ?? [];
  if (how === 'park') {
    parkedJobId = moveAway(seconds);
    report('idle');
    return console.log(`PARKED ${parkedJobId}`);
  }
  if (how) {
    console.log(`backgrounded ${moveAway(seconds)}`);
    return leave();
  }
  if (text === '/clear') {
    id = crypto.randomUUID();
    report('idle');
    console.log(`CLEARED ${id}`);
  } else if (text) {
    note({ type: 'user', message: { role: 'user', content: text } });
    note({ type: 'ai-title', aiTitle: `About ${text}` });
    const seconds = /^work (\d+)/.exec(text)?.[1];
    if (seconds) {
      report('busy');
      await new Promise((r) => setTimeout(r, seconds * 1000));
      fs.writeFileSync(record, ''); // Read in the middle of writing, it is empty.
      await new Promise((r) => setTimeout(r, 1500));
      report('idle');
    }
    const learned = /^learn ([\w-]+)/.exec(text)?.[1];
    if (learned) {
      const dir = path.join(root, 'skills', learned);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${learned}\n---\n`);
    }
    const long = /^pages (\d+)(?: slow (\d+))?/.exec(text);
    if (long) return pages(+long[1], +(long[2] ?? 0));
    const letters = /^count (\w+)/.exec(text)?.[1];
    if (letters) console.log(`COUNTED ${letters.length} ${/^(abcdefghij)+$/.test(letters) ? 'in order' : 'OUT OF ORDER'}`);
    if (text === 'ask') report('waiting');
    console.log(`ANSWER to ${text}`);
  }
  rl.prompt();
});
rl.on('close', leave);
