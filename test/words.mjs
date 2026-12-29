// A conversation with everything that Claude's terminal has a sentence for, one after the other. Each case has the lines
// of the file and what Reading makes of them. The parts between the bars have to be in Claude's terminal too, letter for
// letter. A part that begins with ~ is only in Reading, such as the output that is a click away in the terminal.
// The stand-in writes this conversation in the check of the reading view. `npm run test:words` opens it in
// the real Claude and compares both. Run that when Claude has a new version, and put here what is new.
import { randomUUID as id } from 'node:crypto';
import path from 'node:path';

export const VERSION = '2.1.358';

export function sample(cwd, end = Date.now()) {
  const P = (...f) => path.join(cwd, ...f);
  const within = (...f) => path.join(...f);
  const cases = [];
  const add = (name, reads, ...lines) => cases.push({ name, reads, lines: lines.flat() });

  /* ---------- The shapes of the lines ---------- */

  const said = (block, more = {}) => ({ type: 'assistant', message: { id: `msg_${id().slice(0, 20)}`, type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [block], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } }, ...more });
  const say = (text) => said({ type: 'text', text });
  const you = (content, more = {}) => ({ type: 'user', message: { role: 'user', content }, ...more });
  const tool = (name, input, toolUseResult, content, { bad, ...more } = {}) => {
    const use = `toolu_${id().replaceAll('-', '').slice(0, 24)}`;
    return [said({ type: 'tool_use', id: use, name, input }), you([{ type: 'tool_result', tool_use_id: use, content, ...(bad ? { is_error: true } : {}) }], { toolUseResult, ...more })];
  };
  const wrong = (name, input, text) => tool(name, input, `Error: ${text}`, `<tool_use_error>${text}</tool_use_error>`, { bad: true });
  const denied = (name, input, text, kind, more = {}) => tool(name, input, `Error: ${text}`, text, { bad: true, toolDenialKind: kind, permissionDecision: { decision: 'reject', source: 'config', reasonCode: 'x' }, ...more });
  const NO = 'The user doesn\'t want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).';
  const refused = (name, input, more = {}, words = `${NO} STOP what you are doing and wait for the user to tell you how to proceed.`) => [
    ...tool(name, input, 'User rejected tool use', words, { bad: true, toolDenialKind: 'user-rejected', toolDenialBeforeRun: true, toolDenialByPerson: true, ...more }),
    ...(words.includes('STOP') ? [you([{ type: 'text', text: '[Request interrupted by user for tool use]' }])] : []),
  ];
  const given = (type, more) => ({ type: 'attachment', attachment: { type, ...more } });
  const system = (subtype, more) => ({ type: 'system', subtype, level: 'info', isMeta: false, ...more });
  const notice = (summary, status = 'completed', more = '') => you(`<task-notification>\n<task-id>b7</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<output-file>${P('o')}</output-file>\n${status ? `<status>${status}</status>\n` : ''}<summary>${summary}</summary>\n${more}</task-notification>`, { origin: { kind: 'task-notification' }, promptSource: 'system', turnOrigin: 'task_notification' });
  const lasted = (ms) => `<usage><total_tokens>1200</total_tokens><tool_uses>3</tool_uses><duration_ms>${ms}</duration_ms></usage>\n`;
  const peer = (from, body, more) => you(`Another Claude session sent a message:\n<agent-message from="${from}">\n${body}\n</agent-message>`, { isMeta: true, origin: { kind: 'peer', from, body, ...more }, promptSource: 'system', turnOrigin: 'peer' });
  /** The same while Claude works, and as the report of a helper that is done. */
  const busy = (from, name, body, more) => given('queued_command', { prompt: `<agent-message from="${from}">\n${body}\n</agent-message>`, commandMode: 'prompt', isMeta: true, origin: { kind: 'peer', from, senderTaskId: from, name, body, ...more } });
  const report = (from, name, text) => busy(from, name, `[Subagent hand-back] The text below is the final report of a subagent this session delegated to. The report follows:\n${text.replace(/^/gm, '  ')}`, { handback: true, handbackReportText: text, ...(name === 'web-fetch' ? { webFetchReport: true } : {}) });
  const elsewhere = (from) => `This agent's report was delivered to you as a message from "${from}" (its SubagentHandback call). Read it there; it is not repeated here.`;
  /** What came of a helper that Claude waited for. Without all of these numbers, the terminal says nothing about it. */
  const helped = (agentId, agentType, uses, tokens, ms) => ({
    status: 'completed', prompt: 'x', agentId, agentType, handback: 'send', handbackReport: { text: 'Two are broken.', toolUseId: 'toolu_h' }, content: [{ type: 'text', text: elsewhere(agentId) }],
    totalDurationMs: ms, totalTokens: tokens, totalToolUseCount: uses, canContinueAgent: true,
    usage: { input_tokens: 2, cache_creation_input_tokens: 888, cache_read_input_tokens: 17305, output_tokens: 957, server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 }, service_tier: 'standard', cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 888 }, inference_geo: '', iterations: [], speed: 'standard' },
    toolStats: { readCount: 0, searchCount: 0, bashCount: 0, editFileCount: 0, linesAdded: 0, linesRemoved: 0, otherToolCount: uses },
  });

  const bash = { command: 'npm publish', description: 'Publish it' };
  const edit = { file_path: P('info.md'), old_string: 'ten to five', new_string: 'ten to six' };
  const write = { file_path: P('new.md'), content: '# New\n\nOne line.\n' };
  const cell = { notebook_path: P('n.ipynb'), cell_id: 'c1', new_source: 'print(1)' };
  const page = { url: 'https://example.com/a', prompt: 'When is it open?' };
  const helper = { description: 'Check the links', prompt: 'Open every link', subagent_type: 'general-purpose' };
  const issue = { title: 'Broken links' };
  const flow = { script: 'export const meta = { name: \'count-fruit\', description: \'Counts the fruit\', phases: [{ title: \'Look\' }] }\n' };
  const asked = { questions: [{ question: 'Which color?', header: 'Color', multiSelect: false, options: [{ label: 'Yellow', description: 'a' }, { label: 'Black', description: 'b' }] }] };
  const patch = (...lines) => ({ filePath: P('info.md'), oldString: 'a', newString: 'b', originalFile: 'a\n', userModified: false, replaceAll: false, structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines }] });
  const unsure = (name) => `The server-side auto mode classifier gave no verdict, so auto mode cannot determine the safety of ${name}.`;
  const STOPPED = 'Interrupted · What should Claude do instead?';
  const UNSURE = 'Not run · auto mode\'s check had no usable answer';

  /* ---------- What did not run ---------- */

  add('unsure', `Did not run|npm publish|${UNSURE}`, denied('Bash', bash, unsure('Bash'), 'automode-unavailable'));
  add('unsureedit', `Update|info.md|${UNSURE}`, denied('Edit', edit, unsure('Edit'), 'automode-unavailable'));
  add('blocked', 'Did not run|npm publish|Blocked by auto mode|Auto mode: [Destructive or Unwanted Actions]', denied('Bash', bash, 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Destructive or Unwanted Actions]. If you have other tasks that don\'t depend on this action, continue working on those.', 'automode-blocked'));
  add('rule', 'Did not run|npm publish|Not run · permission denied|Reason: Not from this folder.', denied('Bash', bash, 'Not from this folder.\nAsk first.', 'permission-rule'));
  add('approval', 'Fetch|https://example.com/a|~When is it open?|Error: This command requires approval', denied('WebFetch', page, 'This command requires approval', 'user-rejected'));
  add('nobash', `Did not run|npm publish|${STOPPED}`, refused('Bash', bash));
  add('stopbash', `No result recorded for|npm publish|${STOPPED}`, refused('Bash', bash, { toolDenialBeforeRun: undefined, toolDenialByPerson: undefined, toolCallEnded: 'stopped_during_run' }));
  add('noread', `Read|~info.md|${STOPPED}`, refused('Read', { file_path: P('info.md') }));
  add('nofetch', `Fetch|https://example.com/a|~When is it open?|${STOPPED}`, refused('WebFetch', page));
  add('saidfetch', 'Fetch|https://example.com/a|~When is it open?|Not run · rejected', refused('WebFetch', page, {}, `${NO} To tell you how to proceed, the user said:\nNot before Monday`));
  add('nomcp', `~github|~create_issue Broken links|${STOPPED}`, refused('mcp__github__create_issue', issue));
  add('noagent', `Agent|Check the links|${STOPPED}`, refused('Agent', helper));
  add('noedit', 'Update|info.md|Rejected update to info.md', refused('Edit', edit));
  add('nowrite', 'Write|new.md|Rejected write to new.md', refused('Write', write));
  add('nocell', 'Edit Notebook|n.ipynb@c1|Rejected replace cell in n.ipynb at cell c1', refused('NotebookEdit', cell));
  add('noplan', 'Rejected Claude\'s plan:|Wider search', refused('ExitPlanMode', { plan: '# Wider search\n\n1. First' }));
  add('noanswer', 'Declined to answer Claude\'s questions:|Which color? (Yellow / Black)', refused('AskUserQuestion', asked));
  add('noflow', 'Workflow|Counts the fruit|~count-fruit|Dynamic workflow cancelled', refused('Workflow', flow));

  /* ---------- What came of a step ---------- */

  add('ran', 'Ran|~npm publish|~12 passed', tool('Bash', bash, { stdout: '12 passed', stderr: '', interrupted: false, isImage: false }, '12 passed'));
  add('read', 'Read|~info.md|~lines 5-8|~4 lines', tool('Read', { file_path: P('info.md'), offset: 5, limit: 4 }, { type: 'text', file: { filePath: P('info.md'), content: 'a\nb\nc\nd', numLines: 4, startLine: 5, totalLines: 41 } }, '5\ta'));
  add('grep', 'Searched for|~opening|~2 files', tool('Grep', { pattern: 'opening' }, { mode: 'files_with_matches', filenames: ['a.md', 'b.md'], numFiles: 2 }, 'a.md\nb.md'));
  add('edit', 'Update|info.md|Added 1 line, removed 1 line', tool('Edit', edit, patch('-ten to five', '+ten to six'), 'ok'));
  add('added', 'Update|info.md|Added 2 lines', tool('Edit', edit, patch(' x', '+y', '+z'), 'ok'));
  add('removed', 'Update|info.md|Removed 1 line', tool('Edit', edit, patch(' x', '-y'), 'ok'));
  add('wrote', 'Write|new.md|Wrote 3 lines to new.md', tool('Write', write, { type: 'create', filePath: P('new.md'), content: write.content, structuredPatch: [], originalFile: null, userModified: false }, 'File created'));
  add('cell', 'Edit Notebook|n.ipynb@c1|Updated cell c1', tool('NotebookEdit', cell, { new_source: 'print(1)', cell_type: 'code', language: 'python', edit_mode: 'replace', cell_id: 'c1', error: '', notebook_path: P('n.ipynb'), original_file: '{}', updated_file: '{}' }, 'Updated cell c1'));
  add('fetch', 'Fetch|https://example.com/a|~When is it open?|Received 52.6KB (200 OK)', tool('WebFetch', page, { bytes: 53862, code: 200, codeText: 'OK', result: 'x', durationMs: 900, url: page.url }, 'x'));
  add('web', 'Web Search|"museum"|Did 1 search in 6s', tool('WebSearch', { query: 'museum' }, { query: 'museum', results: [{ tool_use_id: 's1', content: [{ title: 'Visit', url: 'https://example.com/visit' }] }], durationSeconds: 6.4, searchCount: 1 }, 'x'));
  add('skill', 'Skill|dataviz|Loaded skill', tool('Skill', { skill: 'dataviz' }, { success: true, commandName: 'dataviz' }, 'Launching skill: dataviz'));
  add('agent', 'Explore|Check the links|Backgrounded agent', tool('Agent', { ...helper, subagent_type: 'Explore', run_in_background: true }, { isAsync: true, status: 'async_launched', agentId: 'a2', description: helper.description, prompt: helper.prompt, outputFile: P('o'), canReadOutputFile: true }, 'Async agent launched successfully.'));
  add('waitedfor', 'Explore|Check the links|Done (4 tool uses · 19.2k tokens · 13s)|Message from @Explore', tool('Agent', { ...helper, subagent_type: 'Explore' }, helped('a3', 'Explore', 4, 19_152, 13_017), 'x'), report('a3', 'Explore', 'Two are broken.'));
  // What was read in the web for Claude is nowhere in the terminal.
  add('fetched', 'web-fetch|Check the links|Done (1 tool use · 900 tokens)', tool('Agent', { ...helper, subagent_type: 'web-fetch' }, helped('a4', 'web-fetch', 1, 900, 800), 'x'), report('a4', 'web-fetch', 'Two are broken.'));
  add('longest', 'Agent|Check the links|Done (21 tool uses · 1.2m tokens · 1h 2m 5s)', tool('Agent', helper, helped('a5', 'general-purpose', 21, 1_234_567, 3_725_000), 'x'));
  add('monitor', 'Monitor|errors in the build|Monitor started · task b9 · timeout 1h 30m', tool('Monitor', { command: 'tail -f x', description: 'errors in the build' }, { taskId: 'b9', timeoutMs: 5_400_000, persistent: false }, 'x'));
  add('stop', 'Stop Task|npm run dev · stopped', tool('TaskStop', { task_id: 'b2' }, { message: 'Successfully stopped task: b2 (npm run dev)', task_id: 'b2', task_type: 'local_bash', command: 'npm run dev' }, 'x'));
  add('send', 'Resuming agent a0cec54', tool('SendMessage', { to: 'a0cec54', summary: 's', message: 'Look again' }, { success: true, message: 'Resuming agent a0cec54', resumedAgentId: 'a0cec54' }, '{"success":true}'));
  add('planning', 'Entered plan mode|Claude is exploring and planning an approach.', tool('EnterPlanMode', {}, { message: 'Entered plan mode. You should now focus on exploring the codebase.' }, 'Entered plan mode. You should now focus on exploring the codebase.'));
  add('plan', `Approved Claude's plan|Wider search|Plan saved to: ${within('plans', 'wider.md')}`, tool('ExitPlanMode', { plan: '# Wider search\n\n1. First' }, { plan: '# Wider search\n\n1. First', isAgent: false, filePath: P('plans', 'wider.md') }, 'User has approved your plan.'));
  add('mcp', 'Called|github|~create_issue Broken links|~Made issue 12', tool('mcp__github__create_issue', issue, [{ type: 'text', text: 'Made issue 12' }], [{ type: 'text', text: 'Made issue 12' }]));
  add('silent', '', ...['ToolSearch', 'Yield', 'ReadNotifications', 'ListAgents'].map((name) => tool(name, {}, {}, 'x')));

  /* ---------- What did not work ---------- */

  add('badedit', 'Update|info.md|Couldn\'t edit file', wrong('Edit', edit, 'String to replace not found in file.'));
  add('badwrite', 'Write|new.md|Couldn\'t write file', wrong('Write', write, 'File has not been read yet.'));
  add('badcell', 'Edit Notebook|n.ipynb@c1|Couldn\'t edit notebook', wrong('NotebookEdit', cell, 'Cell not found'));
  add('badread', 'Read|~none.md|failed', wrong('Read', { file_path: P('none.md') }, 'File does not exist.'));
  add('badfetch', 'Fetch|https://example.com/a|~When is it open?|Error: Request failed with status code 404', wrong('WebFetch', page, 'Request failed with status code 404'));
  add('badmcp', '~github|~create_issue Broken links|Error: 404: No repository', wrong('mcp__github__create_issue', issue, '404: No repository'));

  /* ---------- What Claude Code says in between ---------- */

  add('shellended', 'Background command "Start the page" completed (exit code 0)', notice('Background command "Start the page" completed (exit code 0)'));
  add('shellfailed', 'Background command "Start the page" failed with exit code 1', notice('Background command "Start the page" failed with exit code 1', 'failed'));
  add('agentended', 'Agent "Check the links" finished · 6s', notice('Agent "Check the links" finished', 'completed', `<result>46 of 48 work.</result>\n${lasted(6000)}`));
  add('fetchended', 'web-fetch|Read the page|Backgrounded agent|Agent "Read the page" finished · 1m 3s',
    tool('Agent', { ...helper, description: 'Read the page', subagent_type: 'web-fetch', run_in_background: true }, { isAsync: true, status: 'async_launched', agentId: 'a6', description: 'Read the page', prompt: helper.prompt, outputFile: P('o'), canReadOutputFile: true }, 'x'),
    report('a6', 'web-fetch', 'Two are broken.'), notice('Agent "Read the page" finished', 'completed', `<result>${elsewhere('a6')}</result>\n${lasted(63_000)}`));
  add('event', 'Monitor event: error: x · errors in the build', notice('Monitor event: "errors in the build"', '', '<event>error: x</event>\n'));
  add('flowended', 'Dynamic workflow "Counts the fruit" completed · 6s', notice('Dynamic workflow "Counts the fruit" completed', 'completed', `<result>"Two"</result>\n${lasted(6000)}`));
  add('file', 'Read info.md (2 lines)', given('file', { filename: P('info.md'), content: { type: 'text', file: { filePath: P('info.md'), content: 'One\nTwo\n', numLines: 3, startLine: 1, totalLines: 3 } }, displayPath: 'info.md' }));
  add('image', 'Read map.png (2KB)', given('file', { filename: P('map.png'), content: { type: 'image', file: { base64: 'x', type: 'image/png', originalSize: 2048 } }, displayPath: 'map.png' }));
  add('folder', `Listed directory research${path.sep}`, given('directory', { path: P('research'), content: 'plan.md\nprices.md', displayPath: 'research' }));
  add('memory', `Loaded ${within('app', 'CLAUDE.md')}`, given('nested_memory', { path: P('app', 'CLAUDE.md'), content: { path: P('app', 'CLAUDE.md'), type: 'Project', content: '# App', contentDiffersFromDisk: false }, displayPath: within('app', 'CLAUDE.md') }));
  add('kept', `Referenced file ${within('src', 'search.ts')}|Skills restored (dataviz, docs)|Plan file referenced (${within('plans', 'wider.md')})`,
    given('compact_file_reference', { filename: P('src', 'search.ts'), displayPath: within('src', 'search.ts'), pathOnly: true }), given('invoked_skills', { skills: ['dataviz', 'docs'].map((name) => ({ name, path: 'x', content: 'x' })) }), given('plan_file_reference', { planFilePath: P('plans', 'wider.md'), planContent: '# Wider search' }));
  add('task', 'Task "Wait for it" still running in background|Task "Look again" completed in background',
    ...[['Wait for it', 'running'], ['Look again', 'completed']].map(([description, status]) => given('task_status', { taskId: `b${status}`, taskType: 'local_bash', description, status, deltaSummary: null, outputFilePath: P('b.output') })));
  add('editor', 'Found 1 new diagnostic issue in 1 file|Selected 3 lines from a.ts in VS Code',
    given('diagnostics', { isNew: true, files: [{ uri: 'file:///a.ts', diagnostics: [{ message: 'Wrong type.', severity: 'Error', range: { start: { line: 1, character: 1 }, end: { line: 1, character: 2 } } }] }] }), given('selected_lines_in_ide', { ideName: 'VS Code', lineStart: 1, lineEnd: 3, filename: P('a.ts'), displayPath: 'a.ts', content: 'x' }));
  const ran = tool('Bash', bash, { stdout: '12 passed', stderr: '', interrupted: false, isImage: false }, '12 passed');
  add('hookfailed', 'Ran|~npm publish|~12 passed|PostToolUse:Bash hook failed|format.sh: command not found', ran,
    given('hook_non_blocking_error', { hookName: 'PostToolUse:Bash', hookEvent: 'PostToolUse', toolUseID: ran[0].message.content[0].id, stderr: 'format.sh: command not found', stdout: '', exitCode: 127 }));
  add('saved', 'Saved 2 memories', system('memory_saved', { writtenPaths: [P('a.md'), P('b.md')] }));
  add('killed', 'Background agents stopped', system('agents_killed', {}));
  add('peer', 'Message from @check-links', peer('ab5a5bd8', 'Half way there.', { senderTaskId: 'ab5a5bd8', name: 'check-links' }));
  add('halfway', 'Message from @check-links', busy('ab5a5bd8', 'check-links', 'Half way there.'));
  add('handedback', 'Message from @Explore', report('ab5a5bd9', 'Explore', 'All of it works.'));
  add('session', 'Another Claude session sent a message:', peer('notes', 'Hello there.', { name: 'notes' }));
  // A thought and what Claude says next are parts of one message.
  const [thinks, says] = [said({ type: 'thinking', thinking: 'I look at one thing.', signature: 'x' }), say('I found it.')];
  says.message.id = thinks.message.id;
  add('thought', 'Thought for 4s|~I look at one thing.|I found it.', { ...thinks, after: 4100 }, says);
  add('empty', '', { ...said({ type: 'thinking', thinking: '', signature: 'x' }), after: 4100 });
  add('interrupted', `~I begin.|${STOPPED}`, say('I begin.'), you([{ type: 'text', text: '[Request interrupted by user]' }]));
  add('shell', '! echo hi|hi', you('<bash-input>echo hi</bash-input>'), you('<bash-stdout>hi</bash-stdout><bash-stderr></bash-stderr>'));
  add('recap', 'recap: The links are fixed.', system('away_summary', { content: 'The links are fixed.' }));
  // How long it took and when it was done: Reading's own line has to be in the terminal.
  add('ended', '=', say('All links work now.'), system('turn_duration', { durationMs: 65_900, messageCount: 4 }));

  /* ---------- One conversation ---------- */

  let time = end - cases.length * 1000 - 60_000;
  const lines = cases.flatMap((c, i) => [you(`CASE ${i} ${c.name}`), ...c.lines, say(`SAYS ${c.reads}`)]).map(({ after = 100, ...line }) => ({ ...line, timestamp: new Date((time += after)).toISOString() }));
  return { count: cases.length, lines };
}
