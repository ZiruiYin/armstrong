import { useEffect, useRef, useState, type PointerEvent as Press } from 'react';
import { ago, type Project } from './model';
import {
  activeTab, addFolder, changeFolder, deleteFolder, moveToFolder, openSession, removeSession, rename, showPanel, statusOfSession, titleOf, type State,
} from './store';
import { Dot, Icon, InlineEdit } from './ui';

export interface Drag { id: string; title: string; x: number; y: number; over: string | null }

/** Where the pointer is: the main area, a folder, or the sessions outside folders. */
const dropAt = (x: number, y: number): string | null =>
  document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]')?.dataset['drop'] ?? null;

/** Right: every conversation in this folder, as /resume lists them. */
export function SessionsPanel({ s, project, drag, onDrag }: { s: State; project: Project; drag: Drag | null; onDrag: (d: Drag | null) => void }) {
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const dragged = useRef(false);

  const sessions = s.lists[project.id];
  const count = sessions?.length ?? 0;

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);

  if (!s.saved.panels.right) {
    return (
      <button className="rail" aria-label="Show all sessions" onClick={() => showPanel('right', true)}>
        <Icon name="panelRight" /> <span>Sessions</span> <span className="count">{count}</span>
      </button>
    );
  }

  const inFolder = (id: string) => project.folders.find((f) => f.sessions.includes(id));
  const loose = sessions?.filter((x) => !inFolder(x.id)) ?? [];
  const current = activeTab(project)?.sessionId;

  // Dragging is done by hand: the system's own drag and drop is kept for files dropped on a terminal.
  const press = (e: Press, id: string, title: string) => {
    if (e.button !== 0) return;
    const from = { x: e.clientX, y: e.clientY };
    dragged.current = false;
    const move = (m: PointerEvent) => {
      if (!dragged.current && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 6) return;
      dragged.current = true;
      document.body.classList.add('dragging');
      onDrag({ id, title, x: m.clientX, y: m.clientY, over: dropAt(m.clientX, m.clientY) });
    };
    const stop = (drop: boolean, at?: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      document.body.classList.remove('dragging');
      onDrag(null);
      const over = drop && dragged.current && at ? dropAt(at.clientX, at.clientY) : null;
      if (over === 'main') openSession(project.id, id);
      else if (over) moveToFolder(project.id, id, over === 'loose' ? null : over);
    };
    const up = (m: PointerEvent) => stop(true, m);
    const cancel = () => stop(false);
    const key = (k: KeyboardEvent) => k.key === 'Escape' && stop(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
  };

  const row = (x: { id: string; updated: number }) => {
    const title = titleOf(s, x.id);
    if (removing === x.id) {
      return (
        <li key={x.id} className="confirm-row">
          <span>Move “{title}” to the {navigator.userAgent.includes('Mac') ? 'Trash' : 'Recycle Bin'}? It also disappears from /resume.</span>
          <div>
            <button className="btn small" autoFocus onClick={() => setRemoving(null)}>Keep</button>
            <button className="btn small danger" onClick={() => { setRemoving(null); void removeSession(project.id, x.id); }}>Remove</button>
          </div>
        </li>
      );
    }
    const status = statusOfSession(s, x.id);
    return (
      <li key={x.id} className={`session-row${x.id === current ? ' on' : ''}${drag?.id === x.id ? ' dragging' : ''}`}>
        {editing === x.id ? (
          <div className="session-open">
            <Dot status={status} />
            <InlineEdit value={title} label="Session name" onDone={(t) => { setEditing(null); if (t) void rename(x.id, t); }} />
          </div>
        ) : (
          <button
            className="session-open"
            title={`${title}\nClick to open, or drag into the main area`}
            onPointerDown={(e) => press(e, x.id, title)}
            onClick={() => !dragged.current && openSession(project.id, x.id)}
          >
            <Dot status={status} />
            <span className="session-title">{title}</span>
            <span className="session-time">{ago(x.updated)}</span>
          </button>
        )}
        <button
          className="icon-btn"
          aria-label={`Options for ${title}`}
          aria-haspopup="menu"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const height = 160 + project.folders.length * 30;
            setMenu({ id: x.id, x: Math.max(8, r.right - 200), y: Math.max(8, Math.min(r.bottom + 4, window.innerHeight - height)) });
          }}
        >
          <Icon name="dots" />
        </button>
      </li>
    );
  };

  const choose = (fn: () => void) => () => { setMenu(null); fn(); };
  const newFolder = (sessionId?: string) => {
    const id = addFolder(project.id);
    if (sessionId) moveToFolder(project.id, sessionId, id);
    setEditing(id);
  };
  const menuFolder = menu && inFolder(menu.id);

  return (
    <aside className="panel sessions-panel" aria-label="All sessions">
      <header className="panel-head">
        <h2>Sessions</h2>
        <span className="count">{count}</span>
        <button className="icon-btn" aria-label="Collapse sessions" title="Collapse" onClick={() => showPanel('right', false)}><Icon name="panelRight" /></button>
      </header>
      <div className="panel-scroll">
        {project.folders.map((f) => {
          const inside = sessions?.filter((x) => f.sessions.includes(x.id)) ?? [];
          return (
            <section key={f.id} className={drag?.over === f.id ? 'folder drop' : 'folder'} data-drop={f.id}>
              <div className="folder-head">
                {editing === f.id ? (
                  <div className="folder-toggle">
                    <Icon name="folder" size={14} />
                    <InlineEdit value={f.name} label="Folder name" onDone={(name) => { setEditing(null); if (name) changeFolder(project.id, f.id, { name }); }} />
                  </div>
                ) : (
                  <button className="folder-toggle" aria-expanded={f.open} onClick={() => changeFolder(project.id, f.id, { open: !f.open })}>
                    <span className={f.open ? 'chev open' : 'chev'}><Icon name="chevron" size={12} /></span>
                    <span className="session-title">{f.name}</span>
                    <span className="count">{inside.length}</span>
                  </button>
                )}
                <button className="icon-btn reveal" aria-label={`Rename folder ${f.name}`} title="Rename folder" onClick={() => setEditing(f.id)}><Icon name="pencil" size={14} /></button>
                <button className="icon-btn reveal" aria-label={`Ungroup ${f.name}`} title="Delete folder, keep its sessions" onClick={() => deleteFolder(project.id, f.id)}><Icon name="close" size={14} /></button>
              </div>
              {f.open && <ul>{inside.map(row)}{inside.length === 0 && <li className="folder-empty">Drag sessions here</li>}</ul>}
            </section>
          );
        })}
        <section className={drag?.over === 'loose' && drag && inFolder(drag.id) ? 'folder loose drop' : 'folder loose'} data-drop="loose">
          {project.folders.length > 0 && <div className="loose-label">Not in a folder</div>}
          <ul>{loose.map(row)}</ul>
          {sessions?.length === 0 && <p className="folder-empty">No conversations in this folder yet. A session shows up after its first message.</p>}
        </section>
        <button className="new-folder" onClick={() => newFolder()}><Icon name="folderPlus" /> New folder</button>
      </div>

      {menu && (
        <>
          <div className="menu-back" onMouseDown={() => setMenu(null)} />
          <div className="menu" role="menu" style={{ left: menu.x, top: menu.y }}>
            <button role="menuitem" autoFocus onClick={choose(() => openSession(project.id, menu.id))}>Open in a tab</button>
            <button role="menuitem" onClick={choose(() => setEditing(menu.id))}>Rename</button>
            <hr />
            {project.folders.filter((f) => f !== menuFolder).map((f) => (
              <button key={f.id} role="menuitem" onClick={choose(() => moveToFolder(project.id, menu.id, f.id))}>Move to {f.name}</button>
            ))}
            {menuFolder && <button role="menuitem" onClick={choose(() => moveToFolder(project.id, menu.id, null))}>Take out of folder</button>}
            <button role="menuitem" onClick={choose(() => newFolder(menu.id))}>Move to a new folder</button>
            <hr />
            <button role="menuitem" className="danger-text" onClick={choose(() => setRemoving(menu.id))}>Remove</button>
          </div>
        </>
      )}
    </aside>
  );
}
