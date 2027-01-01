import { useSyncExternalStore } from 'react';
import * as engine from './engine';
import type { Done, Held, Step, Talk } from './talk';

/* Claude's side chat (/btw), in a panel beside the conversation. Claude answers from what it knows of the
   conversation, and what is asked there is no part of it. While the panel is open, it is one chat that you can
   go on with. Closing the panel ends it, and the next question starts a new one. Nothing new is made for this:
   it is Claude's own side chat, typed in its terminal, and the answers come with Claude's reports. */

export const SIDE_KEY = engine.isMac ? '⌘B' : 'Ctrl+Shift+B';

export interface Turn {
  key: number;
  question: string;
  /** What Claude looked at to answer. */
  steps: (Step & { done?: Done })[];
  /** Claude's answer, in Markdown. */
  answer: string | null;
  /** It could not be asked, or no answer came. */
  bad: string | null;
  /** It was not asked yet: Claude waits for you first. */
  held: Held | null;
  since: number;
  /** The helper of Claude's that answers it, once it is known. */
  agent: string | null;
}

export type SideNews = { what: 'side'; agent: string; text: string } | { what: 'side-step'; agent: string; piece: Step | Done };

/** So long without an answer, while Claude's side chat shows none is coming, and it is not coming. */
const SILENT = 10_000;

export class Side {
  open = false;
  turns: Turn[] = [];
  /** You typed here last, and not in the box. */
  here = false;
  /** In front of Recite, when both are open. */
  front = true;
  /** What you type to ask. */
  draft = '';
  /** A word about the chat as a whole. */
  note: string | null = null;
  /** Puts the cursor where you ask. Set while the panel is there. */
  focus: (() => void) | null = null;
  /** Claude has this side chat. */
  private live = false;
  private keys = 0;
  /** Since when Claude's side chat shows no work, while an answer is still to come. */
  private still = 0;
  private watching: ReturnType<typeof setInterval> | undefined;
  private version = 0;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly talk: Talk) {}

  readonly subscribe = (fn: () => void) => (this.listeners.add(fn), () => void this.listeners.delete(fn));
  readonly getVersion = () => this.version;

  private set(next: Partial<Pick<Side, 'open' | 'here' | 'front' | 'draft' | 'note' | 'turns'>>): void {
    Object.assign(this, next);
    this.version++;
    this.listeners.forEach((fn) => fn());
  }

  /** The question that waits for its answer. There is one at a time. */
  get waiting(): Turn | undefined { return this.turns.find((t) => t.answer === null && t.bad === null); }

  show(): void {
    this.set({ open: true, here: true, front: true });
    this.focus?.();
  }
  /** Recite comes in front. The chat goes on behind it. */
  back(): void { this.set({ front: false, here: false }); }
  write(draft: string): void { this.set({ draft }); }

  /** Asks Claude on the side: in this chat, or in a new one when there is none. */
  async ask(question: string): Promise<void> {
    const text = question.trim();
    if (!text || this.waiting) return;
    const turn: Turn = { key: ++this.keys, question: text, steps: [], answer: null, bad: null, held: null, since: Date.now(), agent: null };
    const fresh = !this.live;
    this.set({ open: true, turns: [...this.turns, turn], note: null });
    this.watch();
    const { why, began } = await this.talk.sideAsk(text, fresh, (by) => {
      const mine = this.turns.find((t) => t.key === turn.key);
      if (!mine || mine.bad !== null) return false;
      // Not for a moment only.
      const held = Date.now() - turn.since > 600 ? by : null;
      if (held !== mine.held) this.change(turn.key, { held, since: Date.now() });
      return true;
    });
    // You closed it meanwhile.
    if (!this.turns.some((t) => t.key === turn.key)) return void (why === null && !this.turns.length && this.talk.sideClose());
    // An answer came, so it was asked after all.
    if (why && this.turns.find((t) => t.key === turn.key)?.answer == null) return this.change(turn.key, { bad: why });
    this.live = true;
    // Its side chat was closed in the terminal, and so the question went to a new one.
    if (began && !fresh) this.set({ note: 'The side chat was closed in Claude’s terminal, so this question began a new one. It does not know the ones above.' });
  }

  /** Ends this side chat, here and in Claude. */
  async close(): Promise<void> {
    const live = this.live;
    this.live = false;
    clearInterval(this.watching);
    this.watching = undefined;
    this.set({ open: false, here: false, turns: [], note: null });
    if (live) await this.talk.sideClose();
  }

  /** What Claude's side chat reports. Only for the question that waits: what else it may be, nobody asked here. */
  hear(news: SideNews): void {
    const turn = this.waiting;
    if (!turn || turn.held || (turn.agent && turn.agent !== news.agent)) return;
    if (news.what === 'side') return this.change(turn.key, { answer: news.text, agent: news.agent });
    const { piece } = news;
    const steps = piece.kind === 'step'
      ? turn.steps.some((s) => s.id === piece.id) ? turn.steps : [...turn.steps, piece]
      : turn.steps.map((s) => (s.id === piece.id ? { ...s, done: piece } : s));
    this.change(turn.key, { steps, agent: news.agent });
  }

  /** Claude started again, without its side chat. */
  restarted(): void {
    if (!this.live && !this.waiting) return;
    this.live = false;
    const waits = this.waiting;
    if (waits) this.change(waits.key, { bad: 'Claude stopped before it answered.' });
    this.set({ note: 'Claude started again. The next question begins a new side chat, which does not know the ones above.' });
  }

  private change(key: number, next: Partial<Turn>): void {
    this.set({ turns: this.turns.map((t) => (t.key === key ? { ...t, ...next } : t)) });
  }

  /** An answer that does not come. Claude's side chat shows when it works on one. */
  private watch(): void {
    this.still = 0;
    this.watching ??= setInterval(() => {
      const turn = this.waiting;
      if (!turn) {
        clearInterval(this.watching);
        this.watching = undefined;
        return;
      }
      const side = this.talk.seen.side;
      // Claude's own question or screen covers it.
      if (!this.live || turn.held || !this.talk.seen.box || side?.answering) {
        this.still = 0;
        return;
      }
      this.still ||= Date.now();
      if (Date.now() - this.still < SILENT) return;
      this.change(turn.key, { bad: side ? 'No answer came. Claude’s terminal may say why.' : 'The side chat was closed in Claude’s terminal.' });
    }, 1000);
  }

  dispose(): void {
    clearInterval(this.watching);
    this.listeners.clear();
  }
}

/** Draws again when something changes here. */
export const useSide = (side: Side): number => useSyncExternalStore(side.subscribe, side.getVersion);

/** Claude's answer, for the conversation: the same words as Claude's own Ctrl+X S. */
export const forConversation = (turn: Turn): string =>
  `From a side chat. The question:\n${quote(turn.question)}\n\nClaude's answer:\n${quote(turn.answer ?? '')}`;
const quote = (text: string) => text.trim().split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');
