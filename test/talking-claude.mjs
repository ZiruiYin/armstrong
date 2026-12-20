// The stand-in again, now with a screen like Claude's own: a box to type in, a list of commands, questions
// and screens of its own. It also writes the same files and reports at the same web addresses.
// What it does with a message: "run", "edit", "ask", "plan", "long", "request", "recap", "many", "markdown" and "crash" begin with that word. The rest it answers.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';

const COMMANDS = [
  ['add-dir', 'Add a working directory', '<path>'], ['clear', 'Start a new session with empty context', '', 'reset', 'new'], ['compact', 'Free up context'],
  ['context', 'Show what fills the context'], ['cloud', 'Work in the cloud'], ['effort', 'Set how long Claude thinks'], ['exit', 'Leave'],
  ['model', 'Set the model', '<model>'], ['release-kit:ship', '(release-kit) Ship it, at no cost to you'], ['usage', 'Show what you used', '', 'cost'], ['write-tests', 'Writes tests.'],
];
const MODES = ['⏸ manual mode', '⏵⏵ accept edits', '⏸ plan mode'];
/** Not with `fetch`: about once in a thousand runs, that ends Node 24 on Windows without a word (3221226505). This does too, but five times less. */
const post = (url, body, signal) => new Promise((resolve, reject) => {
  const ask = http.request(url, { method: 'POST', agent: false, signal, headers: { 'Content-Length': Buffer.byteLength(body) } }, (r) => {
    let text = '';
    r.setEncoding('utf8').on('data', (d) => { text += d; }).on('end', () => resolve(text)).on('error', reject);
  });
  ask.on('error', reject).end(body);
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Other programs hear less about the commands than its own list says. */
export const hints = () => COMMANDS.filter(([n]) => n !== 'cloud').map(([name, description, argumentHint = '', ...aliases]) => ({ name, description, argumentHint, ...(aliases.length ? { aliases } : {}) }));

export function talk({ session, newSession, file, report, leave, settings, earlier }) {
  const out = process.stdout;
  const urls = (event) => (settings.hooks?.[event] ?? []).flatMap((m) => m.hooks.map((h) => h.url));
  let input = '';
  let pasted = [];
  let log = [];
  let mode = 0;
  let doing = null; // The word above its box while it works.
  let dialog = null; // { head, choices, pick }
  let own = null; // A screen of its own.
  let menu = -1;
  let queue = [];
  let stopped = false;
  let begun = false;
  let last = null;

  const note = (line, chain = true) => {
    const uuid = crypto.randomUUID();
    fs.appendFileSync(file(), `${JSON.stringify({ ...(chain ? { parentUuid: last, uuid } : {}), type: line.type, timestamp: new Date().toISOString(), sessionId: session(), cwd: process.cwd(), ...line })}\n`);
    if (chain) last = uuid;
  };
  /** Tells what it does, and waits for the answer. Gives nothing when it was cut off. */
  const tell = async (event, more, signal) => {
    let said = null;
    for (const url of urls(event)) {
      const body = JSON.stringify({ hook_event_name: event, session_id: session(), cwd: process.cwd(), permission_mode: 'default', effort: { level: 'medium' }, ...more });
      said = await post(url, body, signal).then((t) => (t ? JSON.parse(t) : null)).catch(() => null);
    }
    return said;
  };

  for (const l of earlier) {
    last = l.uuid ?? last;
    if (l.type === 'user' && typeof l.message.content === 'string') log.push(`> ${l.message.content}`);
  }

  /* ---------- Its screen ---------- */

  const fits = () => { const q = input.slice(1).toLowerCase(); return COMMANDS.filter(([n, , , ...also]) => [n, ...also].some((x) => x.includes(q))); };
  const showsList = () => /^\/\S*$/.test(input) && menu >= 0;
  function draw() {
    const { columns: wide, rows: high } = out;
    const rows = [' ▐▛███▛█   Claude Code v9.9.9', '▝▜██████▀  Haiku 5.5 · Claude Max', `  ▝▝ ▝▝    ${process.cwd()}`, '', ...log.flatMap((l) => l.split('\n')).map((l) => l.slice(0, wide - 12)), '']; // Some letters are two places wide.
    if (own) rows.push('▔'.repeat(wide - 1), ...own);
    else if (dialog) rows.push('─'.repeat(wide - 1), ...dialog.head, ...dialog.choices.map((c, i) => ` ${i ? ' ' : '❯'} ${i + 1}. ${c}`), '', ' Esc to cancel · Tab to amend');
    else {
      if (doing) rows.push(`✻ ${doing}… (1s · ↓ 12 tokens)`, '');
      if (showsList()) {
        const all = fits();
        const from = Math.max(0, Math.min(menu - 2, all.length - 5));
        rows.push(...all.slice(from, from + 5).map(([n, about], i) => `  ${from + i === menu ? '❯' : ' '} /${n.padEnd(30)} ${about}`));
      }
      const typed = input.split('\n').flatMap((l) => { const cut = []; for (let i = 0; i === 0 || i < l.length; i += wide - 3) cut.push(l.slice(i, i + wide - 3)); return cut; });
      rows.push('─'.repeat(wide - 1), ...(input ? typed.map((l, i) => `${i ? ' ' : '❯'} ${l}`) : ['❯ \x1b[2mTry "fix the tests"\x1b[22m']), '─'.repeat(wide - 1));
      rows.push(`  ${MODES[mode]} on${doing ? ' · esc to interrupt' : ' · ? for shortcuts'}`);
    }
    out.write(`\x1b[?2026h\x1b[?25l${rows.slice(-high + 1).map((r, i) => `\x1b[${i + 1};1H\x1b[2K${r}`).join('')}\x1b[J\x1b[?2026l`);
  }

  /* ---------- What it does ---------- */

  const result = (id, content, toolUseResult, is_error) => note({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] }, toolUseResult });
  const uses = (id, name, inputs) => note({ type: 'assistant', message: { role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'tool_use', id, name, input: inputs }] } });

  /** Its own question, and the same question at the web address. The first answer counts. Null is no. */
  async function may(name, inputs, head, choices) {
    report('waiting');
    const cut = new AbortController();
    let pick;
    const here = new Promise((r) => { pick = r; });
    dialog = { head, choices, pick: (n) => pick(n) };
    draw();
    const there = tell('PermissionRequest', { tool_name: name, tool_input: inputs }, cut.signal).then((r) => r?.hookSpecificOutput?.decision);
    const said = await Promise.race([here, there.then((d) => (d ? { allow: d.updatedInput ?? inputs } : here))]);
    dialog = null;
    const no = said === null || (typeof said === 'number' && /^No/.test(choices[said]));
    // As the real one: it only hangs up after a no.
    if (no) cut.abort();
    report('busy');
    draw();
    return no ? null : { n: said, inputs: said.allow ?? inputs };
  }

  async function step(name, inputs, ask, done) {
    const id = `toolu_${crypto.randomUUID().slice(0, 8)}`;
    await tell('PreToolUse', { tool_name: name, tool_input: inputs, tool_use_id: id });
    uses(id, name, inputs);
    const yes = ask ? await may(name, inputs, ...ask) : { inputs };
    if (!yes) {
      result(id, 'The user doesn\'t want to proceed with this tool use.', 'User rejected tool use', true);
      note({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } });
      return null;
    }
    await wait(ask ? 50 : 700);
    const [text, value] = done(yes.inputs);
    await tell('PostToolUse', { tool_name: name, tool_input: yes.inputs, tool_response: value, tool_use_id: id });
    result(id, text, value);
    return yes.inputs;
  }

  async function say(text) {
    begun = true;
    const id = crypto.randomUUID();
    const parts = text.split(/(?<=\n)/);
    for (const [index, delta] of parts.entries()) await tell('MessageDisplay', { message_id: id, index, delta, final: index === parts.length - 1 });
    log.push(`● ${text}`);
    draw();
    await wait(150);
    note({ type: 'assistant', message: { role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text }] } });
  }

  const file1 = `${fs.realpathSync.native(process.cwd())}/notes.txt`;
  async function answer(text) {
    const word = /^\w+/.exec(text)?.[0];
    if (word === 'run') {
      const command = text.slice(4);
      const ran = await step('Bash', { command, description: 'What it is for' }, / ask$/.test(text) && [['Bash command', '', `   ${command}`, '   What it is for', '', ' Do you want to proceed?'], ['Yes', 'Yes, and don\'t ask again for this command', 'No']], () => ['one\ntwo', { stdout: 'one\ntwo', stderr: '' }]);
      if (ran) await say('It ran.');
    } else if (word === 'edit') {
      const inputs = { file_path: file1, old_string: 'old words', new_string: 'new words' };
      const hunk = { oldStart: 3, oldLines: 2, newStart: 3, newLines: 2, lines: [' kept', '-old words', '+new words'] };
      if (await step('Edit', inputs, [['Edit file', ' notes.txt', '╌'.repeat(30), ' 4 -old words', ' 4 +new words', '╌'.repeat(30), ' Do you want to make this edit to notes.txt?'], ['Yes', 'Yes, allow all edits during this session (shift+tab)', 'No']], () => ['Updated', { filePath: file1, structuredPatch: [hunk] }])) await say('Changed.');
    } else if (word === 'ask') {
      const questions = [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red', description: 'Warm' }, { label: 'Blue', description: 'Cool' }] }, { question: 'Which fruits?', header: 'Fruits', multiSelect: true, options: [{ label: 'Apple', description: 'Crisp' }, { label: 'Pear', description: 'Soft' }, { label: 'Plum', description: 'Dark' }] }];
      const said = await step('AskUserQuestion', { questions }, [[' ☐ Colour', '', 'Which colour?', ''], ['Red', 'Blue', 'Type something else']], (i) => ['Your questions have been answered', { questions, answers: i.answers }]);
      if (said) await say(`You chose ${JSON.stringify(said.answers)}`);
    } else if (word === 'plan') {
      const plan = '# The plan\n\n1. First\n2. Then\n';
      if (await step('ExitPlanMode', { plan }, [[' Ready to code?', '', ' Here is Claude\'s plan:', '', ' Would you like to proceed?'], ['Yes, and use auto mode', 'Yes, manually approve edits', 'Tell Claude what to change']], () => ['User has approved your plan.', { plan, isAgent: false }])) await say('I will begin.');
    } else if (word === 'long') {
      await wait(60);
      for (let i = 0; i < 50 && !stopped; i++) await wait(100);
    } else if (word === 'request') {
      // Claude writes this down again and again.
      for (let i = 0; i < 2; i++) note({ type: 'pr-link', prNumber: 12, prUrl: 'https://github.com/a/b/pull/12', prRepository: 'a/b' }, false);
      await say('Made it.');
    } else if (word === 'recap') {
      await say('That was it.');
      note({ type: 'system', subtype: 'away_summary', content: 'You asked for a thing, and it is done. (turn off recaps in /config)' });
    } else if (word === 'many') {
      // A long conversation, more than is read at first.
      for (let i = 0; i < 300; i++) {
        note({ type: 'user', message: { role: 'user', content: `question ${i}` } });
        note({ type: 'assistant', message: { role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: `reply ${i} ${'and so on '.repeat(800)}` }] } });
      }
      await say('So many.');
    } else if (word === 'markdown') await say('## A heading\n\nSome **bold** words and `code`.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```js\nconst one = 1;\n```\n');
    else await say(`HEARD ${JSON.stringify(text)}`);
  }

  async function message(text, more = []) {
    const before = last;
    const at = log.length;
    const began = Date.now();
    stopped = begun = false;
    doing = 'Pondering';
    log.push(`> ${text}`);
    report('busy');
    draw();
    if (text === 'crash') process.kill(process.pid, 'SIGKILL'); // It leaves its note behind, and says nothing.
    await tell('UserPromptSubmit', { prompt: text });
    note({ type: 'user', message: { role: 'user', content: more.length ? [{ type: 'text', text }, ...more] : text } });
    note({ type: 'ai-title', aiTitle: `About ${text.slice(0, 20)}` }, false);
    await answer(text);
    doing = null;
    if (stopped && !begun) {
      // Nothing was said yet: the message comes back, and the next one goes on from before it.
      log = log.slice(0, at);
      last = before;
      input = text;
    } else {
      note({ type: 'system', subtype: 'turn_duration', durationMs: Date.now() - began });
      await tell('Stop', {});
    }
    report('idle');
    draw();
    const next = queue.shift();
    if (next === undefined) return;
    note({ type: 'queue-operation', operation: 'dequeue' }, false);
    await message(next);
  }

  const command = (name, args, said) => {
    note({ type: 'system', subtype: 'local_command', content: `<command-name>/${name}</command-name>\n<command-args>${args}</command-args>` });
    if (said) note({ type: 'system', subtype: 'local_command', content: `<local-command-stdout>${said}</local-command-stdout>` });
    log.push(`> /${name} ${args}`.trimEnd(), ...(said ? [`  ⎿  ${said}`] : []));
  };

  async function submit() {
    let text = input.trim();
    // Its list is open: Enter takes the marked one.
    if (showsList() && fits()[menu]) text = `/${fits()[menu][0]}`;
    input = '';
    menu = -1;
    pasted.forEach((p, i) => { text = text.replace(`[Pasted text #${i + 1} +${p.split('\n').length} lines]`, `<pasted_content id="p${i}">\n${p}\n</pasted_content id="p${i}">`); });
    pasted = [];
    if (!text) return draw();
    const [, name, args = ''] = /^\/(\S+) ?(.*)$/s.exec(text) ?? [];
    if (name === 'exit') return leave();
    if (name === 'clear') {
      newSession();
      last = null;
      log = [];
      command('clear', '');
    } else if (name === 'model' && !args) own = [' Select model', '', ' ❯ 1. Default', '   2. Haiku', '', ' Enter to confirm · Esc to exit'];
    else if (name) command(name, args, COMMANDS.some(([n]) => n === name) ? `Done with ${name} ${args}`.trim() : `Unknown command: /${name}`);
    else if (text[0] === '!') {
      const ran = spawnSync(text.slice(1), { shell: true, encoding: 'utf8' });
      note({ type: 'user', message: { role: 'user', content: `<bash-input>${text.slice(1)}</bash-input>` } });
      note({ type: 'user', message: { role: 'user', content: `<bash-stdout>${ran.stdout}</bash-stdout><bash-stderr>${ran.stderr}</bash-stderr>` } });
    } else if (doing) {
      queue.push(text);
      note({ type: 'queue-operation', operation: 'enqueue', content: text }, false);
    } else return void message(text);
    draw();
  }

  /* ---------- Its keys ---------- */

  function key(k) {
    if (own) {
      if (k === '\x1b') { own = null; command('model', '', 'Kept model as `Haiku 5.5`'); }
    } else if (dialog) {
      if (k === '\x1b') dialog.pick(null);
      else if (dialog.choices[k - 1]) dialog.pick(k - 1);
    } else if (k === '\x1b') {
      if (doing) stopped = true;
    } else if (k === '\x1b[Z') mode = (mode + 1) % 3;
    else if (k === '\x1b[A' || k === '\x1b[B') {
      if (showsList()) menu = Math.max(0, Math.min(fits().length - 1, menu + (k === '\x1b[A' ? -1 : 1)));
      else if (k === '\x1b[A' && queue.length && !input) {
        for (const q of queue) note({ type: 'queue-operation', operation: 'popAll', content: q }, false);
        input = queue.join('\n');
        queue = [];
      }
    } else if (k === '\r') {
      // A backslash at the end makes a new line, as in Claude.
      if (input.endsWith('\\')) input = `${input.slice(0, -1)}\n`;
      else return void submit();
    } else if (k === '\x7f') input = input.slice(0, -1);
    else if (k === '\n' || k >= ' ') {
      input += k;
      menu = /^\/\S*$/.test(input) ? 0 : -1;
    }
    draw();
  }
  function paste(text) {
    if (text.length > 800 || text.split('\n').length > 4) {
      pasted.push(text);
      input += `[Pasted text #${pasted.length} +${text.split('\n').length} lines]`;
    } else input += text;
    menu = -1;
    draw();
  }

  let buffer = '';
  let alone;
  const read = (all) => {
    clearTimeout(alone);
    for (;;) {
      const found = /^(?:\x1b\[200~([\s\S]*?)\x1b\[201~|(\x1b\[[\d;?]*[A-Za-z~]|\x1bO.|\x1b(?=\x1b)|[^\x1b]))/.exec(buffer);
      if (!found) break;
      buffer = buffer.slice(found[0].length);
      if (found[1] !== undefined) paste(found[1].replace(/\r\n?/g, '\n'));
      else key(found[2]);
    }
    if (buffer === '\x1b' && all) { buffer = ''; key('\x1b'); }
    // The rest of a key may still come. Esc itself has no rest.
    else if (buffer === '\x1b') alone = setTimeout(read, 40, true);
  };
  process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (data) => { buffer += data; read(false); });
  process.stdin.on('end', leave);
  out.on('resize', () => setTimeout(draw, 80));
  out.write('\x1b[?2004h\x1b[2J');
  draw();
  report('idle');
}
