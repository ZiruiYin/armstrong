import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Box } from './Box';
import { menuKey, refreshMenu, useMenu } from './menu';
import { nothing, type Project, type Tab } from './model';
import { Reading } from './Reading';
import { closeTab, liveIn, rename, startOver, startTab, titleOf, type State } from './store';
import { focusTab, talkFor, useTalk } from './talk';
import { screenFor } from './terminals';
import { Icon, InlineEdit } from './ui';

/** Only once it has been so for a while. */
function useLasting(on: boolean, ms: number): boolean {
  const [lasts, setLasts] = useState(false);
  useEffect(() => {
    if (!on) return setLasts(false);
    const timer = setTimeout(() => setLasts(true), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return on && lasts;
}

/** The open tab: its name, and below it the conversation to read, or the real terminal it runs in. */
export function TerminalView({ s, project, tab, over }: { s: State; project: Project; tab: Tab; over: boolean }) {
  const [renaming, setRenaming] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const run = s.runs[tab.id];
  const covered = run?.state === 'elsewhere' || run?.state === 'gone' || run?.state === 'failed';
  const title = titleOf(s, tab.sessionId);
  const talk = talkFor(tab.id);
  useTalk(talk);
  // The shell takes a moment before it starts Claude. After that, its prompt is all there is.
  const left = useLasting(s.prompts.includes(tab.id) && run?.state === 'open', talk.seen.box ? 200 : 3000);
  const face = !s.claudeFound || left ? 'terminal' : talk.face;
  const reading = face === 'reading';

  useLayoutEffect(() => {
    if (!host.current) return;
    const screen = screenFor(tab.id, s.saved.fontSize);
    screen.show(host.current);
    const watch = new ResizeObserver(() => screen.resize());
    watch.observe(host.current);
    return () => watch.disconnect();
  }, [tab.id]);

  const live = liveIn(s, tab.id)?.sessionId ?? null;
  useEffect(() => screenFor(tab.id, s.saved.fontSize).bar.setSession(live), [tab.id, live]);

  useEffect(() => {
    talk.shown = true;
    talk.follow(tab.sessionId, tab.copyOf);
    talk.poke(0);
    return () => { talk.shown = false; };
  }, [talk, tab.sessionId, tab.copyOf]);

  // Claude's own list of commands, for this project and these plugins and skills.
  const addons = s.saved.sessions[tab.sessionId]?.addons ?? nothing();
  const { skillsFolder } = s.saved;
  const key = menuKey(project.path, addons, skillsFolder);
  const menu = useMenu(key);
  const idle = talk.seen.box && talk.seen.working === null;
  useEffect(() => {
    if (!idle || !s.claudeFound) return;
    const timer = setTimeout(() => void refreshMenu(key, project.path, { addons, skillsFolder }), 1500);
    return () => clearTimeout(timer);
  }, [idle, key]);

  // After the terminal is on the page, so the shell starts with the right size.
  useEffect(() => {
    if (!run) void startTab(tab.id);
  }, [tab.id, run]);

  useEffect(() => {
    if (!renaming && !covered && !s.question) focusTab(tab.id);
  }, [renaming, covered, s.question === null, tab.id, reading]);
  const focus = useCallback(() => focusTab(tab.id), [tab.id]);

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
        {s.claudeFound && !left && (
          <div className="ways" role="group" aria-label="How to look at it">
            <button className="flat" aria-pressed={reading} onClick={() => talk.setWay('reading')}>Reading</button>
            <button className="flat" aria-pressed={!reading} title="The real terminal that Claude runs in" onClick={() => talk.setWay('terminal')}>Terminal</button>
          </div>
        )}
      </header>
      {!s.claudeFound && <p className="term-note">Claude Code was not found on this computer, so this is a plain terminal. Install it, then open Armstrong again.</p>}
      {face === 'own' && !talk.ended && <p className="term-note own">{talk.ever ? 'This is Claude’s own screen. When you are done with it, the reading view comes back.' : 'Claude shows this before it begins. After that, the reading view comes.'}</p>}
      <div className="term-host">
        <div className={reading ? 'hold away' : 'hold'} ref={host} />
        {reading && (
          <div className="face" style={{ zoom: s.saved.fontSize / 13 }}>
            <Reading talk={talk} home={project.path} name={project.name} onFocus={focus} />
            <Box key={tab.id} talk={talk} home={project.path} menu={menu} over={over} />
          </div>
        )}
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
