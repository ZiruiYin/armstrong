import { project, tab, until as waitFor, wait } from './check';
import { recitedBefore, reciting } from './check-recite';
import { sideChatting } from './check-side';
import { saysTheSame } from './check-words';
import { flowing } from './check-workflow';
import { isMac } from './engine';
import { findMenu } from './menu';
import { nothing } from './model';
import * as store from './store';
import { findTalk, type Talk } from './talk';
import { findScreen } from './terminals';

/* The automatic check of the reading view and the box. It has a window of its own, next to the other check,
   and a stand-in with a screen like Claude's. */

const on = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector<T>(q);
const all = (q: string) => [...document.querySelectorAll<HTMLElement>(q)];
const talk = () => findTalk(tab()!.id)!;
const area = () => on<HTMLTextAreaElement>('.box textarea')!;
/** What can be read, one line for each part. */
const parts = () => all('.talk > *').map((e) => e.textContent ?? '');
const reads = (word: string) => parts().some((p) => p.includes(word));
const rows = () => all('.box .row .name').map((e) => e.textContent);
const terminal = () => findScreen(tab()!.id)!.text();
/** It is done: the file has the end of it too, and a question that was answered is over. That takes a moment longer. */
const idle = () => ['time', 'command', 'shell', undefined].includes(talk().items.at(-1)?.kind) && talk().seen.box && talk().seen.working === null && !talk().asks.length && store.statusOfTab(store.now(), tab()!) !== 'working';

function write(text: string): void {
  const el = area();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
  el.setSelectionRange(text.length, text.length);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const hit = (key: string, more: KeyboardEventInit = {}) => area().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));

/** Types it, sends it, and waits for the answer. */
async function say(text: string, answer?: string): Promise<void> {
  write(text);
  await wait(30);
  hit('Enter');
  if (answer === undefined) return;
  await until(`an answer to ${text.slice(0, 30)}`, () => reads(answer));
  await until('Claude to be done', idle);
}
function must(ok: unknown, what: string): void {
  if (!ok) throw new Error(`${what}\nOn the screen: ${talk().face}, Claude ${store.now().prompts.includes(tab()!.id) ? 'is not there' : 'runs'}, ${talk().asks.length} questions, waiting ${JSON.stringify(talk().waiting)}, ${JSON.stringify(talk().seen)}\nIt reads: ${JSON.stringify(parts().slice(-6).map((p) => p.slice(0, 300)))}\nThe last step: ${step()}\nThe list: ${rows().join(', ')}\nThe box has: ${JSON.stringify(area()?.value)}\nThe terminal has:\n${terminal().trim().slice(-900)}`);
}
async function until(what: string, fn: () => unknown, ms?: number): Promise<void> {
  await waitFor(what, fn, ms).catch(async (e) => {
    // Claude is gone, though nobody closed it. The shell knows how it ended.
    if (tab() && store.now().prompts.includes(tab()!.id)) {
      findScreen(tab()!.id)!.type(`echo "ENDED WITH ${isMac ? '$?' : '$LASTEXITCODE'}"\r`);
      await wait(2000);
    }
    must(false, String(e).split('\n')[0]!);
  });
}
/** The last step, as it is shown on one line. */
const step = () => all('.talk .step summary').at(-1)?.innerText.replace(/\s+/g, ' ').trim() ?? '';

/** Claude is not there any more, and that stays so. */
async function gone(): Promise<boolean> {
  const is = () => store.now().prompts.includes(tab()!.id) && !store.now().running.some((l) => l.tabId === tab()!.id);
  if (!is()) return false;
  await wait(800);
  return is();
}

export async function reading(folder: string, done: (what: string) => void): Promise<void> {
  await store.addProject(`${folder}/talking`, nothing());
  // The first start loads PowerShell and Node from the disk, which on a busy computer can take long.
  await until('the reading view with its box', () => on('.reading') && area() && talk().seen.box, 60_000);
  must(talk().face === 'reading' && on('.start')?.textContent?.includes('Haiku 5.5'), 'A new session should begin with the reading view');

  await say('hello there', 'HEARD "hello there"');
  must(parts().filter((p) => p === 'hello there').length === 1 && parts().filter((p) => p.startsWith('HEARD')).length === 1, 'Everything should be there once');
  await until('how long it took, and when it was done', () => parts().some((p) => /\d+s · done \d+:\d\d [AP]M$/.test(p)));
  // On a slow computer, Claude's report about a message can come after the file has all of it.
  talk().hear({ what: 'you', said: [{ as: 'text', text: 'hello there' }] } as Parameters<Talk['hear']>[0]);
  await wait(80);
  must(parts().filter((p) => p === 'hello there').length === 1 && !talk().waiting.length, 'A late report should not bring it a second time');
  await say('markdown', 'A heading');
  must(on('.talk .prose h2, .talk .prose h3')?.textContent === 'A heading' && on('.talk td')?.textContent === '1' && on('.talk .prose strong')?.textContent === 'bold', 'The answer should have a heading, a table and bold words');
  await say('recap', 'That was it.');
  await until('its recap', () => reads('recap: You asked for a thing, and it is done.'));
  must(getComputedStyle(on('.recap')!).backgroundColor === 'rgba(0, 0, 0, 0)', 'A recap is an aside, without a box around it');
  done('shows what Claude says as text to read, at once and only once');

  const odd = `first line with "quotes", $x and ünïcödé 漢字 🙂\n\nthird line that ends with \\\n${'a long line '.repeat(60).trim()} @notes.txt`;
  await say(odd, 'HEARD "first line');
  const inFile = () => talk().items.findLast((i) => i.kind === 'you' && !i.heard);
  await until('every letter in its file', () => { const i = inFile(); return i?.kind === 'you' && i.said.length === 1 && i.said[0]!.text === odd; });
  const paste = Array.from({ length: 30 }, (_, i) => `pasted ${i}`).join('\n');
  const clip = new DataTransfer();
  clip.setData('text/plain', paste);
  area().dispatchEvent(new ClipboardEvent('paste', { clipboardData: clip, bubbles: true, cancelable: true }));
  await until('one thing for the long text', () => on('.chip')?.textContent?.includes('30 lines'));
  await say('look at this', 'HEARD "look at this');
  must(!on('.chip') && all('.mine').at(-1)?.textContent?.includes('Pasted text, 30 lines'), 'The long text should be one thing in the message');
  done('sends every letter as you typed it, and a long pasted text as one thing');

  hit('ArrowLeft');
  await wait(600);
  must(talk().face === 'reading' && !terminal().includes('THE LIST OF AGENTS'), 'The left arrow in an empty box should do nothing');
  findScreen(tab()!.id)!.type('\x1b[D');
  await until('what Claude does with that key', () => terminal().includes('THE LIST OF AGENTS'));
  findScreen(tab()!.id)!.type('\x1b');
  await until('the box again', () => talk().face === 'reading' && idle());
  done('keeps the left arrow in an empty box to itself');

  await say('run npm test');
  await until('a step that runs, as Claude calls it', () => step() === 'Testing it all npm test 3s · 3 lines');
  await until('a step that ran', () => /^Ran npm test 2 lines/.test(step()) && reads('It ran.'));
  must(all('.talk details[open]').length === 0, 'Every step should start closed');
  all('.talk .step summary').at(-1)!.click();
  await until('what it printed', () => all('.talk .step').at(-1)?.textContent?.includes('one\ntwo'));
  await until('Claude to be done', idle);
  await say('request', 'Made it.');
  must(all('.talk a').filter((a) => a.textContent!.includes('PR #12')).length === 1, 'One link to the pull request');
  done('shows each step on one line, and what is in it when you open it');

  await say('run npm test ask');
  await until('its question', () => rows().length === 3 && rows()[1]!.includes('don\'t ask again'));
  must(on('.list')?.textContent?.includes('npm test ask'), 'The question should say what it is about');
  must(on('.list-head strong')?.textContent === 'Bash command', 'The question should have the title that Claude gives it');
  hit('1');
  await until('the step after a yes', () => step().startsWith('Ran npm test ask') && !on('.row'));
  await until('Claude to be done', idle);
  await say('auto npm publish');
  await until('its question without numbers', () => rows().join() === 'No,Yes');
  must(on('.list')?.textContent?.includes('Auto mode can\'t check actions in this session, so this one needs your approval'), 'It should say why it asks');
  hit('2');
  await until('the step after that yes', () => step() === 'Ran npm publish ok' && reads('It ran after all.') && !on('.row'));
  await until('Claude to be done', idle);
  await say('auto npm publish');
  await until('the question again', () => rows().length === 2);
  hit('1');
  await until('the step after that no', () => step() === 'Did not run npm publish Interrupted · What should Claude do instead?' && !on('.row'));
  await until('Claude to be done', idle);
  await say('edit');
  await until('its question about a file', () => rows().length === 3 && on('.ask-diff'));
  write('use other words');
  await wait(30);
  hit('Enter');
  await wait(750);
  must(rows().length === 3 && area().value === 'use other words', 'An Enter just when the question comes is not an answer to it');
  hit('Enter');
  await until('the step after a no', () => step() === 'Update notes.txt Rejected update to notes.txt' && reads('HEARD "use other words"'));
  await until('Claude to be done', idle);
  must(!on('.row'), 'The question was answered');
  await say('edit');
  await until('the question again', () => rows().length === 3);
  findScreen(tab()!.id)!.type('1');
  await until('the answer that was given in the terminal', () => !on('.row') && step() === 'Update notes.txt Added 1 line, removed 1 line');
  await until('Claude to be done', idle);
  done('asks what Claude asks, with its own answers: a yes, a no in your words, or an answer in the terminal');

  // The question counts as open a moment longer than Claude shows it.
  for (const [command, when, words] of [['slow publish ask', 'at once', 'and then this'], ['slow publish ask', 'when its choices are gone', 'and after that this'], ['slow late publish ask', 'after a question that was drawn before it was told', 'and this at last']] as const) {
    await say(`run ${command}`);
    await until('the question about a slow command', () => rows().length === 3 && on('.list')?.textContent?.includes(command));
    hit('1');
    if (when !== 'at once') await until('its choices to go', () => !rows().length);
    write(words);
    await wait(30);
    hit('Enter');
    await until(`an answer to what was sent ${when}`, () => reads(`HEARD "${words}"`));
    await until('Claude to be done', idle);
    must(all('.talk .step summary').at(-1)?.innerText.replace(/\s+/g, ' ').startsWith(`Ran ${command}`), `What is sent ${when} after a yes should not stop what you said yes to`);
    must(area().value === '', `Nothing should be left in the box after what was sent ${when}`);
  }
  done('takes what you send just after a yes as a message, not as a no');

  await say('ask');
  await until('its first question', () => rows().join().startsWith('Red') && rows().length === 2);
  hit('2');
  await until('its second question', () => rows().length === 3 && rows()[0]!.startsWith('Apple'));
  hit('1');
  await until('one tick', () => all('.tick.full').length === 1);
  hit('3');
  await until('two ticks', () => all('.tick.full').length === 2);
  hit('Enter');
  await until('your answers', () => reads('You chose {"Which colour?":"Blue","Which fruits?":"Apple, Plum"}') && reads('Which colour?Blue'));
  await until('Claude to be done', idle);
  await say('plan');
  await until('its plan', () => on('.plan h2, .plan h3')?.textContent === 'The plan' && rows().length === 3);
  hit('2');
  await until('the plan to be approved', () => !on('.plan') && /^Approved Claude's plan The plan Plan saved to: plans[\\/]first\.md$/.test(step()) && reads('I will begin.'));
  await until('Claude to be done', idle);
  done('answers Claude\'s questions and plans in the box');

  await say('retry it');
  await until('that it tries again', () => reads('API error · retrying in 1s · attempt 1/10'));
  await until('its answer after all', () => reads('Back again.'));
  await until('Claude to be done', idle);
  await say('helper');
  await until('the helper, on the box', () => on('.box .helper')?.textContent === 'Look aroundExplore0s · ↑ 1.2k tokens' && reads('Waiting for 1 background agent to finish'));
  must(step() === 'Explore Look around Backgrounded agent', 'The step should have the name of the helper');
  await say('go on', 'The helper is done.');
  await until('that it finished', () => step() === 'Agent "Look around" finished · 8s' && !on('.box .helper') && !reads('Waiting for'));
  await until('Claude to be done', idle);

  await say('reports');
  await until('what a helper says while Claude works', () => step() === 'Message from @Explore');
  must(!on('.queue') && !reads('<agent-message') && on('.step .what.soft')?.textContent === 'Message from @Explore', 'It is a grey line of the terminal\'s, and no message of yours that waits');
  await say('and the page', 'At nine, for three pears.');
  const row = (word: string) => all('.talk .step').findLast((e) => e.querySelector('summary')!.innerText.includes(word))!;
  const inside = async (word: string) => {
    row(word).querySelector('summary')!.click();
    await until(`what is in ${word}`, () => row(word).querySelector('.body'));
    return [...row(word).querySelectorAll<HTMLElement>('.body')].map((e) => e.innerText.trim()).join(' / ');
  };
  must(step() === 'web-fetch Read the page Done (4 tool uses · 19.2k tokens · 13s)', 'The step should have the result, and a page that was read gets no line of its own');
  must(parts().filter((p) => p === 'and the page').length === 1 && !reads('<agent-message') && !on('.queue'), 'Only your own words should be yours');
  must(await inside('Read the page') === 'When is it open? / Open at nine.', 'What it was asked, and its report');
  must(await inside('Count the pears') === 'Count all of them / Three pears.', 'What the one in the background was asked, and its report');
  must(await inside('Message from') === 'Three pears.', 'Only the report');
  done('shows what helpers report as Claude\'s terminal does, and never as words of yours');

  await say('leave it behind', 'HEARD "leave it behind"');
  await until('what still runs', () => parts().at(-1)?.endsWith(' · 1 shell still running'));
  done('shows what only the terminal tells: that Claude tries again, waits, or left something running');

  await say('long one');
  await until('work', () => talk().seen.working !== null);
  await say('and then this');
  await until('a message that waits', () => on('.queue')?.textContent?.includes('and then this'));
  hit('ArrowUp');
  await until('the message back in the box', () => area().value === 'and then this' && !on('.queue'));
  hit('Enter');
  await until('the message to wait again', () => on('.queue') && !area().value);
  await until('its answer', () => reads('HEARD "and then this"') && !on('.queue'), 15_000);
  await until('Claude to be done', idle);
  await say('long two');
  await until('work', () => talk().seen.working !== null);
  await wait(300);
  hit('Escape');
  await until('the message back, because Claude had not begun', () => area().value === 'long two' && idle());
  must(!parts().includes('long two'), 'It was not said after all');
  await say('something else', 'HEARD "something else"');
  must(!parts().includes('long two'), 'It should stay away');
  done('keeps messages for later, gives them back, and stops Claude');

  await until('the list of commands', () => Object.keys(localStorage).some((k) => k.startsWith('menu ') && k.includes('talking') && findMenu(k)?.commands.length === 12), 40_000);
  write('/');
  await until('all of them in the box', () => rows().length === 12 && rows().includes('/cloud'));
  write('/cos');
  await until('one by its other name', () => on('.row.on')?.textContent?.startsWith('/usage (cost)'));
  must(rows().length === 2, 'One more says it in its words');
  write('/nothing-like-it');
  await until('no row', () => !on('.row'));
  hit('Enter');
  await until('a word about it', () => reads('Unknown command: /nothing-like-it') && !area().value);
  write('/eff');
  await until('the command', () => on('.row.on')?.textContent?.startsWith('/effort'));
  hit('Tab');
  await until('it filled in', () => area().value === '/effort ');
  await say('/effort high', 'Done with effort high');
  write('/mod');
  await until('the command', () => on('.row.on')?.textContent?.startsWith('/model'));
  hit('Enter');
  await until('its own screen', () => !on('.face') && on('.term-note.own') && terminal().includes('Select model'));
  findScreen(tab()!.id)!.type('\x1b');
  await until('the reading view again', () => on('.face') && reads('Kept model as Haiku 5.5'));
  // A command in the middle of a message is a word of it.
  write('please use /eff');
  await until('the command in the middle', () => on('.row.on')?.textContent?.startsWith('/effort'));
  hit('Enter');
  await until('it put in its place', () => area().value === 'please use /effort ' && !on('.row'));
  write('look in /usr/bin');
  await wait(150);
  must(!on('.row'), 'A path is not a command');
  write('please use /effort');
  await until('the command, whole', () => rows().includes('/effort'));
  hit('Enter');
  await until('the message, because the name was whole', () => reads('HEARD "please use /effort"') && !area().value);
  await until('Claude to be done', idle);
  done('has all of Claude\'s commands, by every name, and shows its own screens');

  write('see @not');
  await until('the file', () => rows().includes('notes.txt'));
  hit('Enter');
  await until('its name in the box', () => area().value === 'see @notes.txt ');
  write('look at @notes.txt');
  await until('the file again', () => rows().includes('notes.txt'));
  hit('Enter');
  await until('the message, because the name was whole', () => reads('HEARD "look at @notes.txt"') && !area().value);
  await until('Claude to be done', idle);
  write('/add-dir ');
  await until('the folders next to it', () => rows().includes('beside'));
  write('/add-dir bes');
  await until('one folder', () => rows()[0] === 'beside');
  hit('Enter');
  await until('that folder', () => parts().some((p) => /Done with add-dir .*[\\/]beside/.test(p)));
  write('!');
  await until('the shell', () => on('.box.shell') && !area().value);
  await say('echo from-the-shell');
  await until('what it printed', () => reads('! echo from-the-shellfrom-the-shell') && !on('.box.shell'));
  done('finds files and folders, and runs a shell command');

  // Highlighting copies. Nothing of yours is touched: what would be copied stays here.
  const copied: string[] = [];
  const clipboard = navigator.clipboard;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t: string) => (copied.push(t), Promise.resolve()) } });
  const mark = (el: Element) => {
    el.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    getSelection()!.selectAllChildren(el);
    el.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));
  };
  mark(all('.mine')[0]!);
  await until('the copy', () => copied.join() === 'hello there' && on('.flash')?.textContent === 'Copied');
  const summary = all('.talk .step summary').at(-1)!;
  const before = document.querySelectorAll('.talk details[open]').length;
  mark(summary);
  summary.click();
  await wait(60);
  must(document.querySelectorAll('.talk details[open]').length === before, 'Highlighting a step should not open it');
  getSelection()!.removeAllRanges();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
  done('copies what you highlight');

  const way = (name: string) => all('.ways button').find((b) => b.textContent === name)!.click();
  way('Terminal');
  await until('the terminal', () => !on('.face') && !on('.term-note'));
  findScreen(tab()!.id)!.type('typed there');
  await until('it in the terminal', () => talk().seen.typed === 'typed there');
  way('Reading');
  await until('it in the box', () => area()?.value === 'typed there' && !talk().seen.typed);
  await say('typed there and here', 'HEARD "typed there and here"');
  const was = tab()!.sessionId;
  await say('/clear');
  await until('a new session', () => tab()!.sessionId !== was && !reads('HEARD'));
  await say('after clear', 'HEARD "after clear"');
  done('goes to the terminal and back, and follows /clear');

  const twice = tab()!;
  store.newSession(project().id);
  await until('another session', () => tab()!.id !== twice.id && findTalk(tab()!.id)?.seen.box && on('.start'));
  write('not sent yet');
  store.showTab(project().id, twice.id);
  await until('the first one', () => reads('HEARD "after clear"') && !area().value);
  store.showTab(project().id, project().tabs.find((t) => t.id !== twice.id)!.id);
  await until('what was typed in the other one', () => area().value === 'not sent yet');
  write('');
  await store.closeTab(tab()!.id, true);
  await until('one tab', () => project().tabs.length === 1);
  done('each tab keeps its own words');
  await reciting(done, { area, talk, write, say, until, must, idle });
  await sideChatting(done, { area, talk, write, say, until, must, idle });
  await flowing(done, { area, talk, say, until, must, idle });
  await say('words', 'All of them.');
  saysTheSame(talk());
  done('says everything in the words of Claude\'s terminal');
  await say('many', 'So many.');
}

export async function readAgain(done: (what: string) => void): Promise<void> {
  await until('what was said last', () => findTalk(tab()?.id)?.seen.box && reads('So many.') && reads('reply 299'));
  const view = on('.reading')!;
  must(!reads('after clear') && view.scrollHeight - view.scrollTop - view.clientHeight < 4, 'Only the end of a long conversation should be read, and shown');
  await say('hello again', 'HEARD "hello again"');
  for (let i = 0; i < 40 && !reads('after clear'); i++) {
    view.scrollTop = 0;
    view.dispatchEvent(new Event('scroll'));
    await wait(150);
  }
  const questions = parts().filter((p) => /^question \d+$/.test(p));
  must(reads('HEARD "after clear"') && questions.length === 300 && questions.every((q, i) => q === `question ${i}`), `Going up should bring all of it, once and in order. It brought ${questions.length} questions, from ${questions[0]} on, and the file from ${talk().from} on. ${view.isConnected ? `The view is at ${view.scrollTop} of ${view.scrollHeight}` : 'The view was replaced'}.`);
  done('reads a long conversation from its end, and the rest when you go up');
  await recitedBefore(done, { area, talk, write, say, until, must, idle });
  // The second time at once after it began, when there was hardly time to see that it ran.
  for (let i = 0; i < 2; i++) {
    await say('crash');
    let seen = false;
    for (let tries = 0; tries < 200 && !seen; tries++) seen = (await gone()) || (await wait(50), false);
    must(seen, 'The end of Claude should be noticed, though it said nothing');
    await until('the shell, with what it says', () => !on('.face') && !on('.ways'));
    await store.restartTab(tab()!.id);
    await until('Claude again', () => on('.face') && area() && talk().seen.box);
  }
  done('notices when Claude stops without a word, and starts it again');
  await say('/exit');
  await until('the shell', () => !on('.face') && !on('.ways') && store.now().prompts.includes(tab()!.id));
  done('shows the conversation again, and the shell after /exit');
}
