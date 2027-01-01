import { useSyncExternalStore } from 'react';
import { look, NOTHING, type Dialog, type Look } from './claude';
import * as engine from './engine';
import { Flows, type Phase } from './flows';
import { findRecite } from './recite';
import { Side, type SideNews } from './side';
import { findScreen, type Screen } from './terminals';

/* The conversation of one tab, as it is shown to be read, and what you send to it. Three things are put
   together here: Claude's file has everything, a little late. Its reports say at once what it does. And its
   terminal, which always runs behind this, says what it is doing now and takes what you type. */

/* ---------- What comes from the Rust side: the same shapes as in claude/talk.rs ---------- */

export type Said = { as: 'text' | 'pasted'; text: string };
export interface Hunk { old: number; new: number; lines: string[] }
export type Body =
  | { as: 'text'; text: string; code: boolean; from: number | null }
  | { as: 'words'; text: string }
  | { as: 'diff'; file: string | null; parts: Hunk[] }
  | { as: 'todo'; list: { state: string; text: string }[] }
  | { as: 'links'; links: { title: string; url: string }[] }
  | { as: 'answers'; list: [string, string][] }
  | { as: 'picture'; at: number; nth: number }
  | { as: 'phases'; list: Phase[] }
  | { as: 'flow'; run: string; task: string; home: string; name: string; about: string; phases: Phase[] };

export interface Step { kind: 'step'; id: string; act: string; tool: string; target: string; about: string; no: string; wrong: string; given: Body[] }
export interface Done { kind: 'done'; id: string; bad: boolean; refused: '' | 'you' | 'rule'; began: boolean; short: string; why: string; body: Body[]; agent: string }
export type Piece =
  | { kind: 'you'; said: Said[]; pictures: Body[] }
  | { kind: 'command' | 'shell' | 'say'; text: string }
  | { kind: 'wait'; text: string; agent: string; said: string }
  | { kind: 'report'; agent: string; text: string }
  | { kind: 'think'; text: string; since: string }
  | { kind: 'cut' | 'note' | 'trouble' | 'recap'; text: string }
  | { kind: 'commandSaid' | 'shellSaid'; text: string; bad: boolean }
  | { kind: 'next'; text: string | null }
  | { kind: 'time'; ms: number }
  | { kind: 'link'; name: string; url: string }
  | { kind: 'back'; to: number }
  | Step
  | Done;

export interface Part { pieces: Piece[]; places: [at: number, when: string][]; from: number; to: number; model: string | null; fresh: boolean }

export interface Choosing { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string; preview?: string }[] }

export type News = { session?: string; effort?: string | null; model?: string | null } & (
  | { what: 'say'; id: string; at: number; text: string }
  | { what: 'you'; said: Said[] }
  | { what: 'piece'; piece: Step | Done }
  | { what: 'ask'; ask: number; step: Step; questions?: Choosing[] | null; helper?: string | null }
  | { what: 'asked'; ask: number }
  | { what: 'stop' | 'end' }
  | SideNews
);

/* ---------- What is on the screen ---------- */

/** `heard` is what Claude reported and is not in its file yet. `at` is the place in the file of the rest, and `when` its time. */
interface Base { key: number; heard?: number; at?: number; when?: number }
export type Item = Base & (
  | { kind: 'you'; said: Said[]; pictures: (Body | { as: 'shown'; url: string | null; name: string })[] }
  | { kind: 'command' | 'shell'; text: string; answer?: { text: string; bad: boolean } }
  | { kind: 'say'; text: string; id?: string; parts?: string[] }
  | { kind: 'think'; text: string; since: string }
  | { kind: 'cut' | 'note' | 'trouble' | 'recap'; text: string }
  | { kind: 'time'; ms: number }
  | { kind: 'link'; name: string; url: string }
  | (Step & { done?: Done })
);
type Bare<T> = T extends unknown ? Omit<T, 'key'> : never;

export interface Ask {
  id: number;
  step: Step;
  questions: Choosing[] | null;
  helper: string | null;
  at: number;
}

/** Something that goes with a message: a picture or file by its place, or a long text that was pasted. */
/** What a side question waits for: that you answer Claude, or close a screen of its own. */
export type Held = 'question' | 'screen';

export interface Chip { name: string; path?: string; text?: string; url?: string }
export interface Draft { text: string; caret: number; chips: Chip[]; shell: boolean }
const EMPTY: Draft = { text: '', caret: 0, chips: [], shell: false };

export type Face = 'reading' | 'terminal' | 'own';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** To find the same text again. Claude changes spaces a little, and gives pictures a number. */
/** For Claude's side chat: Enter would ask at once. */
const oneLine = (text: string): string => text.replace(/\s*\n\s*/g, ' ');
/** Words that hold Claude's box, and that answer nothing. The last one makes room for yours. */
const WAKE = '/btw side';
/** Which question it is, in its own words. */
const asking = (ask: Dialog): string => [ask.title, ...ask.about, ask.question].join('\n');
const bare = (text: string): string => text.replace(/\[(?:Image|Pasted text) #\d+[^\]]*\]/g, '').replace(/\s+/g, '');
const wordsOf = (said: Said[]): string => said.map((s) => s.text).join('\n');

/** What waits because Claude Code itself put it there. It is not yours, so it does not wait on the box. */
export const isNotice = (text: string): boolean => /^(<task-notification|<agent-message from="|Resume the paused workflow by calling: Workflow\(|Another Claude session sent a message:)/.test(text);

/** Pieces this long reach Claude as typed text. A longer one would be marked as pasted. */
const PIECE = 240;
/** Pasted text that is longer than this is shown as one thing, with its number of lines. */
export const isLong = (text: string): boolean => text.length > 800 || text.split('\n').length > 8;

const MARKS = /\[(?:Image|Pasted text) #\d+[^\]]*\] ?/g;
const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;

/** A message, in the pieces it is typed in. Between two lines goes the one key that Claude always takes as a new line. */
export function pieces(text: string): string[] {
  const all: string[] = [];
  text.replaceAll('\t', '    ').replace(/\r\n?/g, '\n').split('\n').forEach((line, i) => {
    if (i) all.push('\n');
    const letters = [...line];
    for (let at = 0; at < letters.length; ) {
      let part = '';
      while (at < letters.length && part.length < PIECE) part += letters[at++];
      all.push(paste(part));
    }
  });
  return all;
}

export class Talk {
  items: Item[] = [];
  asks: Ask[] = [];
  /** Messages that Claude takes as soon as it can. `sure` when its file has them too. From a helper: which one, and its words. */
  waiting: { text: string; sure: boolean; since: number; agent?: string; said?: string }[] = [];
  seen: Look = NOTHING;
  model: string | null = null;
  effort: string | null = null;
  draft: Draft = EMPTY;
  /** What you chose to look at. Claude's own screens show by themselves. */
  way: 'reading' | 'terminal';
  /** A screen of Claude's own is open, such as /model. */
  own = false;
  /** You want to read while that screen is open. */
  private aside = false;
  private ownClosed = 0;
  /** Where the part of the file begins that was read so far. 0 is everything. */
  from = 0;
  session: string | null = null;
  /** Whose file it is. Until you write in a copy, that is the one it was copied from. */
  source: string | null = null;
  private copyOf: string | undefined;
  private to: number | undefined;
  /** Where the next piece from the file belongs. What was only reported stands after it. */
  private mark = 0;
  private keys = 0;
  private reading = false;
  private again = false;
  private sending = false;
  private calm = 0;
  private sent: Chip[] = [];
  private lateDone = new Map<string, Done>();
  /** What helpers reported, in the order of the file. */
  private reports: { agent: string; text: string; at: number }[] = [];
  /** Parts of the file that you took back, of which the beginning was not read yet. */
  private gone: { from: number; to: number }[] = [];
  /** The command that an answer belongs to. */
  private asked = 0;
  private place = 0;
  private when = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private version = 0;
  private readonly listeners = new Set<() => void>();
  private readonly draftListeners = new Set<() => void>();
  private lastRead = 0;
  /** It is on the screen now, so it has to keep up. */
  shown = false;
  /** Puts the cursor in the box. Set while the box is there. */
  focusBox: (() => void) | null = null;
  /** Claude's side chat (/btw), in the panel beside this. */
  readonly side: Side = new Side(this);
  readonly flows: Flows = new Flows(this);

  constructor(readonly tabId: string) {
    this.way = localStorage.getItem('way') === 'terminal' ? 'terminal' : 'reading';
  }

  get screen(): Screen | undefined { return findScreen(this.tabId); }

  readonly subscribe = (fn: () => void) => (this.listeners.add(fn), () => void this.listeners.delete(fn));
  readonly subscribeDraft = (fn: () => void) => (this.draftListeners.add(fn), () => void this.draftListeners.delete(fn));
  readonly getVersion = () => this.version;
  readonly getDraft = () => this.draft;

  private changed(): void {
    this.version++;
    this.listeners.forEach((fn) => fn());
    this.flows.wake();
  }
  redraw(): void { this.changed(); }

  setDraft(next: Partial<Draft>): void {
    this.draft = { ...this.draft, ...next };
    this.draftListeners.forEach((fn) => fn());
  }

  get face(): Face {
    if (this.way === 'terminal') return 'terminal';
    return this.own && !this.aside ? 'own' : 'reading';
  }

  setWay(way: 'reading' | 'terminal'): void {
    this.way = way;
    this.aside = way === 'reading' && this.own;
    localStorage.setItem('way', way);
    this.changed();
    this.poke(0);
    if (way === 'reading') this.takeBack();
  }

  /* ---------- The file ---------- */

  follow(session: string, copyOf?: string): void {
    if (session === this.session) return;
    const next = this.session !== null;
    this.session = session;
    this.copyOf = copyOf;
    if (next) this.clear();
    this.poke(0);
  }

  private clear(): void {
    this.items = [];
    this.waiting = [];
    this.mark = this.from = 0;
    this.source = null;
    this.to = undefined;
    this.lateDone.clear();
    this.flows.open = null;
    this.changed();
  }

  /** Look in the file soon: something happened. */
  poke(ms = 60): void {
    this.timers.push(setTimeout(() => void this.readOn(), ms));
    if (this.timers.length > 6) clearTimeout(this.timers.shift());
  }

  private async readOn(): Promise<void> {
    if (this.reading) return void (this.again = true);
    this.reading = true;
    do {
      this.again = false;
      this.lastRead = Date.now();
      const session = this.session;
      if (!session) break;
      let source = session;
      let part = await engine.talkRead(session, this.source === session ? { since: this.to } : {}).catch(() => null);
      // A copy has no file of its own until you write in it.
      if (!part && this.copyOf && this.source !== session) part = await engine.talkRead((source = this.copyOf), this.source === source ? { since: this.to } : {}).catch(() => null);
      if (this.session !== session) this.again = true;
      else if (part) this.take(part, source);
    } while (this.again);
    this.reading = false;
  }

  private take(part: Part, source: string): void {
    const first = this.source !== source || part.fresh || this.to === undefined;
    if (!first && !part.pieces.length) return void (this.to = part.to);
    if (first) {
      // What was only reported belongs to the end of what is read now.
      this.items = this.items.filter((i) => i.heard);
      this.mark = 0;
      this.gone = [];
      this.reports = [];
      this.from = part.from;
      this.source = source;
    } else this.items = [...this.items];
    this.to = part.to;
    if (part.model) this.model = part.model;
    const before = this.waiting;
    this.addAll(part);
    // What waited in an earlier run of Claude does not wait any more.
    if (first) this.waiting = before;
    this.changed();
  }

  /** The part before what is shown. */
  async earlier(): Promise<boolean> {
    // At the top nothing more is scrolled, so nobody would ask a second time.
    while (this.reading) await new Promise((r) => setTimeout(r, 20));
    if (!this.from || !this.source) return false;
    this.reading = true;
    const source = this.source;
    const part = await engine.talkRead(source, { before: this.from }).catch(() => null);
    this.reading = false;
    if (this.again) this.poke(0); // Something new was said meanwhile.
    if (!part || source !== this.source) return false;
    const { items, mark, waiting } = this;
    this.items = [];
    this.mark = 0;
    this.addAll(part);
    this.mark = this.items.length + mark;
    this.items = [...this.items, ...items];
    this.waiting = waiting;
    this.from = part.from;
    this.changed();
    return true;
  }

  private addAll(part: Part): void {
    part.pieces.forEach((piece, i) => {
      this.place = part.places[i]![0];
      this.when = Date.parse(part.places[i]![1]) || 0;
      if (piece.kind === 'back') this.takenBack(piece.to, this.place);
      else if (!this.gone.some((g) => this.place >= g.from && this.place < g.to)) this.add(piece);
    });
  }

  /** You went back to an earlier message, or stopped Claude before it began. What came after that goes away. */
  private takenBack(from: number, to: number): void {
    const old = this.items.slice(0, this.mark);
    if (from < (old[0]?.at ?? Infinity)) this.gone.push({ from, to });
    const left = old.filter((i) => (i.at ?? 0) < from);
    this.items = [...left, ...this.items.slice(this.mark)];
    this.mark = left.length;
  }

  /** One piece from the file. If it was reported before, it takes the place of that. */
  private add(piece: Exclude<Piece, { kind: 'back' }>): void {
    switch (piece.kind) {
      case 'done': return this.finish(piece);
      case 'wait': {
        if (isNotice(piece.text)) this.flows.notice(piece.text);
        const at = this.waiting.findIndex((w) => !w.sure && bare(w.text) === bare(piece.text));
        if (at >= 0) this.waiting = this.waiting.map((w, i) => (i === at ? { ...w, sure: true } : w));
        else this.waiting = [...this.waiting, { text: piece.text, sure: true, since: Date.now(), agent: piece.agent, said: piece.said }];
        return;
      }
      case 'report': return void (this.reports = [...this.reports, { agent: piece.agent, text: piece.text, at: this.place }].sort((a, b) => a.at - b.at));
      case 'next': return this.leaves(piece.text);
      case 'commandSaid':
      case 'shellSaid': {
        const kind = piece.kind === 'shellSaid' ? 'shell' : 'command';
        const at = this.items.findIndex((i) => i.key === this.asked && i.kind === kind);
        const answer = { text: piece.text, bad: piece.bad };
        this.asked = 0;
        if (at >= 0) this.items[at] = { ...this.items[at]!, answer } as Item;
        else this.put({ kind, text: '', answer });
        return;
      }
      case 'you': {
        const words = bare(wordsOf(piece.said));
        this.leaves(wordsOf(piece.said), true);
        const shown = this.put({ kind: 'you', said: piece.said, pictures: piece.pictures }, (i) => (i.kind === 'you' && bare(wordsOf(i.said)) === words) || (i.kind === 'command' && bare(i.text) === words));
        // The picture you just gave is already here, so it does not have to be read from the file.
        if (shown?.kind === 'you' && shown.pictures.length) this.items = this.items.map((i) => (i.key === shown.key ? { ...i, pictures: shown.pictures } as Item : i));
        return;
      }
      case 'command': {
        const was = this.put({ kind: 'command', text: piece.text }, (i) => (i.kind === 'command' ? bare(i.text) === bare(piece.text) : i.kind === 'you' && bare(wordsOf(i.said)) === bare(piece.text)));
        this.asked = was?.key ?? this.keys;
        return;
      }
      case 'shell': {
        const was = this.put({ kind: 'shell', text: piece.text }, (i) => i.kind === 'shell' && bare(i.text) === bare(piece.text));
        this.asked = was?.key ?? this.keys;
        return;
      }
      case 'say': {
        const words = bare(piece.text);
        return void this.put({ kind: 'say', text: piece.text }, (i) => i.kind === 'say' && !!i.text.trim() && (words.startsWith(bare(i.text)) || bare(i.text).startsWith(words)));
      }
      case 'step': {
        const was = this.put({ ...piece }, (i) => i.kind === 'step' && i.id === piece.id);
        const done = (was?.kind === 'step' && was.done) || this.lateDone.get(piece.id);
        if (done) this.items[this.mark - 1] = { ...this.items[this.mark - 1]!, done } as Item;
        // The file may have an older text with a plan than the one you were asked about.
        if (was?.kind === 'step' && was.act === 'plan') this.items[this.mark - 1] = { ...this.items[this.mark - 1]!, given: was.given, target: was.target } as Item;
        return;
      }
      case 'link':
        if (this.items.some((i) => i.kind === 'link' && i.url === piece.url)) return;
        return void this.put({ ...piece });
      default: return void this.put({ ...piece });
    }
  }

  /**
   * Puts it where the file has it. Gives back what was reported about the same thing. A command that only
   * opens a screen comes into the file late, or never, so what came after it goes below it.
   */
  private put(item: Bare<Item>, same?: (i: Item) => boolean): Item | undefined {
    const at = same ? this.items.findIndex((i) => !!i.heard && same(i)) : -1;
    const was = this.items[at];
    const late = () => { const i = this.items[this.mark]; return i?.kind === 'command' && i.heard! < this.when; };
    while (!was && late()) this.mark++;
    this.items.splice(was ? at : this.mark, was ? 1 : 0, { ...item, at: this.place, when: this.when, key: was?.key ?? ++this.keys } as Item);
    this.mark = was && at < this.mark ? this.mark : (was ? at : this.mark) + 1;
    return was;
  }

  private finish(done: Done): void {
    const at = this.items.findLastIndex((i) => i.kind === 'step' && i.id === done.id);
    if (at >= 0) this.items[at] = { ...(this.items[at] as Item & Step), done };
    else this.lateDone.set(done.id, done);
  }

  /** What the helper of this step reported, when only a message has it: the first one after this step. */
  reportOf({ at, done }: Item & Step & { done?: Done }): string | undefined {
    if (!done?.agent || done.body.length || at === undefined) return undefined;
    return this.reports.find((r) => r.agent === done.agent && r.at > at)?.text;
  }

  /** What helpers say while Claude is busy. Its terminal shows that at once, but not what one read in the web for it. */
  coming(): Item[] {
    return this.waiting.flatMap(({ agent, said }, i): Item[] => {
      const by = agent ? this.items.findLast((s) => s.kind === 'step' && s.act === 'helper' && s.done?.agent === agent) as Step | undefined : undefined;
      if (!by || by.about === 'web-fetch') return [];
      const target = `Message from @${by.about === 'Agent' ? 'general-purpose' : by.about}`;
      const done: Done = { kind: 'done', id: '', bad: false, refused: '', began: false, short: '', why: '', body: said ? [{ as: 'words', text: said }] : [], agent: '' };
      return [{ kind: 'step', key: -1 - i, id: '', act: 'message', tool: 'branch', target, about: '', no: '', wrong: '', given: [], done }];
    });
  }

  /** A message does not wait any more. */
  private leaves(text: string | null, only = false): void {
    let at = text === null ? this.waiting.findIndex((w) => w.sure) : this.waiting.findIndex((w) => bare(w.text) === bare(text));
    if (at < 0 && !only) at = this.waiting.findIndex((w) => w.sure);
    if (at >= 0) this.waiting = this.waiting.filter((_, i) => i !== at);
  }

  /* ---------- What Claude reports ---------- */

  readonly hear = (news: News): void => {
    if (news.effort) this.effort = news.effort;
    if (news.model) this.model = news.model;
    const heard = Date.now();
    // After /clear, Claude goes on in another file.
    if (news.session && this.session && news.session !== this.session) this.follow(news.session);
    const add = (item: Bare<Item>) => { this.items = [...this.items, { ...item, key: ++this.keys, heard } as Item]; };
    switch (news.what) {
      case 'say': {
        const at = this.items.findLastIndex((i) => i.kind === 'say' && i.id === news.id);
        const was = this.items[at];
        const parts = was?.kind === 'say' ? [...(was.parts ?? [])] : [];
        parts[news.at] = news.text;
        const text = parts.join('');
        if (was) {
          // The file was quicker: it has all of it already.
          if (was.heard) this.items = this.items.map((i, n) => (n === at ? { ...was, parts, text } as Item : i));
        } else add({ kind: 'say', text, parts, id: news.id });
        break;
      }
      case 'you': {
        const words = bare(wordsOf(news.said));
        // It seemed that Claude was working, but it begins with this one at once.
        const begins = this.waiting.findIndex((w) => !w.sure && bare(w.text) === words);
        if (begins >= 0) {
          this.waiting = this.waiting.filter((_, i) => i !== begins);
          add({ kind: 'you', said: news.said, pictures: [] });
          break;
        }
        // The file may be quicker than this report, even with the whole answer.
        const late = (i: Item, n: number) => n >= this.mark || heard - (i.when ?? 0) < 10_000;
        const known = this.items.some((i, n) => ((i.kind === 'you' && bare(wordsOf(i.said)) === words) || (i.kind === 'command' && bare(i.text) === words)) && late(i, n))
          || this.waiting.some((w) => bare(w.text) === words);
        if (!known) this.youSaid(wordsOf(news.said), news.said, []);
        break;
      }
      case 'piece':
        if (news.piece.kind === 'done') {
          this.items = [...this.items];
          this.finish(news.piece);
          // It ran, so a question about it was answered.
          const id = news.piece.id;
          const ran = this.items.findLast((i) => i.kind === 'step' && i.id === id) as Step | undefined;
          const asked = ran && this.asks.find((a) => a.step.act === ran.act && a.step.target === ran.target);
          if (asked) this.letGo(asked.id);
        } else if (!this.items.some((i) => i.kind === 'step' && i.id === news.piece.id)) add({ ...news.piece });
        break;
      case 'ask':
        this.asks = [...this.asks, { id: news.ask, step: news.step, questions: news.questions ?? null, helper: news.helper ?? null, at: heard }];
        this.own = this.aside = false;
        // Its screen may have been seen before this came. It is not a screen of Claude's own after all.
        clearTimeout(this.noticing);
        this.noticed = '';
        this.lookSoon(50);
        break;
      case 'asked': this.asks = this.asks.filter((a) => a.id !== news.ask); break;
      case 'end': this.ended = heard; break;
      case 'side': case 'side-step': return this.side.hear(news);
    }
    this.changed();
    this.poke();
    if (news.what !== 'say') this.poke(500);
    this.tidySoon();
  };

  private youSaid(text: string, said: Said[], chips: Chip[]): void {
    const heard = Date.now();
    if (this.seen.working !== null) this.waiting = [...this.waiting, { text, sure: false, since: heard }];
    else if (/^\/[\w:.-]+/.test(text) && !chips.length) this.items = [...this.items, { kind: 'command', text, key: ++this.keys, heard }];
    else {
      const pictures = chips.filter((c) => c.path).map((c) => ({ as: 'shown' as const, url: c.url ?? null, name: c.name }));
      this.items = [...this.items, { kind: 'you', said, pictures, key: ++this.keys, heard }];
    }
  }

  /* ---------- What its terminal shows ---------- */

  private soon: ReturnType<typeof setTimeout> | undefined;
  private lastWrite = 0;
  /** Since when it seems to be done. */
  private rest = 0;
  /** What was noticed and may still go away by itself. */
  private noticed = '';

  /** Something was drawn in the terminal. */
  readonly drawn = (): void => {
    this.lastWrite = Date.now();
    this.lookSoon(50);
  };

  private lookSoon(ms: number): void {
    this.soon ??= setTimeout(() => {
      this.soon = undefined;
      this.lookNow();
    }, ms);
  }

  private lookNow(): void {
    const screen = this.screen;
    if (!screen) return;
    const before = this.seen;
    const now = look(screen.term);
    // A question of Claude's takes the place of the rows below its box. They go on meanwhile.
    if (!now.box && this.asks.length) now.helpers = before.helpers;
    // In a screen that is half drawn, the line about the work may be missing. Only a moment later it is true.
    if (before.working === null || now.working !== null) this.rest = 0;
    else if (Date.now() - (this.rest ||= Date.now()) < 120) {
      now.working = before.working;
      this.lookSoon(80);
    }
    if (JSON.stringify(now) !== JSON.stringify(before)) {
      this.seen = now;
      if (now.model && !this.model) this.model = now.model;
      if (now.effort) this.effort = now.effort;
      if (before.working !== null && now.working === null) {
        this.poke(150);
        this.tidySoon();
      }
      this.changed();
    }
    this.compare();
    this.notice();
    // Also when its reports do not come, for example because hooks are off on this computer.
    if (this.shown && Date.now() - this.lastRead > 1200) this.poke(0);
  }

  /** The question that its terminal shows, or showed last. */
  private open = 0;
  private closing: ReturnType<typeof setTimeout> | undefined;

  /** The question to answer now. With more than one, that is the one Claude shows. */
  get ask(): Ask | undefined { return this.asks.find((a) => a.id === this.open) ?? this.asks[0]; }
  /** Claude has drawn this question with its own choices. */
  shows(ask: Ask): boolean { return ask.id === this.open; }
  /** The question that one of its choices is being pressed for. */
  private picked = 0;
  /** You answered it, or it went from Claude's screen. It counts as open for a moment longer, as it may only be drawn again. */
  answered(ask: Ask): boolean { return ask.id === this.picked || (this.shows(ask) && !this.seen.ask && !this.seen.behind); }
  /** Waits for that moment. No when the question is still open after all. */
  async closes(ask: Ask): Promise<boolean> {
    const over = () => !this.asks.some((a) => a.id === ask.id);
    await this.until(() => over() || !this.answered(ask), 8000);
    return over();
  }

  /** Which question is open in its terminal. One that was there and went away has been answered. */
  private compare(): void {
    const { ask, behind, empty } = this.seen;
    if (!this.asks.length || empty) return;
    if (!ask && !behind) {
      const open = this.open;
      if (this.ask?.id === open) this.closing ??= setTimeout(() => { this.closing = undefined; this.letGo(open); this.changed(); }, 300);
      return;
    }
    clearTimeout(this.closing);
    this.closing = undefined;
    if (!ask?.ready) return;
    const words = bare([ask.title, ...ask.about, ask.question].join(''));
    // A workflow is asked about in its own words, without its name.
    const by = (a: Ask) => (a.step.act === 'flow' && a.step.about) || a.step.target;
    const fits = (a: Ask | undefined) => !!a && !!by(a) && words.includes(bare(by(a)));
    const now = fits(this.ask) ? this.ask! : this.asks.find(fits) ?? this.ask!;
    if (now.id === this.open) return;
    const before = this.open;
    this.open = now.id;
    this.letGo(before);
    this.changed();
  }

  private letGo(id: number): void {
    if (!this.asks.some((a) => a.id === id)) return;
    this.asks = this.asks.filter((a) => a.id !== id);
    void engine.letGo(id);
    this.poke(200);
    this.tidySoon();
  }

  private noticing: ReturnType<typeof setTimeout> | undefined;

  /** Another screen of Claude's, or text left in its box. Both only count when they stay for a moment. */
  private notice(): void {
    const { box, empty, typed } = this.seen;
    if (box) this.ever = true;
    if (box) this.shut = '';
    if (box && Date.now() - this.ended > 3000) this.ended = 0;
    const own = !box && !empty && !this.asks.length;
    if (box && (this.own || this.aside)) {
      this.ownClosed = Date.now();
      this.own = this.aside = false;
      this.changed();
      this.poke(200);
    }
    const what = own ? 'own' : box && typed ? `typed ${typed}` : '';
    if (what === this.noticed) return;
    this.noticed = what;
    clearTimeout(this.noticing);
    if (!what || (own && this.own)) return;
    this.noticing = setTimeout(() => {
      if (!own) return this.takeBack();
      this.own = true;
      this.changed();
    }, own ? (this.ever ? 450 : 2500) : 300);
  }
  /** Claude's box was there before, so it has started. */
  ever = false;
  /** When Claude was closed, for example with /exit. The shell is next. */
  ended = 0;

  /** A new shell begins in this tab. */
  restarted(): void {
    this.seen = NOTHING;
    this.asks = [];
    this.waiting = [];
    this.own = this.aside = this.ever = false;
    this.ended = 0;
    this.noticed = '';
    this.items = this.items.filter((i) => !i.heard);
    this.side.restarted();
    this.changed();
  }

  /**
   * Text in Claude's own box comes to this one: what you typed there in the terminal, or a message that
   * Claude gives back when you stop it. So its box is empty when the next message goes there.
   */
  private takeBack(): void {
    // Look again: what was seen a moment ago may have been sent since.
    const { typed, box } = this.screen ? look(this.screen.term) : this.seen;
    if (!box || !typed || this.way !== 'reading') return;
    if (this.sending || Date.now() < this.calm) {
      clearTimeout(this.noticing);
      this.noticing = setTimeout(() => this.takeBack(), 300);
      return;
    }
    const marks = typed.match(MARKS) ?? [];
    const text = typed.replace(MARKS, '').trim();
    const all = [text, this.draft.text].filter((t) => t.trim()).join('\n');
    this.setDraft({ text: all, caret: all.length, chips: marks.length ? [...this.draft.chips, ...this.sent] : this.draft.chips });
    this.waiting = this.waiting.filter((w) => !bare(typed).includes(bare(w.text)));
    // Claude had not begun with your last message, or you went back to an earlier one. Then that one was not said.
    const words = bare(typed);
    const went = Date.now() - this.ownClosed < 3000;
    const at = this.items.findLastIndex((i, n) => i.kind === 'you' && (n === this.items.length - 1 ? words.includes(bare(wordsOf(i.said))) : went && words === bare(wordsOf(i.said))));
    if (at >= 0) {
      this.items = this.items.slice(0, at);
      this.mark = Math.min(this.mark, at);
    }
    this.changed();
    void this.emptyBox();
  }

  private async emptyBox(): Promise<void> {
    this.calm = Date.now() + 2000;
    const left = () => (this.screen ? look(this.screen.term).typed.length : 0);
    for (let round = 0; round < 4 && left(); round++) {
      await this.screen?.write('\x7f'.repeat(left() + 8));
      await this.until(() => !left(), 250);
      if (!left()) break;
      await this.screen?.write('\x1b[3~'.repeat(left() + 8)); // The cursor stood before the end.
      await this.until(() => !left(), 250);
    }
    this.calm = Date.now() + 200;
    this.noticed = '';
    if (this.screen) this.seen = look(this.screen.term);
  }

  /* ---------- What you say ---------- */

  /** A key for Claude itself, as if you pressed it in its terminal. It never comes in the middle of a message. */
  key(data: string): void {
    const screen = this.screen;
    // In Claude's side chat, Esc would only hide that.
    if (this.sending || (screen && look(screen.term).side?.focused)) {
      void this.until(() => !this.sending, 15_000).then(async () => {
        if (this.sending) return;
        this.sending = true;
        await this.toMain().finally(() => { this.sending = false; });
        this.screen?.type(data);
      });
    } else screen?.type(data);
  }

  /** Sends a message, or a command, and shows it at once. Says whether it could. */
  async send({ text, chips, shell }: Draft): Promise<boolean> {
    const screen = this.screen;
    if (!screen) return false;
    // The message before this one may still be on its way.
    if (!(await this.until(() => !this.sending, 15_000))) return false;
    this.sending = true;
    try {
      // Claude may still be starting.
      if (!(await this.until(() => look(screen.term).box, 15_000))) return false;
      if (!(await this.toMain())) return false;
      const command = text.trim();
      const said: Said[] = [...(command ? [{ as: 'text' as const, text: command }] : []), ...chips.filter((c) => c.text).map((c) => ({ as: 'pasted' as const, text: c.text! }))];
      if (shell) this.items = [...this.items, { kind: 'shell', text: command, key: ++this.keys, heard: Date.now() }];
      else this.youSaid(wordsOf(said), said, chips);
      this.sent = chips;
      this.changed();
      await this.typeIn(screen, command, chips, shell);
      // With a space after them, Claude's own hints close, and a backslash does not make a new line.
      if (/(^|\s)@\S*$|\\$/.test(command) || /^\/\S+$/.test(command)) await screen.write(' ');
      await this.until(() => Date.now() - this.lastWrite > 100, 3000);
      await wait(40);
      const sent = Date.now();
      await screen.write('\r');
      // On a slow computer it may take Claude a while to draw anything after that.
      await this.until(() => this.lastWrite > sent, 8000);
      // Enter may only have closed a hint.
      if (!(await this.until(() => !look(screen.term).typed, 900)) && look(screen.term).box) await screen.write('\r');
      await this.until(() => !look(screen.term).typed, 1500);
      return true;
    } finally {
      this.sending = false;
      this.calm = Date.now() + 500;
      this.poke(150);
      this.poke(900);
      this.tidySoon();
    }
  }

  /** Types it into Claude's own box, which is emptied first. */
  private async typeIn(screen: Screen, text: string, chips: Chip[], shell: boolean): Promise<void> {
    await this.toMain();
    if (look(screen.term).typed) await this.emptyBox();
    if (shell) {
      await screen.write('!');
      await wait(80);
    }
    for (const [n, chip] of chips.filter((c) => c.path).entries()) {
      // Claude makes a picture of a path that is pasted alone.
      await screen.write(paste(chip.path!));
      await this.until(() => (look(screen.term).typed.match(/\[Image #\d+\]/g)?.length ?? 0) > n, 4000);
      await screen.write(' ');
    }
    let write = '';
    const go = async () => {
      if (!write) return;
      await screen.write(write);
      write = '';
      await wait(12);
    };
    for (const piece of pieces(text)) {
      if (write.length + piece.length > 900) await go();
      write += piece;
    }
    await go();
    for (const chip of chips.filter((c) => c.text)) {
      if (text) await screen.write('\n');
      await screen.write(paste(chip.text!.replace(/\r\n?/g, '\n')));
      await wait(60);
    }
  }

  /** Opens what you typed in your editor, as Ctrl+G does in Claude. It comes back to the box after that. */
  async edit(): Promise<void> {
    const screen = this.screen;
    const { text } = this.draft;
    if (!screen || this.sending) return;
    if (text && !this.asks.length) {
      this.sending = true;
      this.setDraft({ text: '', caret: 0 });
      await this.typeIn(screen, text, [], false).finally(() => { this.sending = false; });
      this.calm = Date.now() + 1500;
    }
    this.key('\x07');
  }

  private tidying: ReturnType<typeof setTimeout> | undefined;

  private tidySoon(): void {
    clearTimeout(this.tidying);
    this.tidying = setTimeout(() => this.tidy(), 5000);
  }

  /** The file has the last word. What it still does not have when Claude is done was never said like that. */
  private tidy(): void {
    if (this.seen.working !== null || this.asks.length) return this.tidySoon();
    if (this.to === undefined || this.source !== this.session) return;
    // A command that only opens a screen comes into the file later, or never.
    const old = (i: Item) => !!i.heard && Date.now() - i.heard > (i.kind === 'command' ? 60_000 : 4500);
    const items = this.items.filter((i, n) => n < this.mark || !old(i));
    const waiting = this.waiting.filter((w) => w.sure || Date.now() - w.since < 4500);
    if (items.some((i, n) => n >= this.mark && i.heard)) this.tidySoon();
    if (items.length === this.items.length && waiting.length === this.waiting.length) return;
    Object.assign(this, { items, waiting });
    this.changed();
  }

  /* ---------- Claude's side chat ---------- */

  /** Ctrl+X and one more key, as you press them. */
  private async chord(screen: Screen, key: string): Promise<void> {
    await screen.write('\x18');
    await wait(60);
    await screen.write(key);
  }

  /** The cursor goes into Claude's side chat, or out of it to its box. The same keys do both. */
  private async sideFocus(screen: Screen, there: boolean): Promise<boolean> {
    const is = () => (look(screen.term).side?.focused ?? false) === there;
    for (let tries = 0; tries < 2 && !is(); tries++) {
      // A question of Claude's would take these keys as its own.
      if (!look(screen.term).side) return false;
      await this.chord(screen, '\t');
      await this.until(is, 3000);
    }
    return is();
  }

  /** What you type for the conversation goes into Claude's box, and not into its side chat. */
  private async toMain(): Promise<boolean> {
    const screen = this.screen;
    return !screen || this.sideFocus(screen, false);
  }

  /** Words for Claude's side chat, on one line. */
  private async typeSide(screen: Screen, text: string): Promise<void> {
    for (const piece of oneLine(text).match(/.{1,900}/gsu) ?? []) {
      await screen.write(piece);
      await wait(12);
    }
    await this.until(() => Date.now() - this.lastWrite > 100, 3000);
    await wait(40);
  }

  /** Closes all of Claude's side chats that it shows. With more than one, the cursor goes back to its box after each. */
  private async sideEnd(screen: Screen): Promise<boolean> {
    for (let tries = 0; tries < 6 && look(screen.term).side; tries++) {
      if (!(await this.sideFocus(screen, true))) break;
      await this.chord(screen, 'x');
      await this.until(() => !look(screen.term).side?.focused, 3000);
    }
    return !look(screen.term).side;
  }

  /** Each question for the side chat, and each closing of it. The last one counts. */
  private sides = 0;
  /** The permission that words did not bring Claude's box back for, for example because an arrow was pressed before. */
  private shut = '';

  /**
   * Asks in Claude's side chat: in a new one, or in the one it shows. Says what went wrong, and if a new one
   * began. After that the cursor is in Claude's box again, so that nothing else goes there by mistake.
   * While Claude waits for you, its box may be away. `held` hears why, and says if the question is still wanted.
   */
  async sideAsk(question: string, fresh: boolean, held: (by: Held | null) => boolean): Promise<{ why: string | null; began: boolean }> {
    const no = (why: string) => ({ why, began: false });
    const screen = this.screen;
    if (!screen) return no('Claude is not running in this tab.');
    this.sides++;
    for (let since = Date.now(), tries = 0; ; await wait(100)) {
      if (this.screen !== screen) return no('Claude is not running in this tab.');
      const seen = look(screen.term);
      if (this.ended && !seen.box) return no('Claude is not running in this tab.');
      const free = !this.sending && !this.picked;
      if (free && ((seen.box && !seen.behind) || (seen.ask?.ready && seen.ask.permits && this.shut !== asking(seen.ask)))) {
        if (!held(null)) return no('');
        const said = await this.sideSay(screen, question, fresh);
        if (said) return said;
        if (++tries > 3) return no('Claude’s side chat did not take the question. Ask again.');
        continue;
      }
      const by = this.asks.length ? 'question' : this.own ? 'screen' : seen.ask ? 'question' : null;
      if (by) [since, tries] = [Date.now(), 0];
      else if (Date.now() - since > 15_000) return no(free ? 'Claude’s box did not come back. Claude’s terminal may say why.' : 'A message is still on its way to Claude. Ask again in a moment.');
      if (!held(by)) return no('');
    }
  }

  /** Types it there. Null when something came in between, and nothing was asked. */
  private async sideSay(screen: Screen, question: string, fresh: boolean): Promise<{ why: string | null; began: boolean } | null> {
    const now = () => look(screen.term);
    this.sending = true;
    try {
      if (!(await this.sideWake(screen))) return null;
      // An old one, also one that was opened in the terminal, knows other things.
      if (fresh && !(await this.sideEnd(screen))) return { why: 'Claude’s side chat in the terminal did not close.', began: false };
      const began = !now().side;
      if (began) {
        await screen.write('\x7f'.repeat(WAKE.length - '/btw '.length));
        await this.typeSide(screen, question);
        // Enter for a question of Claude's would say yes to it.
        if (!now().typed.startsWith('/btw')) return null;
        await screen.write('\r');
        const open = () => { const { side, box, ask } = now(); return !!side || (!box && !!ask); };
        // Enter may only have closed Claude's list of commands.
        if (!(await this.until(open, 3000)) && now().typed.startsWith('/btw')) await screen.write('\r');
        if (!(await this.until(open, 8000))) return { why: 'Claude did not open its side chat.', began };
      } else {
        if (!(await this.sideFocus(screen, true))) return null;
        await this.typeSide(screen, question);
        if (!now().side?.focused) return null;
        const sent = Date.now();
        await screen.write('\r');
        await this.until(() => this.lastWrite > sent, 4000);
      }
      await this.sideFocus(screen, false);
      return { why: null, began };
    } finally {
      await this.sideRest(screen);
    }
  }

  /**
   * Puts a few words in Claude's own box, and says whether they are there. While they are, a question of Claude's waits
   * behind them, so that none of the next keys can be an answer to it. When Claude asks for permission already, its box
   * comes back for two words or more, at once. Your own words come later: a number in them could be an answer.
   */
  private async sideWake(screen: Screen): Promise<boolean> {
    const now = () => look(screen.term);
    if (!(await this.sideFocus(screen, false))) return false;
    if (now().typed) await this.emptyBox();
    const { box, ask } = now();
    if (!box && !(ask?.ready && ask.permits)) return false;
    await screen.write(WAKE);
    if (!(await this.until(() => now().typed === WAKE, 3000))) {
      if (ask) this.shut = asking(ask);
      return false;
    }
    // Its side chat comes back a moment after its box, and first looks as if the cursor were there.
    if (!box) await this.until(() => !!now().side, 400);
    return this.until(() => !now().side?.focused, 1500);
  }

  /** Takes those words away again. A question that waited comes back then. */
  private async sideRest(screen: Screen): Promise<void> {
    if (look(screen.term).typed.startsWith('/btw')) await this.emptyBox();
    await this.until(() => !look(screen.term).behind, 1500);
    this.sending = false;
    this.calm = Date.now() + 500;
  }

  /** Ends Claude's side chat, as soon as its box is there. */
  async sideClose(): Promise<void> {
    const screen = this.screen;
    const mine = ++this.sides;
    const free = () => { const { box, behind } = look(screen!.term); return !this.sending && box && !behind; };
    while (screen && !free()) {
      await wait(100);
      // A new question ends the old one itself.
      if (this.screen !== screen || this.sides !== mine || this.ended) return;
    }
    if (!screen || !look(screen.term).side) return;
    this.sending = true;
    try {
      if (await this.sideWake(screen)) await this.sideEnd(screen);
      await this.sideFocus(screen, false);
    } finally {
      await this.sideRest(screen);
    }
  }

  private async until(ok: () => boolean, ms: number): Promise<boolean> {
    for (const end = Date.now() + ms; Date.now() < end; await wait(25)) if (ok()) return true;
    return ok();
  }

  /** Esc, as in Claude. Messages that wait come back to your box, and so does one that Claude did not begin with. */
  stop(): void {
    this.calm = 0;
    this.key('\x1b');
  }

  /** The messages that wait come back to your box, as the up arrow does in Claude. */
  recall(): void {
    this.calm = 0;
    this.key('\x1b[A');
  }

  /* ---------- Your answers ---------- */

  /** One of Claude's own choices, pressed in its terminal. The choice has to be there still, word for word. */
  async pick(ask: Ask, key: string, text: string): Promise<void> {
    const there = () => {
      const dialog = this.screen && look(this.screen.term).ask;
      return !!dialog?.ready && dialog.choices.some((c) => c.key === key && c.text === text);
    };
    const open = () => this.asks.some((a) => a.id === ask.id);
    /** Which one is marked now. */
    const at = () => { const dialog = this.screen && look(this.screen.term).ask; return dialog?.choices[dialog.marked]?.text; };
    const press = async (screen: Screen) => {
      if (key) return screen.write(key);
      // Without numbers: go to it, and only then Enter.
      const dialog = look(screen.term).ask!;
      const steps = dialog.choices.findIndex((c) => c.text === text) - dialog.marked;
      if (steps) await screen.write((steps > 0 ? '\x1b[B' : '\x1b[A').repeat(Math.abs(steps)));
      if (await this.until(() => at() === text, 1000)) await screen.write('\r');
    };
    this.picked = ask.id;
    try {
      // A side question may be on its way, with this one behind it.
      await this.until(() => !this.sending, 15_000);
      for (let tries = 0; tries < 3 && open(); tries++) {
        if (!(await this.until(there, 1500))) break;
        // So that this is known as its dialog, also when it was drawn before the question came.
        this.lookNow();
        await press(this.screen!);
        if (await this.until(() => !open() || !there(), 1200)) return void (await this.until(() => !open(), 1000));
      }
      // Its terminal shows something else. Yes and no can be said without it.
      if (open() && /^yes$/i.test(text)) this.allow(ask);
      else if (open() && /^no$/i.test(text)) this.key('\x1b');
    } finally {
      if (this.picked === ask.id) this.picked = 0;
    }
  }

  /** No, in your own words: Claude's own No, and then a message. Words given with the No look to Claude like a tool's. */
  async refuse(ask: Ask, words: string): Promise<void> {
    const no = this.seen.ask?.choices.find((c) => /^no$/i.test(c.text));
    const over = () => !this.asks.some((a) => a.id === ask.id);
    if (no) await this.pick(ask, no.key, no.text);
    // Its dialog goes away a moment before the question does. An Esc would then run into the words that follow.
    if (!no || !(await this.until(over, 1500))) this.key('\x1b');
    await this.until(() => over() && this.seen.box, 8000);
    const draft = { text: words, caret: 0, chips: [], shell: false };
    if (!(await this.send(draft))) this.giveBack(draft);
  }

  /** Claude could not take it. It goes back to your box, before what you typed since then. */
  giveBack({ text, chips, shell }: Draft): void {
    const now = this.draft;
    const all = [text, now.text].filter((t) => t.trim()).join('\n');
    this.setDraft({ text: all, caret: all.length, chips: [...chips, ...now.chips], shell: shell && !now.text });
  }

  /** Yes, without its terminal. */
  allow(ask: Ask, input?: unknown): void {
    void engine.allow(ask.id, input);
    this.asks = this.asks.filter((a) => a.id !== ask.id);
    this.calm = Date.now() + 500;
    this.changed();
  }

  dispose(): void {
    this.side.dispose();
    this.flows.dispose();
    for (const t of this.timers) clearTimeout(t);
    clearTimeout(this.soon);
    clearTimeout(this.tidying);
    clearTimeout(this.noticing);
    clearTimeout(this.closing);
    this.listeners.clear();
    this.draftListeners.clear();
  }
}

const talks = new Map<string, Talk>();

export function talkFor(tabId: string): Talk {
  let talk = talks.get(tabId);
  if (!talk) talks.set(tabId, (talk = new Talk(tabId)));
  return talk;
}
export const findTalk = (tabId: string | null | undefined): Talk | undefined => (tabId ? talks.get(tabId) : undefined);

/** The cursor goes to where you type: the box, the panel beside it when you were there last, or the terminal when that is shown. */
export function focusTab(tabId: string | null | undefined): void {
  const talk = findTalk(tabId);
  const recite = findRecite(tabId);
  const side = talk?.side;
  if (side?.open && side.here && side.focus) side.focus();
  else if (recite?.here && recite.focus) recite.focus();
  else if (talk?.focusBox) talk.focusBox();
  else findScreen(tabId)?.term.focus();
}

export function dropTalk(tabId: string): void {
  talks.get(tabId)?.dispose();
  talks.delete(tabId);
}

/** Draws again when this conversation changes. */
export const useTalk = (talk: Talk): number => useSyncExternalStore(talk.subscribe, talk.getVersion);
export const useDraft = (talk: Talk): Draft => useSyncExternalStore(talk.subscribeDraft, talk.getDraft);
