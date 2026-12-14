import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Project, Tab } from './model';
import { closeTab, liveIn, rename, startOver, startTab, titleOf, type State } from './store';
import { screenFor } from './terminals';
import { Icon, InlineEdit } from './ui';

/** The open tab: its name, and the real terminal below it. */
export function TerminalView({ s, project, tab }: { s: State; project: Project; tab: Tab }) {
  const [renaming, setRenaming] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const run = s.runs[tab.id];
  const covered = run?.state === 'elsewhere' || run?.state === 'gone' || run?.state === 'failed';
  const title = titleOf(s, tab.sessionId);

  useLayoutEffect(() => {
    if (!host.current) return;
    const screen = screenFor(tab.id, s.saved.fontSize);
    screen.show(host.current);
    screen.term.focus();
    const watch = new ResizeObserver(() => screen.resize());
    watch.observe(host.current);
    return () => watch.disconnect();
  }, [tab.id]);

  const live = liveIn(s, tab.id)?.sessionId ?? null;
  useEffect(() => screenFor(tab.id, s.saved.fontSize).bar.setSession(live), [tab.id, live]);

  // After the terminal is on the page, so the shell starts with the right size.
  useEffect(() => {
    if (!run) void startTab(tab.id);
  }, [tab.id, run]);

  useEffect(() => {
    if (!renaming && !covered && !s.question) screenFor(tab.id, s.saved.fontSize).term.focus();
  }, [renaming, covered, s.question === null, tab.id]);

  return (
    <div className="pane">
      <header className="term-head">
        {renaming ? (
          <InlineEdit value={title} label="Session name" onDone={(t) => { setRenaming(false); if (t) void rename(tab.sessionId, t); }} />
        ) : (
          <button className="term-title" title="Rename session" onClick={() => setRenaming(true)}>
            <span>{title}</span><Icon name="pencil" size={14} />
          </button>
        )}
        <span className="term-path">{project.path}</span>
      </header>
      {!s.claudeFound && <p className="term-note">Claude Code was not found on this computer, so this is a plain terminal. Install it, then open Armstrong again.</p>}
      <div className="term-host">
        <div className="hold" ref={host} />
        {run?.state === 'elsewhere' && (
          <Cover title="This session is open in another terminal">
            <p>If it runs in two places, Claude can lose messages. Close it there and it opens here by itself, or work in a copy.</p>
            <div><button className="btn light" onClick={() => { void copy(tab.id); }}>Open a copy</button></div>
          </Cover>
        )}
        {run?.state === 'gone' && (
          <Cover title="This conversation is gone">
            <p>Claude deletes conversations after 30 days, unless its settings say otherwise.</p>
            <div>
              <button className="btn light" onClick={() => startOver(tab.id)}>Start a new session</button>
              <button className="btn ghost" onClick={() => void closeTab(tab.id, true)}>Close tab</button>
            </div>
          </Cover>
        )}
        {run?.state === 'failed' && (
          <Cover title="The terminal did not start">
            <p>{run.why}</p>
            <div><button className="btn light" onClick={() => void retry(tab.id)}>Try again</button></div>
          </Cover>
        )}
      </div>
    </div>
  );
}

export function Cover({ title, children }: { title: string; children: ReactNode }) {
  return <div className="cover"><h3>{title}</h3>{children}</div>;
}

const copy = (tabId: string) => startTab(tabId, 'copy');
const retry = (tabId: string) => startTab(tabId);
