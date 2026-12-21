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
}
