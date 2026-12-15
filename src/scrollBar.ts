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
/** No line moved for this long after asking: it is at the end. Longer when Claude is slow to answer. */
const STILL = 350;
const MOST_STILL = 2500;
/** A line that moves later than this after asking moved by itself. */
const ANSWERED = 1500;
/** Quiet for this long is an end even when there should be more text. */
const SURELY = 3000;
/** An answer later than this is not one. */
const LOST = 6000;

/** While the size of the window changes, ask for the length only once it has stayed the same this long. */
const SETTLED = 300;

/** What happened to the last thing that was asked for. */
type Answer = 'waiting' | 'moved' | 'quiet';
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

/** Nothing to compare with: a screen that is still being drawn for the first time. */
const blank = (picture: string[]): boolean => picture.filter((line) => line.trim()).length < 5;

export class ScrollBar {
  readonly el = document.createElement('div');
  private readonly thumb = document.createElement('div');
  /** The Claude session in this terminal, if one runs. */
  private session: string | null = null;
  private picture: string[] = [];
  /** Lines above the ones you see, and in all. */
  private above = 0;
  private total = 0;
  /** The guess from the conversation file, and the width it was for: long lines take more rows when narrow. */
  private guess = 0;
  private guessCols = 0;
  /** The real length, once it was counted, and what the guess was then, at that width. */
  private learned: { total: number; guess: number; cols: number } | null = null;
  /** Every move since this end was counted, so reaching the other one gives the real length. */
  private seen: 'start' | 'end' | null = null;
  /** Some of those moves came from a fast wheel, and their length was guessed. */
  private rough = false;
  /** What was asked for last. `since` is the first time that had no answer yet, `jump` is straight to an end. */
  private asked = { at: -Infinity, since: -Infinity, lines: 0, answer: 'moved' as Answer, down: false, wheel: false, jump: false };
  /** How long Claude takes to answer, in milliseconds. Careful until it has answered a few times. */
  private pace = 250;
  /** How things were before the quiet was taken for an end, in case it moves after all. */
  private before: { down: boolean; lines: number; above: number; total: number; learned: ScrollBar['learned']; seen: 'start' | 'end' | null } | null = null;
  private still: ReturnType<typeof setTimeout> | undefined;
  /** Where you drag it to, from 0 to 1. */
  private goal: number | null = null;
  private held = false;
  private going = false;
  private counting = false;
  private movedAt = -Infinity;
  /** How far the last move was, if that was not seen but only asked for. */
  private unseen = 0;
  private changed: (() => void) | null = null;
  /** When the size last changed. Claude draws everything again then, and that is no scrolling. */
  private resizedAt = -Infinity;
  /** Asking for the length takes a while for a long conversation. Never twice at a time. */
  private measuring = false;
  private again = false;
  private soon: ReturnType<typeof setTimeout> | undefined;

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
      this.resizedAt = performance.now();
      this.picture = [];
      this.measureSoon(SETTLED);
      this.paint();
    });
    term.buffer.onBufferChange(() => this.restart());
  }

  setSession(id: string | null): void {
    if (id === this.session) return;
    this.session = id;
    this.learned = null;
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
    this.rough = false;
    this.before = null;
    this.measureSoon();
    this.paint();
  }

  private get patience(): number {
    return Math.max(STILL, Math.min(this.pace * 4, MOST_STILL));
  }

  /** Many asks close together become one. */
  private measureSoon(ms = 0): void {
    clearTimeout(this.soon);
    this.soon = setTimeout(() => void this.measure(), ms);
  }

  /** Ask for the length again. You stay at the top, or where you are. */
  private async measure(): Promise<void> {
    if (this.measuring) return void (this.again = true);
    const session = this.session;
    const cols = this.term.cols;
    if (!session || this.term.buffer.active.type !== 'alternate') return;
    this.measuring = true;
    // What was counted, was counted at one width. The guess at that width tells whether it still holds.
    const l = this.learned;
    const [guess, then] = await Promise.all([
      this.length(session, cols),
      l && l.cols !== cols ? this.length(session, l.cols) : 0,
    ]).catch(() => [0, 0]);
    this.measuring = false;
    // Something changed while it was asking: ask once more for the latest.
    if (this.again) {
      this.again = false;
      return this.measure();
    }
    if (session !== this.session || cols !== this.term.cols || !guess || this.held) return;
    const below = this.room - this.above;
    const share = this.room ? this.above / this.room : 1;
    const resized = this.guessCols !== 0 && this.guessCols !== cols;
    this.guess = guess;
    this.guessCols = cols;
    const k = this.learned;
    const there = k && k.cols === cols ? guess : k === l ? then : 0;
    // Shorter than it was at the same width: Claude made a summary, and what was counted is gone.
    if (k && there < k.guess) this.learned = null;
    const m = this.learned;
    // What was counted and what came after, at the width it was counted at. Then as much longer or shorter
    // as the guess is at this width.
    const counted = m && m.total + (there - m.guess) * Math.max(0.5, Math.min(m.total / m.guess, 3));
    const length = m && counted ? (counted * guess) / there : guess;
    // At another width Claude keeps the same line at the top, and that is as far down as before. Otherwise
    // the text grew at the end, and you stay as far from the end as you were.
    this.total = Math.max(Math.round(length), this.view + (resized ? 0 : below));
    this.above = this.above === 0 && below > 0 ? 0 : resized ? Math.round(share * this.room) : this.room - below;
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
    if (up && this.above >= this.room && !this.held) this.measureSoon();
    const at = performance.now();
    // Nothing is on its way any more, so counting starts again.
    const fresh = !this.coming;
    const jump = start || end;
    const wheel = /\x1b\[<6[45];/.test(data);
    // How far the wheel goes is only a guess, so nothing of it is kept after a turn or for something else.
    const old = fresh || (this.asked.wheel && (!wheel || this.asked.lines * (down - up) < 0)) ? 0 : this.asked.lines;
    this.asked = {
      at,
      since: this.waiting && !this.asked.jump ? this.asked.since : at,
      lines: old + down - up,
      answer: 'waiting',
      down: end || down > up,
      wheel: (fresh || this.asked.wheel) && wheel,
      jump,
    };
    if (!jump && this.before?.down !== this.asked.down) this.before = null;
    clearTimeout(this.still);
    if (jump) {
      this.seen = null;
      this.reach(end);
      this.asked.lines = 0;
      return;
    }
    // There should be enough text for this, so quiet means a slow Claude rather than an end.
    const to = this.above + this.asked.lines;
    const more = to > 0 && to < this.room;
    this.still = setTimeout(() => this.quiet(), more ? SURELY : this.counting ? this.patience * 2 : this.patience);
  }

  /** Something was asked for, and may still be on its way. */
  private get waiting(): boolean {
    return this.asked.answer === 'waiting' && performance.now() - this.asked.at < LOST;
  }

  /** That, or the rest of it: a slow Claude answers in two steps. */
  private get coming(): boolean {
    return this.waiting || (this.asked.answer === 'moved' && performance.now() - this.movedAt < this.patience);
  }

  /** Nothing moved, so it is at an end. */
  private quiet(): void {
    if (this.asked.answer !== 'waiting') return;
    const { above, total, learned, seen } = this;
    const { down, lines } = this.asked;
    // The last step was cut short somewhere, so half of it is the best guess.
    if (this.counting && down) this.above -= Math.round(this.unseen / 2);
    else if (this.counting) this.total = Math.max(this.view, this.total - Math.round(this.unseen / 2));
    this.reach(down);
    this.before = { down, lines, above, total, learned, seen };
    this.asked.answer = 'quiet';
    this.asked.lines = 0;
    this.changed?.();
  }

  /** It moved on after it seemed to be at an end: Claude was only slow. */
  private takeBack(): void {
    const { lines, above, total, learned, seen } = this.before!;
    this.before = null;
    this.learned = learned;
    this.total = Math.max(total, this.view);
    if (this.asked.jump) return void (this.above = this.asked.down ? this.room : 0);
    this.above = above;
    this.seen = seen;
    this.asked.lines += lines;
  }

  private get page(): number {
    return Math.max(1, Math.floor(this.view / 2));
  }

  /** It is at the start or the end now, whatever was counted. */
  private reach(end: boolean): void {
    // Quiet alone is no proof of an end. Having seen the way there, or counted it, is.
    const way = end ? this.above : this.room - this.above;
    const sure = this.counting || (!this.rough && way > this.view * 2);
    if (end) {
      if (sure && this.seen === 'start') this.learn(this.above + this.view);
      this.above = this.room;
    } else {
      if (sure && this.seen === 'end') this.learn(this.total - this.above);
      this.above = 0;
    }
    this.seen = end ? 'end' : 'start';
    this.rough = false;
    this.paint();
  }

  private learn(total: number): void {
    this.total = Math.max(total, this.view);
    this.learned = { total: this.total, guess: Math.max(1, this.guess), cols: this.guessCols || this.term.cols };
  }

  private look(): void {
    if (!this.follows) return this.paint();
    const b = this.term.buffer.active;
    // Claude fills each line with spaces to the width of the window. Without them a line is the same at any width.
    const picture = Array.from({ length: this.term.rows }, (_, i) => b.getLine(b.baseY + i)?.translateToString(true).trimEnd() ?? '');
    // While the size changes, Claude may draw a line or two off for a moment. The text stays where it is.
    if (performance.now() - this.resizedAt < SETTLED) return void (this.picture = picture);
    // Asked to move before the first picture: it shows the text after the move.
    const by = !blank(this.picture) ? movedBy(this.picture, picture) : this.waiting && !blank(picture) ? this.asked.lines : 0;
    this.picture = picture;
    if (by === 0) return;
    const now = performance.now();
    if (now - this.asked.at < (this.asked.answer === 'moved' ? ANSWERED : LOST)) {
      this.movedAt = now;
      if (this.asked.answer !== 'moved') this.pace = Math.max(now - this.asked.since, (this.pace + now - this.asked.since) / 2);
      if (this.before && this.before.down === (by === null ? this.asked.down : by > 0)) this.takeBack();
      if (this.asked.jump) {
        this.asked.answer = 'moved';
        this.paint();
        this.changed?.();
        return;
      }
      // The wheel goes faster the more you turn it. With nothing left of the last picture, it was a whole one at least.
      const unseen = this.asked.wheel ? Math.max(Math.abs(this.asked.lines), this.view) * (this.asked.down ? 1 : -1) : this.asked.lines;
      const lines = by ?? Math.round(unseen);
      if (by !== null || lines) this.unseen = by === null ? Math.abs(lines) : 0;
      if (by === null && this.asked.wheel) this.rough = true;
      this.asked.answer = 'moved';
      if (this.asked.lines * lines > 0) this.asked.lines = Math.abs(lines) < Math.abs(this.asked.lines) ? this.asked.lines - lines : 0;
      this.above += lines;
      // More than there should be: the guess was too short. A fast wheel does not outdo what was counted.
      const longer = !this.learned || !this.rough;
      if (longer && this.above < 0) this.total -= this.above;
      if (longer && this.above > this.room) this.total += this.above - this.room;
      this.above = within(this.above, this.room);
    } else if (by === null || this.room - this.above < this.view) {
      // New text came in, and Claude stays at the end of it.
      if (by !== null && by > 0) this.total += by;
      this.above = this.room;
      this.seen = 'end';
      this.rough = false;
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
      const at = y - grip - track.top;
      this.goal = at < 2 ? 0 : at > free - 2 ? 1 : at / free; // Almost at an end is the end.
      this.paint();
      // Where a jump went is known, so there is nothing to wait for. Dragged away after a quiet while, the
      // end it was counting towards is known too.
      const away = this.goal > 0 && this.goal < 1;
      if (away && this.counting && this.waiting && performance.now() - this.asked.at > this.patience) this.quiet();
      if (this.asked.jump) this.changed?.();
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

  /**
   * How many pages to ask for at once. Claude has not measured the text it never showed, and lands in the
   * wrong place when the first jump is far. So until the length is known it goes in steps, longer ones the
   * further it is from the end it started at.
   */
  private get step(): number {
    if (this.learned) return 400;
    const behind = this.seen === 'start' ? this.above : this.room - this.above;
    return Math.max(4, Math.round(behind / this.page / 8));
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
      if (!this.learned && ((goal <= 0 && this.seen === 'end') || (goal >= 1 && this.seen === 'start'))) {
        // The first time from one end to the other: in pages, to count them.
        this.counting = true;
        this.send((goal <= 0 ? PAGE_UP : PAGE_DOWN).repeat(this.step));
        await this.next();
        this.counting = false;
        if (this.asked.answer === 'moved') tries = 0;
        continue;
      }
      if (goal <= 0 || goal >= 1) {
        this.send(goal <= 0 ? TO_START : TO_END);
        await this.next();
        if (this.goal === goal) break;
        continue;
      }
      // What was asked for and has not been drawn yet counts as done.
      const coming = this.coming && !(this.asked.wheel && this.asked.answer === 'moved') ? this.asked.lines : 0;
      const lines = Math.round(goal * this.room - this.above - coming);
      const pages = Math.trunc(Math.abs(lines) / this.page);
      if (Math.abs(lines) < 3) {
        break;
      } else if (pages) {
        this.send((lines < 0 ? PAGE_UP : PAGE_DOWN).repeat(Math.min(pages, this.step)));
      } else {
        // Claude speeds up when many come together, so a few at a time.
        this.send((lines < 0 ? WHEEL_UP : WHEEL_DOWN).repeat(Math.min(3, Math.ceil(Math.abs(lines) / 3))));
      }
      await this.next();
      if (pages && this.asked.answer === 'moved') tries = 0;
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
      const late = setTimeout(done, this.counting ? this.patience * 2 + 50 : this.patience + 50);
      // It often moves in two steps, one picture apart.
      this.changed = () => { this.changed = null; setTimeout(done, 20); };
    });
  }

  /** What it believes, for the check to print when something is wrong. */
  belief(): string {
    const { above, total, view, guess, learned, seen, rough, pace, asked, going, counting, goal } = this;
    return JSON.stringify({ above, total, view, guess, learned, seen, rough, pace, asked, going, counting, goal });
  }

  dispose(): void {
    clearTimeout(this.still);
    clearTimeout(this.soon);
    this.goal = null;
    this.el.remove();
  }
}
