import { useEffect, useRef, useState } from 'react';
import { AddonPicker } from './AddonPicker';
import * as engine from './engine';
import { isOn, nothing, only, samePath, uid, type Addons, type Project, type Selection } from './model';
import { addPluginFolder, addProject, dropPluginFolder, now, setDefaults, setSkillsFolder, type Question, type State } from './store';
import { dropScreen, screenFor } from './terminals';
import { Modal } from './ui';

/** Which plugins, MCP servers and skills new sessions of a project start with: when adding it, and behind its gear. */
export function Defaults({ path, project, pluginFolders, skillsFolder, onClose }: {
  path: string;
  /** Missing when the project is being added. */
  project?: Project;
  pluginFolders: string[];
  skillsFolder: string | undefined;
  onClose: () => void;
}) {
  // A new project begins with the ticks of the one you added before it.
  const [last] = useState(project ? undefined : now().saved.lastChoice);
  const [choice, setChoice] = useState<Selection>(project?.defaults ?? last ?? nothing());
  const [all, setAll] = useState<Addons>();
  useEffect(() => {
    let gone = false;
    const none = (e: unknown): Addons => ({ skills: [], plugins: [], folders: [], servers: [], trouble: String(e), skillsTrouble: null });
    void engine.listAddons(path, pluginFolders, skillsFolder).catch(none).then((a) => !gone && setAll(a));
    return () => { gone = true; };
  }, [path, pluginFolders, skillsFolder]);

  return (
    <Modal title={project ? `Defaults for ${project.name}` : 'Confirm plugins, MCP servers and skills'} onClose={onClose} size="wide">
      <p className="modal-note">
        {project
          ? 'Every new session in this project starts with these on. Sessions you already have keep their own.'
          : <>Every new session in <code>{path}</code> starts with these on. {last && 'The ticks are the ones you chose for the last project you added. '}You can change this later from the gear on the project tab.</>}
      </p>
      <AddonPicker
        all={all}
        describe
        isOn={(kind, a) => isOn(a, kind, choice)}
        onToggle={(kind, a, on) => setChoice({ ...choice, [kind]: { ...choice[kind], [a.key]: on } })}
        onAddFolder={() => void addPluginFolder().then((a) => a && setChoice((c) => ({ ...c, folders: { ...c.folders, [a.key]: true } })))}
        onDropFolder={dropPluginFolder}
      />
      <footer className="modal-foot">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button
          className="btn primary"
          disabled={!project && !all}
          onClick={() => {
            if (project) setDefaults(project.id, choice);
            else if (all) {
              // This project gets what you saw here. The next one also gets what only other projects have.
              const seen = only(choice, all);
              void addProject(path, seen, { ...choice, folders: seen.folders });
            }
            onClose();
          }}
        >
          {project ? 'Save defaults' : 'Add project'}
        </button>
      </footer>
    </Modal>
  );
}

/** Behind the gear at the top right. */
export function Settings({ s, onClose }: { s: State; onClose: () => void }) {
  const [text, setText] = useState(s.saved.skillsFolder ?? s.skillsHome);
  const [found, setFound] = useState<number | string>('');
  const [asking, setAsking] = useState<string | null>(null);
  // As it comes from "Copy as path", or typed the way a shell allows.
  const path = text.trim().replace(/^"(.*)"$/, '$1').replace(/^~(?=[\\/]|$)/, s.home);
  const claudes = !path || samePath(path, s.skillsHome);
  useEffect(() => {
    let gone = false;
    setFound('');
    void engine.lookInSkillsFolder(path || s.skillsHome).then((n) => !gone && setFound(n), (e) => !gone && setFound(String(e)));
    return () => { gone = true; };
  }, [path, s.skillsHome]);

  const save = async () => {
    const way = claudes || !s.claudeFound ? null : await engine.skillsWayIn(path).catch((e: unknown) => void setFound(String(e)));
    if (way === undefined) return;
    if (way && !way.trusted) return setAsking(way.path);
    void setSkillsFolder(claudes ? undefined : path);
    onClose();
  };
  if (asking) return <Trust s={s} path={path} wayIn={asking} onYes={() => void save()} onClose={onClose} />;

  const look = claudes && typeof found === 'string' ? found && 'No skills here yet.'
    : found === 0 ? 'No skills in this folder. Each skill is a folder with a SKILL.md file in it.'
    : typeof found === 'number' ? `${found} ${found === 1 ? 'skill' : 'skills'} found.` : found;
  return (
    <Modal title="Settings" onClose={onClose} size="medium">
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="setting">
          <label htmlFor="skills-folder">Global skills folder</label>
          <div className="setting-row">
            <input id="skills-folder" className="field" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
            <button type="button" className="btn" onClick={() => void engine.pickFolder('Choose your global skills folder', typeof found === 'number' ? path : s.home).then((p) => p && setText(p))}>Choose Folder</button>
          </div>
          <p role="status">{look}&nbsp;</p>
          {claudes
            ? <p>This is Claude's own folder. Its skills work in every project.</p>
            : <p>Its skills work in every project you open in Armstrong. Claude also keeps using its own folder, <code>{s.skillsHome}</code>. <button type="button" className="link" onClick={() => setText(s.skillsHome)}>Use only that one</button></p>}
          <p>Sessions that are open have to restart to use another folder. The left panel offers that.</p>
        </div>
        <footer className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!claudes && typeof found !== 'number'}>Save</button>
        </footer>
      </form>
    </Modal>
  );
}

/**
 * Claude asks whether you trust a folder before it uses the skills in it. Asked in a session, it would
 * ask again in every session. Asked by a Claude inside the folder, the answer lasts. So here is one.
 */
function Trust({ s, path, wayIn, onYes, onClose }: { s: State; path: string; wayIn: string; onYes: () => void; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  // Each question has a terminal of its own, so that closing one never closes the next.
  const [tabId, setTabId] = useState(() => `trust-${uid()}`);
  const [trouble, setTrouble] = useState<string | null>(null);
  const yes = useRef(onYes);
  yes.current = onYes;

  useEffect(() => {
    const screen = screenFor(tabId, s.saved.fontSize);
    screen.show(host.current!);
    screen.term.focus();
    let over = false;
    const started = screen.start(wayIn, { sessionId: uid(), addons: nothing() }).catch((e: unknown) => setTrouble(String(e)));
    const look = setInterval(() => void engine.skillsWayIn(path).then((way) => {
      if (over || !way?.trusted) return;
      over = true;
      yes.current();
    }, () => undefined), 500);
    return () => {
      over = true;
      clearInterval(look);
      screen.stopped();
      dropScreen(tabId);
      void started.then(() => engine.tabClose(tabId)).catch(() => undefined);
    };
  }, [tabId]);

  return (
    <Modal title="Do you trust this folder?" onClose={onClose} size="wide">
      <p className="modal-note">
        Claude asks this once for a new skills folder. Say yes if you trust the skills in <code>{path}</code>. Claude
        shows another path, inside Armstrong's own folder: that is a link to yours.
      </p>
      <div className="trust" ref={host} />
      <footer className="modal-foot">
        {trouble && <p className="push">{trouble}</p>}
        {!trouble && s.prompts.includes(tabId) && <p className="push late">Claude has stopped without a yes. The folder is not used.</p>}
        {s.prompts.includes(tabId) && <button className="btn late" onClick={() => setTabId(`trust-${uid()}`)}>Ask again</button>}
        <button className="btn" onClick={onClose}>Cancel</button>
      </footer>
    </Modal>
  );
}

export function Ask({ question: q }: { question: Question }) {
  return (
    <Modal title={q.title} onClose={() => q.answer(false)} size="small">
      <p className="modal-note">{q.text}</p>
      <footer className="modal-foot">
        <button className="btn" autoFocus onClick={() => q.answer(false)}>{q.no ?? 'Cancel'}</button>
        <button className={q.danger ? 'btn danger' : 'btn primary'} onClick={() => q.answer(true)}>{q.yes}</button>
      </footer>
    </Modal>
  );
}
