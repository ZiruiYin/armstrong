import type { Terminal } from '@xterm/xterm';

/* The bar at the right of a terminal. Text that the terminal keeps has a real place. In full screen
   Claude keeps the conversation itself and only draws the part you see: it scrolls when asked, but never
   says where it is. So the bar follows the lines as they move. How long the conversation is comes from its
   file, which is a guess. Going from the end to the top, counting, gives the real length. */

const WHEEL_UP = '\x1b[<64;2;2M';
const WHEEL_DOWN = '\x1b[<65;2;2M';
const PAGE_UP = '\x1b[5~';
const PAGE_DOWN = '\x1b[6~';
const TO_START = '\x1b[1;5H';
const TO_END = '\x1b[1;5F';

/** Claude's own lines below the conversation: what you type, and the hints under it. */
const BELOW = 6;
/** No line moved this long after asking: it is at the end. */
const STILL = 400;
/** A line that moves later than this after asking moved by itself. */
const ANSWERED = 1500;
const SMALLEST = 28;

const count = (text: string, part: string | RegExp): number => text.split(part).length - 1;
const within = (n: number, most: number): number => Math.max(0, Math.min(n, most));

/**
 * How many lines further down the conversation is from one picture of the screen to the next. Negative is
 * up, 0 is in the same place, and null is a picture that shares nothing with the last one.
 */
export function movedBy(before: string[], after: string[]): number | null {
  const at = new Map<string, number>();
  before.forEach((line, i) => line.trim() && at.set(line, at.has(line) ? -1 : i));
  const votes = new Map<number, number>();
  let moved = 0;
  let full = 0;
  after.forEach((line, i) => {
    if (!line.trim()) return;
    full++;
    if (before[i] === line) return;
    moved++;
    const was = at.get(line) ?? -1;
    if (was >= 0) votes.set(was - i, (votes.get(was - i) ?? 0) + 1);
  });
  const [by, most] = [...votes].reduce((a, b) => (b[1] > a[1] ? b : a), [0, 0]);
  // After a long move only a few lines are still there, but those agree on how far it was.
  if (most >= 2 && most * 6 >= moved) return by;
  return full > 4 && moved > full * 0.6 ? null : 0;
}

export class ScrollBar {
  readonly el = document.createElement('div');
  private readonly thumb = document.createElement('div');
  /** The Claude session in this terminal, if one runs. */
  private session: string | null = null;
  private picture: string[] = [];
  /** Lines above the ones you see, and in all. */
  private above = 0;
  private total = 0;
  /** How much longer the conversation is on the screen than its file suggests. */
  private scale = 1;
  private guess = 0;
  private known = false;
  /** Every move since this end was counted, so reaching the other one gives the real length. */
  private seen: 'start' | 'end' | null = null;
  private asked = { at: -Infinity, lines: 0, moved: false, down: false, wheel: false };
  private still: ReturnType<typeof setTimeout> | undefined;
  /** Where you drag it to, from 0 to 1. */
  private goal: number | null = null;
  private held = false;
  private going = false;
  private changed: (() => void) | null = null;

  constructor(
    private readonly term: Terminal,
    private readonly send: (data: string) => void,
    private readonly length: (session: string, cols: number) => Promise<number>,
  ) {
    this.el.className = 'scroll-bar';
    this.el.append(this.thumb);
    this.el.setAttribute('role', 'scrollbar');
    this.el.setAttribute('aria-label', 'Scroll');
    this.el.setAttribute('aria-orientation', 'vertical');
    this.el.hidden = true;
    this.el.addEventListener('pointerdown', (e) => this.grab(e));
    this.el.addEventListener('mousedown', (e) => e.preventDefault()); // The terminal keeps the keyboard.
    this.el.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (!this.follows) this.term.scrollLines(Math.sign(e.deltaY) * 3);
      else this.send((e.deltaY < 0 ? WHEEL_UP : WHEEL_DOWN));
    }, { passive: false });
    term.onRender(() => this.look());
    term.onScroll(() => this.paint());
    term.onResize(() => {
      this.picture = [];
      void this.measure();
      this.paint();
    });
    term.buffer.onBufferChange(() => this.restart());
  }

  setSession(id: string | null): void {
    if (id === this.session) return;
    this.session = id;
    this.scale = 1;
    this.known = false;
    this.restart();
  }

  /** Claude draws the conversation itself, and listens to the mouse. */
  private get follows(): boolean {
    return this.session !== null && this.term.buffer.active.type === 'alternate' && this.term.modes.mouseTrackingMode !== 'none';
  }
  private get view(): number {
    return this.follows ? Math.max(4, this.term.rows - BELOW) : this.term.rows;
  }
  private get room(): number {
    return Math.max(0, this.total - this.view);
  }

  private restart(): void {
    this.picture = [];
    this.above = 0;
    this.total = this.view;
    this.seen = 'end';
    void this.measure();
    this.paint();
  }

  /** Ask for the length again. You stay as far from the end as you are. */
  private async measure(): Promise<void> {
    const session = this.session;
    if (!session || this.term.buffer.active.type !== 'alternate') return;
    const guess = await this.length(session, this.term.cols).catch(() => 0);
    if (session !== this.session || !guess || this.held) return;
    const below = this.room - this.above;
    this.guess = guess;
    this.total = Math.max(Math.round(guess * this.scale), this.view + below);
    this.above = this.room - below;
    this.paint();
  }

  /** Everything that is typed passes here, also what the wheel sends. */
  sent(data: string): void {
    if (!this.follows || !data.startsWith('\x1b[')) return;
    const page = this.page;
    const up = count(data, /\x1b\[<64;\d+;\d+M/) * 3 + count(data, PAGE_UP) * page;
    const down = count(data, /\x1b\[<65;\d+;\d+M/) * 3 + count(data, PAGE_DOWN) * page;
    const start = data.includes(TO_START);
    const end = data.includes(TO_END);
    if (!up && !down && !start && !end) return;
    if (up && this.above >= this.room && !this.held) void this.measure();
    const fresh = performance.now() - this.asked.at > STILL;
    this.asked = { at: performance.now(), lines: (fresh ? 0 : this.asked.lines) + down - up, moved: false, down: end || down > up, wheel: (fresh || this.asked.wheel) && /\x1b\[<6[45];/.test(data) };
    clearTimeout(this.still);
    if (start || end) {
      this.seen = null;
      this.reach(end);
      this.asked.lines = 0;
      return;
    }
    this.still = setTimeout(() => !this.asked.moved && this.reach(this.asked.down), STILL - 50);
  }

  private get page(): number {
    return Math.max(1, Math.floor(this.view / 2));
  }

  /** It is at the start or the end now, whatever was counted. */
  private reach(end: boolean): void {
    if (end) {
      if (this.seen === 'start') this.learn(this.above + this.view);
      this.above = this.room;
    } else {
      if (this.seen === 'end') this.learn(this.total - this.above);
      this.above = 0;
    }
    this.seen = end ? 'end' : 'start';
    this.paint();
  }

  private learn(total: number): void {
    this.known = true;
    this.total = Math.max(total, this.view);
    if (this.guess) this.scale = this.total / this.guess;
  }

  private look(): void {
    if (!this.follows) return this.paint();
    const b = this.term.buffer.active;
    const picture = Array.from({ length: this.term.rows }, (_, i) => b.getLine(b.baseY + i)?.translateToString(true) ?? '');
    const by = this.picture.length ? movedBy(this.picture, picture) : 0;
    this.picture = picture;
    if (by === 0) return;
    if (performance.now() - this.asked.at < ANSWERED) {
      // The wheel goes faster the more you turn it. With nothing left of the last picture, it was a whole one at least.
      const unseen = this.asked.wheel ? Math.max(Math.abs(this.asked.lines), this.view) * (this.asked.down ? 1 : -1) : this.asked.lines;
      const lines = by ?? Math.round(unseen);
      const counted = by !== null || !this.asked.wheel;
      if (!counted) this.seen = null;
      this.asked.moved = true;
      this.asked.lines = this.asked.lines > 0 ? Math.max(0, this.asked.lines - lines) : Math.min(0, this.asked.lines - lines);
      this.above += lines;
      // More than there should be: the guess was too short.
      if (counted && this.above < 0) this.total -= this.above;
      if (counted && this.above > this.room) this.total += this.above - this.room;
      this.above = within(this.above, this.room);
    } else if (by === null || this.room - this.above < this.view) {
      // New text came in, and Claude stays at the end of it.
      if (by !== null && by > 0) this.total += by;
      this.above = this.room;
      this.seen = 'end';
    } else {
      this.above = within(this.above + by, this.room);
    }
    this.paint();
    this.changed?.();
  }

  private paint(): void {
    const b = this.term.buffer.active;
    if (!this.follows) {
      this.above = b.viewportY;
      this.total = b.type === 'normal' ? b.baseY + this.term.rows : this.term.rows;
    }
    this.el.hidden = !this.held && this.room < 1;
    if (this.el.hidden) return;
    const track = this.el.clientHeight;
    const size = Math.min(track, Math.max(SMALLEST, (track * this.view) / this.total));
    const at = this.held && this.goal !== null ? this.goal : this.room ? this.above / this.room : 0;
    this.thumb.style.height = `${size}px`;
    this.thumb.style.transform = `translateY(${(track - size) * at}px)`;
    this.el.setAttribute('aria-valuenow', String(Math.round(at * 100)));
  }

  private grab(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const track = this.el.getBoundingClientRect();
    const thumb = this.thumb.getBoundingClientRect();
    const free = track.height - thumb.height;
    if (free < 1) return;
    // Beside the thumb: it comes to the pointer.
    const on = e.clientY >= thumb.top && e.clientY <= thumb.bottom;
    const grip = on ? e.clientY - thumb.top : thumb.height / 2;
    const to = (y: number) => {
      this.goal = Math.max(0, Math.min((y - grip - track.top) / free, 1));
      this.paint();
      void this.go();
    };
    const move = (m: PointerEvent) => to(m.clientY);
    const stop = () => {
      this.el.removeEventListener('pointermove', move);
      this.el.removeEventListener('lostpointercapture', stop);
      this.el.classList.remove('held');
      this.held = false;
      if (!this.going) this.goal = null;
      this.paint();
    };
    this.held = true;
    this.el.classList.add('held');
    this.el.setPointerCapture(e.pointerId);
    this.el.addEventListener('pointermove', move);
    this.el.addEventListener('lostpointercapture', stop);
    if (!on) to(e.clientY);
  }

  /** Bring the text to where the bar is. */
  private async go(): Promise<void> {
    if (!this.follows) {
      if (this.goal !== null) this.term.scrollToLine(Math.round(this.goal * this.room));
      if (!this.held) this.goal = null;
      return;
    }
    if (this.going) return;
    this.going = true;
    for (let tries = 0, last = this.goal; this.goal !== null && this.follows && tries < 12; tries++) {
      const goal: number = this.goal;
      if (goal !== last) tries = 0;
      last = goal;
      if (goal <= 0 && !this.known && this.seen === 'end') {
        // The first time to the top: in pages, to count them. More at a time when it turns out to be far.
        const pages = Math.max(4, Math.round((this.room - this.above) / this.page / 8));
        this.send(PAGE_UP.repeat(pages));
        await this.next();
        if (this.asked.moved) tries = 0;
        continue;
      }
      if (goal <= 0 || goal >= 1) {
        this.send(goal <= 0 ? TO_START : TO_END);
        await this.next();
        if (this.goal === goal) break;
        continue;
      }
      // What was asked for and has not been drawn yet counts as done.
      const coming = performance.now() - this.asked.at < ANSWERED ? this.asked.lines : 0;
      const lines = Math.round(goal * this.room - this.above - coming);
      const pages = Math.trunc(Math.abs(lines) / this.page);
      if (Math.abs(lines) < 3) {
        break;
      } else if (pages) {
        this.send((lines < 0 ? PAGE_UP : PAGE_DOWN).repeat(Math.min(pages, 400)));
      } else {
        // Claude speeds up when many come together, so a few at a time.
        this.send((lines < 0 ? WHEEL_UP : WHEEL_DOWN).repeat(Math.min(3, Math.ceil(Math.abs(lines) / 3))));
      }
      await this.next();
    }
    this.going = false;
    if (!this.held) this.goal = null;
    this.paint();
  }

  /** Until the text has moved. */
  private next(): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(late);
        this.changed = null;
        resolve();
      };
      const late = setTimeout(done, STILL);
      // It often moves in two steps, one picture apart.
      this.changed = () => { this.changed = null; setTimeout(done, 20); };
    });
  }

  dispose(): void {
    clearTimeout(this.still);
    this.goal = null;
    this.el.remove();
  }
}
