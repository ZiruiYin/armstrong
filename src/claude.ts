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
  /** `key`: its number. Some questions have none, and there the arrows go to it from the `marked` one. */
  choices: { key: string; text: string }[];
  marked: number;
  /** Claude listens to the keys now. */
  ready: boolean;
  /** It asks for permission. Its box is away then, but comes back for words. In other questions they would be the answer. */
  permits: boolean;
}

/** A command that runs: what Claude calls it, the command as far as it is shown, and how long and how much so far. */
export interface Running { label: string; command: string; got: string }
/** A helper that works in the background, as its row says it. */
export interface Helper { kind: string; about: string; got: string }

export interface Look {
  /** Claude's own box to type in is there. Without it, a screen of Claude's own is open. */
  box: boolean;
  /** What is typed in it. The grey example does not count. */
  typed: string;
  /** The next message that Claude suggests, in grey. */
  suggests: string;
  /** What Claude does, in its own word, or null when it does nothing. */
  working: string | null;
  running: Running | null;
  /** While it does nothing itself: "Waiting for 1 background agent to finish". */
  waits: string;
  /** After it was done: "1 shell still running". */
  still: string;
  helpers: Helper[];
  mode: string;
  /** Other things Claude says around its box, such as a pull request or little room left. */
  notes: string[];
  ask: Dialog | null;
  /** Its question waits behind what is typed in its box or its side chat. The question may be out of sight then. */
  behind: boolean;
  /** Nothing has been drawn yet. */
  empty: boolean;
  model: string | null;
  effort: string | null;
  /** Claude's side chat (/btw), drawn above its box. `focused`: what you type goes there, and not in the box. */
  side: { focused: boolean; answering: boolean } | null;
}

export const NOTHING: Look = { box: false, typed: '', suggests: '', working: null, running: null, waits: '', still: '', helpers: [], mode: '', notes: [], ask: null, behind: false, empty: true, model: null, effort: null, side: null };

const LINE = /^\s*[─▔━]{10}/;
const PROMPT = /^[❯>!](?:[\s\u00a0]|$)/;
/** Claude points with one sign or the other, by what it thinks the terminal can draw. */
const CHOICE = /^(\s*)([❯>])?\s*(\d{1,2})\.\s+(\S.*)$/;
/** Hints about keys that work in Claude's box. Armstrong's box has its own. */
const HINT = /shift\+tab|for shortcuts|for agents|for shell mode|to interrupt|to edit in|\/effort$|to stash|to manage|\/tasks to see|^\W*$/i;

const PERMITS = /^Do you want to /;
const PERMIT_KEYS = /\b(tab to amend|enter to confirm)\b/i;
const BEHIND = /^\s*(Send or clear your message to answer|Waiting for your answer…)/;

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

interface Choices { first: number; choices: Dialog['choices']; marked: number }

function numbersIn(rows: string[]): Choices | null {
  const first = rows.findLastIndex((r) => CHOICE.exec(r)?.[3] === '1');
  if (first < 0) return null;
  const choices: Dialog['choices'] = [];
  let marked = -1;
  let column = 0;
  for (const row of rows.slice(first)) {
    const at = CHOICE.exec(row);
    if (at && Number(at[3]) === choices.length + 1) {
      if (at[2]) marked = choices.length;
      choices.push({ key: at[3]!, text: at[4]!.trim() });
      column = row.indexOf(at[4]!);
    } else if (row.trim() && row.search(/\S/) >= column && choices.length) choices.at(-1)!.text += ` ${row.trim()}`; // It goes on.
    else break;
  }
  return choices.length < 2 ? null : { first, choices, marked };
}

/** Answers without numbers, below a line and a question. One has a sign before it, and all begin in the same column. */
function plainIn(rows: string[]): Choices | null {
  const at = rows.findLastIndex((r) => /^\s*[❯>]\s+\S/.test(r) && !CHOICE.test(r));
  const column = /^\s*[❯>]\s+/.exec(rows[at] ?? '')?.[0].length;
  const fits = (r: string | undefined) => !!r?.trim() && r.search(/\S/) === column;
  let first = at;
  while (fits(rows[first - 1])) first--;
  let end = at + 1;
  while (fits(rows[end])) end++;
  const asks = rows.slice(0, Math.max(first, 0)).findLast((r) => r.trim());
  if (end - first < 2 || !asks?.trim().endsWith('?') || !rows.slice(0, first).some((r) => LINE.test(r))) return null;
  return { first, choices: rows.slice(first, end).map((r) => ({ key: '', text: r.slice(column).trim() })), marked: at - first };
}

export function dialogIn(rows: string[], box: boolean): Dialog | null {
  const [numbers, plain] = [numbersIn(rows), box ? null : plainIn(rows)];
  const found = plain && plain.first > (numbers?.first ?? -1) ? plain : numbers;
  if (!found) return null;
  const { first, choices, marked } = found;
  const ready = marked >= 0 && !box;
  for (const c of choices) c.text = c.text.replace(/\s*\((?:shift\+tab|esc)\)/gi, '').replace(/\s*shift\+tab to .*$/, '').trim();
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
  if (warns >= 0) return { title: head[0] ?? '', about: head.slice(1), notes: [all.slice(warns).join(' ')], question: '', choices, marked, ready, permits: false };
  const question = rows[above]?.trim() ?? '';
  return {
    title: head[0] ?? '', about: head.slice(1), notes: cuts.length ? full(between.slice(cuts.at(-1)! + 1)) : [],
    question, choices, marked, ready, permits: PERMITS.test(question) && rows.slice(first).some((r) => PERMIT_KEYS.test(r)),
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

/** Lines with the same sign before them, but without the dots. */
const RETRY = /^[^\w\s❯>●⏺⎿─│└╭╰/+-]\s(\S.* · retrying\b.*?)\s*$/;
const WAITS = /^[^\w\s❯>●⏺⎿─│└╭╰/+-]\s(Waiting for \d.* to finish)\b/;
const STILL = /^[^\w\s❯>●⏺⎿─│└╭╰/+-]\s\S.* · done .*? · (\S.* still running)\b/;

function workingIn(rows: string[]): string | null {
  for (const row of rows.toReversed()) {
    const again = RETRY.exec(row);
    if (again) return again[1]!;
    const found = WORKING.exec(row);
    // One hook is Armstrong's own. It says nothing about the work. With yours too, Claude says “hooks”.
    const about = found?.[2]?.split('·').map((p) => p.trim()).filter((p) => p && !/^(esc to interrupt|running \w+ hook)$/.test(p)).join(' · ');
    if (found) return [found[1], about].filter(Boolean).join(' ');
  }
  return null;
}

/** The last command that is shown with what it is for above it. How long it runs stands after one or the other. */
function runningIn(rows: string[]): Running | null {
  const at = rows.findLastIndex((r) => /^\s*⎿\s+\$ \S/.test(r));
  const label = /^(?:\S\s)?\s*(\S.*?)(?: · (\d[\dhms ]*s))?…?\s*$/.exec(rows[at - 1] ?? '');
  if (at < 1 || !label || /^(Ran|Did not run|No result recorded) /.test(label[1]!)) return null;
  let end = at + 1;
  while (rows[end]?.trim() && /^\s{4}/.test(rows[end]!) && !rows[end]!.includes('⎿')) end++;
  const all = rows.slice(at, end).map((r) => r.trim()).join(' ').replace(/^⎿\s+\$ /, '').replace(/\s\([^()]*to run in background\)$/, '');
  const count = /\s\((\d[\dhms ]*s(?: · [^()]*)?)\)$/.exec(all);
  return { label: label[1]!, command: count ? all.slice(0, count.index) : all, got: count?.[1] ?? label[2] ?? '' };
}

/** The rows below the mode, one for each helper. In a terminal that Claude does not know, its circle is "( )". Workflows have rows there too, with a bar, and those are drawn from their files. */
const helpersIn = (rows: string[]): Helper[] =>
  rows.flatMap((r) => {
    const [kind, ...rest] = /^\s*(?:[●◯○⏺◉]|\([ *]\))\s+(\S.*?)\s*$/.exec(r)?.[1]?.split(/\s{2,}/) ?? [];
    if (!kind || !rest.length || /[▱▰]/.test(r)) return [];
    return [{ kind, about: rest.length > 1 ? rest[0]! : '', got: rest.at(-1)! }];
  });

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
  // It stands above a question too.
  if (seen.ask) seen.running = runningIn(rows);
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
  const last = rows.slice(Math.max(0, top - 16), top);
  seen.behind = [top, box.top].some((i) => BEHIND.test(rows.slice(0, i).findLast((r) => r.trim()) ?? ''));
  seen.working = workingIn(last) ?? (/to interrupt/.test(below) ? '' : null);
  if (seen.working !== null) seen.running = runningIn(rows.slice(0, top));
  else {
    const says = (what: RegExp) => what.exec(rows.slice(0, top).findLast((r) => WAITS.test(r) || / · done /.test(r)) ?? '')?.[1] ?? '';
    seen.waits = says(WAITS);
    seen.still = says(STILL);
  }
  seen.helpers = helpersIn(rows.slice(box.end + 2));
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
