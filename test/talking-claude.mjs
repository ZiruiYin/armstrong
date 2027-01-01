// The stand-in again, now with a screen like Claude's own: a box to type in, a list of commands, questions
// and screens of its own. It also writes the same files and reports at the same web addresses.
// What it does with a message: "run", "auto", "retry", "helper", "words", "edit", "ask", "plan", "long", "longer", "request", "recap", "many", "markdown", "flow" and "crash" begin with that word. The rest it answers.
// It has a side chat too (/btw), with Claude's keys: Ctrl+X Tab to go in and out, Ctrl+X X to close, Esc to hide.
// While it asks for permission its box is away. It comes back for two words or more, at once, if no other key came before.
// As in full screen, the first one is a column at the right. The next one is a frame above its box, and so on.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { sample } from './words.mjs';

const COMMANDS = [
  ['add-dir', 'Add a working directory', '<path>'], ['btw', 'Ask a quick side question', '<question>'], ['clear', 'Start a new session with empty context', '', 'reset', 'new'], ['compact', 'Free up context'],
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
  const here = fs.realpathSync.native(process.cwd()); // Claude follows links.
  const out = process.stdout;
  const urls = (event) => (settings.hooks?.[event] ?? []).flatMap((m) => m.hooks.map((h) => h.url));
  let input = '';
  let pasted = [];
  let log = [];
  let mode = 0;
  let doing = null; // The word above its box while it works.
  let line = null; // Another line in the place of that one, such as that it tries again.
  let running = null; // A command that runs: its rows.
  let helpers = []; // The rows below its box.
  let dialog = null; // { head, choices, pick }, and `at` when its choices have no numbers. `permits`, `touched`, and `typing` when its box is back.
  let own = null; // A screen of its own.
  const agents = [' THE LIST OF AGENTS', '', ' Esc to go back'];
  let menu = -1;
  let queue = [];
  let stopped = false;
  let begun = false;
  let last = null;
  /** The side chat: its threads, the one shown, and if the cursor is there. */
  let side = null; // { threads: [{ title, log, asked }], at, focused, hidden, answering, input, column }
  let sides = 0;
  let chord = false;

  const note = (line, chain = true) => {
    const uuid = crypto.randomUUID();
    fs.appendFileSync(file(), `${JSON.stringify({ ...(chain ? { parentUuid: last, uuid } : {}), type: line.type, timestamp: new Date().toISOString(), sessionId: session(), cwd: here, ...line })}\n`);
    if (chain) last = uuid;
  };
  /** Tells what it does, and waits for the answer. Gives nothing when it was cut off. */
  const tell = async (event, more, signal) => {
    let said = null;
    for (const url of urls(event)) {
      const body = JSON.stringify({ hook_event_name: event, session_id: session(), cwd: here, permission_mode: 'default', effort: { level: 'medium' }, ...more });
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
    // Its question comes back a moment after its box is empty.
    if (dialog?.typing && !input && !side?.focused) {
      clearTimeout(dialog.back);
      dialog.back = setTimeout((d) => {
        if (d !== dialog || input || side?.focused) return;
        d.typing = false;
        draw();
      }, 400, dialog);
    }
    const { columns: wide, rows: high } = out;
    const rows = [' ▐▛███▛█   Claude Code v9.9.9', '▝▜██████▀  Haiku 5.5 · Claude Max', `  ▝▝ ▝▝    ${process.cwd()}`, '', ...log.flatMap((l) => l.split('\n')).map((l) => l.slice(0, wide - 12)), '']; // Some letters are two places wide.
    if (own) rows.push('▔'.repeat(wide - 1), ...own);
    else if (dialog) rows.push('─'.repeat(wide - 1), ...dialog.head, ...dialog.choices.map((c, i) => ` ${!dialog.typing && i === (dialog.at ?? 0) ? '❯' : ' '} ${dialog.at === undefined ? `${i + 1}. ` : ''}${c}${dialog.words && /^Type/.test(c) ? `: ${dialog.words}` : ''}`), '', dialog.typing ? side?.focused && !input ? '  Waiting for your answer… · esc to go back' : '  Send or clear your message to answer · ctrl+s to stash' : dialog.permits ? ' tab to amend · esc to cancel' : ' ↑/↓ to navigate · enter to select · esc to cancel');
    if (!own && (!dialog || dialog.typing)) {
      if (running && !dialog) rows.push(...running, '');
      if (doing && !dialog) rows.push(line ?? `✻ ${doing}… (1s · ↓ 12 tokens)`, '');
      if (side && !side.hidden && !side.column) rows.push(...sideRows(wide - 1), '');
      if (showsList()) {
        const all = fits();
        const from = Math.max(0, Math.min(menu - 2, all.length - 5));
        rows.push(...all.slice(from, from + 5).map(([n, about], i) => `  ${from + i === menu ? '❯' : ' '} /${n.padEnd(30)} ${about}`));
      }
      const typed = input.split('\n').flatMap((l) => { const cut = []; for (let i = 0; i === 0 || i < l.length; i += wide - 3) cut.push(l.slice(i, i + wide - 3)); return cut; });
      boxAt = rows.length;
      rows.push('─'.repeat(wide - 1), ...(input ? typed.map((l, i) => `${i ? ' ' : '❯'} ${l}`) : ['❯ \x1b[2mTry "fix the tests"\x1b[22m']), '─'.repeat(wide - 1));
      // As in Claude: the cursor is in the side chat, so Esc does not stop the work.
      rows.push(`  ${MODES[mode]} on${doing && !side?.focused ? ' · esc to interrupt' : doing ? '' : ' · ? for shortcuts'}`);
      if (helpers.length) rows.push('', '  ● main', ...helpers.map((h) => `  ${process.platform === 'win32' ? '( )' : '◯'} ${h}`));
    }
    let shown = rows.slice(-high + 1);
    // Beside the conversation, from the top down to its box.
    const top = boxAt - (rows.length - shown.length);
    if (side?.column && !side.hidden && !own && (!dialog || dialog.typing) && top > 4) {
      const left = Math.floor(wide * 0.55);
      const pane = columnRows(top, wide - left - 2);
      shown = shown.map((r, i) => (i < top ? `${r.slice(0, left - 1).padEnd(left)}│${pane[i]}` : r));
    }
    boxAt = -1;
    out.write(`\x1b[?2026h\x1b[?25l${shown.map((r, i) => `\x1b[${i + 1};1H\x1b[2K${r}`).join('')}\x1b[J\x1b[?2026l`);
  }

  let boxAt = -1;
  function columnRows(high, wide) {
    const thread = side.threads[side.at];
    const head = [`${side.threads.length > 1 ? ` ${side.threads.map((t) => t.title).join('   ')}` : ''}`.slice(0, wide - 3).padEnd(wide - 2) + '✕', ...thread.log.map((l) => ` ${l}`), ...(side.answering ? [' * Answering…'] : [])];
    const foot = ['─'.repeat(wide), ` ❯ ${side.input || 'Ask a side question ⏎'}`, '─'.repeat(wide), `   ${sideHint()}`, ''];
    const all = head.length + foot.length > high ? [...head.slice(0, high - foot.length), ...foot] : [...head, ...Array(high - head.length - foot.length).fill(''), ...foot];
    return all.map((r) => r.slice(0, wide).padEnd(wide));
  }
  const sideHint = () => (!side.focused && !dialog?.fresh ? 'ctrl+x tab to type here · /btw to hide' : side.answering ? 'esc to stop · ctrl+x x to close' : 'esc to go back · ctrl+x c/f/s to copy/fork/send');

  function sideRows(wide) {
    const row = (t) => `│ ${t.slice(0, wide - 4).padEnd(wide - 4)} │`;
    const thread = side.threads[side.at];
    return [
      `╭${'─'.repeat(wide - 4)}✕─╮`,
      ...(side.threads.length > 1 ? [row(side.threads.map((t) => t.title).join('   '))] : []),
      ...thread.log.map(row),
      ...(side.answering ? [row('* Answering…')] : []),
      row('─'.repeat(wide - 6)),
      row(`❯ ${side.input || 'Ask a side question ⏎'}`),
      row(`  ${sideHint()}`),
      `╰${'─'.repeat(wide - 2)}╯`,
    ];
  }

  /** A side question: it knows the conversation, and what was asked before in the same thread. */
  async function sideAnswer(thread, question) {
    side.answering = true;
    thread.log.push(`❯ ${question}`);
    draw();
    const agent = `side${crypto.randomUUID().slice(0, 8)}`;
    // Claude names a new thread with a helper of its own. That one says nothing.
    if (!thread.asked.length) await tell('SubagentStop', { agent_id: `name${agent}`, agent_type: '' });
    await wait(300);
    if (/notes/.test(question)) {
      const id = `toolu_${crypto.randomUUID().slice(0, 8)}`;
      await tell('PreToolUse', { agent_id: agent, tool_name: 'Read', tool_input: { file_path: file1 }, tool_use_id: id });
      await wait(400);
      await tell('PostToolUse', { agent_id: agent, tool_name: 'Read', tool_input: { file_path: file1 }, tool_response: { type: 'text', file: { filePath: file1, content: 'kept\nold words\n', numLines: 2, startLine: 1, totalLines: 2 } }, tool_use_id: id });
    }
    await wait(/slowly/.test(question) ? 2500 : 300);
    const text = `SIDE ${JSON.stringify(question)} knows ${JSON.stringify(thread.asked)} and **${log.filter((l) => l.startsWith('> ')).length} messages**`;
    thread.asked.push(question);
    if (!side?.threads.includes(thread)) return;
    side.answering = false;
    thread.log.push(`● ${text.replaceAll('**', '')}`);
    draw();
    await tell('SubagentStop', { agent_id: agent, agent_type: '', last_assistant_message: text });
  }

  function btw(question) {
    if (!question) {
      if (side) side.hidden = !side.hidden;
      side && (side.focused = !side.hidden);
      return draw();
    }
    side ??= { threads: [], at: 0, focused: true, hidden: false, answering: false, input: '', column: sides++ % 2 === 0 };
    const thread = { title: question.split(' ').slice(0, 3).join(' '), log: [], asked: [] };
    side.threads.push(thread);
    Object.assign(side, { at: side.threads.length - 1, focused: !dialog, hidden: false, input: '' });
    void sideAnswer(thread, question);
  }

  /** Keys while the cursor is in the side chat. */
  function sideKey(k) {
    if (k === '\x1b') {
      if (side.answering) side.answering = false;
      else Object.assign(side, { hidden: true, focused: false });
    } else if (k === '\r') {
      const q = side.input.trim();
      side.input = '';
      if (q && !side.answering) void sideAnswer(side.threads[side.at], q);
    } else if (k === '\x7f') side.input = side.input.slice(0, -1);
    else if (k >= ' ') side.input += k;
    draw();
  }

  /** Ctrl+X and the next key. */
  function sideChord(k) {
    if (!side || side.hidden) return;
    if (k === '\t') side.focused = !side.focused;
    else if (k === 'x' && side.focused) {
      side.threads.splice(side.at, 1);
      if (!side.threads.length) side = null;
      else Object.assign(side, { at: side.threads.length - 1, focused: false, answering: false });
    }
    draw();
  }

  /* ---------- What it does ---------- */

  const result = (id, content, toolUseResult, is_error, more = {}) => note({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] }, toolUseResult, ...more });
  const uses = (id, name, inputs) => note({ type: 'assistant', message: { role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'tool_use', id, name, input: inputs }] } });

  /** Its own question, and the same question at the web address. The first answer counts. Null is no. */
  async function may(name, inputs, head, choices, at) {
    report('waiting');
    const cut = new AbortController();
    let pick;
    const here = new Promise((r) => { pick = r; });
    dialog = { head, choices, at, pick: (n) => pick(n), permits: /^ Do you want to /.test(head.at(-1)) };
    // It waits behind what is typed.
    if (input || side?.focused) dialog.typing = dialog.opened = true;
    draw();
    // Its screen can be ahead of what it tells.
    if (/ late /.test(inputs.command)) await wait(200);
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
    let yes = ask ? await may(name, inputs, ...ask) : { inputs };
    // A slow command can still be stopped after a yes. To the real one that is the same as a no.
    if (yes && /^slow /.test(inputs.command)) {
      for (let i = 0; i < 25 && !stopped; i++) await wait(100);
      if (stopped) yes = null;
    }
    if (!yes) {
      result(id, 'The user doesn\'t want to proceed with this tool use. STOP what you are doing and wait for the user to tell you how to proceed.', 'User rejected tool use', true, { toolDenialKind: 'user-rejected', toolDenialBeforeRun: true, toolDenialByPerson: true });
      note({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } });
      return null;
    }
    // Claude calls it by another name while it runs, and counts.
    if (name === 'Bash' && !ask) {
      running = ['● Testing it all · 2s', `  ⎿  $ ${inputs.command} (3s · 3 lines)`, '     (ctrl+b to run in background)'];
      draw();
    }
    await wait(ask ? 50 : 700);
    running = null;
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

  /* ---------- Its workflows: the same files, notices and question as the real ones ---------- */

  /** What the last agent of a phase waits for: that you say so. */
  let goOn = null;
  let flows = 0;
  let flowsGoing = 0;
  async function flow(asks) {
    const [run, task] = [`wf_test-${++flows}${crypto.randomUUID().slice(0, 4)}`, `w${crypto.randomUUID().slice(0, 8)}`];
    const script = `// Counts.\nexport const meta = { name: 'count-fruit', description: 'Counts the fruit', phases: [{ title: 'Look', detail: 'one agent per fruit' }, { title: 'Sum up' }] }\n`;
    const home = file().replace(/\.jsonl$/, '');
    const agents = `${home}/subagents/workflows/${run}`;
    const began = Date.now();
    const seen = [];
    const jot = (line) => fs.appendFileSync(`${agents}/journal.jsonl`, `${JSON.stringify(line)}\n`);
    const starts = (label, phase) => {
      const agent = { type: 'workflow_agent', label, phaseTitle: phase, agentId: `a${crypto.randomUUID().slice(0, 8)}`, model: 'claude-haiku-5-5', state: 'progress', startedAt: Date.now(), promptPreview: `Look at ${label}`, tokens: 1200, key: `v2:${label}` };
      seen.push(agent);
      jot({ type: 'started', key: agent.key, agentId: agent.agentId, label, phase });
      fs.writeFileSync(`${agents}/agent-${agent.agentId}.jsonl`, `${JSON.stringify({ type: 'user', message: { role: 'user', content: `[Workflow harness — computed task] The computed task text follows:\n  Look at ${label},\n  all of it.` } })}\n${JSON.stringify({ type: 'assistant', message: { model: 'claude-haiku-5-5', usage: { input_tokens: 200, cache_read_input_tokens: 1000, output_tokens: 5 }, content: [] } })}\n`);
      return agent;
    };
    const ends = (agent, said) => {
      Object.assign(agent, { state: 'done', resultPreview: said, durationMs: Date.now() - agent.startedAt });
      jot({ type: 'result', key: agent.key, agentId: agent.agentId, result: said });
    };
    // As the real one, in as many lines as it needs.
    const warning = ['  Dynamic'];
    for (const word of 'workflows can use a lot of tokens quickly by running many subagents in parallel — which counts against your usage limit. Stop a running workflow at any time with /workflows, or disable dynamic workflows in /config.'.split(' ')) {
      if (`${warning.at(-1)} ${word}`.length > out.columns - 6) warning.push(`  ${word}`);
      else warning[warning.length - 1] += ` ${word}`;
    }
    const ask = [[' Run a dynamic workflow?', '', '  Counts the fruit', '', '  Phases:', '    1. Look — one agent per fruit', '    2. Sum up', '', ...warning, ''], ['Yes, run it', 'View raw script', 'No']];
    const ran = await step('Workflow', { script }, asks && ask, () => {
      fs.mkdirSync(agents, { recursive: true });
      jot({ type: 'launched' });
      return ['Workflow launched in background.', { status: 'async_launched', taskId: task, taskType: 'local_workflow', workflowName: 'count-fruit', runId: run, summary: 'Counts the fruit', transcriptDir: agents, scriptPath: '' }];
    });
    if (!ran) return;
    flowsGoing++;
    void (async () => {
      const [apple, pear] = [starts('look:apple', 'Look'), starts('look:pear', 'Look')];
      ends(apple, 'An apple is red.');
      await new Promise((r) => { goOn = r; });
      ends(pear, 'A pear is green.');
      const sum = starts('sum', 'Sum up');
      await new Promise((r) => { goOn = r; });
      ends(sum, 'Two kinds of fruit.');
      fs.mkdirSync(`${home}/workflows`, { recursive: true });
      fs.writeFileSync(`${home}/workflows/${run}.json`, JSON.stringify({ runId: run, taskId: task, status: 'completed', workflowName: 'count-fruit', summary: 'Counts the fruit', startTime: began, durationMs: Date.now() - began, totalTokens: 3600, phases: [{ title: 'Look', detail: 'one agent per fruit' }, { title: 'Sum up' }], workflowProgress: seen }));
      flowsGoing--;
      const told = `<task-notification>\n<task-id>${task}</task-id>\n<status>completed</status>\n<summary>Dynamic workflow "Counts the fruit" completed</summary>\n<result>"There are **two** kinds."</result>\n<usage><duration_ms>8400</duration_ms></usage>\n<diagnostics>${agents}/journal.jsonl</diagnostics>\n</task-notification>`;
      if (!doing) return void message(told);
      queue.push(told);
      note({ type: 'queue-operation', operation: 'enqueue', content: told }, false);
    })();
    await say('Started it.');
  }

  const file1 = `${here}/notes.txt`;
  async function answer(text) {
    const word = /^\w+/.exec(text)?.[0];
    if (text.startsWith('<task-notification>')) await say(text.includes('Agent "') ? 'The helper is done.' : 'The workflow is done.');
    else if (word === 'flow') await flow(/ ask$/.test(text));
    else if (text === 'go on') {
      await say('Going on.');
      goOn?.();
    } else if (word === 'run') {
      const command = text.slice(4);
      const ran = await step('Bash', { command, description: 'What it is for' }, / ask$/.test(text) && [['Bash command', '', `   ${command}`, '   What it is for', '', ' Do you want to proceed?'], ['Yes', 'Yes, and don\'t ask again for this command', 'No']], () => ['one\ntwo', { stdout: 'one\ntwo', stderr: '' }]);
      if (ran) await say('It ran.');
    } else if (word === 'auto') {
      // In auto mode, when its check does not work, its question has no numbers, and No is marked.
      const command = text.slice(5);
      const cut = '╌'.repeat(40);
      const head = [' Bash command', ' What it is for', '', cut, ` ${command}`, cut, '', ' Auto mode can\'t check actions in this session, so this one needs your approval', '', ' Do you want to proceed?'];
      if (await step('Bash', { command, description: 'What it is for' }, [head, ['No', 'Yes'], 0], () => ['ok', { stdout: 'ok', stderr: '' }])) await say('It ran after all.');
    } else if (word === 'retry') {
      line = '✻ API error · retrying in 1s · attempt 1/10';
      draw();
      await wait(1500);
      line = null;
      await say('Back again.');
    } else if (word === 'helper') {
      await step('Agent', { description: 'Look around', prompt: 'Look at all of it', subagent_type: 'Explore', run_in_background: true }, null, () => ['Async agent launched successfully.', { isAsync: true, status: 'async_launched', agentId: 'a1', description: 'Look around' }]);
      helpers = ['Explore          Look around                    0s · ↑ 1.2k tokens'];
      void new Promise((r) => { goOn = r; }).then(() => {
        helpers = [];
        const told = '<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<summary>Agent "Look around" finished</summary>\n<result>All **fine**.</result>\n<usage><duration_ms>8400</duration_ms></usage>\n</task-notification>';
        queue.push(told);
        note({ type: 'queue-operation', operation: 'enqueue', content: told }, false);
      });
      await say('It looks.');
    } else if (word === 'reports') {
      // One helper reports while Claude is busy, and another one reads a page for it.
      const from = (agentId, name, said, more) => {
        const body = `[Subagent hand-back] The text below is the final report of a subagent this session delegated to. The report follows:\n  ${said}`;
        const prompt = `<agent-message from="${agentId}">\n${body}\n</agent-message>`;
        const origin = { kind: 'peer', from: agentId, senderTaskId: agentId, name, body, handback: true, handbackReportText: said, ...more };
        note({ type: 'queue-operation', operation: 'enqueue', content: prompt }, false);
        return () => takes(prompt, origin);
      };
      const takes = (prompt, origin) => {
        note({ type: 'queue-operation', operation: 'remove', content: prompt }, false);
        note({ type: 'attachment', attachment: { type: 'queued_command', prompt, commandMode: 'prompt', origin } });
      };
      await step('Agent', { description: 'Count the pears', prompt: 'Count all of them', subagent_type: 'Explore', run_in_background: true }, null, () => ['Async agent launched successfully.', { isAsync: true, status: 'async_launched', agentId: 'a7', description: 'Count the pears' }]);
      const counted = from('a7', 'Explore', '**Three** pears.');
      // It stays busy until you say something as well.
      for (let i = 0; i < 600 && !queue.length && !stopped; i++) await wait(50);
      counted();
      for (const yours of queue.splice(0)) takes(yours, { kind: 'human' });
      const read = from('a8', 'web-fetch', 'Open at **nine**.', { webFetchReport: true });
      const elsewhere = ['This agent\'s report was delivered to you as a message from "a8" (its SubagentHandback call). Read it there; it is not repeated here.', '\n[Harness note, not part of the agent\'s report: WebFetch saved no files during this run.]'];
      await step('Agent', { description: 'Read the page', prompt: 'When is it open?', subagent_type: 'web-fetch' }, null, () => ['x', { status: 'completed', agentId: 'a8', agentType: 'web-fetch', handbackReport: { text: 'Open at **nine**.' }, content: elsewhere.map((text) => ({ type: 'text', text })), totalDurationMs: 13_017, totalTokens: 19_152, totalToolUseCount: 4 }]);
      read();
      await say('At nine, for three pears.');
    } else if (word === 'words') {
      for (const l of sample(here).lines) note(l);
      await say('All of them.');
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
      if (await step('ExitPlanMode', { plan }, [[' Ready to code?', '', ' Here is Claude\'s plan:', '', ' Would you like to proceed?'], ['Yes, and use auto mode', 'Yes, manually approve edits', 'Tell Claude what to change']], () => ['User has approved your plan.', { plan, isAgent: false, filePath: `${here}/plans/first.md` }])) await say('I will begin.');
    } else if (word === 'long' || word === 'longer') {
      await wait(60);
      for (let i = 0; i < (word === 'long' ? 50 : 300) && !stopped; i++) await wait(100);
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
      const waits = helpers.length ? '1 background agent' : flowsGoing ? `${flowsGoing} dynamic workflow${flowsGoing > 1 ? 's' : ''}` : '';
      log.push(waits ? `✻ Waiting for ${waits} to finish` : `✻ Baked for 1s · done 10:00 AM${/ behind$/.test(text) ? ' · 1 shell still running' : ''}`);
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
    if (name === 'btw') return btw(args.trim());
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
    if (chord) {
      chord = false;
      if (dialog && !dialog.typing) return void (dialog.touched = true);
      return sideChord(k);
    }
    if (k === '\x18') return void (chord = true);
    if (side?.focused && !own && (!dialog || dialog.typing)) return sideKey(k);
    if (own) {
      if (own === agents) own = k === '\x1b' ? null : own;
      else if (k === '\x1b') { own = null; command('model', '', 'Kept model as `Haiku 5.5`'); }
    } else if (dialog && !dialog.typing) {
      dialog.touched = true;
      if (k === '\x1b') dialog.pick(null);
      else if (k === '\r' && dialog.at === undefined) dialog.pick(0);
      else if (dialog.at !== undefined) {
        if (k === '\r') dialog.pick(dialog.at);
        else if (k === '\x1b[A' || k === '\x1b[B') dialog.at = Math.max(0, Math.min(dialog.choices.length - 1, dialog.at + (k === '\x1b[A' ? -1 : 1)));
      }
      else if (dialog.choices[k - 1]) dialog.pick(k - 1);
    } else if (k === '\x1b') {
      if (doing) stopped = true;
    } else if (k === '\x1b[Z') mode = (mode + 1) % 3;
    else if (k === '\x1b[D' && !input) own = agents; // Claude also moves the session to the background then.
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
  process.stdin.on('data', (data) => {
    if (dialog && !own && /^[^\x00-\x1f\x7f]*\S \S/.test(data)) {
      if (dialog.permits && !dialog.typing && (dialog.opened || !dialog.touched)) {
        // For a moment the side chat looks as if the cursor were there.
        dialog.typing = dialog.opened = dialog.fresh = true;
        setTimeout((d) => { d.fresh = false; draw(); }, 120, dialog);
      }
      else if (!dialog.permits && !dialog.typing) return void (dialog.words = data, draw());
    }
    buffer += data;
    read(false);
  });
  process.stdin.on('end', leave);
  out.on('resize', () => setTimeout(draw, 80));
  out.write('\x1b[?2004h\x1b[2J');
  draw();
  report('idle');
}
