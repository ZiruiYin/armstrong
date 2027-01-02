import { useSyncExternalStore } from 'react';
import * as engine from './engine';
import { Ear } from './hear';
import { uid } from './model';

/* Thinking out loud, beside a conversation. What you say is turned into a prompt by a second Claude, out of
   sight, that knows the conversation and is no part of it. Nothing here goes to the Claude you work with, until
   you put it in the box and send it yourself. */

export const RECITE_KEY = engine.isMac ? '⌘R' : 'Ctrl+Shift+R';

/** What is kept for each session, so that your words are still there after a crash. */
interface Kept {
  /** What you say, as it came. */
  said: string;
  /** What the prompt was made of. If you say more after that, it is not in there yet. */
  shaped: string;
  structure: string | null;
  prompt: string;
  /** There are changes of your own in the prompt. */
  edited: boolean;
  /** The prompt was copied or put in the box, as it is now. */
  taken: boolean;
}
const EMPTY: Kept = { said: '', shaped: '', structure: null, prompt: '', edited: false, taken: false };
const NAME = 'recite ';
/** So many sessions keep their words. */
const KEEP = 20;
/** A Claude that is ready to listen goes away when you do not talk for so long. */
const IDLE = 5 * 60_000;

const read = (session: string): (Kept & { at: number }) | null => {
  try {
    const kept = localStorage.getItem(NAME + session);
    return kept ? { ...EMPTY, at: 0, ...JSON.parse(kept) } : null;
  } catch {
    return null;
  }
};

export class Recite {
  now: Kept = EMPTY;
  open = false;
  /** You typed here last, and not in the box. */
  here = false;
  /** Set while Claude is shaping it. An answer to another run than this one is too late. */
  busy: { run: string; since: number } | null = null;
  why: string | null = null;
  /** Claude writes down what you say: in a moment, now, or only the last words still. */
  hearing: { state: 'soon' | 'on' | 'last'; since: number } | null = null;
  /** The one before, that you were done with. It can come back until you start again. */
  last: Kept | null = null;
  /** Puts the cursor in What you say. Set while the panel is there. */
  focus: (() => void) | null = null;
  private session: string | null = null;
  private ear: Ear | null = null;
  private earGoes: ReturnType<typeof setTimeout> | undefined;
  private recording: Promise<void> | null = null;
  /** Where to listen, as long as the panel is there. */
  private cwd: string | null = null;
  private saving: ReturnType<typeof setTimeout> | undefined;
  private version = 0;
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (fn: () => void) => (this.listeners.add(fn), () => void this.listeners.delete(fn));
  readonly getVersion = () => this.version;

  private set(next: Partial<Pick<Recite, 'open' | 'here' | 'busy' | 'why' | 'hearing'>>, now?: Partial<Kept>): void {
    Object.assign(this, next);
    if (now) {
      this.now = { ...this.now, ...now };
      this.saving ??= setTimeout(() => this.save(), 1000);
    }
    this.version++;
    this.listeners.forEach((fn) => fn());
  }

  /** The tab shows this session now. After /clear your words come along, unless that session has its own. */
  follow(session: string): void {
    if (session === this.session) return;
    this.save();
    const before = this.session;
    const kept = read(session);
    this.session = session;
    if (kept || !before) {
      this.stop();
      this.dropTalk();
      const { at: _, ...now } = kept ?? { at: 0, ...EMPTY };
      this.now = now;
      this.last = null;
      if (this.open) this.putAway();
      this.set({ why: null });
    } else {
      localStorage.removeItem(NAME + before);
      this.save();
    }
  }

  save(): void {
    clearTimeout(this.saving);
    this.saving = undefined;
    if (!this.session) return;
    const { said, prompt } = this.now;
    if (!said && !prompt) return localStorage.removeItem(NAME + this.session);
    try {
      localStorage.setItem(NAME + this.session, JSON.stringify({ ...this.now, at: Date.now() }));
    } catch { /* No room. Your words are still here on the screen. */ }
    const all = Object.keys(localStorage).filter((k) => k.startsWith(NAME)).map((k) => k.slice(NAME.length));
    if (all.length <= KEEP) return;
    const age = new Map(all.map((s) => [s, read(s)?.at ?? 0]));
    for (const old of all.sort((a, b) => age.get(b)! - age.get(a)!).slice(KEEP)) localStorage.removeItem(NAME + old);
  }

  show(): void {
    if (!this.open) this.putAway();
    this.set({ open: true, here: true });
    this.focus?.();
  }
  /** One that was made and used is over when the panel closes. It must not fill the panel again days later. */
  private putAway(): void {
    const { said, shaped, prompt, taken } = this.now;
    const used = taken && !!prompt.trim() && (said === shaped || !said.trim());
    if (!used || this.busy || this.hearing) return;
    this.last = this.now;
    this.now = EMPTY;
    this.why = null;
  }
  /** The one before is there again, to say more about it. */
  bringBack(): void {
    if (!this.last) return;
    const { last } = this;
    this.last = null;
    this.set({ why: null }, last);
    this.focus?.();
  }
  hide(): void { this.set({ open: false, here: false }); }

  say(said: string): void { this.set({}, { said }); }
  edit(prompt: string): void { this.set({}, { prompt, edited: true, taken: false }); }
  /** It was copied, or put in the box. */
  take(): void { this.set({}, { taken: true }); }
  /** Your changes in the prompt are nowhere else yet. */
  get unused(): boolean { return this.now.edited && !this.now.taken; }

  startAgain(): void {
    this.stop();
    this.dropTalk();
    this.now = EMPTY;
    this.last = null;
    this.set({ why: null }, {});
    this.save();
  }

  /** What to press next. */
  get next(): 'record' | 'shape' | 'put' | null {
    const { said, shaped, prompt, taken } = this.now;
    if (this.busy) return null;
    if (said.trim() && (said !== shaped || !prompt)) return 'shape';
    if (prompt.trim()) return taken ? null : 'put';
    return this.hearing ? null : 'record';
  }

  /** The panel is there. A Claude gets ready to listen, so that no word is lost when you press Record. */
  panelIn(cwd: string): void {
    this.cwd = cwd;
    this.getEar();
  }

  /** The panel is out of sight, so nothing may listen any more. */
  panelOut(): void {
    this.cwd = null;
    void this.hush().then(() => { if (!this.cwd) this.dropEar(); });
  }

  private getEar(): void {
    if (!this.cwd) return;
    this.ear ??= new Ear(this.cwd);
    clearTimeout(this.earGoes);
    this.earGoes = setTimeout(() => { if (!this.hearing) this.dropEar(); }, IDLE);
  }
  private dropEar(): void {
    clearTimeout(this.earGoes);
    this.ear?.close();
    this.ear = null;
  }
  /** What is being said now is not wanted. */
  private dropTalk(): void {
    this.recording = null;
    if (!this.hearing) return;
    this.dropEar();
    this.set({ hearing: null });
    this.getEar();
  }

  record(): void {
    if (this.recording || !this.cwd) return;
    this.set({ hearing: { state: 'soon', since: Date.now() }, why: null });
    const turn: Promise<void> = this.listen(() => this.recording === turn);
    this.recording = turn;
  }

  private async listen(wanted: () => boolean): Promise<void> {
    await Promise.resolve(); // So that `wanted` knows about this one.
    let why: string | null = null;
    for (let before = this.now.said.trimEnd(), between = '\n', empty = 0; wanted(); between = ' ') {
      const put = (words: string) => { if (wanted() && words) this.say([before, words].filter(Boolean).join(between)); };
      this.getEar();
      if (!this.ear) break;
      const heard = await this.ear.listen(put, () => {
        if (wanted() && this.hearing?.state === 'soon') this.set({ hearing: { state: 'on', since: Date.now() } });
      });
      if (!wanted()) return;
      this.ear = null; // Each one listens once.
      put(heard.words);
      why = heard.why;
      if (this.hearing?.state === 'last') { if (heard.words) why = null; break; }
      // It ended by itself while you were talking, or was gone before it began. Another one goes on at once.
      if (!heard.again || (!heard.words && empty++)) break;
      before = this.now.said.trimEnd();
    }
    if (!wanted()) return;
    this.recording = null;
    this.set({ hearing: null, why });
    this.save();
    this.getEar();
  }

  /** Stop listening. Comes back when the last words are there. */
  async hush(): Promise<void> {
    if (!this.hearing || !this.recording) return;
    this.set({ hearing: { ...this.hearing, state: 'last' } });
    this.ear?.letGo();
    await this.recording;
  }

  /** `start` is what the session runs with, and whose conversation to know. */
  async shape(cwd: string, start: Omit<engine.Start, 'sessionId' | 'quiet'>): Promise<void> {
    await this.hush();
    const { said, shaped, prompt } = this.now;
    if (this.busy || !said.trim()) return;
    this.save();
    // Other words than before are about something new. Then only changes that you did not use yet are kept.
    const draft = said.includes(shaped) || this.unused ? prompt : '';
    const run = uid();
    const waits = () => this.busy?.run === run;
    this.set({ busy: { run, since: Date.now() }, why: null });
    const answer = await engine.recite(run, cwd, { ...start, sessionId: uid() }, { said, draft }).catch((e: unknown) => String(e));
    if (!waits()) return;
    if (typeof answer === 'string') this.set({ busy: null, why: answer });
    else this.set({ busy: null }, { ...answer, shaped: said, edited: this.now.edited && !!draft, taken: false });
    this.save();
  }

  stop(): void {
    if (!this.busy) return;
    void engine.reciteStop(this.busy.run).catch(() => undefined);
    this.set({ busy: null });
  }

  dispose(): void {
    this.stop();
    this.cwd = this.recording = null;
    this.dropEar();
    this.save();
    this.listeners.clear();
  }
}

const all = new Map<string, Recite>();

export function reciteFor(tabId: string): Recite {
  let recite = all.get(tabId);
  if (!recite) all.set(tabId, (recite = new Recite()));
  return recite;
}
export const findRecite = (tabId: string | null | undefined): Recite | undefined => (tabId ? all.get(tabId) : undefined);

export function dropRecite(tabId: string): void {
  all.get(tabId)?.dispose();
  all.delete(tabId);
}

/** This window closes, so there is no second to wait. */
export const saveRecites = (): void => all.forEach((r) => r.save());
/** The session was removed, and your words about it too. */
export const forgetRecite = (session: string): void => localStorage.removeItem(NAME + session);

/** Draws again when something changes here. */
export const useRecite = (recite: Recite): number => useSyncExternalStore(recite.subscribe, recite.getVersion);
