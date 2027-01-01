// Opens the real Armstrong with a stand-in for Claude, lets it check itself, closes it, and opens it
// again. Nothing of yours is touched: settings and conversations go to a temporary folder.
// `npm run test:words` is another check, for when Claude has a new version: the real Claude opens the
// conversation of words.mjs there, without an account or the internet, and Reading has to say the same as its terminal.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { targetDir } from '../scripts/tauri.mjs';
import { sample } from './words.mjs';

const win = process.platform === 'win32';
const out = targetDir();
const program = (process.argv[2] === 'built' ? null : process.argv[2]) ?? [
  path.join(out, 'release', win ? 'armstrong.exe' : 'bundle/macos/Armstrong.app/Contents/MacOS/armstrong'),
  path.join(out, 'debug', win ? 'armstrong.exe' : 'armstrong'),
].find((f) => fs.existsSync(f));
if (!program) throw new Error('Build Armstrong first: npm run build');

/** Two runs of one Armstrong, with folders of its own. Gives back what it has to say. */
async function check(kind) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `armstrong-${kind}-`)));
  // Its own copy of the stand-in, so that what it starts can be told from what another check starts.
  for (const f of ['stand-in-claude.mjs', 'talking-claude.mjs', 'hearing-claude.mjs', 'words.mjs']) fs.copyFileSync(path.join('test', f), path.join(dir, f));
  const skill = path.join(dir, 'claude', 'skills', 'write-tests');
  fs.mkdirSync(skill, { recursive: true });
  // The project is a link, as some people have. Claude keeps conversations under the real folder.
  fs.mkdirSync(path.join(dir, 'real folder'));
  fs.symlinkSync(path.join(dir, 'real folder'), path.join(dir, 'project one'), 'junction');
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: write-tests\ndescription: Writes tests.\n---\n');

  // MCP servers: yours, one of them off in this project, and one that comes with the project.
  // On a Mac, Claude goes by where a link leads. On Windows it goes by the path as it was typed.
  const here = win ? path.join(dir, 'project one') : path.join(dir, 'real folder');
  fs.writeFileSync(path.join(dir, 'claude', '.claude.json'), JSON.stringify({
    mcpServers: { notes: { command: 'notes' }, paused: { command: 'paused' } },
    projects: { [here.replaceAll('\\', '/')]: { disabledMcpServers: ['paused'] } },
  }));
  fs.writeFileSync(path.join(here, '.mcp.json'), JSON.stringify({ mcpServers: { search: { url: 'https://example.com/mcp' } } }));

  // Global skills in a folder of your own. This one has another name in its file than its folder has.
  fs.mkdirSync(path.join(dir, 'my skills', 'tidy-up'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'my skills', 'tidy-up', 'SKILL.md'), '---\nname: Tidy\ndescription: Tidies up.\n---\n');

  // A folder where Claude was used before Armstrong.
  fs.mkdirSync(path.join(dir, 'project two'));
  const past = path.join(dir, 'claude', 'projects', fs.realpathSync.native(path.join(dir, 'project two')).replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(past, { recursive: true });
  for (const [said, hoursAgo] of [['said last', 1], ['said first', 5]]) {
    const sessionId = crypto.randomUUID();
    const file = path.join(past, `${sessionId}.jsonl`);
    fs.writeFileSync(file, `${JSON.stringify({ type: 'user', sessionId, message: { role: 'user', content: said } })}\n`);
    const at = Date.now() / 1000 - hoursAgo * 3600;
    fs.utimesSync(file, at, at);
  }
  // Two folders to add as projects. One has a skill that the other does not have.
  fs.mkdirSync(path.join(dir, 'project three', '.claude', 'skills', 'only-here'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'project three', '.claude', 'skills', 'only-here', 'SKILL.md'), '---\nname: only-here\ndescription: Of this project.\n---\n');
  fs.mkdirSync(path.join(dir, 'project four'));
  // For the reading view: a project with a file, and a folder next to it. The project is a link too, and Claude
  // names its files by the real folder.
  fs.mkdirSync(path.join(dir, 'real place', 'talking'), { recursive: true });
  fs.symlinkSync(path.join(dir, 'real place', 'talking'), path.join(dir, 'talking'), 'junction');
  fs.mkdirSync(path.join(dir, 'beside'));
  fs.writeFileSync(path.join(dir, 'talking', 'notes.txt'), 'kept\n');

  const quote = (s) => `'${s}'`;
  const real = kind === 'words' ? realClaude(dir) : null;
  const mark = real ? real.session : 'stand-in-claude';
  /** What this check started and still runs. Found by what it runs: a number alone may be somebody else's by now. */
  const strays = () => {
    const ask = win
      ? spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'node.exe', 'powershell.exe', 'claude.exe' -and $_.CommandLine -like '*${real ? '' : path.basename(dir)}*${mark}*' -and $_.ProcessId -ne $PID } | ForEach-Object { '{0} {1}' -f $_.ProcessId, $_.Name }`], { encoding: 'utf8' })
      : spawnSync('pgrep', ['-fl', real ? mark : `${path.basename(dir)}.*${mark}`], { encoding: 'utf8' });
    return ask.stdout.trim().split(/\r?\n/).filter(Boolean);
  };
  /** A note of a session that was killed, and whose process number now belongs to another program: this one. */
  function leaveOldNote() {
    const { projects, activeProject } = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'state.json'), 'utf8')).screen;
    const { tabs, activeTab } = projects.find((p) => p.id === activeProject);
    const { sessionId } = tabs.find((t) => t.id === activeTab);
    const note = { pid: process.pid, sessionId, startedAt: Math.floor(performance.timeOrigin) - 60_000, status: 'idle' };
    fs.writeFileSync(path.join(dir, 'claude', 'sessions', `${process.pid}.json`), JSON.stringify(note));
  }

  async function open() {
    const report = path.join(dir, 'report.json');
    fs.rmSync(report, { force: true });
    const child = spawn(program, [], {
      stdio: 'inherit',
      env: {
        ...process.env,
        ARMSTRONG_CHECK: report,
        ARMSTRONG_AWAY: '1',
        WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'webview'),
        ARMSTRONG_DATA_DIR: path.join(dir, 'data'),
        ARMSTRONG_CLAUDE: `${quote(process.execPath)} ${quote(path.join(dir, real ? 'real-claude.mjs' : 'stand-in-claude.mjs'))}`,
        CLAUDE_CONFIG_DIR: path.join(dir, 'claude'),
      },
    });
    const ended = new Promise((resolve) => child.on('exit', resolve));
    const late = setTimeout(() => child.kill(), 300_000);
    await ended;
    clearTimeout(late);
    const result = fs.existsSync(report) ? JSON.parse(fs.readFileSync(report, 'utf8')) : { passed: [], failed: 'Armstrong closed without a report' };
    const left = strays();
    if (!fs.existsSync(path.join(dir, 'my skills', 'tidy-up', 'SKILL.md'))) result.failed = 'The chosen skills folder lost a file';
    if (left.length && !result.failed) result.failed = `Still running after closing: ${left.join(', ')}`;
    else if (!result.failed) result.passed.push('closing leaves nothing running');
    return result;
  }

  let failed = false;
  const said = [];
  for (const name of real ? ['The words of the real Claude'] : kind === 'check' ? ['First time', 'Opened again'] : ['The reading view', 'The reading view, opened again']) {
    const r = await open();
    said.push('', name, ...r.passed.map((p) => `  ok    ${p}`));
    if (r.failed) said.push(`  FAIL  ${r.failed}`);
    failed ||= !!r.failed;
    if (r.failed) break;
    if (kind === 'check') leaveOldNote();
  }
  if (failed) said.push('', `Left for a look: ${dir}`);
  else {
    // The system's own browser parts may hold on to their files for a while after the window is gone.
    for (let tries = 40; fs.existsSync(dir); tries--) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {
        if (!tries) { said.push('', `Could not be removed yet: ${dir}`); break; }
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }
  return { failed, said };
}

/** Everything the real Claude needs to open the conversation: a key that is none, and no way to the internet. */
function realClaude(dir) {
  const found = process.argv[4] ?? spawnSync(win ? 'where' : 'which', ['claude'], { encoding: 'utf8' }).stdout.trim().split(/\r?\n/)[0];
  if (!found) throw new Error('Claude is not on this computer. Give its place after "words".');
  const cwd = fs.realpathSync.native(path.join(dir, 'talking'));
  const [root, session, key] = [path.join(dir, 'claude'), crypto.randomUUID(), 'sk-ant-api03-sample-000'];
  let parentUuid = null;
  const lines = sample(cwd).lines.map((line) => {
    const uuid = crypto.randomUUID();
    const whole = { ...line, isSidechain: false, userType: 'external', entrypoint: 'cli', cwd, version: '2.1.358', sessionId: session, parentUuid, uuid };
    parentUuid = uuid;
    return JSON.stringify(whole);
  });
  const folder = path.join(root, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `${session}.jsonl`), `${lines.join('\n')}\n`);
  fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ tui: 'fullscreen', theme: 'dark', remoteControlAtStartup: false, autoUpdates: false }));
  const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true, allowedTools: [] };
  const places = [cwd, path.join(dir, 'talking')].flatMap((p) => [p, p.replaceAll('\\', '/')]);
  fs.writeFileSync(path.join(root, '.claude.json'), JSON.stringify({
    hasCompletedOnboarding: true, lastOnboardingVersion: '9.9.9', theme: 'dark', customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] }, projects: Object.fromEntries(places.map((p) => [p, trusted])),
  }));
  // Armstrong gives its shells a clean environment, so what this one needs is put there right before it starts.
  const nowhere = 'http://127.0.0.1:9';
  const env = { ANTHROPIC_API_KEY: key, HTTPS_PROXY: nowhere, HTTP_PROXY: nowhere, NO_PROXY: '127.0.0.1,localhost', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  fs.writeFileSync(path.join(dir, 'real-claude.mjs'), `import { spawnSync } from 'node:child_process';
const { status } = spawnSync(${JSON.stringify(found)}, process.argv.slice(2), { stdio: 'inherit', env: { ...process.env, ...${JSON.stringify(env)} } });
process.exit(status ?? 1);
`);
  return { session };
}

// Both at the same time, each with its own program. `node test/app.mjs <program> reading` does only one.
const kinds = process.argv[3] ? [process.argv[3]] : ['check', 'reading'];
const all = await Promise.all(kinds.map(check));
for (const { said } of all) console.log(said.join('\n'));
process.exit(all.some((r) => r.failed) ? 1 : 0);
