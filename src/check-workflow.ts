import type { Talk } from './talk';

/* The automatic check of Claude's workflows, in the conversation and on the box. It is a part of the one for the
   reading view, and uses its ways to look and to wait. The stand-in writes the same files as Claude, and its agents
   wait until you say "go on". */

interface Ways {
  area: () => HTMLTextAreaElement;
  talk: () => Talk;
  say: (text: string, answer?: string) => Promise<void>;
  until: (what: string, fn: () => unknown, ms?: number) => Promise<void>;
  must: (ok: unknown, what: string) => void;
  idle: () => boolean;
}

const on = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector<T>(q);
const all = (q: string) => [...document.querySelectorAll<HTMLElement>(q)];
const text = (el: Element | null | undefined) => el?.textContent ?? '';
const lines = () => all('.talk .step summary').map((e) => e.innerText.replace(/\s+/g, ' ').trim());
const line = (begins: string) => lines().findLast((l) => l.startsWith(begins)) ?? '';
const row = () => on('.box .flow');
/** How each phase looks: its moon, its name and its count. */
const phases = () => all('.wf-phases button').map((b) => `${b.querySelector('.m')!.className.slice(1).trim()}|${text(b)}`).join(' ');
const agents = () => all('.wf-agent').map((a) => `${a.querySelector('.m')!.className.slice(2)}|${text(a.querySelector('.name'))}`).join(' ');
const hit = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

export async function flowing(done: (what: string) => void, { area, talk, say, until, must, idle }: Ways): Promise<void> {
  await say('flow ask');
  await until('its question', () => all('.box .row').length === 3 && text(on('.list-note')).includes('can use a lot of tokens'));
  const asks = text(on('.box .list'));
  must(asks.includes('Claude wants to run a workflow') && asks.includes('Counts the fruit') && all('.box .phases li').map(text).join() === '1Lookone agent per fruit,2Sum up', 'It should say what the workflow is for, and its phases');
  must(text(on('.list-note')).endsWith('disable dynamic workflows in /config.') && all('.list-note').length === 1, 'Claude’s warning should be there once, and whole');
  hit(area(), '1');
  await until('the workflow', () => row() && line('Running the workflow').includes('count-fruit') && line('Running the workflow').includes('1 of 2 agents'), 15_000);
  await until('Claude to be done', idle);
  await until('what it waits for', () => text(on('.talk .busy')) === 'Waiting for 1 workflow to finish');
  must(!on('.wf'), 'It should start closed');
  done('asks about a workflow with its phases, and shows on one line how it goes');

  const view = on('.reading')!;
  row()!.click();
  await until('its phases and agents', () => phases() === 'doing|Look1 of 2 |Sum up' && agents() === 'done|look:apple doing|look:pear');
  await until('the end of the conversation above it', () => view.scrollHeight - view.scrollTop - view.clientHeight < 4 && on('.talk .busy')!.getBoundingClientRect().bottom < on('.wf')!.getBoundingClientRect().top);
  must(document.activeElement === area(), 'You can go on typing');
  await say('meanwhile', 'HEARD "meanwhile"');
  must(on('.wf'), 'The panel should stay while you talk to Claude');
  all('.wf-agent summary')[0]!.click();
  await until('all that it was asked and answered', () => text(on('.wf-agent dl')) === 'Asked toLook at look:apple,\nall of it.AnsweredAn apple is red.');
  must(text(all('.wf-agent .tok')[0]) === 'Haiku 5.5, 1.2k tokens', 'It should show the model and the tokens');
  await say('run npm test ask');
  await until('a question in its place', () => all('.box .row').length === 3 && !on('.wf') && row());
  hit(area(), '1');
  await until('the panel again', () => on('.wf') && !on('.box .row'));
  await until('Claude to be done', idle);
  done('springs up from the box, below a conversation that goes on');

  await say('go on', 'Going on.');
  await until('the next phase', () => phases() === 'done|Look2 of 2 doing|Sum up0 of 1' && agents() === 'doing|sum', 15_000);
  await say('go on', 'Going on.');
  await until('its end', () => line('Ran the workflow').includes('3 agents') && line('Workflow finished').includes('count-fruit') && text(on('.talk')).includes('The workflow is done.'), 15_000);
  must(line('Ran the workflow').includes('3.6k tokens') && !line('Running the workflow') && !text(on('.talk')).includes('task-notification'), 'The line should have the totals');
  await until('Claude to be done', idle);
  must(phases() === 'done|Look2 of 2 done|Sum up1 of 1' && !on('.talk .busy'), 'All of it should be green');
  hit(area(), 'Escape');
  await until('it closed, with its row', () => !on('.wf') && !row());
  must(talk().seen.working === null, 'Claude hears nothing of that');
  all('.talk .step summary').findLast((e) => text(e).startsWith('Workflow finished'))!.click();
  await until('what came out of it', () => all('.talk .step .prose').some((p) => text(p).trim() === 'There are two kinds.'));
  all('.talk .step summary').findLast((e) => text(e).startsWith('Ran the workflow'))!.click();
  await until('the panel of one that is over', () => on('.wf') && row());
  row()!.click();
  await until('it closed again', () => !on('.wf') && !row());
  done('says when a workflow is done, with what came out of it, and opens it again');
}
