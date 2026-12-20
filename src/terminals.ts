import { ClipboardAddon, type ClipboardSelectionType } from '@xterm/addon-clipboard';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import * as engine from './engine';
import { isMac } from './engine';
import { ScrollBar } from './scrollBar';
import type { News } from './talk';
import { flash } from './ui';

/* One terminal per tab. They live outside React, so switching tabs never disturbs what is in them. */

const THEME = {
  background: '#14191b', foreground: '#dfe5e2', cursor: '#dfe5e2', cursorAccent: '#14191b', selectionBackground: '#3c5566',
  black: '#14191b', red: '#e0685c', green: '#58bd7e', yellow: '#dfb04c', blue: '#5c9fdb', magenta: '#c583d6', cyan: '#58b5ac', white: '#c9d1cd',
  brightBlack: '#75847f', brightRed: '#f08a7f', brightGreen: '#7fd79f', brightYellow: '#f0cb78', brightBlue: '#8cc4ec', brightMagenta: '#dba6e8', brightCyan: '#82d3ca', brightWhite: '#ffffff',
};

/** Draw this much before telling the engine, so it is not told about every few letters. */
const REPORT_EVERY = 64 * 1024;

const link = (_: MouseEvent, url: string) => void engine.openLink(url).catch(() => undefined);

const PASTE = '\x1b[200~';

/** How many letters are waiting after `data` was typed: Enter sends them, Ctrl+C and Ctrl+U clear them. */
export function stillUnsent(before: number, data: string): number {
  if (data.startsWith(PASTE)) return before + data.length;
  if (data.startsWith('\x1b')) return before; // Arrow keys, the mouse, answers to the program's questions.
  if (/^\x7f+$/.test(data)) return Math.max(0, before - data.length);
  if (/^[\x00-\x1f]$/.test(data) && !/[\r\n\t\x03\x15]/.test(data)) return before; // Keys such as Ctrl+O.
  const end = Math.max(data.lastIndexOf('\r'), data.lastIndexOf('\x03'), data.lastIndexOf('\x15'));
  if (end >= 0) return data.length - end - 1;
  return before + data.length;
}

export class Screen {
  readonly el = document.createElement('div');
  readonly term: Terminal;
  readonly bar: ScrollBar;
  private readonly fit = new FitAddon();
  private run = 0;
  /** There is a shell to send to. Windows asks the terminal a question before `run` is known. */
  private open = false;
  private undrawn = 0;
  private toSend = '';
  private sending: Promise<void> | null = null;
  /** Something was drawn, and something was reported by Claude. */
  onDrawn: () => void = () => undefined;
  onNews: (news: News) => void = () => undefined;
  /** Letters typed since the last Enter. More than 0 means there may be unsent text. */
  unsent = 0;

  constructor(readonly tabId: string, fontSize: number) {
    this.el.className = 'screen';
    this.term = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      fontFamily: "'Cascadia Mono', Menlo, Consolas, monospace",
      fontSize,
      linkHandler: { activate: link },
      macOptionClickForcesSelection: true,
      macOptionIsMeta: true,
      scrollback: 10_000,
      theme: THEME,
      ...(isMac ? {} : { windowsPty: { backend: 'conpty' as const, buildNumber: 26100 } }),
    });
    this.term.loadAddon(this.fit);
    this.term.loadAddon(new Unicode11Addon());
    this.term.unicode.activeVersion = '11';
    this.term.loadAddon(new WebLinksAddon(link));
    // Programs may put text on the clipboard. They may not read what is on it.
    this.term.loadAddon(new ClipboardAddon(undefined, {
      readText: () => '',
      writeText: (_: ClipboardSelectionType, text: string) => navigator.clipboard.writeText(text),
    }));
    this.keepDragging();
    this.bar = new ScrollBar(this.term, (data) => this.send(data), engine.sessionLines);
    this.el.append(this.bar.el);
    this.term.attachCustomKeyEventHandler((e) => this.key(e));
    this.term.onData((data) => this.send(data));
    this.term.onBinary((data) => this.send(data));
    this.term.onResize(({ cols, rows }) => this.open && void engine.tabResize(tabId, { cols, rows }));
    this.el.addEventListener('paste', (e) => this.pasteImage(e), true);
    this.el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      // Like Windows Terminal, unless the program in the tab handles the mouse itself.
      if (isMac || this.term.modes.mouseTrackingMode !== 'none') return;
      if (!this.copy()) void navigator.clipboard.readText().then((t) => this.term.paste(t), () => undefined);
    });
  }

  /**
   * Claude asks for the mouse again after a pause, often just as you press the button: clicks (1000),
   * then drags (1002), then everything (1003). xterm forgets the drag at the first of these, and
   * selecting text fails. So while a button is held, a request for less than there is does nothing.
   */
  private keepDragging(): void {
    let held = false;
    this.el.addEventListener('mousedown', () => {
      held = true;
      window.addEventListener('mouseup', (e) => {
        held = false;
        if (e.button === 0) setTimeout(() => this.copyMarked());
      }, { capture: true, once: true });
    }, true);
    this.term.parser.registerCsiHandler({ prefix: '?', final: 'h' }, (params) => {
      const mode = this.term.modes.mouseTrackingMode;
      return held && (mode === 'drag' || mode === 'any') && params.every((p) => p === 1000 || p === 1002);
    });
  }

  private key(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      // Claude reads this as a new line. Plain Enter would send the message.
      if (e.type === 'keydown') {
        e.preventDefault();
        this.send('\x1b\r');
      }
      return false;
    }
    if (isMac || !e.ctrlKey || e.altKey || e.type !== 'keydown') return true;
    const letter = e.key.toLowerCase();
    if (letter === 'v') return false; // The browser's own paste then reaches the terminal.
    if (letter === 'c' && (e.shiftKey || this.term.hasSelection())) {
      e.preventDefault();
      this.copy();
      return false;
    }
    return true;
  }

  /** Highlighting copies, as in PowerShell. The highlight stays. */
  private copyMarked(): void {
    const text = this.term.getSelection();
    if (text.trim()) void navigator.clipboard.writeText(text).then(() => flash('Copied'), () => undefined);
  }

  private copy(): boolean {
    const text = this.term.getSelection();
    if (!text) return false;
    void navigator.clipboard.writeText(text);
    this.term.clearSelection();
    return true;
  }

  /** Claude fetches a picture from the clipboard itself, when it gets its own key for that. */
  private pasteImage(e: ClipboardEvent): void {
    const items = [...(e.clipboardData?.items ?? [])];
    if (items.some((i) => i.type === 'text/plain') || !items.some((i) => i.type.startsWith('image/'))) return;
    e.preventDefault();
    e.stopPropagation();
    this.send(isMac ? '\x16' : '\x1bv');
  }

  /** In order, and together when typing is faster than sending. */
  private send(data: string): void {
    if (!this.open) return;
    this.unsent = stillUnsent(this.unsent, data);
    this.bar.sent(data);
    this.toSend += data;
    this.sending ??= this.flush();
  }

  private async flush(): Promise<void> {
    while (this.toSend) {
      const data = this.toSend;
      this.toSend = '';
      await engine.tabWrite(this.tabId, data).catch(() => undefined);
    }
    this.sending = null;
  }

  type(text: string): void {
    this.send(text);
  }

  /** The same, and wait until the program has it. */
  async write(text: string): Promise<void> {
    this.send(text);
    await this.sending;
  }

  /** Put it on the page. Its size is only known from then on. */
  show(host: HTMLElement): void {
    if (this.el.parentElement !== host) host.replaceChildren(this.el);
    if (!this.term.element) this.term.open(this.el);
    this.resize();
  }

  resize(): void {
    if (this.el.isConnected && this.el.clientWidth > 40 && this.el.clientHeight > 40) this.fit.fit();
  }

  setFontSize(px: number): void {
    this.term.options.fontSize = px;
    this.resize();
  }

  async start(cwd: string, claude: engine.Start | null): Promise<number> {
    this.run = 0;
    this.undrawn = 0;
    this.unsent = 0;
    this.toSend = '';
    this.term.reset();
    const size = { cols: this.term.cols, rows: this.term.rows };
    let run = 0;
    this.open = true;
    run = await engine.tabOpen(this.tabId, cwd, size, claude, (bytes) => {
      this.term.write(bytes, () => {
        this.onDrawn();
        this.undrawn += bytes.length;
        if (this.undrawn < REPORT_EVERY || !run) return;
        void engine.tabDrawn(this.tabId, run, this.undrawn);
        this.undrawn = 0;
      });
    }, (news) => this.onNews(news)).catch((e: unknown) => {
      this.open = false;
      throw e;
    });
    this.run = run;
    // The window may have changed while the shell was starting.
    const { cols, rows } = this.term;
    if (cols !== size.cols || rows !== size.rows) void engine.tabResize(this.tabId, { cols, rows });
    return run;
  }

  isRun(run: number): boolean {
    return this.run === run;
  }

  stopped(): void {
    this.open = false;
    this.run = 0;
  }

  /** Everything written so far that can still be scrolled to. */
  text(): string {
    const b = this.term.buffer.active;
    return Array.from({ length: b.length }, (_, i) => b.getLine(i)?.translateToString(true) ?? '').join('\n');
  }

  dispose(): void {
    this.bar.dispose();
    this.term.dispose();
    this.el.remove();
  }
}

const screens = new Map<string, Screen>();

export function screenFor(tabId: string, fontSize: number): Screen {
  let s = screens.get(tabId);
  if (!s) screens.set(tabId, (s = new Screen(tabId, fontSize)));
  return s;
}
export const findScreen = (tabId: string | null | undefined): Screen | undefined => (tabId ? screens.get(tabId) : undefined);
export const allScreens = (): Iterable<Screen> => screens.values();

export function dropScreen(tabId: string): void {
  screens.get(tabId)?.dispose();
  screens.delete(tabId);
}
