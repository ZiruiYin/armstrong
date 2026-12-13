import { useEffect, useState } from 'react';
import { AddonPicker } from './AddonPicker';
import * as engine from './engine';
import { isOn, nothing, type Addons, type Project, type Selection } from './model';
import { addPluginFolder, addProject, dropPluginFolder, setDefaults, type Question } from './store';
import { Modal } from './ui';

/** Which plugins and skills new sessions of a project start with: when adding it, and behind its gear. */
export function Defaults({ path, project, pluginFolders, onClose }: {
  path: string;
  /** Missing when the project is being added. */
  project?: Project;
  pluginFolders: string[];
  onClose: () => void;
}) {
  const [choice, setChoice] = useState<Selection>(project?.defaults ?? nothing());
  const [all, setAll] = useState<Addons>();
  useEffect(() => {
    let gone = false;
    void engine.listAddons(path, pluginFolders).then((a) => !gone && setAll(a));
    return () => { gone = true; };
  }, [path, pluginFolders]);

  return (
    <Modal title={project && project.open ? `Defaults for ${project.name}` : 'Confirm plugins and skills'} onClose={onClose} size="wide">
      <p className="modal-note">
        {project && project.open
          ? 'Every new session in this project starts with these on. Sessions you already have keep their own.'
          : <>Every new session in <code>{path}</code> starts with these on. You can change this later from the gear on the project tab.</>}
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
          onClick={() => {
            if (project?.open) setDefaults(project.id, choice);
            else addProject(path, choice);
            onClose();
          }}
        >
          {project?.open ? 'Save defaults' : 'Add project'}
        </button>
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
