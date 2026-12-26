import { project, tab, until, wait } from './check';
import { nothing } from './model';
import * as store from './store';
import { findTalk, type Talk } from './talk';
import { findScreen } from './terminals';

/* Does Reading use the words of Claude's terminal? A conversation with one case for each sentence says itself what
   Reading should make of it: see test/words.mjs. In the check of the reading view the stand-in writes it. With
   `npm run test:words` the real Claude opens it, and its terminal has to say the same words. */

interface Case { name: string; should: string; reads: string[] }

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
/** Without the spaces, and without the signs that the terminal draws around it. */
const bare = (text: string) => text.replace(/[\s│⎿●∷※✻]+/g, '');
const lines = (el: HTMLElement): string[] =>
  el.matches('.steps') ? [...el.querySelectorAll<HTMLElement>('summary')].map((s) => flat(s.innerText))
    : [flat((el.matches('.ended') ? el.querySelector('span')! : el.querySelector<HTMLElement>('summary') ?? el).innerText)];

function casesIn(talk: Talk): Case[] {
  const should = talk.items.flatMap((i) => (i.kind === 'say' && i.text.startsWith('SAYS') ? [i.text.slice(5)] : []));
  const all: Case[] = [];
  let open: Case | null = null;
  for (const el of document.querySelectorAll<HTMLElement>('.talk > *')) {
    const text = el.textContent ?? '';
    const name = /^CASE \d+ (\w+)$/.exec(text)?.[1];
    if (name) open = { name, should: '', reads: [] };
    else if (open && text.startsWith('SAYS')) {
      all.push({ ...open, should: should[all.length] ?? '' });
      open = null;
    } else open?.reads.push(...lines(el));
  }
  return all;
}

/** What the terminal has between the question and the answer of each case. */
const inTerminal = (text: string): Map<string, string> =>
  new Map(text.split(/^[❯>] CASE \d+ /m).slice(1).map((part) => [/^\w+/.exec(part)![0], part.split('\n').slice(1).join('\n').split(/^● SAYS/m)[0]!]));

function wrong(all: Case[], terminal?: Map<string, string>): string[] {
  return all.flatMap(({ name, should, reads }) => {
    const parts = should.split('|').filter(Boolean);
    const says = reads.join(' ');
    const found: string[] = [];
    if (should === '=') { if (!/ \d+m \d+s · done \S/.test(says)) found.push(`${name}: Reading says “${says}”, without how long it took and when it was done`); }
    else if (bare(says) !== bare(parts.map((p) => p.replace(/^~/, '')).join(''))) found.push(`${name}: Reading says “${says}”, and not “${should}”`);
    if (!terminal) return found;
    const there = terminal.get(name) ?? '';
    const own = should === '=' ? reads.slice(-1) : parts.filter((p) => p[0] !== '~');
    for (const p of own) if (!bare(there).includes(bare(p))) found.push(`${name}: the terminal does not say “${p}”, but “${flat(there)}”`);
    if (!own.length && bare(there)) found.push(`${name}: the terminal says “${flat(there)}”, and not nothing`);
    return found;
  });
}

const stop = (all: string[]) => { if (all.length) throw new Error(`Not Claude's words:\n${all.join('\n')}`); };

/** With the stand-in. It has just written all of it. */
export function saysTheSame(talk: Talk): void {
  const all = casesIn(talk);
  if (all.length < 60) throw new Error(`Only ${all.length} cases are there`);
  stop(wrong(all));
}

/** With the real Claude, which opened the conversation. */
export async function words(folder: string, done: (what: string) => void): Promise<void> {
  // High enough for all of it at once, from the start.
  const tall = document.createElement('style');
  tall.textContent = '.screen { height: 17000px !important; }';
  document.head.append(tall);
  await store.addProject(`${folder}/talking`, nothing());
  const talk = () => findTalk(tab()?.id);
  const screen = () => findScreen(tab()?.id);
  await until('the real Claude with its box', () => talk()?.seen.box, 60_000);
  const count = () => casesIn(talk()!).length;
  await until('the conversation in Reading', () => count() > 60, 30_000);
  let terminal = new Map<string, string>();
  await until('all of it in the terminal', () => (terminal = inTerminal(screen()!.text())).size === count() && /^● SAYS =/m.test(screen()!.text()), 40_000);
  await wait(500);
  const all = casesIn(talk()!);
  stop(wrong(all, terminal));
  done(`${all.length} sentences are the same in the terminal and in Reading, with ${/Claude Code v[\d.]+/.exec(screen()!.text())?.[0] ?? 'this Claude'}`);
  await store.closeTab(project().tabs[0]!.id, true);
}
