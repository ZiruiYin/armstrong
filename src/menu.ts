import { Unicode11Addon } from '@xterm/addon-unicode11';
import { Terminal } from '@xterm/xterm';
import { useSyncExternalStore } from 'react';
import { commandsIn, look, type Command } from './claude';
import * as engine from './engine';
import { uid, type Selection } from './model';

/* Claude's own list of commands and skills. Claude tells other programs about a part of it only, so a second
   Claude, out of sight, opens its list and walks through all of it once. The list is kept for a day, for each
   project and choice of plugins and skills. That Claude is never asked anything, so it costs nothing. */

export interface Menu { commands: Command[]; hints: Record<string, engine.Extra>; at: number; version: string | null }

const COLS = 200;
const ROWS = 60;
const DAY = 24 * 3600 * 1000;
/** So many lists are kept. A project with other plugins is another one. */
const KEEP = 24;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const menus = new Map<string, Menu>();
const busy = new Set<string>();
const listeners = new Set<() => void>();
let version: Promise<string | null> | undefined;

const on = (all: Record<string, boolean>) => Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1));
export const menuKey = (cwd: string, addons: Selection, skillsFolder?: string): string =>
  `menu ${cwd.toLowerCase()} ${JSON.stringify([on(addons.plugins), on(addons.skills), on(addons.servers), on(addons.folders), skillsFolder ?? ''])}`;

export function findMenu(key: string): Menu | undefined {
  if (!menus.has(key)) {
    try {
      const kept = localStorage.getItem(key);
      if (kept) menus.set(key, JSON.parse(kept) as Menu);
    } catch { /* Read again below. */ }
  }
  return menus.get(key);
}

export const useMenu = (key: string): Menu | undefined =>
  useSyncExternalStore((fn) => (listeners.add(fn), () => void listeners.delete(fn)), () => findMenu(key));

function keep(key: string, menu: Menu): void {
  menus.set(key, menu);
  const all = Object.keys(localStorage).filter((k) => k.startsWith('menu '));
  const age = (k: string) => Number(/"at":(\d+)/.exec(localStorage.getItem(k) ?? '')?.[1] ?? 0);
  for (const old of all.sort((a, b) => age(b) - age(a)).slice(KEEP - 1)) localStorage.removeItem(old);
  localStorage.setItem(key, JSON.stringify(menu));
  listeners.forEach((fn) => fn());
}

/** Reads the list if there is none yet, or if it is old. Called when the Claude you work with has started. */
export async function refreshMenu(key: string, cwd: string, start: Omit<engine.Start, 'sessionId' | 'quiet'>): Promise<void> {
  if (busy.has(key)) return;
  busy.add(key);
  try {
    const is = await (version ??= engine.claudeVersion().catch(() => null));
    const had = findMenu(key);
    if (had && had.version === is && Date.now() - had.at < DAY) return;
    const [commands, hints] = await Promise.all([readList(cwd, start), engine.commandHints(cwd).catch(() => ({}))]);
    if (commands.length) keep(key, { commands, hints, at: Date.now(), version: is });
    else if (!had && Object.keys(hints).length) {
      // Better than nothing, until the next time.
      keep(key, { commands: Object.keys(hints).map((name) => ({ name, about: '' })), hints, at: 0, version: is });
    }
  } finally {
    busy.delete(key);
  }
}

async function readList(cwd: string, start: Omit<engine.Start, 'sessionId' | 'quiet'>): Promise<Command[]> {
  const id = `menu-${uid()}`;
  const term = new Terminal({ allowProposedApi: true, cols: COLS, rows: ROWS, scrollback: 0 });
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = '11';
  // Windows and Claude ask the terminal a few things before they begin.
  term.onData((data) => void engine.tabWrite(id, data).catch(() => undefined));
  const rows = () => Array.from({ length: ROWS }, (_, i) => term.buffer.active.getLine(term.buffer.active.baseY + i)?.translateToString(true) ?? '');
  const until = async (ok: () => boolean, ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(30)) if (ok()) return true;
    return ok();
  };
  const found = new Map<string, Command>();
  const read = () => {
    let fresh = 0;
    for (const c of commandsIn(rows())) {
      const had = found.get(c.name);
      if (!had) fresh++;
      // The last one in sight may be cut off.
      if (!had || c.about.length > had.about.length) found.set(c.name, c);
    }
    return fresh;
  };
  let run = 0;
  let undrawn = 0;
  const open = engine.tabOpen(id, cwd, { cols: COLS, rows: ROWS }, { ...start, sessionId: uid(), quiet: true }, (bytes) => {
    term.write(bytes, () => {
      undrawn += bytes.length;
      if (!run || undrawn < 64 * 1024) return;
      void engine.tabDrawn(id, run, undrawn);
      undrawn = 0;
    });
  }, () => undefined);
  try {
    run = await open;
    if (!(await until(() => look(term).box, 30_000))) return [];
    await wait(1500); // Plugins and MCP servers add theirs a little later.
    await engine.tabWrite(id, '/');
    if (!(await until(() => commandsIn(rows()).length > 0, 5000))) return [];
    await wait(400);
    read();
    // Down to the end, and then up again, for what went by too quickly.
    for (const key of ['\x1b[B', '\x1b[A']) {
      const before = found.size;
      for (let same = 0, steps = 0; same < 60 && steps < 1200; steps++) {
        await engine.tabWrite(id, key);
        await wait(30);
        same = read() ? 0 : same + 1;
      }
      if (key === '\x1b[A' && found.size === before) break;
    }
    return [...found.values()];
  } catch {
    return [];
  } finally {
    await engine.tabClose(id).catch(() => undefined);
    term.dispose();
  }
}
