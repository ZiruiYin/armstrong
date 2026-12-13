import { useState } from 'react';
import type { Addon, AddonKind, Addons } from './model';
import { Icon } from './ui';

/** Above this many, the rest only shows up when you search. */
const LIMIT = 20;

/** The plugin and skill checklists, used by the side panel and the project dialogs. */
export function AddonPicker({ all, isOn, isChanged, onToggle, onAddFolder, onDropFolder, describe }: {
  all: Addons | undefined;
  isOn: (kind: AddonKind, addon: Addon) => boolean;
  isChanged?: (kind: AddonKind, addon: Addon) => boolean;
  onToggle: (kind: AddonKind, addon: Addon, on: boolean) => void;
  onAddFolder: () => void;
  onDropFolder: (path: string) => void;
  describe?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [shut, setShut] = useState({ plugins: false, skills: false });
  if (!all) return <p className="folder-empty">Looking for your plugins and skills…</p>;
  const q = query.trim().toLowerCase();

  const section = (name: 'plugins' | 'skills', title: string, rows: [AddonKind, Addon][]) => {
    const found = rows.filter(([kind, a], i) => (q ? `${a.name} ${a.about}`.toLowerCase().includes(q) : i < LIMIT || isOn(kind, a)));
    const hidden = q ? 0 : rows.length - found.length;
    const open = !shut[name];
    return (
      <section className="addon-section">
        <button className="addon-head" aria-expanded={open} onClick={() => setShut({ ...shut, [name]: open })}>
          <span className={open ? 'chev open' : 'chev'}><Icon name="chevron" size={12} /></span>
          <span>{title}</span>
          <span className="count">{rows.filter(([kind, a]) => isOn(kind, a)).length} on</span>
        </button>
        {open && (
          <ul>
            {found.map(([kind, a]) => (
              <li key={a.key} className={isChanged?.(kind, a) ? 'addon-row addon-changed' : 'addon-row'}>
                <label title={a.about}>
                  <input type="checkbox" checked={isOn(kind, a)} onChange={(e) => onToggle(kind, a, e.target.checked)} />
                  <span className="addon-name">{a.name}{describe && a.about && <small>{a.about}</small>}</span>
                </label>
                {kind === 'folders' && (
                  <button className="icon-btn" aria-label={`Take ${a.name} off the list`} title={`Take off the list (the folder stays): ${a.key}`} onClick={() => onDropFolder(a.key)}><Icon name="close" size={12} /></button>
                )}
              </li>
            ))}
            {rows.length > 0 && found.length === 0 && <li className="addon-none">No {title.toLowerCase()} match.</li>}
            {rows.length === 0 && <li className="addon-none">{name === 'plugins' && all.trouble ? all.trouble : `You have no ${title.toLowerCase()} of your own yet.`}</li>}
            {name === 'skills' && all.skillsTrouble && <li className="addon-none">{all.skillsTrouble}</li>}
            {hidden > 0 && <li className="addon-none">{hidden} used less often. Search to find them.</li>}
            {name === 'plugins' && <li><button className="addon-add" onClick={onAddFolder}><Icon name="folderPlus" size={14} /> Add plugin folder</button></li>}
          </ul>
        )}
      </section>
    );
  };

  const plugins: [AddonKind, Addon][] = [...all.folders.map((a): [AddonKind, Addon] => ['folders', a]), ...all.plugins.map((a): [AddonKind, Addon] => ['plugins', a])];
  const skills: [AddonKind, Addon][] = all.skills.map((a) => ['skills', a]);
  return (
    <div className={describe ? 'addons addons-wide' : 'addons'}>
      {Math.max(skills.length, plugins.length) > LIMIT && (
        <input className="field addon-search" type="search" placeholder="Search" aria-label="Search plugins and skills" value={query} onChange={(e) => setQuery(e.target.value)} />
      )}
      <div className="addon-lists">
        {section('plugins', 'Plugins', plugins)}
        {section('skills', 'Skills', skills)}
      </div>
    </div>
  );
}
