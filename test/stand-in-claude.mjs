// Stands in for Claude in tests: same files, same exits, no account and no network.
// Typing: "work 3" is busy for 3 seconds, "ask" waits for an answer, "/clear" begins a new session,
// "/exit" leaves, and anything else is answered.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const args = process.argv.slice(2);
const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const root = process.env.CLAUDE_CONFIG_DIR;

if (args[0] === 'plugin') {
  console.log(JSON.stringify([{ id: 'release-kit@market', scope: 'user', enabled: true }, { id: 'own@builtin', scope: 'user', enabled: true }]));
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

const report = (status) => fs.writeFileSync(record, JSON.stringify({ pid: process.pid, sessionId: id, cwd, startedAt, status, name: 'folder-1', nameSource: 'derived' }));
const note = (line) => fs.appendFileSync(file(), `${JSON.stringify({ sessionId: id, cwd, ...line })}\n`);
const leave = () => { fs.rmSync(record, { force: true }); process.exit(); };

if (resumed && !fs.existsSync(path.join(folder, `${resumed}.jsonl`))) {
  console.log(`No conversation found with session ID: ${resumed}`);
  process.exit(1);
}
if (resumed && args.includes('--fork-session')) fs.copyFileSync(path.join(folder, `${resumed}.jsonl`), file());

console.log(`STAND-IN ready: ${resumed ? 'resumed' : 'new'} ${id}`);
const settings = after('--settings');
if (settings) console.log(`SETTINGS ${fs.readFileSync(settings, 'utf8')}`);
if (resumed) for (const l of fs.readFileSync(file(), 'utf8').split('\n').filter(Boolean).map(JSON.parse)) if (l.type === 'user') console.log(`EARLIER ${l.message.content}`);

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
rl.prompt();
report('idle'); // Only now is it listening.
rl.on('line', async (line) => {
  const text = line.replace(/\x1b/g, '').trim();
  if (text === '/exit') return leave();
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
      report('idle');
    }
    const letters = /^count (\w+)/.exec(text)?.[1];
    if (letters) console.log(`COUNTED ${letters.length} ${/^(abcdefghij)+$/.test(letters) ? 'in order' : 'OUT OF ORDER'}`);
    if (text === 'ask') report('waiting');
    console.log(`ANSWER to ${text}`);
  }
  rl.prompt();
});
rl.on('close', leave);
