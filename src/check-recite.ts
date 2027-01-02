import { project, tab, wait } from './check';
import * as engine from './engine';
import { earsNow } from './hear';
import { dropRecite, findRecite, reciteFor } from './recite';
import * as store from './store';
import { findTalk, type Talk } from './talk';

/* The automatic check of the panel to think out loud in. It is a part of the one for the reading view, and uses
   its ways to look and to wait. */

interface Ways {
  area: () => HTMLTextAreaElement;
  talk: () => Talk;
  write: (text: string) => void;
  say: (text: string, answer?: string) => Promise<void>;
  until: (what: string, fn: () => unknown, ms?: number) => Promise<void>;
  must: (ok: unknown, what: string) => void;
  idle: () => boolean;
}

const on = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector<T>(q);
const said = () => on<HTMLTextAreaElement>('.recite .said')!;
const prompt = () => on<HTMLTextAreaElement>('.recite .prompt');
const button = (word: string) => [...document.querySelectorAll<HTMLButtonElement>('.recite button')].find((b) => b.textContent === word);
const gold = () => on('.recite .btn.primary')?.textContent;
const word = () => on('.recite .word')?.textContent ?? '';
const bad = () => on('.recite .word .bad')?.textContent ?? '';
const open = () => on('.recite-btn')!.click();

function fill(el: HTMLTextAreaElement, text: string): void {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const hit = (el: Element, key: string, more: KeyboardEventInit = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));
const main = engine.isMac ? { metaKey: true } : { ctrlKey: true };

export async function reciting(done: (what: string) => void, ways: Ways): Promise<void> {
  const { area, talk, write, say, must, idle } = ways;
  // When something does not come, also say what the panel and the Claudes that listen show.
  const until = (what: string, fn: () => unknown, ms?: number) => ways.until(what, fn, ms).catch((e: unknown) => {
    const recite = findRecite(tab()!.id);
    const panel = { hearing: recite?.hearing ?? null, why: recite?.why ?? null, word: word() };
    throw new Error(`${e instanceof Error ? e.message : String(e)}\nThe panel: ${JSON.stringify(panel)}\n${earsNow().join('\n') || 'No Claude listens.'}`);
  });
  const shape = async (text: string) => {
    fill(said(), text);
    await wait(30);
    button('Shape')!.click();
  };
  const file = async () => JSON.stringify([(await engine.talkRead(tab()!.sessionId))!.to, (await engine.listSessions(project().path)).map((s) => s.id).sort()]);
  const before = await file();

  open();
  await until('the panel, with the cursor in it', () => on('.recite') && document.activeElement === said());
  must(button('Shape')!.disabled && button('Start again')!.disabled && gold() === 'Record' && !prompt(), 'There is nothing to do yet but to talk');
  fill(said(), 'um make it "blue", no wait, $green 绿色');
  await until('what to press next', () => gold() === 'Shape');
  hit(said(), 'Enter', main);
  await until('a structure and a prompt', () => on('.structure li')?.textContent === 'Goal: um make it "blue", no wait, $green 绿色' && prompt()?.value === 'SHAPED um make it "blue", no wait, $green 绿色');
  must(on('.structure')?.textContent?.includes('Knows: after clear') && gold() === 'Put in box' && !word(), 'It should know the conversation');
  fill(prompt()!, 'Make it green, please.');
  await shape(`${said().value}\nand round`);
  await until('both', () => prompt()?.value.endsWith('and round\nKEPT Make it green, please.'));
  done('turns what you say into a structure and a prompt, knows the conversation, and keeps what you changed');

  const copied: string[] = [];
  const clipboard = navigator.clipboard;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t: string) => (copied.push(t), Promise.resolve()) } });
  fill(prompt()!, 'Make it green.\nAnd round.');
  await wait(30);
  button('Copy')!.click();
  await until('the copy, with what you changed', () => copied.join() === 'Make it green.\nAnd round.' && !gold());
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
  write('first words');
  await wait(30);
  button('Put in box')!.click();
  await until('it in the box', () => area().value === 'first words\n\nMake it green.\nAnd round.' && document.activeElement === area() && area().selectionStart === area().value.length);
  await wait(400);
  must(area().value && !talk().seen.typed && talk().seen.working === null && (await file()) === before, 'Nothing is sent, and Claude hears nothing of it');
  write('');
  done('copies the prompt, or puts it in the box after what is there, and never sends it');

  // It was used, so it does not fill the panel the next time.
  const was = said().value;
  const close = async () => {
    on('[aria-label="Close Recite"]')!.click();
    await until('it closed', () => !on('.recite'));
  };
  must(was && prompt()?.value === 'Make it green.\nAnd round.', 'It should stay while the panel is open');
  await close();
  open();
  await until('an empty panel, with the cursor in it', () => said()?.value === '' && !prompt() && !on('.structure') && document.activeElement === said() && gold() === 'Record');
  fill(said(), 'new words');
  await until('only the new words', () => !button('Bring back the last one') && gold() === 'Shape');
  await close();
  open();
  await until('the words that were not used yet', () => said()?.value === 'new words' && !prompt());
  fill(said(), '');
  await until('the way back', () => button('Bring back the last one'));
  button('Bring back the last one')!.click();
  await until('the one before', () => said().value === was && prompt()?.value === 'Make it green.\nAnd round.' && on('.structure') && !button('Bring back the last one'));
  fill(prompt()!, 'Make it green.\nAnd round. And big.');
  await wait(30);
  await close();
  open();
  await until('the one that was changed since', () => prompt()?.value.endsWith('And big.') && said().value === was);
  done('begins empty after a prompt was used, and can bring the last one back');

  await shape('tool');
  await until('a word about the tool', () => bad().includes('instead of writing it down') && gold() === 'Shape');
  must(said().value === 'tool' && prompt()!.value.startsWith('Make it green.'), 'What was there should stay');
  await shape('limit');
  await until('Claude\'s own words', () => bad() === 'You reached your limit.');
  await shape('odd');
  await until('an answer in another form', () => prompt()?.value === 'ODD <answer>' && !on('.structure') && !word());
  fill(prompt()!, 'Mine.');
  await wait(30);
  button('Start again')!.click();
  must(store.now().question?.title.includes('not used yet'), 'It should ask before it throws your changes away');
  store.now().question!.answer(false);
  await until('them still there', () => prompt()?.value === 'Mine.');
  button('Start again')!.click();
  store.now().question!.answer(true);
  await until('an empty panel', () => !prompt() && !said().value && document.activeElement === said());
  done('says what went wrong, keeps your words, and asks before it throws your changes away');

  // In the middle of an answer. Escape is for the panel, and Claude goes on.
  await say('long three');
  await until('work', () => talk().seen.working !== null);
  await shape('slow');
  await until('the seconds', () => word().startsWith('Shaping…') && button('Stop shaping') && !button('Shape'));
  fill(said(), 'slow, and more');
  hit(said(), 'Escape');
  await until('it stopped', () => !word() && button('Shape') && on('.recite'));
  hit(said(), 'Escape');
  await until('it closed', () => !on('.recite') && document.activeElement === area());
  must(talk().seen.working !== null && !area().value, 'Claude should go on with its work');
  // From the terminal, by its key.
  [...document.querySelectorAll<HTMLElement>('.ways button')].find((b) => b.textContent === 'Terminal')!.click();
  await until('the terminal', () => !on('.face'));
  hit(document.body, engine.isMac ? 'r' : 'R', engine.isMac ? main : { ...main, shiftKey: true });
  await until('the panel again, with your words', () => on('.face') && said()?.value === 'slow, and more' && document.activeElement === said());
  await shape('while it works');
  await until('an answer while Claude works', () => prompt()?.value === 'SHAPED while it works');
  await until('Claude to be done', idle);
  await shape('something new');
  await until('a prompt without the one before', () => prompt()?.value === 'SHAPED something new');
  done('can be stopped, and works while Claude does, without stopping it');

  // The stand-in hears the same each time, and has no microphone.
  const spoken = (time: number) => `um time ${time} so ${'the quick brown fox and then '.repeat(12)}the end ${time}.`;
  const listens = () => word().startsWith('Listening…');
  const again = async () => {
    button('Start again')!.click();
    store.now().question?.answer(true);
    await until('an empty panel', () => !said().value && !prompt() && button('Record') && !word());
  };
  await again();
  fill(said(), 'typed first');
  await wait(30);
  button('Record')!.click();
  await until('it to listen, and to write while you talk', () => listens() && said().value.startsWith('typed first\num time 1 so the quick') && !said().value.endsWith('.'));
  must(said().readOnly && button('Stop') && document.activeElement === said(), 'It should show that it listens');
  await until('all of it', () => said().value.endsWith('the end 1'));
  button('Shape')!.click();
  await until('what you said, as a prompt', () => prompt()?.value === `SHAPED typed first\n${spoken(1)}`);
  must(said().value === `typed first\n${spoken(1)}` && !said().readOnly && button('Record'), 'Every word should be there once');
  await again();
  button('Record')!.click();
  await until('it to go on after it was cut off', () => listens() && said().value.endsWith('the end 3'));
  button('Stop')!.click();
  await until('the last words', () => button('Record') && !word());
  must(/^um time 2 so [\w ]{40,90} um time 3 so /.test(said().value) && said().value.endsWith(spoken(3)), 'What you said before it was cut off should stay');
  await again();
  button('Record')!.click();
  await until('it to listen', listens);
  button('Stop')!.click();
  await until('why there is nothing', () => bad() === 'No audio detected from microphone' && !said().value);
  button('Record')!.click();
  await until('it to listen again', () => listens() && said().value.length > 20);
  hit(said(), 'Escape');
  await until('it to stop, with the words', () => button('Record') && !word() && said().value.startsWith('um time 5') && said().value.endsWith('.'));
  button('Record')!.click();
  await until('more words', () => listens() && said().value.includes('\num time 6 so'));
  on('[aria-label="Close Recite"]')!.click();
  await until('the end of it when the panel closes', () => !on('.recite') && !findRecite(tab()!.id)!.hearing);
  must(findRecite(tab()!.id)!.now.said.endsWith('.'), 'The last words should still come');
  open();
  await until('the panel again', () => said()?.value.includes('um time 6 so') && !said().readOnly);
  await again();
  await shape('something new');
  await until('the prompt of before', () => prompt()?.value === 'SHAPED something new');
  done('writes down what you say while you talk, goes on when it is cut off, and stops when you stop it');

  // Closed again at once, while its Claude is just starting.
  const listeners = () => store.now().running.filter((l) => l.tabId?.startsWith('hear-') || (l.tabId === null && !project().tabs.some((t) => t.sessionId === l.sessionId)));
  await until('one that is ready to listen', () => listeners().length === 1);
  on('[aria-label="Close Recite"]')!.click();
  for (const ms of [20, 100, 250, 400, 550, 700]) {
    await wait(30);
    open();
    await until('the panel', () => on('.recite'));
    await wait(ms);
    on('[aria-label="Close Recite"]')!.click();
  }
  await wait(1500);
  await until('nothing that listens when the panel is closed', () => !listeners().length);
  open();
  await until('the panel again, as it was', () => prompt()?.value === 'SHAPED something new');
  done('leaves nothing behind that could listen when you close the panel');

  const first = tab()!;
  store.newSession(project().id);
  await until('another session without a panel', () => tab()!.id !== first.id && findTalk(tab()!.id)?.seen.box && !on('.recite'));
  open();
  await until('a word about its messages', () => said()?.value === '' && word().includes('no messages yet'));
  await shape('in an empty one');
  await until('an answer without a conversation', () => on('.structure')?.textContent?.includes('Knows: nothing') && prompt()?.value === 'SHAPED in an empty one');
  // Used, and then opened again days later: its words are still in the window's storage.
  button('Put in box')!.click();
  await until('it in the box', () => area().value === 'SHAPED in an empty one' && !gold());
  const used = tab()!.sessionId;
  findRecite(tab()!.id)!.save();
  const later = reciteFor('later');
  later.follow(used);
  must(later.now.prompt === 'SHAPED in an empty one', 'It should be kept');
  later.show();
  must(!later.now.said && !later.now.prompt && later.last?.prompt === 'SHAPED in an empty one', 'A used one should not come back by itself');
  dropRecite('later');
  store.showTab(project().id, first.id);
  await until('the words of the first one, and the cursor there', () => prompt()?.value === 'SHAPED something new' && document.activeElement === said());
  await store.closeTab(project().tabs.find((t) => t.id !== first.id)!.id, true);
  button('Start again')!.click();
  await wait(30);
  fill(said(), 'kept for later');
  await until('it kept', () => localStorage.getItem(`recite ${first.sessionId}`)?.includes('kept for later'));
  on('[aria-label="Close Recite"]')!.click();
  await until('it closed', () => !on('.recite'));
  done('each tab has its own panel, also before its first message');
}

export async function recitedBefore(done: (what: string) => void, { say, until }: Ways): Promise<void> {
  open();
  await until('what you said before Armstrong closed', () => said()?.value === 'kept for later');
  const was = tab()!.sessionId;
  await say('/clear');
  await until('your words in the new session', () => tab()!.sessionId !== was && said()?.value === 'kept for later' && !localStorage.getItem(`recite ${was}`));
  on('[aria-label="Close Recite"]')!.click();
  done('what you said out loud comes back, and goes along with /clear');
}
