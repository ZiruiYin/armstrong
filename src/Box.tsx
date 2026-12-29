import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react';
import * as engine from './engine';
import { isMac } from './engine';
import { best, lit, score, SURE } from './find';
import type { Command } from './claude';
import type { Menu } from './menu';
import { Diff } from './Reading';
import { RECITE_KEY, useRecite, type Recite } from './recite';
import { SIDE_KEY, useSide } from './side';
import { isLong, isNotice, useDraft, useTalk, type Ask, type Chip, type Choosing, type Talk } from './talk';
import { flash, Icon } from './ui';
import { FlowRows, HelperRows, Phases } from './Workflow';

/* Where you type to Claude. Lists open above the words, inside the box, so the words never move. Commands come
   from Claude's own list, and Claude's own questions are answered here too. */

interface Row {
  id: string;
  name: ReactNode;
  about?: string;
  note?: string;
  title?: string;
  folder?: boolean;
  tick?: boolean;
  /** Enter or a click. */
  pick: () => void;
  /** Tab. */
  fill?: () => void;
  /** Enter, where a click only ticks. */
  enter?: () => void;
  /** Look inside. */
  go?: () => void;
}

interface List { key: string; head?: string; rows: Row[]; first?: number; none?: string; keys: [key: string, does: string][]; plain?: boolean; numbers?: boolean }

const SEP = isMac ? '/' : '\\';
const MOVE: [string, string] = ['↑ ↓', 'to move'];
const CLOSE: [string, string] = ['Esc', 'to close'];
const HELP: [string, string][] = [
  ['/', 'Commands and skills'], ['@', 'A file in this project'], ['!', 'A shell command'], ['Shift+Enter', 'A new line'], ['Shift+Tab', 'What Claude may do without asking'],
  ['↑', 'Your earlier messages'], ['Esc', 'Stop Claude. Twice: clear the box, or go back to an earlier message'], [`${isMac ? 'Cmd' : 'Ctrl'}+V`, 'Paste text or a picture'], ['Ctrl+G', 'Write in your own editor'],
];
/** An answer that only makes sense with words of your own. */
const IN_WORDS = /^(tell claude|type something|no, and tell|something else)/i;
const PICTURE = /\.(png|jpe?g|gif|webp)$/i;

const marked = (name: string, q: string): ReactNode => lit(name, q).map(([t, found], i) => (found ? <b key={i}>{t}</b> : t));
const parent = (path: string): string => path.replace(/[\\/][^\\/]*$/, '') || path;
const nameOf = (path: string): string => path.split(/[\\/]/).pop() ?? path;

/* ---------- What it remembers while Armstrong runs ---------- */

const filesOf = new Map<string, { at: number; files: string[] }>();
const typedIn = new Map<string, string[]>();

/** The answers so far, when Claude asks more than one thing at once. */
interface Form { at: number; picks: string[][] }

export function Box({ talk, recite, home, menu, over }: { talk: Talk; recite: Recite; home: string; menu: Menu | undefined; over: boolean }) {
  useTalk(talk);
  useRecite(recite);
  const { side } = talk;
  useSide(side);
  const draft = useDraft(talk);
  const { text, caret, chips, shell } = draft;
  const el = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState<'plus' | 'help' | null>(null);
  const [closed, setClosed] = useState<string | null>(null);
  const [selected, setSelected] = useState({ key: '', at: 0 });
  const [files, setFiles] = useState<string[] | null>(null);
  const [inside, setInside] = useState<Record<string, string[]>>({});
  const [form, setForm] = useState<{ ask: number } & Form>({ ask: 0, at: 0, picks: [] });
  const [late, setLate] = useState(0);
  const came = useRef(0);
  const past = useRef<number | null>(null);
  const lastEsc = useRef(0);
  const chord = useRef(false);
  const typed = useRef(false);

  const { seen, waiting } = talk;
  const ask = talk.ask;
  const asking = ask?.questions?.length ? ask.questions : null;
  const working = seen.working !== null;
  const write = useCallback((next: string, at = next.length) => {
    typed.current = false;
    talk.setDraft({ text: next, caret: at });
    setOpen(null);
    setClosed(null);
  }, [talk]);

  // A change that did not come from typing also says where the cursor belongs.
  useLayoutEffect(() => {
    if (!typed.current) el.current?.setSelectionRange(caret, caret);
    typed.current = false;
  }, [text]);

  useEffect(() => {
    const focus = () => el.current?.focus({ preventScroll: true });
    talk.focusBox = focus;
    if (!recite.here && !side.here) focus();
    return () => { if (talk.focusBox === focus) talk.focusBox = null; };
  }, [talk]);

  // Claude's own choices are drawn in its terminal, a moment after it asks.
  useEffect(() => {
    if (!ask) return;
    came.current = Date.now();
    const timer = setTimeout(() => setLate(ask.id), 1200);
    return () => clearTimeout(timer);
  }, [ask?.id]);

  /* ---------- Sending ---------- */

  const send = async (what = draft) => {
    const full = what.text.trim();
    if (!full && !what.chips.length) return;
    const history = typedIn.get(home);
    if (full && history && history.at(-1) !== full) history.push((what.shell ? '!' : '') + full);
    past.current = null;
    if (what === draft) {
      typed.current = false;
      talk.setDraft({ text: '', caret: 0, chips: [], shell: false });
    }
    setOpen(null);
    // Just after your answer, the question still counts as open. This is not an answer to it, and goes when it is over.
    if (ask && talk.answered(ask) && !(await talk.closes(ask))) return talk.giveBack(what);
    // Claude's side chat has a panel of its own. While it is open, this goes on with the same chat there.
    const btw = !what.shell && !what.chips.length && /^\/btw(?:\s+([\s\S]*))?$/.exec(full);
    if (btw) {
      side.show();
      if (!btw[1]?.trim()) return;
      if (side.waiting) return side.write(btw[1]);
      return void side.ask(btw[1]);
    }
    if (await talk.send({ ...what, text: full })) return;
    if (what === draft) talk.giveBack(what);
    flash('Claude is not ready for a message yet');
  };
  const command = (line: string) => void send({ text: line, caret: 0, chips: [], shell: false });
  /** From a list: what was typed to find it goes away. */
  const run = (line: string) => {
    write('');
    command(line);
  };

  /* ---------- Claude's questions ---------- */

  const picks = form.ask === ask?.id ? form : { ask: ask?.id ?? 0, at: 0, picks: [] };
  const question: Choosing | undefined = asking?.[picks.at];
  const choose = (labels: string[], go: boolean) => {
    if (!ask || !asking) return;
    const all = asking.map((_, i) => (i === picks.at ? labels : picks.picks[i] ?? []));
    const next = all.findIndex((p) => !p.length);
    setForm({ ask: ask.id, at: go && next >= 0 ? next : picks.at, picks: all });
    if (go && next < 0) talk.allow(ask, { questions: asking, answers: Object.fromEntries(asking.map((q, i) => [q.question, all[i]!.join(', ')])) });
  };

  const askRows = (a: Ask): Row[] => {
    if (question) {
      const mine = picks.picks[picks.at] ?? [];
      return question.options.map((o) => {
        const toggle = () => choose(mine.includes(o.label) ? mine.filter((m) => m !== o.label) : [...mine, o.label], false);
        return question.multiSelect
          ? { id: o.label, name: o.label, about: o.description, tick: mine.includes(o.label), pick: toggle, enter: () => choose(mine.length ? mine : [o.label], true) }
          : { id: o.label, name: o.label, about: o.description, pick: () => choose([o.label], true) };
      });
    }
    const choices = seen.ask?.choices ?? (late === a.id && !talk.shows(a) ? [{ key: '1', text: 'Yes' }, { key: '3', text: 'No' }] : []);
    return choices.map((c, i) => ({ id: c.key || `${i}`, name: c.text, pick: () => (IN_WORDS.test(c.text) ? el.current?.focus() : void talk.pick(a, c.key, c.text)) }));
  };
  const answerInWords = () => {
    if (!ask) return;
    const words = text.trim();
    write('');
    if (question) choose([words], true);
    else void talk.refuse(ask, words);
  };

  /** What you typed is an answer in your own words, as long as you did not answer yet. */
  const enter = (meant: boolean) => {
    if (!ask || talk.answered(ask)) void send();
    else if (meant && text.trim()) answerInWords();
  };
  /** You were still typing a message when the question came up. The Enter for that is not an answer. */
  const justAsked = () => Date.now() - came.current < 700;

  /* ---------- The lists ---------- */

  /** `at`: where the command begins, in the middle of a message. Then it is put there, as a word of it. */
  const commands = (q: string, at?: number): List => {
    const all = menu?.commands ?? [];
    /** Where it is in the name, or in another name of the same command. */
    const named = (c: Command) => {
      const [own, other] = [score(c.name, q), Math.max(0, ...(menu?.hints[c.name]?.also ?? []).map((a) => score(a, q)))];
      return { sure: Math.max(own, other) >= SURE, best: Math.max(own, other), other: other > own ? menu?.hints[c.name]?.also.find((a) => score(a, q) === other) : undefined };
    };
    const fits = q ? best(all, (c) => (named(c).sure ? named(c).best : q.length > 2 && c.about.toLowerCase().includes(q) ? 5 : 0)) : all;
    // A whole name in a message needs nothing more: Enter sends the message.
    const whole = at !== undefined && all.some((c) => c.name.toLowerCase() === q);
    return {
      // Enter only runs what you named. Otherwise it sends what you typed.
      key: `command ${at ?? ''} ${q}`, first: whole || (q && fits[0] && !named(fits[0]).sure) ? -1 : 0,
      keys: at === undefined ? [MOVE, ['Enter', 'to run'], ['Tab', 'to fill in and add to it'], CLOSE] : [MOVE, ['Enter', whole ? 'to send' : 'to add'], CLOSE],
      none: menu ? `No command or skill matches “${q}”. Enter sends it as it is.` : 'Reading Claude’s list of commands. That takes a moment the first time.',
      rows: fits.map((c) => {
        const hint = menu?.hints[c.name]?.hint ?? '';
        const other = q && named(c).other;
        const put = at === undefined ? null : () => {
          const after = text.slice(el.current?.selectionStart ?? text.length);
          write(`${text.slice(0, at)}/${c.name} ${after.replace(/^ /, '')}`, at + c.name.length + 2);
        };
        const fill = put ?? (() => write(`/${c.name} `));
        return { id: c.name, name: <>/{marked(c.name, named(c).sure ? q : '')}{other && <> ({marked(other, q)})</>}</>, about: c.about, note: hint.length < 34 ? hint : '', title: c.about, fill, pick: put ?? (c.name === 'add-dir' ? fill : () => run(`/${c.name}`)) };
      }),
    };
  };

  const foldersAt = (given: string): { base: string; q: string; within: boolean } => {
    const path = given.replace(/^["']/, '').replace(/[\\/]/g, SEP).replace(/^~(?=[\\/]|$)/, homeFolder(home)).replace(/^\.\.(?=[\\/]|$)/, parent(home)).replace(/^\.(?=[\\/]|$)/, home);
    const cut = path.lastIndexOf(SEP);
    return cut < 0 ? { base: parent(home), q: path.toLowerCase(), within: false } : { base: path.slice(0, cut) || SEP, q: path.slice(cut + 1).toLowerCase(), within: true };
  };
  const folderList = (given: string): List => {
    const { base, q, within } = foldersAt(given);
    const join = (n: string) => (base.endsWith(SEP) ? base : base + SEP) + n;
    const rows: Row[] = best((inside[base] ?? []).filter((n) => join(n).toLowerCase() !== home.toLowerCase()), (n) => score(n, q)).map((n) => {
      const full = join(n);
      const go = () => write(`/add-dir ${full}${SEP}`);
      return { id: full, folder: true, name: <span>{marked(n, q)}</span>, about: full, title: full, fill: go, go, pick: () => run(`/add-dir ${full}`) };
    });
    if (within && !q) rows.unshift({ id: '.', folder: true, name: <span>This folder</span>, about: base, title: base, pick: () => run(`/add-dir ${base}`) });
    rows.push({ id: '+', folder: true, name: <span>Choose Folder</span>, about: isMac ? 'Pick one in Finder' : 'Pick one in File Explorer', pick: () => void engine.pickFolder('Let Claude work in another folder too', parent(home)).then((p) => p && run(`/add-dir ${p}`)) });
    return {
      key: `folder ${base} ${q}`, head: within ? `Folders in ${base}` : `Let Claude work in another folder too. These are next to ${nameOf(home)}.`, rows,
      keys: [MOVE, ['Enter', 'to add the folder'], ['Tab', 'to look inside it'], CLOSE],
    };
  };

  const fileList = (given: string, at: number): List => {
    const q = given.toLowerCase().replaceAll('\\', '/');
    const last = q.replace(/\/$/, '').split('/').pop() ?? '';
    const name = (f: string) => /[^/]+\/?$/.exec(f)?.[0] ?? f;
    const fits = best(files ?? [], (f) => (q ? Math.max(q.includes('/') ? 0 : score(name(f).replace(/\/$/, ''), q), score(f, q) * (q.includes('/') ? 1 : 0.6)) : 1), 60);
    // A whole name needs nothing more: Enter sends the message, whether this list was quick or not.
    const whole = fits.some((f) => f.toLowerCase() === q && !f.endsWith('/'));
    return {
      key: `file ${q}`, first: whole ? -1 : 0, none: files ? 'No file matches.' : 'Looking for the files of this project.', keys: [MOVE, ['Enter', whole ? 'to send' : 'to add'], CLOSE],
      rows: fits.map((f) => {
        const put = (end: string) => () => {
          const after = text.slice(el.current?.selectionStart ?? text.length);
          write(`${text.slice(0, at)}@${f}${end}${after.replace(/^ /, '')}`, at + f.length + 1 + end.length);
        };
        return { id: f, name: marked(name(f), last), about: f.slice(0, -name(f).length) || nameOf(home), title: f, pick: put(' '), fill: f.endsWith('/') ? put('') : put(' ') };
      }),
    };
  };

  const insert = (what: string) => {
    const at = el.current?.selectionStart ?? text.length;
    const add = (at && !/\s$/.test(text.slice(0, at)) ? ' ' : '') + what;
    write(text.slice(0, at) + add + text.slice(at), at + add.length);
    el.current?.focus();
  };
  const alone = (what: string) => {
    if (text) return flash('A command needs an empty box. Send or clear your message first');
    write(what);
    el.current?.focus();
  };
  const plus = (): List => ({
    key: 'plus', keys: [MOVE, ['Enter', 'to choose'], CLOSE],
    rows: [
      { id: '@', name: 'File in this project', about: 'Claude reads it with your message', note: '@', pick: () => insert('@') },
      { id: 'file', name: 'Picture or file from this computer', about: 'You can also paste a picture, or drop a file here', pick: () => { setOpen(null); void engine.pickFiles('Give Claude a picture or a file', home).then((p) => give(talk, p)); } },
      { id: 'dir', name: 'Another folder', about: 'Claude can work there too', note: '/add-dir', pick: () => alone('/add-dir ') },
      { id: '/', name: 'Command or skill', about: menu ? `${menu.commands.length} of them, with what they do` : 'With what they do', note: '/', pick: () => alone('/') },
      { id: '!', name: 'Shell command', about: 'Runs it here, and Claude sees the result', note: '!', pick: () => { if (text) alone(''); else { talk.setDraft({ shell: true }); setOpen(null); } } },
    ],
  });

  const at = Math.min(el.current?.selectionStart ?? caret, text.length);
  const path = /^\/add-dir ([^\n]*)$/.exec(text)?.[1];
  const ref = !shell && /(?:^|\s)@([^\s]*)$/.exec(text.slice(0, caret || at))?.[1];
  // A command in the middle of a message, as Claude has it too. A path such as /usr/bin is not one.
  const word = !shell && /(?:^|\s)\/([^\s/]*)$/.exec(text.slice(0, caret || at))?.[1];
  const list = ((): List | null => {
    if (ask) return { key: `ask ${ask.id} ${picks.at}`, rows: askRows(ask), keys: question?.multiSelect ? [['Space', 'to tick'], ['Enter', 'when you are done'], ['Esc', 'to skip']] : [], numbers: true };
    if (open === 'help') return { key: 'help', head: 'Keys in this box', plain: true, keys: [CLOSE], rows: HELP.map(([k, d]) => ({ id: k, name: k, about: d, pick: () => undefined })) };
    if (open) return plus();
    if (shell || closed === text) return null;
    const name = /^\/([^\s]*)$/.exec(text)?.[1];
    if (name !== undefined) return commands(name.toLowerCase());
    if (path !== undefined) return folderList(path);
    if (typeof word === 'string' && menu) {
      const within = commands(word.toLowerCase(), (caret || at) - word.length - 1);
      if (within.rows.length) return within;
    }
    return typeof ref === 'string' && !/^([~/\\]|[a-z]:)/i.test(ref) ? fileList(ref, (caret || at) - ref.length - 1) : null;
  })();

  const base = path === undefined ? null : foldersAt(path).base;
  useEffect(() => {
    if (base && !inside[base]) void engine.folders(base).catch(() => []).then((all) => setInside((had) => ({ ...had, [base]: all })));
  }, [base]);
  const wantsFiles = typeof ref === 'string';
  useEffect(() => {
    if (!wantsFiles) return;
    const had = filesOf.get(home);
    if (had) setFiles(had.files);
    if (had && Date.now() - had.at < 15_000) return;
    void engine.projectFiles(home).catch(() => []).then((all) => { filesOf.set(home, { at: Date.now(), files: all }); setFiles(all); });
  }, [wantsFiles, home]);
  useEffect(() => {
    if (!typedIn.has(home)) void engine.typedBefore(home).catch(() => []).then((all) => typedIn.set(home, all));
  }, [home]);

  const rows = list && !list.plain ? list.rows : [];
  const key = list?.key ?? '';
  const sel = selected.key === key ? Math.min(selected.at, rows.length - 1) : list?.first ?? 0;
  const move = (to: number) => setSelected({ key, at: to });
  const shown = useRef<HTMLDivElement>(null);
  // Nothing is given back here: see the same in App.tsx.
  useEffect(() => { shown.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [key, sel]);
  // The conversation ends above the box. A list lies over it, so that nothing moves while you type.
  const sheet = useRef<HTMLElement>(null);
  const lying = !!list && !ask;
  useEffect(() => {
    const box = sheet.current!;
    const watch = new ResizeObserver(() => {
      const high = box.offsetHeight - (lying ? shown.current?.offsetHeight ?? 0 : 0);
      box.parentElement?.style.setProperty('--box-high', `${high}px`);
    });
    watch.observe(box);
    return () => watch.disconnect();
  }, [lying]);

  /* ---------- Keys ---------- */

  const recall = (step: 1 | -1) => {
    const all = typedIn.get(home) ?? [];
    const to = (past.current ?? all.length) + step;
    if (to < 0 || to > all.length) return;
    const was = all[to] ?? '';
    const bang = was.startsWith('!');
    talk.setDraft({ shell: bang });
    write(bang ? was.slice(1) : was);
    past.current = to === all.length ? null : to;
    setClosed(bang ? was.slice(1) : was); // No list jumps up while you go through them.
  };

  const escape = () => {
    if (ask) return talk.key('\x1b');
    if (list) {
      setOpen(null);
      return setClosed(text);
    }
    if (talk.flows.open) return talk.flows.toggle(null);
    if (working) return talk.stop();
    if (shell && !text) return talk.setDraft({ shell: false });
    if (!text && !chips.length) return talk.key('\x1b'); // Twice opens Claude's own way back to an earlier message.
    if (Date.now() - lastEsc.current < 800) {
      if (text) typedIn.get(home)?.push(text);
      talk.setDraft({ text: '', caret: 0, chips: [], shell: false });
    }
    lastEsc.current = Date.now();
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return; // The letters are still being chosen.
    const box = e.currentTarget;
    const plainKey = !e.ctrlKey && !e.altKey && !e.metaKey;
    const eat = (fn: () => void) => { e.preventDefault(); fn(); };
    if (chord.current && e.key.length === 1) {
      chord.current = false;
      return eat(() => talk.key(e.ctrlKey ? control(e.key) : e.key));
    }
    if (e.key === 'Tab' && e.shiftKey) return eat(() => talk.key('\x1b[Z'));
    if (ask && !text && plainKey && rows[Number(e.key) - 1]) return eat(() => rows[Number(e.key) - 1]!.pick());
    if (rows.length && !(ask && text) && plainKey && !e.shiftKey) {
      const row = rows[Math.max(sel, 0)]!;
      const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
      if (step) return eat(() => move(Math.abs(step) > 1 ? Math.max(0, Math.min(rows.length - 1, sel + step)) : sel < 0 ? (step > 0 ? 0 : rows.length - 1) : (sel + step + rows.length) % rows.length));
      if (e.key === 'Tab' && !ask) return eat(() => (row.fill ?? row.pick)());
      if (e.key === ' ' && !text && row.tick !== undefined) return eat(row.pick);
      if (e.key === 'Enter' && sel >= 0) return eat(() => (row.enter ?? row.pick)());
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey) return eat(() => enter(!justAsked()));
    if (e.key === 'Enter' && !e.shiftKey) return eat(() => insertLine(box));
    if (e.key === 'Escape') return eat(escape);
    if (e.key === 'Backspace' && shell && !text) return eat(() => talk.setDraft({ shell: false }));
    if (e.key === 'Tab') return eat(() => { if (!text && seen.suggests) write(seen.suggests); });
    const first = !text.slice(0, box.selectionStart).includes('\n');
    const last = !text.slice(box.selectionEnd).includes('\n');
    if (plainKey && !e.shiftKey) {
      if (e.key === 'ArrowUp' && !text && waiting.length) return eat(() => talk.recall());
      if (e.key === 'ArrowUp' && first && (!text || past.current !== null || box.selectionStart === 0)) return eat(() => recall(-1));
      if (e.key === 'ArrowDown' && last && past.current !== null) return eat(() => recall(1));
      if (e.key === 'ArrowLeft' && !text) return eat(() => talk.key('\x1b[D'));
      if (e.key === 'ArrowDown' && !text && !ask) return eat(() => talk.key('\x1b[B')); // Such as “↓ to manage”.
      if (e.key === 'PageUp' || e.key === 'PageDown') return eat(() => document.querySelector('.reading')?.scrollBy({ top: (e.key === 'PageUp' ? -0.85 : 0.85) * window.innerHeight }));
    }
    if (e.shiftKey && plainKey && !text && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return eat(() => talk.key(e.key === 'ArrowUp' ? '\x1b[1;2A' : '\x1b[1;2B'));
    // Every other key with Ctrl or Alt is one of Claude's own.
    if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && /^[a-z]$/i.test(e.key)) {
      const letter = e.key.toLowerCase();
      if (letter === 'g') return eat(() => void talk.edit());
      if (letter === 'c' && box.selectionStart === box.selectionEnd) {
        if (getSelection()?.toString()) return;
        if (text && !isMac) return eat(() => { typedIn.get(home)?.push(text); write(''); });
        return eat(() => talk.key('\x03'));
      }
      if ('avzy'.includes(letter) || ('cx'.includes(letter) && text) || (isMac && 'aefhknpbd'.includes(letter) && text)) return;
      return eat(() => { chord.current = letter === 'x'; talk.key(control(letter)); });
    }
    if (e.altKey && !isMac && !e.ctrlKey && !e.metaKey && /^[a-z]$/i.test(e.key)) return eat(() => talk.key(`\x1b${e.key.toLowerCase()}`));
  };
  const insertLine = (box: HTMLTextAreaElement) => write(`${text.slice(0, box.selectionStart)}\n${text.slice(box.selectionEnd)}`, box.selectionStart + 1);

  const onInput = (box: HTMLTextAreaElement) => {
    const now = box.value;
    past.current = null;
    if (!shell && !ask && !text && now[0] === '!') {
      talk.setDraft({ shell: true });
      return write(now.slice(1));
    }
    if (!shell && !ask && !text && now === '?') {
      write('');
      return setOpen('help');
    }
    typed.current = true;
    talk.setDraft({ text: now, caret: box.selectionStart });
    setOpen(null);
    setClosed(null);
  };

  const onPaste = (e: ClipboardEvent) => {
    const pictures = [...e.clipboardData.items].filter((i) => i.type.startsWith('image/')).map((i) => i.getAsFile()).filter((f) => f !== null);
    const words = e.clipboardData.getData('text/plain');
    if (!words && pictures.length) {
      e.preventDefault();
      for (const picture of pictures) void addPicture(talk, picture);
    } else if (isLong(words)) {
      e.preventDefault();
      talk.setDraft({ chips: [...talk.draft.chips, { name: `Pasted text, ${words.replace(/\n$/, '').split('\n').length} lines`, text: words }] });
    }
  };

  /* ---------- Drawing ---------- */

  const menuCommand = /^\/(\S+) $/.exec(text)?.[1];
  const ghost = menuCommand ? menu?.hints[menuCommand]?.hint ?? '' : '';
  const hint = ask ? (question ? 'Or answer in your own words' : 'Or tell Claude what to do instead')
    : shell ? 'A command to run here'
    : working ? 'Add something. Claude gets it as soon as it can'
    : seen.suggests || 'Ask Claude, or type / for commands, @ for files, ! for the shell';
  const ready = !!text.trim() || chips.length > 0;
  const next = waiting.filter((w) => !isNotice(w.text));

  return (
    <section ref={sheet} className={`box${shell ? ' shell' : ''}${over ? ' over' : ''}`} aria-label="Message to Claude" onFocus={() => { recite.here = side.here = false; }} onMouseDown={(e) => e.target !== el.current && !(e.target as Element).closest('.ask-code, .ask-diff, .wf dd') && e.preventDefault()}>
      {list && (
        <div className="list" ref={shown}>
          {ask ? <AskHead ask={ask} talk={talk} late={late === ask.id} asking={asking} picks={picks} goTo={(i) => setForm({ ...picks, at: i })} option={question?.options[sel]} /> : list.head && <div className="list-head">{list.head}</div>}
          {list.rows.length ? (
            <div className="rows" role="listbox" id="box-list" aria-label={ask ? 'Answers' : list.head ?? 'Choices'}>
              {list.rows.map((r, i) => {
                const on = !list.plain && i === sel;
                return (
                  <div key={r.id} className={`row${on ? ' on' : ''}${list.numbers ? ' num' : ''}${r.folder ? ' folder' : ''}${list.plain ? ' plain' : ''}`} role="option" aria-selected={on} title={r.title} onClick={() => { r.pick(); el.current?.focus(); }}>
                    {list.numbers && <span className="key">{i + 1}</span>}
                    <span className="name">{r.folder && <Icon name="folder" />}{r.tick !== undefined && <i className={r.tick ? 'tick full' : 'tick'} />}{r.name}{list.numbers && r.about && <small>{r.about}</small>}</span>
                    {!list.numbers && <span className="about">{r.about}</span>}
                    {r.go ? <button className="go note" tabIndex={-1} onClick={(e) => { e.stopPropagation(); r.go!(); el.current?.focus(); }}>Look inside</button> : !list.plain && <span className="note">{r.note}</span>}
                  </div>
                );
              })}
            </div>
          ) : list.none && <p className="none">{list.none}</p>}
          {list.keys.length > 0 && <div className="keys">{list.keys.map(([k, d]) => <span key={k}><b>{k}</b> {d}</span>)}</div>}
        </div>
      )}
      <FlowRows talk={talk} hidden={!!ask} onDone={() => el.current?.focus()} />
      <HelperRows talk={talk} />
      {next.map((w, i) => (
        <div key={i} className="queue"><span>Queued</span><span>{w.text}</span>{i === next.length - 1 && <button className="x" aria-label="Take it back into the box" title={next.length > 1 ? 'Take these back into the box (↑)' : 'Take it back into the box (↑)'} onClick={() => talk.recall()}><Icon name="close" size={12} /></button>}</div>
      ))}
      {chips.length > 0 && (
        <div className="chips">
          {chips.map((c, i) => (
            <div key={i} className="chip">{c.url && <img src={c.url} alt="" />}<span title={c.path ?? c.name}>{c.name}</span><button className="x" aria-label={`Take ${c.name} off`} onClick={() => talk.setDraft({ chips: chips.filter((x) => x !== c) })}><Icon name="close" size={12} /></button></div>
          ))}
        </div>
      )}
      <div className="write" onClick={() => el.current?.focus()}>
        {shell && <span className="sh">Shell</span>}
        <div className="grow">
          <pre className="mirror" aria-hidden="true">{text ? <Mirror text={text} shell={shell} menu={menu} ghost={ghost} /> : <span className="ghost">{hint}</span>}</pre>
          <textarea
            ref={el} rows={1} spellCheck={false} autoComplete="off" aria-label="Message to Claude" aria-controls={list ? 'box-list' : undefined} value={text}
            onChange={(e) => onInput(e.target)} onKeyDown={onKey} onPaste={onPaste}
            onSelect={(e) => { const to = e.currentTarget.selectionStart; if (to !== talk.draft.caret && e.currentTarget.value === talk.draft.text) { typed.current = true; talk.setDraft({ caret: to }); } }}
          />
        </div>
      </div>
      <div className="tools">
        <button className="tool-btn" aria-label="Add" aria-expanded={open === 'plus'} title="Add a file, a folder or a command" onClick={() => { setOpen(open === 'plus' ? null : 'plus'); el.current?.focus(); }}><Icon name="plus" /></button>
        <button className="tool-btn recite-btn" aria-expanded={recite.open && !(side.open && side.front)} title={`Think out loud, and make a prompt of it (${RECITE_KEY})`} onClick={() => {
          if (!recite.open || (side.open && side.front)) { side.back(); return recite.show(); }
          recite.hide();
          el.current?.focus();
        }}>Recite</button>
        <button className="tool-btn side-btn" aria-expanded={side.open && (side.front || !recite.open)} title={`Ask Claude something on the side, as /btw does (${SIDE_KEY})`} onClick={() => side.show()}>Side chat</button>
        {seen.mode && <button className={/manual|default/.test(seen.mode) ? 'tool-btn way' : 'tool-btn way set'} title="What Claude may do without asking (Shift+Tab)" onClick={() => { talk.key('\x1b[Z'); el.current?.focus(); }}>{seen.mode[0]!.toUpperCase() + seen.mode.slice(1)}</button>}
        <span className="space">{seen.notes.map((n) => <span key={n} className="room" title={n}>{n}</span>)}</span>
        {talk.model && <button className="tool-btn model" title="Choose another model" onClick={() => command('/model')}>{talk.model}</button>}
        {talk.effort && <button className="tool-btn effort" title="How long Claude thinks" onClick={() => command('/effort')}>{talk.effort}<span className="long">effort</span></button>}
        {working && <button className="stop" title="Esc" onClick={() => talk.stop()}>Stop</button>}
        {(!working || ready) && <button className={ready ? 'send ready' : 'send'} aria-disabled={!ready} onClick={() => { enter(true); el.current?.focus(); }}>{shell ? 'Run' : ask ? 'Answer' : 'Send'}</button>}
      </div>
    </section>
  );
}

const control = (letter: string): string => String.fromCharCode(letter.toLowerCase().charCodeAt(0) - 96);
const homeFolder = (path: string): string => /^([a-z]:\\Users\\[^\\]+|\/Users\/[^/]+|\/home\/[^/]+)/i.exec(path)?.[0] ?? path;

/** The words again, under the ones you type, with files and commands marked. */
function Mirror({ text, shell, menu, ghost }: { text: string; shell: boolean; menu: Menu | undefined; ghost: string }) {
  const parts = useMemo(() => {
    if (shell) return text;
    const known = (name: string) => !!menu?.commands.some((c) => c.name === name || menu.hints[c.name]?.also.includes(name));
    const name = /^\/(\S+)/.exec(text)?.[1];
    const first = name !== undefined && known(name);
    const rest = first ? text.slice(name.length + 1) : text;
    // A command can also stand in the middle of a message.
    return [
      first && <span key="command" className="cmd">/{name}</span>,
      ...rest.split(/(`[^`\n]+`|(?<=^|\s)@[^\s]+|(?<=\s)\/[^\s/]+(?=\s|$))/).map((p, i) => (i % 2 === 0 ? p : p[0] !== '/' ? <span key={i} className="ref">{p}</span> : known(p.slice(1)) ? <span key={i} className="cmd">{p}</span> : p)),
    ];
  }, [text, shell, menu]);
  return <>{parts}{ghost && <span className="ghost">{ghost}</span>}{'\u200b'}</>;
}

/* ---------- What Claude asks, above the answers ---------- */

/** Only when the question cannot be read in its terminal. */
const WANTS: Record<string, string> = {
  run: 'Claude wants to run a command', edit: 'Claude wants to edit a file', write: 'Claude wants to write a file', read: 'Claude wants to read a file', page: 'Claude wants to read a page',
  web: 'Claude wants to search the web', plan: 'Claude has a plan', skill: 'Claude wants to use a skill', flow: 'Claude wants to run a workflow',
};

function AskHead({ ask, talk, late, asking, picks, goTo, option }: { ask: Ask; talk: Talk; late: boolean; asking: Choosing[] | null; picks: Form; goTo: (at: number) => void; option: Choosing['options'][number] | undefined }) {
  const titled = useRef({ id: 0, title: '' });
  if (asking) {
    const q = asking[picks.at]!;
    return (
      <>
        {asking.length > 1 && <div className="pills">{asking.map((p, i) => <button key={i} aria-pressed={i === picks.at} onClick={() => goTo(i)}><i className={picks.picks[i]?.length ? 'full' : ''} />{p.header ?? i + 1}</button>)}</div>}
        <div className="list-head"><strong>{q.question}</strong>{q.multiSelect && <span>Choose as many as you like</span>}</div>
        {option?.preview && <pre className="ask-code">{option.preview}</pre>}
      </>
    );
  }
  // Claude's own words, once its terminal has drawn them. They stay for the moment between your answer and what comes of it.
  const { step, helper } = ask;
  const dialog = talk.seen.ask;
  if (dialog?.title) titled.current = { id: ask.id, title: dialog.title };
  const diff = step.given.find((b) => b.as === 'diff');
  const file = ['edit', 'write', 'read'].includes(step.act);
  const code = step.given.find((b) => b.as === 'text');
  const phases = step.given.find((b) => b.as === 'phases');
  // Its second answer shows the script in the place of the phases, and then the phases again.
  const raw = !phases || !!dialog?.choices.some((c) => /^View workflow summary/.test(c.text));
  const flow = step.act === 'flow';
  // Whatever else it says there. The command, its use and the file are drawn below or beside it already.
  const bare = (t: string) => t.replace(/\s+/g, '');
  const known = bare([step.target, step.about, code?.text, dialog?.title].join('\n'));
  const more = flow || step.act === 'plan' ? [] : (dialog?.about ?? []).filter((t) => !known.includes(bare(t)));
  const title = dialog?.title || (titled.current.id === ask.id && titled.current.title) || (late ? WANTS[step.act] ?? `Claude wants to use ${step.tool.replaceAll('_', ' ')}` : '\u00a0');
  const about = [helper && (helper === 'workflow-subagent' ? 'An agent of the workflow' : `${helper}, a helper`), flow ? step.about || step.target : step.act === 'run' || step.act === 'mcp' ? step.about : ''].filter(Boolean).join('. ');
  return (
    <>
      <div className="list-head"><strong>{title}</strong><span>{about}</span></div>
      {step.act !== 'plan' && !flow && step.target && !(code && !file) && <pre className="ask-code">{step.target}</pre>}
      {diff && <div className="ask-diff"><Diff parts={diff.parts} file={step.target} /></div>}
      {flow && !raw && phases && <Phases list={phases.list} />}
      {code && (!flow || raw) && <div className="ask-diff"><pre className="plain">{code.text}</pre></div>}
      {more.length > 0 && <p className="list-note lines">{more.join('\n')}</p>}
      {dialog?.notes.map((n) => <p key={n} className="list-note">{n}</p>)}
      {dialog?.question && <p className="list-note">{dialog.question}</p>}
    </>
  );
}

/* ---------- Pictures and files ---------- */

const pictureName = (chips: Chip[]) => `Picture ${chips.filter((c) => c.path).length + 1}`;

async function addPicture(talk: Talk, picture: File): Promise<void> {
  try {
    const path = await engine.keepPicture(picture);
    talk.setDraft({ chips: [...talk.draft.chips, { name: pictureName(talk.draft.chips), path, url: URL.createObjectURL(picture) }] });
  } catch (e) {
    flash(String(e));
  }
}

/** Files that were dropped or chosen. Claude looks at a picture, and gets the place of anything else. */
export function give(talk: Talk, paths: string[]): void {
  const pictures = paths.filter((p) => PICTURE.test(p)).map((path) => ({ name: nameOf(path), path }));
  const others = paths.filter((p) => !PICTURE.test(p)).map((p) => (/\s/.test(p) ? `"${p}"` : p)).join(' ');
  const { text, caret, chips } = talk.draft;
  const add = others && `${caret && !/\s$/.test(text.slice(0, caret)) ? ' ' : ''}${others} `;
  talk.setDraft({ chips: [...chips, ...pictures], text: text.slice(0, caret) + add + text.slice(caret), caret: caret + add.length });
  talk.focusBox?.();
}
