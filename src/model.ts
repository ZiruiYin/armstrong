/* The shapes, and the questions that can be answered from them alone. */

/** `folders` are plugins loaded from a folder, and `servers` are MCP servers. */
export type AddonKind = 'skills' | 'plugins' | 'folders' | 'servers';

/** Boxes ticked or unticked by hand. Anything not in here follows Claude's own settings. */
export type Selection = Record<AddonKind, Record<string, boolean>>;

export interface Addon {
  key: string;
  name: string;
  about: string;
  /** What Claude's own settings say. */
  on: boolean;
}
export type Addons = Record<AddonKind, Addon[]> & { trouble: string | null; skillsTrouble: string | null };

/** A conversation on disk. */
export interface Session {
  id: string;
  title: string;
  updated: number;
}

/** A Claude that is running now. `tabId` is null when it runs in another terminal. */
export interface Live {
  pid: number;
  sessionId: string;
  status: 'busy' | 'waiting' | 'idle';
  name: string | null;
  nameSource: string | null;
  nameSince: number | null;
  tabId: string | null;
}

export interface Now {
  live: Live[];
  /** Tabs whose shell shows its prompt. */
  prompts: string[];
}

export interface Tab {
  id: string;
  sessionId: string;
  copyOf?: string;
}

export interface Folder {
  id: string;
  name: string;
  open: boolean;
  sessions: string[];
}

export interface Project {
  id: string;
  name: string;
  path: string;
  /** A closed project is kept as it was, and comes back from the list behind +. */
  open: boolean;
  /** When you last went to it. */
  usedAt?: number;
  defaults: Selection;
  tabs: Tab[];
  activeTab: string | null;
  folders: Folder[];
}

/** What Armstrong remembers about a session. */
export interface Known {
  title: string;
  /** When it was last renamed here. */
  renamedAt?: number;
  /** It has had messages, so there was a file. */
  started?: boolean;
  addons?: Selection;
}

/** Everything that comes back next time. */
export interface Saved {
  panels: { left: boolean; right: boolean };
  fontSize: number;
  activeProject: string | null;
  pluginFolders: string[];
  /** Your global skills, when they are not in Claude's own folder. */
  skillsFolder?: string;
  projects: Project[];
  sessions: Record<string, Known>;
}

export type Status = 'new' | 'working' | 'waiting' | 'finished' | 'off';

export const statusLabel: Record<Status, string> = {
  new: 'Not started',
  working: 'Working',
  waiting: 'Waiting for your answer',
  finished: 'Finished',
  off: 'Not running',
};

export const uid = (): string => crypto.randomUUID();
export const nothing = (): Selection => ({ skills: {}, plugins: {}, folders: {}, servers: {} });

export const folderName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export function newProject(path: string, defaults: Selection = nothing()): Project {
  return { id: uid(), name: folderName(path), path, open: false, defaults, tabs: [], activeTab: null, folders: [] };
}

/** The same list, with one of them in another place. */
export function moved<T extends { id: string }>(list: T[], id: string, to: number): T[] {
  const one = list.find((x) => x.id === id);
  if (!one) return list;
  const rest = list.filter((x) => x !== one);
  return [...rest.slice(0, to), one, ...rest.slice(to)];
}

/** The projects you went to last, open or not. */
export const recentProjects = (projects: Project[], most = 10): Project[] =>
  [...projects].reverse().sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0)).slice(0, most);

/** The first time Armstrong opens: one project, at your home folder. */
export function firstTime(home: string): Saved {
  const project = newProject(home);
  return { panels: { left: true, right: false }, fontSize: 13, activeProject: project.id, pluginFolders: [], projects: [project], sessions: {} };
}

export const samePath = (a: string, b: string): boolean => {
  const plain = (p: string) => p.replace(/[\\/]+$/, '').replaceAll('\\', '/').toLowerCase();
  return plain(a) === plain(b);
};

/** A server that is off in Claude itself stays off: a session can only leave servers out. */
export const isStuck = (addon: Addon, kind: AddonKind): boolean => kind === 'servers' && !addon.on;

export const isOn = (addon: Addon, kind: AddonKind, ...choices: (Selection | undefined)[]): boolean => {
  if (isStuck(addon, kind)) return false;
  for (const c of choices) {
    const chosen = c?.[kind][addon.key];
    if (chosen !== undefined) return chosen;
  }
  return addon.on;
};

/** `over` on top of `under`. */
export const combine = (under: Selection | undefined, over: Selection | undefined): Selection => ({
  skills: { ...under?.skills, ...over?.skills },
  plugins: { ...under?.plugins, ...over?.plugins },
  folders: { ...under?.folders, ...over?.folders },
  servers: { ...under?.servers, ...over?.servers },
});

/** What an older Armstrong saved, with the kinds of add-on that it did not know yet. */
export const upToDate = (saved: Saved): Saved => ({
  ...saved,
  projects: saved.projects.map((p) => ({ ...p, defaults: combine(p.defaults, undefined) })),
  sessions: Object.fromEntries(Object.entries(saved.sessions).map(([id, k]) => [id, k.addons ? { ...k, addons: combine(k.addons, undefined) } : k])),
});

/** How far the bar behind a session goes: nothing for now, then quickly at first and slower later. A
    month, after which Claude deletes a conversation, ends just before its time. */
export const ageBar = (time: number): number => {
  const hours = (Date.now() - time) / 3_600_000;
  return hours < 1 / 60 ? 0 : Math.round(Math.min(204, 34 + 26 * Math.log(1 + hours)));
};

export function ago(time: number): string {
  const min = Math.floor((Date.now() - time) / 60000);
  if (min < 1) return 'now';
  if (min < 60) return `${min}m`;
  if (min < 60 * 24) return `${Math.floor(min / 60)}h`;
  return `${Math.floor(min / 1440)}d`;
}
