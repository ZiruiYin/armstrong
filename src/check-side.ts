import { tab, wait } from './check';
import * as engine from './engine';
import type { Talk } from './talk';
import { findScreen } from './terminals';

/* The automatic check of Claude's side chat (/btw) in its panel. It is a part of the one for the reading view,
   and uses its ways to look and to wait. The stand-in has a side chat with Claude's keys. */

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
const all = (q: string) => [...document.querySelectorAll<HTMLElement>(q)];
const panel = () => on('.side-chat');
const box = () => on<HTMLTextAreaElement>('.side-chat .side-ask')!;
const turns = () => all('.side-chat .side-turn').map((t) => t.textContent ?? '');
const turn = (n: number) => turns()[n] ?? '';
const button = (word: string) => all('.side-chat button, .recite button').find((b) => b.textContent === word);
const main = engine.isMac ? { metaKey: true } : { ctrlKey: true };

function fill(el: HTMLTextAreaElement, text: string): void {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const hit = (el: Element, key: string, more: KeyboardEventInit = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));
/** Claude's own keys, pressed in its terminal: Ctrl+X and one more. */
async function chord(key: string): Promise<void> {
  findScreen(tab()!.id)!.type('\x18');
  await wait(60);
  findScreen(tab()!.id)!.type(key);
}

export async function sideChatting(done: (what: string) => void, { area, talk, write, say, until, must, idle }: Ways): Promise<void> {
  const parts = () => all('.talk > *').map((e) => e.textContent ?? '');
  const ask = async (question: string) => {
    fill(box(), question);
    await wait(30);
    hit(box(), 'Enter');
  };

  on('.side-btn')!.click();
  await until('the side chat', () => panel() && document.activeElement === box() && on('.side-about'));
  await ask('what is in notes');
  await until('Claude’s answer on the side', () => turn(0).includes('SIDE "what is in notes" knows []') && on('.side-chat .prose strong'), 15_000);
  must(all('.side-chat .step').some((s) => /Read\s*notes\.txt/.test(s.textContent ?? '')), 'It should show what Claude read for it');
  await until('the cursor back in Claude’s box', () => talk().seen.side && !talk().seen.side?.focused);
  must(!parts().some((p) => p.includes('SIDE')), 'Nothing of the side chat should be in the conversation');
  await ask('and then');
  await until('the answer to the next question, which knows the first', () => turn(1).includes('SIDE "and then" knows ["what is in notes"]'), 15_000);
  await until('the cursor back in Claude’s box', () => !talk().seen.side?.focused);
  await say('hello beside it', 'HEARD "hello beside it"');
  must(turns().length === 2 && !parts().some((p) => p.includes('SIDE')), 'A message goes to the conversation, and not to the side chat');
  done('asks Claude on the side, in a panel, and goes on with the same chat');

  await say('longer three');
  await until('work', () => talk().seen.working !== null);
  write('/btw slowly while it works');
  await wait(30);
  hit(area(), 'Enter');
  await until('the question in the panel, from the box', () => turn(2).includes('slowly while it works') && !area().value);
  await until('both at work', () => talk().seen.side?.answering && talk().seen.working !== null);
  await until('the answer while Claude works', () => turn(2).includes('knows ["what is in notes","and then"]'), 15_000);
  must(talk().seen.working !== null && !talk().waiting.length, 'Claude still works, and nothing waits to be sent');
  // You went into its side chat in the terminal. Stop still stops Claude, and does not only hide the side chat.
  await chord('\t');
  await until('the cursor in Claude’s side chat', () => talk().seen.side?.focused);
  must(talk().seen.working !== null, 'Claude’s work should still be seen, with the cursor in its side chat');
  hit(area(), 'Escape');
  await until('the message back, because Claude had not begun', () => area().value === 'longer three' && idle());
  must(talk().seen.side && !talk().seen.side?.focused, 'The side chat should still be there');
  write('');
  done('asks on the side while Claude works, and Stop still stops Claude');

  on('.recite-btn')!.click();
  await until('Recite in front', () => on('.recite') && !panel() && on('.recite .panel-switch'));
  button('Side chat')!.click();
  await until('the side chat in front again, as it was', () => panel() && !on('.recite') && turns().length === 3);
  on('.recite-btn')!.click();
  await until('Recite in front again', () => on('.recite'));
  on('.recite-btn')!.click();
  await until('Recite away, and the side chat back', () => !on('.recite') && panel());
  // Nothing of yours is touched: what would be copied stays here.
  const copied: string[] = [];
  const clipboard = navigator.clipboard;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t: string) => (copied.push(t), Promise.resolve()) } });
  button('Copy')!.click();
  await until('the answer copied', () => copied[0]?.startsWith('SIDE "what is in notes" knows []'));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
  button('Use in conversation')!.click();
  await until('the first answer in the box', () => area().value.startsWith('From a side chat. The question:\n> what is in notes\n\nClaude\'s answer:\n> SIDE'));
  write('');
  on<HTMLButtonElement>('.side-chat header .icon-btn')!.click();
  await until('the side chat closed, here and in Claude', () => !panel() && !talk().seen.side);
  hit(document.body, engine.isMac ? 'b' : 'B', engine.isMac ? main : { ...main, shiftKey: true });
  await until('an empty side chat', () => panel() && !turns().length);
  await ask('a fresh one');
  await until('an answer that knows nothing before it', () => turn(0).includes('SIDE "a fresh one" knows []'), 15_000);
  done('shares its place with Recite, and closing it ends that chat');

  // You closed it in the terminal. The next question goes to a new one, and says so.
  await until('the cursor back in Claude’s box', () => !talk().seen.side?.focused);
  await chord('\t');
  await until('the cursor in its side chat', () => talk().seen.side?.focused);
  await chord('x');
  await until('its side chat closed', () => !talk().seen.side);
  await ask('after it closed');
  await until('a new one', () => turn(1).includes('SIDE "after it closed" knows []') && on('.side-note'), 15_000);
  hit(box(), 'Escape');
  await until('the box again', () => document.activeElement === area());
  must(panel() && !talk().seen.working, 'Esc in the panel goes to the box. It does not close it, and Claude does not get it');
  on<HTMLButtonElement>('.side-chat header .icon-btn')!.click();
  await until('the side chat closed', () => !panel() && !talk().seen.side);
  await say('hello after it', 'HEARD "hello after it"');
  done('notices a side chat that was closed in the terminal');

  await whileItAsks(done, { area, talk, write, say, until, must, idle }, ask);
}

/** Claude waits for you. It still answers on the side then, or your question waits for its turn. */
async function whileItAsks(done: (what: string) => void, { area, talk, say, until, must, idle }: Ways, ask: (question: string) => Promise<void>): Promise<void> {
  const ran = () => all('.talk > *').filter((e) => e.textContent?.includes('It ran.')).length;
  const rows = () => all('.box .row .name').map((e) => e.textContent);
  const screen = () => findScreen(tab()!.id)!;
  const open = () => rows().length === 3 && talk().asks.length === 1;
  const close = () => on<HTMLButtonElement>('.side-chat header .icon-btn')!.click();
  const held = (why: string) => on('.side-word')?.textContent === why && !on('.side-word.bad');
  let lost = false;
  const watch = talk().subscribe(() => { lost ||= !talk().asks.length || talk().answered(talk().asks[0]!); });

  for (const shape of ['a column', 'a frame']) {
    await say('run npm test ask');
    await until('its question', () => rows().length === 3);
    lost = false;
    const before = ran();
    on('.side-btn')!.click();
    await until('the side chat', () => panel());
    await ask(`while it asks, in ${shape}`);
    await until('an answer while Claude asks', () => turn(0).includes(`SIDE "while it asks, in ${shape}" knows []`), 15_000);
    await until('its question on its screen again', () => talk().seen.ask?.ready && !talk().seen.box);
    await ask('2 more words');
    await until('an answer to a follow-up', () => turn(1).includes(`SIDE "2 more words" knows ["while it asks, in ${shape}"]`), 15_000);
    await until('its question on its screen again', () => talk().seen.ask?.ready && !talk().seen.box);
    must(open() && !lost && ran() === before, 'Its question should be open all the time');
    must(!area().value && !talk().seen.typed, 'Nothing should be left in a box');
    // Closed here while Claude asks, it is closed there when Claude has its box again.
    if (shape === 'a frame') close();
    hit(area(), '2');
    await until('the step after your yes', () => !on('.row') && idle());
    if (shape === 'a frame') await until('the side chat closed in Claude too', () => !talk().seen.side);
    else {
      await until('the side chat still there', () => talk().seen.side && !talk().seen.side?.focused && turns().length === 2);
      close();
      await until('the side chat closed', () => !panel() && !talk().seen.side);
    }
  }
  // Its question comes up just while you ask.
  for (const [n, ms] of [0, 300].entries()) {
    await say('run npm test ask');
    await wait(ms);
    if (!panel()) on('.side-btn')!.click();
    await until('the side chat', () => panel());
    const before = ran();
    await ask(`1 2 3 just then ${n}`);
    await until('an answer all the same', () => turn(n).includes(`SIDE "1 2 3 just then ${n}"`), 15_000);
    await until('its question', () => open() && talk().seen.ask?.ready && !talk().seen.box);
    must(ran() === before && !area().value, 'Nothing should be allowed before you say so');
    hit(area(), '3');
    await until('Claude to be done', () => !on('.row') && idle());
  }
  close();
  await until('the side chat closed', () => !panel() && !talk().seen.side);
  done('asks on the side while Claude asks for permission, and leaves that question open');

  // An arrow was pressed in the terminal. Claude’s box does not come back for words then, and Enter would say yes.
  await say('run npm test ask');
  await until('its question', () => rows().length === 3);
  screen().type('\x1b[B');
  on('.side-btn')!.click();
  await until('the side chat', () => panel());
  await ask('not now');
  await until('word that it waits', () => held('Waiting until you’ve answered Claude’s question'), 10_000);
  must(open() && turns().length === 1, 'Its question should still be open');
  hit(area(), '3');
  await until('the answer, by itself', () => turn(0).includes('SIDE "not now" knows []'), 15_000);
  await until('Claude to be done', idle);

  await say('ask');
  await until('its choices', () => rows().join().startsWith('Red'));
  await ask('between its choices');
  await until('word that it waits', () => turns().length === 2 && held('Waiting until you’ve answered Claude’s question'));
  must(!screen().text().includes('between its choices'), 'Nothing should be typed into its choices');
  hit(area(), '1');
  await until('its second question', () => rows()[0]?.startsWith('Apple'));
  hit(area(), '1');
  hit(area(), 'Enter');
  await until('the answer, by itself', () => turn(1).includes('SIDE "between its choices" knows ["not now"]'), 15_000);
  await until('Claude to be done', idle);

  await say('/model');
  await until('its own screen', () => talk().face === 'own');
  talk().setWay('reading');
  await until('the side chat beside it', () => panel());
  await ask('behind a screen');
  await until('word that it waits', () => turns().length === 3 && held('Waiting until Claude’s own screen is closed'));
  // You do not want to know it any more.
  close();
  await until('the side chat away', () => !panel());
  on('.side-btn')!.click();
  await until('an empty one', () => panel() && !turns().length);
  await ask('this instead');
  await until('word that it waits', () => held('Waiting until Claude’s own screen is closed'));
  screen().type('\x1b');
  await until('the answer, by itself', () => turn(0).includes('SIDE "this instead" knows []'), 15_000);
  await until('the cursor back in Claude’s box', () => talk().seen.side && !talk().seen.side?.focused);
  close();
  await until('the side chat closed', () => !panel() && !talk().seen.side);
  watch();
  must(!screen().text().includes('behind a screen'), 'What you closed is not asked');
  done('keeps a side question until Claude has time for it, and then asks it by itself');
}
