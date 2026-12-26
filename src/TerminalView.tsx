import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Box } from './Box';
import { menuKey, refreshMenu, useMenu } from './menu';
import { nothing, type Project, type Tab } from './model';
import { Reading } from './Reading';
import { reciteFor, useRecite } from './recite';
import { RecitePanel } from './RecitePanel';
import { useSide } from './side';
import { SidePanel } from './SidePanel';
import { closeTab, liveIn, rename, startOver, startTab, titleOf, type State } from './store';
import { focusTab, talkFor, useTalk } from './talk';
import { screenFor } from './terminals';
import { Icon, InlineEdit } from './ui';

/**
 * Claude has left, and its shell's prompt is all there is. News of a prompt may be old, from before Claude began,
 * so it has to stay true for a moment: longer when Claude's box was not there yet, and shorter when Claude said goodbye.
 */
function useLeft(prompt: boolean, box: boolean, goodbye: boolean): boolean {
  const [left, setLeft] = useState(false);
  const came = useRef({ prompt, box });
  if (came.current.prompt !== prompt) came.current = { prompt, box };
  const ms = !came.current.box ? 3000 : goodbye ? 200 : 1200;
  useEffect(() => {
    if (!prompt) return setLeft(false);
    const timer = setTimeout(() => setLeft(true), ms);
    return () => clearTimeout(timer);
  }, [prompt, box, ms]);
  return prompt && left;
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
  const recite = reciteFor(tab.id);
  useRecite(recite);
  const { side } = talk;
  useSide(side);
  // Both stand in the same place. The one you opened last is in front.
  const sideShown = side.open && (side.front || !recite.open);
  const left = useLeft(s.prompts.includes(tab.id) && run?.state === 'open', talk.seen.box, talk.ended > 0);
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

  const since = liveIn(s, tab.id)?.startedAt ?? null;
  useEffect(() => talk.flows.setClaude(since), [talk, since]);

  const live = liveIn(s, tab.id)?.sessionId ?? null;
  useEffect(() => screenFor(tab.id, s.saved.fontSize).bar.setSession(live), [tab.id, live]);

  useEffect(() => {
    talk.shown = true;
    talk.follow(tab.sessionId, tab.copyOf);
    talk.poke(0);
    talk.flows.wake();
    return () => { talk.shown = false; };
  }, [talk, tab.sessionId, tab.copyOf]);

  useEffect(() => recite.follow(tab.sessionId), [recite, tab.sessionId]);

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
  // With what the session runs with, and not with ticks that are not saved yet.
  const shape = () => void recite.shape(project.path, {
    addons, copyOf: talk.source ?? undefined, skillsFolder: run?.state === 'open' ? run.skillsFolder : skillsFolder,
  });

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
          <div className="sides" style={{ zoom: s.saved.fontSize / 13 }}>
            <div className="face">
              <Reading talk={talk} home={project.path} name={project.name} onFocus={focus} />
              <Box key={tab.id} talk={talk} recite={recite} home={project.path} menu={menu} over={over} />
            </div>
            {sideShown && <SidePanel key={tab.id} talk={talk} recite={recite} home={project.path} />}
            {recite.open && !sideShown && <RecitePanel key={tab.id} recite={recite} talk={talk} home={project.path} onShape={shape} />}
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
