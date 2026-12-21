import { Unicode11Addon } from '@xterm/addon-unicode11';
import { Terminal } from '@xterm/xterm';
import { hearsIn, look } from './claude';
import * as engine from './engine';
import { uid } from './model';

/* Your voice. Claude Code can write down what you say while you hold Space. So a second Claude, out of sight, does
   just that: Space is held for it, and its words are read from its box. Nothing is ever sent there, and it is asked
   nothing, so it costs nothing. The sound goes from Claude to Anthropic, as it does in Claude's own terminal. */

/** So large that what you say in half an hour fits on it. */
const COLS = 200;
const ROWS = 200;
/** Without a new word for so long, nobody is talking to it any more. */
const SILENCE = 3 * 60_000;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Heard {
  words: string;
  /** Claude's own words for what went wrong, or why it stopped by itself. */
  why: string | null;
  /** It ended by itself, but another one can go on. */
  again?: boolean;
}

/** Every Claude that listens, or gets ready to. */
const ears = new Set<Ear>();
/** What the last few showed when they were closed. */
const before: string[] = [];
/** What each of them shows, for the automatic check when it fails. */
export const earsNow = (): string[] => [...before.map((seen) => `closed: ${seen}`), ...[...ears].map((ear) => ear.seen())];

/** One Claude that listens once. It is ready a second after it was made. */
export class Ear {
  private readonly id = `hear-${uid()}`;
  private readonly term = new Terminal({ allowProposedApi: true, cols: COLS, rows: ROWS, scrollback: 0 });
  private readonly ready: Promise<boolean>;
  private opening: Promise<unknown> = Promise.resolve();
  private done = false;
  private closed = false;
  /** How far it got, for `seen`. */
  private stage = 'opening';

  constructor(cwd: string) {
    ears.add(this);
    this.ready = this.start(cwd).catch((e: unknown) => ((this.stage = `failed to open: ${String(e)}`), false));
  }

  seen(): string {
    const b = this.term.buffer.active;
    const rows = Array.from({ length: b.length }, (_, y) => b.getLine(y)?.translateToString(true) ?? '').filter((r) => r.trim());
    return `${this.id}, ${this.stage}${this.done ? ', done' : ''}:\n${rows.slice(-8).join('\n')}`;
  }

  private async start(cwd: string): Promise<boolean> {
    const { id, term } = this;
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    // Windows and Claude ask the terminal a few things before they begin.
    term.onData((data) => void engine.tabWrite(id, data).catch(() => undefined));
    let run = 0;
    let undrawn = 0;
    const none = { skills: {}, plugins: {}, folders: {}, servers: {} };
    const open = engine.tabOpen(id, cwd, { cols: COLS, rows: ROWS }, { sessionId: uid(), addons: none, listens: true }, (bytes) => {
      term.write(bytes, () => {
        undrawn += bytes.length;
        if (!run || undrawn < 64 * 1024) return;
        void engine.tabDrawn(id, run, undrawn);
        undrawn = 0;
      });
    }, () => undefined);
    this.opening = open.catch(() => undefined);
    run = await open;
    this.stage = 'open';
    for (const end = Date.now() + 20_000; Date.now() < end && !this.done; await wait(50)) if (hearsIn(term).box) return ((this.stage = 'ready'), true);
    this.stage = 'no box after 20 s';
    return false;
  }

  /** Writes down what you say until it is told to stop. `heard` gets all the words so far, again and again. */
  async listen(heard: (words: string) => void, begun: () => void): Promise<Heard> {
    const { id, term } = this;
    try {
      const there = (await this.ready) && hearsIn(term).box;
      if (this.done) return { words: '', why: null };
      if (!there) return { words: '', why: 'Claude could not start to listen. Try again.', again: true };
      let words = '';
      let why: string | null = null;
      let on = false;
      let again = false;
      let last = Date.now();
      let away = 0;
      await engine.tabHold(id, true);
      for (; !this.done; await wait(80)) {
        const now = hearsIn(term);
        if (now.state === 'on') {
          if (!on) begun();
          on = true;
          away = 0;
          if (now.words !== words) {
            words = now.words;
            last = Date.now();
            heard(words);
          }
          if (Date.now() - last > SILENCE) { why = 'You said nothing for three minutes, so it stopped listening.'; break; }
        } else if (Date.now() - (away ||= Date.now()) > (on ? 1500 : 6000)) {
          why = now.trouble || 'Claude stopped listening.';
          again = !!words;
          break;
        }
      }
      await engine.tabHold(id, false);
      // Claude goes over the last words once more.
      let was = '';
      let still = Date.now();
      for (const end = Date.now() + 10_000; Date.now() < end; await wait(60)) {
        const now = hearsIn(term);
        if (JSON.stringify(now) !== was) still = Date.now();
        was = JSON.stringify(now);
        if (!now.state && Date.now() - still > 250) break;
      }
      words = look(term).typed.trim() || words;
      if (!words && !why && on) why = hearsIn(term).trouble || null;
      return { words, why, again };
    } catch (e) {
      return { words: '', why: String(e) };
    } finally {
      this.close();
    }
  }

  /** Enough. The last words still come. */
  letGo(): void { this.done = true; }

  close(): void {
    if (this.closed) return;
    this.done = this.closed = true;
    ears.delete(this);
    before.push(this.seen());
    before.splice(0, before.length - 3);
    // Closed while it was opening, it would stay: so first let it open.
    void this.opening.then(() => engine.tabClose(this.id)).catch(() => undefined);
    this.term.dispose();
  }
}
