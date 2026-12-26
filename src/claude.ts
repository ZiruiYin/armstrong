import type { IBufferLine, Terminal } from '@xterm/xterm';

/* What Claude's own terminal shows right now. Claude runs in a real terminal, also when you do not look at
   it, and some things are only there: whether it works, its mode, and the choices it offers you. What was
   said and done is not read from here, but from its files and reports. */

/** A question that Claude asks in its terminal, in its own words. */
export interface Dialog {
  title: string;
  about: string[];
  notes: string[];
  question: string;
  choices: { key: string; text: string }[];
  /** Claude listens to the keys now. */
  ready: boolean;
}

export interface Look {
  /** Claude's own box to type in is there. Without it, a screen of Claude's own is open. */
  box: boolean;
  /** What is typed in it. The grey example does not count. */
  typed: string;
  /** The next message that Claude suggests, in grey. */
  suggests: string;
  /** What Claude does, in its own word, or null when it does nothing. */
  working: string | null;
  mode: string;
  /** Other things Claude says around its box, such as a pull request or little room left. */
  notes: string[];
  ask: Dialog | null;
  /** Nothing has been drawn yet. */
  empty: boolean;
  model: string | null;
  effort: string | null;
  /** Claude's side chat (/btw), drawn above its box. `focused`: what you type goes there, and not in the box. */
  side: { focused: boolean; answering: boolean } | null;
}

export const NOTHING: Look = { box: false, typed: '', suggests: '', working: null, mode: '', notes: [], ask: null, empty: true, model: null, effort: null, side: null };

const LINE = /^\s*[─▔━]{10}/;
const PROMPT = /^[❯>!](?:[\s\u00a0]|$)/;
/** Claude points with one sign or the other, by what it thinks the terminal can draw. */
const CHOICE = /^(\s*)([❯>])?\s*(\d{1,2})\.\s+(\S.*)$/;
/** Hints about keys that work in Claude's box. Armstrong's box has its own. */
const HINT = /shift\+tab|for shortcuts|for agents|for shell mode|to interrupt|to edit in|\/effort$|to stash|^\W*$/i;

/** Where Claude's box is: the line above it and the line below it. */
export function boxIn(rows: string[]): { top: number; end: number } | null {
  for (let end = rows.length - 1; end > 1; end--) {
    if (!LINE.test(rows[end]!)) continue;
    for (let top = end - 1; top >= 0; top--) {
      if (!LINE.test(rows[top]!)) continue;
      if (top < end - 1 && PROMPT.test(rows[top + 1]!)) return { top, end };
      break;
    }
  }
  return null;
}

/** Claude's side chat (/btw). `col`: the column of its left edge, when it stands beside the conversation. */
interface SideAt { top: number; bottom: number; col: number | null; focused: boolean; answering: boolean }

/** Its last line says how to get there, unless the cursor is there already. */
const sideState = (inside: string[]) => ({
  focused: !inside.some((t) => /ctrl\+x tab/.test(t)),
  answering: inside.some((t) => /^\s*\S Answering…/.test(t)),
});

/** In full screen, with room: a column at the right, from the top down to Claude's box, with lines across it. */
function columnIn(term: Terminal, rows: string[]): SideAt | null {
  const buffer = term.buffer.active;
  const line = (i: number) => buffer.getLine(buffer.baseY + i);
  for (let r = rows.length - 1; r >= 0; r--) {
    if (!/│─{10}/.test(rows[r]!)) continue;
    const cells = line(r);
    let col = -1;
    // Its place in cells, and not in letters: some letters take two.
    for (let c = 1; cells && c < term.cols - 10 && col < 0; c++) if (cells.getCell(c)?.getChars() === '│' && cells.getCell(c + 1)?.getChars() === '─') col = c;
    if (col < 0) continue;
    const edge = (i: number) => line(i)?.getCell(col)?.getChars() === '│';
    let top = r;
    while (top > 0 && edge(top - 1)) top--;
    let bottom = r;
    while (bottom < rows.length - 1 && edge(bottom + 1)) bottom++;
    const inside = Array.from({ length: bottom - top + 1 }, (_, i) => line(top + i)?.translateToString(true, col + 1) ?? '');
    if (inside.some((t) => /ctrl\+x|esc to /.test(t))) return { top, bottom, col, ...sideState(inside) };
  }
  return null;
}

/** Otherwise: a frame right above Claude's box, with a cross in its top corner. */
function frameIn(rows: string[], box: number): SideAt | null {
  let end = box - 1;
  while (end > 0 && !rows[end]!.trim()) end--;
  if (!/^╰─/.test(rows[end] ?? '')) return null;
  let start = end - 1;
  while (start >= 0 && rows[start]!.startsWith('│')) start--;
  // Its top may be above the screen, on a short one.
  if (start >= 0 && !/^╭─.*✕─╮/.test(rows[start]!)) return null;
  return { top: Math.max(start, 0), bottom: end, col: null, ...sideState(rows.slice(start + 1, end).map((r) => r.slice(1))) };
}

export const sideIn = (term: Terminal, rows: string[], box: number | undefined): SideAt | null =>
  columnIn(term, rows) ?? (box === undefined ? null : frameIn(rows, box));

export function dialogIn(rows: string[], box: boolean): Dialog | null {
  let first = -1;
  for (let i = rows.length - 1; i >= 0 && first < 0; i--) if (CHOICE.exec(rows[i]!)?.[3] === '1') first = i;
  if (first < 0) return null;
  const choices: Dialog['choices'] = [];
  let marked = false;
  let column = 0;
  for (const row of rows.slice(first)) {
    const at = CHOICE.exec(row);
    if (at && Number(at[3]) === choices.length + 1) {
      choices.push({ key: at[3]!, text: at[4]!.trim() });
      marked ||= !!at[2];
      column = row.indexOf(at[4]!);
    } else if (row.trim() && row.search(/\S/) >= column && choices.length) choices.at(-1)!.text += ` ${row.trim()}`; // It goes on.
    else break;
  }
  for (const c of choices) c.text = c.text.replace(/\s*\((?:shift\+tab|esc)\)/gi, '').replace(/\s*shift\+tab to .*$/, '').trim();
  if (choices.length < 2) return null;
  let above = first - 1;
  while (above >= 0 && !rows[above]!.trim()) above--;
  let top = above;
  while (top >= 0 && !LINE.test(rows[top]!)) top--;
  const between = rows.slice(top + 1, Math.max(top + 1, above)).map((r) => r.replace(/^\s*[│▎]?\s?/, '').trimEnd());
  const cuts = between.flatMap((r, i) => (/^\s*╌{5}/.test(r) ? [i] : []));
  const full = (list: string[]) => list.map((r) => r.trim()).filter(Boolean);
  const head = full(between.slice(0, cuts[0] ?? between.length));
  // The question about a workflow ends with a warning on more than one line.
  const all = [...full(between), rows[above]?.trim() ?? ''];
  const warns = all.findIndex((r) => /^Dynamic workflows can /.test(r));
  if (warns >= 0) return { title: head[0] ?? '', about: head.slice(1), notes: [all.slice(warns).join(' ')], question: '', choices, ready: marked && !box };
  return {
    title: head[0] ?? '', about: head.slice(1), notes: cuts.length ? full(between.slice(cuts.at(-1)! + 1)) : [],
    question: rows[above]?.trim() ?? '', choices, ready: marked && !box,
  };
}

/** What is on a line: what counts, only what is in grey, or both. */
const letters = (line: IBufferLine | undefined, cols: number, which: 'sure' | 'grey' | 'all' = 'sure'): string => {
  let text = '';
  for (let x = which === 'grey' ? 2 : 0; line && x < cols; x++) {
    const cell = line.getCell(x);
    if (!cell || !cell.getWidth()) continue;
    // The grey example is dim. Its first letter may be under the cursor, which is drawn the other way round.
    const example = !!cell.isDim() || (!!cell.isInverse() && !!line.getCell(x + 1)?.isDim());
    text += which !== 'all' && example !== (which === 'grey') ? ' ' : cell.getChars() || ' ';
  }
  return text.trimEnd();
};

/** What is typed, put together again from the lines it was drawn on. */
function typedIn(term: Terminal, from: number, to: number, which: 'sure' | 'all' = 'sure'): string {
  const buffer = term.buffer.active;
  const width = term.cols - 2;
  let text = '';
  let before = '';
  for (let y = from; y < to; y++) {
    const row = letters(buffer.getLine(buffer.baseY + y), term.cols, which).slice(2);
    if (y === from) text = row;
    // A word that had no room any more went to the next line. Anything else is a line of its own.
    else if (before.length >= width - 1) text += row;
    else if (before && before.length + 1 + (row.split(' ')[0]?.length ?? 0) > width - 1) text += ` ${row}`;
    else text += `\n${row}`;
    before = row;
  }
  return text.trim() ? text : '';
}

const WORKING = /^[^\w\s❯>●⏺⎿─│└╭╰/+-]\s(\S[^()]*…)(?:\s+\((.*)\))?\s*$/;

function workingIn(rows: string[]): string | null {
  for (const row of rows.toReversed()) {
    const found = WORKING.exec(row);
    // One hook is Armstrong's own. It says nothing about the work. With yours too, Claude says “hooks”.
    const about = found?.[2]?.split('·').map((p) => p.trim()).filter((p) => p && !/^(esc to interrupt|running \w+ hook)$/.test(p)).join(' · ');
    if (found) return [found[1], about].filter(Boolean).join(' ');
  }
  return null;
}

const rowsOf = (term: Terminal): string[] =>
  Array.from({ length: term.rows }, (_, i) => term.buffer.active.getLine(term.buffer.active.baseY + i)?.translateToString(true) ?? '');

/** While you talk to Claude: if it listens, or goes over the last words, and what it has heard. Words it is not sure of are grey. */
export function hearsIn(term: Terminal): { box: boolean; state: 'on' | 'last' | null; words: string; trouble: string } {
  const rows = rowsOf(term);
  const box = boxIn(rows);
  if (!box) return { box: false, state: null, words: '', trouble: '' };
  const below = rows.slice(box.end + 1);
  const state = below.some((r) => /\blistening…/i.test(r)) ? 'on' : below.some((r) => /\btranscribing…/i.test(r)) ? 'last' : null;
  const trouble = below.flatMap((r) => r.split(/ · |\s{3,}/)).find((n) => /voice|dictation|speech|microphone|audio/i.test(n) && !/hold .* to/i.test(n)) ?? '';
  const words = state ? typedIn(term, box.top + 1, box.end, 'all').trim() : '';
  return { box: true, state, words: words.startsWith('Try "') ? '' : words, trouble: trouble.trim() };
}

export function look(term: Terminal): Look {
  const buffer = term.buffer.active;
  let rows = rowsOf(term);
  if (!rows.some((r) => r.trim())) return NOTHING;
  const box = boxIn(rows);
  const side = sideIn(term, rows, box?.top);
  // Beside Claude's side chat, the conversation is only what is left of it.
  const col = side?.col;
  if (side && col != null) rows = rows.map((r, i) => (i < side.top || i > side.bottom ? r : buffer.getLine(buffer.baseY + i)?.translateToString(true, 0, col) ?? r));
  const seen: Look = { ...NOTHING, empty: false, ask: dialogIn(box ? rows.slice(0, box.top) : rows, !!box) };
  const header = rows.findIndex((r) => r.includes('Claude Code v'));
  seen.model = /[\s█▀▘▝]{2}([A-Z][a-z]+ \d[\d.]*)/.exec(rows[header + 1] ?? '')?.[1] ?? null;
  if (!box) return seen;
  const above = rows[box.top - 1] ?? '';
  const below = rows[box.end + 1] ?? '';
  seen.box = true;
  seen.typed = typedIn(term, box.top + 1, box.end);
  const grey = seen.typed ? '' : letters(buffer.getLine(buffer.baseY + box.top + 1), term.cols, 'grey').trim();
  seen.suggests = /^(Try "|Press up )|…$/.test(grey) || box.end > box.top + 2 ? '' : grey;
  seen.side = side && { focused: side.focused, answering: side.answering };
  // Its line about the work stands above a side chat that is a frame.
  const top = side && side.col === null ? side.top : box.top;
  seen.working = workingIn(rows.slice(Math.max(0, top - 16), top)) ?? (/to interrupt/.test(below) ? '' : null);
  seen.mode = /(?:⏸|⏵+)\s*(.+?) on\b/.exec(below)?.[1] ?? '';
  seen.effort = /(\w+) · \/effort/.exec(above)?.[1] ?? null;
  // Claude's own notes stand at the right above its box, and after the mode below it.
  const aside = above.search(/\S/) > term.cols * 0.3 ? [above] : [];
  seen.notes = [...aside, ...below.replace(/^.*?(?:⏸|⏵+)\s*.+? on\b/, '').split(/ · |\s{3,}/)].map((n) => n.trim()).filter((n) => n && !HINT.test(n));
  return seen;
}

/** A row of Claude's list of commands: the name, and what it says about it. */
const COMMAND = /^\s*(?:[❯>]\s*)?\/([^\s…]+)(…?)(?:\s{2,}(.*))?$/;

export interface Command { name: string; about: string }

/** The commands that its list shows right now. */
export function commandsIn(rows: string[]): Command[] {
  const box = boxIn(rows);
  const all: Command[] = [];
  for (const row of rows.slice(0, box?.top ?? 0)) {
    const found = COMMAND.exec(row);
    if (found && !found[2]) all.push({ name: found[1]!, about: found[3]?.trim() ?? '' });
    // What it says goes on below itself.
    else if (all.length && row.trim() && row.search(/\S/) > 20) all.at(-1)!.about = `${all.at(-1)!.about} ${row.trim()}`.trim();
    else if (all.length) break;
  }
  return all;
}
