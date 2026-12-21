import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useEffect, useState, type MouseEvent as Click } from 'react';
import { AddonPanel } from './AddonPanel';
import { Ask, Defaults, Settings } from './Dialogs';
import { recentProjects, type Project } from './model';
import { SessionsPanel, type Drag } from './SessionsPanel';
import {
  activeProject, activeTab, chooseFolder, closeAll, closeProject, closeTab, findFolder, forgetProject, isAway, isHere, moveProject, moveTab, newSession, newWindow, notice, now, projectsHere, rename, setFontSize, showPanel, showProject, showTab, statusOfTab, stepTab, titleOf, unlistProject, useStore, type State,
} from './store';
import { Cover, TerminalView } from './TerminalView';
import { isMac } from './engine';
import { dialogOpen, numberOf, useHeld } from './held';
import { useTabDrag } from './tabDrag';
import { give } from './Box';
import { reciteFor } from './recite';
import { findTalk, focusTab } from './talk';
import { findScreen } from './terminals';
import { Dot, Icon, InlineEdit, Menu } from './ui';

const keys = isMac
  ? { tab: '⌘T', close: '⌘W', project: '⌘', window: '⌘N', quit: '⌘Q' }
  : { tab: 'Ctrl+Shift+T', close: 'Ctrl+Shift+W', project: 'Ctrl+', window: 'Ctrl+Shift+N', quit: 'Ctrl+Shift+Q' };

/** Opens the panel to think out loud in. It stands beside the reading view, so that comes first. */
function recite(): void {
  const tab = activeTab(activeProject(now()));
  const talk = findTalk(tab?.id);
  if (!tab || !talk || !now().claudeFound) return;
  if (talk.face !== 'reading') talk.setWay('reading');
  talk.side.back();
  reciteFor(tab.id).show();
}

/** Opens Claude's side chat, in its panel beside the reading view. */
function sideChat(): void {
  const tab = activeTab(activeProject(now()));
  const talk = findTalk(tab?.id);
  if (!tab || !talk || !now().claudeFound) return;
  if (talk.face !== 'reading') talk.setWay('reading');
  talk.side.show();
}

/** The same keys as the system's own terminal. Every other key belongs to Claude. */
function shortcut(e: KeyboardEvent): (() => void) | null {
  const project = activeProject(now());
  const main = isMac ? e.metaKey && !e.ctrlKey && !e.altKey : e.ctrlKey && !e.altKey && !e.metaKey;
  const key = e.key.toLowerCase();
  if (e.ctrlKey && key === 'tab') return () => stepTab(e.shiftKey ? -1 : 1);
  if (!main) return null;
  if (key === 't' && e.shiftKey !== isMac) return () => project && newSession(project.id);
  if (key === 'w' && e.shiftKey !== isMac) return () => project?.activeTab && void closeTab(project.activeTab);
  if (key === 'n' && e.shiftKey !== isMac) return () => void newWindow();
  if (key === 'q' && e.shiftKey && !isMac) return () => void closeAll(); // On a Mac the menu bar has it.
  if (key === 'r' && e.shiftKey !== isMac) return recite;
  if (key === 'b' && e.shiftKey !== isMac) return sideChat;
  if (key === '=' || key === '+') return () => setFontSize(now().saved.fontSize + 1);
  if (key === '-') return () => setFontSize(now().saved.fontSize - 1);
  if (key === '0') return () => setFontSize(13);
  const number = e.shiftKey ? null : numberOf(e);
  if (number && !dialogOpen()) {
    // Also without such a project: a terminal reads Ctrl+3 as Escape, and that would stop Claude.
    const there = projectsHere(now())[number - 1];
    return () => there && there !== project && void showProject(there.id);
  }
  return null;
}

/** Keys that mean something to a browser, such as reload or print, and nothing to Armstrong. */
const browserKey = (e: KeyboardEvent): boolean =>
  /^F\d+$/.test(e.key) || ((e.ctrlKey || e.metaKey) && 'rpfgjsu'.includes(e.key.toLowerCase()));

const backToTerminal = () => focusTab(activeTab(activeProject(now()))?.id);

export default function App() {
  const s = useStore();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [picking, setPicking] = useState<{ x: number; y: number } | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [configuring, setConfiguring] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const draggable = useTabDrag(moveProject, backToTerminal);
  const numbered = useHeld();
  const [dropping, setDropping] = useState(false);
  const shown = s?.saved.activeProject;

  // With many projects the tab may be out of sight. Scrolling gives back a promise in newer browsers, and
  // React would take that for the way to undo this. So nothing is returned here.
  useEffect(() => {
    document.querySelector('.project-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [shown]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const act = now().question ? null : shortcut(e);
      const inTerminal = (e.target as Element | null)?.closest?.('.screen');
      if (!act && (inTerminal || !browserKey(e))) return;
      e.preventDefault();
      if (act) e.stopPropagation();
      act?.();
    };
    const noMenu = (e: Event) => !(e.target as Element).closest('input, textarea') && e.preventDefault();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('contextmenu', noMenu);
    const files = getCurrentWebview().onDragDropEvent(({ payload }) => {
      setDropping(payload.type === 'enter' || payload.type === 'over');
      if (payload.type !== 'drop' || !payload.paths.length) return;
      const tabId = activeTab(activeProject(now()))?.id;
      const talk = findTalk(tabId);
      if (talk?.focusBox) return give(talk, payload.paths);
      const screen = findScreen(tabId);
      screen?.term.paste(payload.paths.map((p) => (/\s/.test(p) ? `"${p}"` : p)).join(' '));
      screen?.term.focus();
    });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('contextmenu', noMenu);
      void files.then((off) => off());
    };
  }, []);

  if (!s) return null;
  const project = activeProject(s);
  const tab = activeTab(project);
  const configured = s.saved.projects.find((p) => p.id === configuring);

  const pick = (e: Click) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPicking({ x: Math.max(8, Math.min(r.left, window.innerWidth - 328)), y: r.bottom + 4 });
  };

  return (
    <div className="app">
      <header className="top">
        <nav className="projects" aria-label="Projects">
          {projectsHere(s).map((p, i) => (
            <div key={p.id} className={p === project ? 'project-tab on' : 'project-tab'} {...draggable(p.id)}>
              <button className="project-name" aria-current={p === project ? 'page' : undefined} title={i < 9 ? `${p.path}\n${keys.project}${i + 1}` : p.path} onClick={() => void showProject(p.id)}>
                <span>{p.name}</span>{numbered && i < 9 && <kbd>{i + 1}</kbd>}
              </button>
              <span className="project-tools">
                <button className="icon-btn" aria-label={`Default plugins, MCP servers and skills for ${p.name}`} title="Default plugins, MCP servers and skills" onClick={() => setConfiguring(p.id)}><Icon name="gear" /></button>
                <button className="icon-btn" aria-label={`Close ${p.name}`} title="Close project" onClick={() => void closeProject(p.id)}><Icon name="close" size={14} /></button>
              </span>
            </div>
          ))}
          <button className="icon-btn add" aria-label="Open project" title="Open project" aria-haspopup="menu" onClick={pick}><Icon name="plus" /></button>
        </nav>
        <button className="icon-btn" aria-label="New window" title={`New window (${keys.window})`} onClick={() => void newWindow()}><Icon name="window" /></button>
        {s.windows > 1 && (
          <button className="icon-btn" aria-label="Close all windows" title={`Close all windows (${keys.quit})\nThey all come back next time`} onClick={() => void closeAll()}><Icon name="windows" /></button>
        )}
        <button className="icon-btn" aria-label="Settings" title="Settings" onClick={() => setSettings(true)}><Icon name="gear" /></button>
        <span className="version" title="Armstrong's version">v{s.version}</span>
      </header>

      {project ? (
        <div className="work">
          <div className="left-side">
            <SessionTabs s={s} project={project} renaming={renaming} setRenaming={setRenaming} />
            <div className="below">
              <AddonPanel s={s} project={project} tab={tab} />
              <main className="main" data-drop="main">
                {s.missing.includes(project.path) ? (
                  <Cover title="This folder is not there any more">
                    <p>{project.path}</p>
                    <div>
                      <button className="btn light" onClick={() => void findFolder(project.id)}>Find folder</button>
                      <button className="btn ghost" onClick={() => forgetProject(project.id)}>Remove project</button>
                    </div>
                  </Cover>
                ) : tab ? (
                  <TerminalView key={tab.id} s={s} project={project} tab={tab} over={dropping} />
                ) : (
                  <div className="nothing">
                    <p>No session is open.</p>
                    <div>
                      <button className="btn light" onClick={() => newSession(project.id)}>New session</button>
                      {!s.saved.panels.right && !!s.lists[project.id]?.length && (
                        <button className="btn ghost" onClick={() => showPanel('right', true)}>Show all {s.lists[project.id]!.length} sessions</button>
                      )}
                    </div>
                  </div>
                )}
                {drag?.over === 'main' && (
                  <div className="drop-target">{project.tabs.some((t) => t.sessionId === drag.id) ? 'Drop to switch to its tab' : 'Drop to open in a new tab'}</div>
                )}
              </main>
            </div>
          </div>
          <SessionsPanel key={project.id} s={s} project={project} drag={drag} onDrag={setDrag} />
        </div>
      ) : (
        <div className="no-project">
          <p>Pick a folder to work in. Its Claude sessions will show up here.</p>
          <button className="btn primary" aria-haspopup="menu" onClick={pick}>Open project</button>
        </div>
      )}

      {drag && <div className="ghost-row" style={{ left: drag.x + 12, top: drag.y + 8 }}>{drag.title}</div>}
      {picking && (
        <Menu x={picking.x} y={picking.y} label="Open project" wide onClose={() => setPicking(null)}>
          {recentProjects(s.saved.projects).map((p) => (
            <div key={p.id} className="menu-row" role="none">
              <button role="menuitem" title={p.path} onClick={() => { setPicking(null); void showProject(p.id); }}>
                <Icon name="folder" /> <span className="recent">{p.name}<small>{p.path}</small></span>
                {isHere(p) && <span className="count">Open</span>}
                {isAway(p) && <span className="count">Other window</span>}
              </button>
              {!p.open && (
                <button className="icon-btn" aria-label={`Remove ${p.name} from this list`} title="Remove from this list. Choose Folder brings it back as it was" onClick={() => unlistProject(p.id)}><Icon name="close" size={14} /></button>
              )}
            </div>
          ))}
          {s.saved.projects.length > 0 && <hr />}
          <button role="menuitem" onClick={() => { setPicking(null); void chooseFolder().then(setAdding); }}><Icon name="folderPlus" /> Choose Folder</button>
        </Menu>
      )}
      {adding && <Defaults path={adding} pluginFolders={s.saved.pluginFolders} skillsFolder={s.saved.skillsFolder} onClose={() => setAdding(null)} />}
      {configured && <Defaults key={configured.id} path={configured.path} project={configured} pluginFolders={s.saved.pluginFolders} skillsFolder={s.saved.skillsFolder} onClose={() => setConfiguring(null)} />}
      {settings && <Settings s={s} onClose={() => setSettings(false)} />}
      {s.question && <Ask question={s.question} />}
      {s.notice && (
        <div className="notice" role="alert">
          <span>{s.notice}</span>
          <button className="icon-btn" aria-label="Close message" onClick={() => notice(null)}><Icon name="close" size={14} /></button>
        </div>
      )}
    </div>
  );
}

function SessionTabs({ s, project, renaming, setRenaming }: { s: State; project: Project; renaming: string | null; setRenaming: (id: string | null) => void }) {
  const draggable = useTabDrag((id, to) => moveTab(project.id, id, to), backToTerminal);
  return (
    <nav className="tabs" aria-label="Open sessions">
      {project.tabs.map((t) => {
        const title = titleOf(s, t.sessionId);
        const status = statusOfTab(s, t);
        return (
          <div
            key={t.id}
            className={t.id === project.activeTab ? 'tab on' : 'tab'}
            {...draggable(t.id)}
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => e.button === 1 && void closeTab(t.id)}
          >
            {renaming === t.id ? (
              <div className="tab-name">
                <Dot status={status} />
                <InlineEdit value={title} label="Session name" onDone={(name) => { setRenaming(null); if (name) void rename(t.sessionId, name); }} />
              </div>
            ) : (
              <button className="tab-name" aria-current={t.id === project.activeTab ? 'page' : undefined} title={`${title}\nDouble-click to rename`} onClick={() => showTab(project.id, t.id)} onDoubleClick={() => setRenaming(t.id)}>
                <Dot status={status} /> <span>{title}</span>
              </button>
            )}
            <button className="icon-btn" aria-label={`Close ${title}`} title={`Close tab (${keys.close})`} onClick={() => void closeTab(t.id)}><Icon name="close" size={12} /></button>
          </div>
        );
      })}
      <button className="icon-btn add" aria-label="New session" title={`New session in ${project.name} (${keys.tab})`} onClick={() => newSession(project.id)}><Icon name="plus" /></button>
    </nav>
  );
}
