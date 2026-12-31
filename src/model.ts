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
  startedAt: number;
  tabId: string | null;
  /** It runs in the background, under this number. */
  jobId: string | null;
  /** The tab in which it went to the background, when something else runs there now. */
  behind: string | null;
  /** The session it was before it went to the background. */
  was: string | null;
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
  /** The window it is open in. */
  window?: string | null;
  /** When you last went to it. */
  usedAt?: number;
  /** Taken off the list of recent projects. Opening it puts it back. */
  unlisted?: boolean;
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

/** Everything that comes back next time. Panels, text size and `activeProject` are this window's own. */
export interface Saved {
  panels: { left: boolean; right: boolean };
  fontSize: number;
  activeProject: string | null;
  pluginFolders: string[];
  /** Your global skills, when they are not in Claude's own folder. */
  skillsFolder?: string;
  /** The ticks of the project you added last. The next one begins with them. */
  lastChoice?: Selection;
  projects: Project[];
  sessions: Record<string, Known>;
}

/** What changed, for the other windows and for the file. Only the parts that are different. */
export interface Patch {
  view?: Pick<Saved, 'panels' | 'fontSize' | 'activeProject'>;
  /** Null takes one away. */
  shared?: { pluginFolders?: string[]; skillsFolder?: string | null; lastChoice?: Selection };
  /** The changed fields of each changed project, and all fields of a new one. */
  projects?: (Partial<Project> & { id: string })[];
  /** The projects of one window, from left to right. */
  order?: string[];
  gone?: string[];
  /** Whole sessions. Null takes one away. */
  sessions?: Record<string, Known | null>;
  /** How many windows there are now. */
  windows?: number;
}

/** Everything here is replaced and never changed in place, so what is the same object is the same. */
export function difference(from: Saved, to: Saved, isHere: (p: Project) => boolean): Patch | null {
  const patch: Patch = {};
  const { panels, fontSize, activeProject } = to;
  if (panels !== from.panels || fontSize !== from.fontSize || activeProject !== from.activeProject) patch.view = { panels, fontSize, activeProject };
  if (to.pluginFolders !== from.pluginFolders) patch.shared = { pluginFolders: to.pluginFolders };
  if (to.skillsFolder !== from.skillsFolder) patch.shared = { ...patch.shared, skillsFolder: to.skillsFolder ?? null };
  if (to.lastChoice !== from.lastChoice) patch.shared = { ...patch.shared, lastChoice: to.lastChoice };
  if (to.projects !== from.projects) {
    patch.projects = to.projects.flatMap((p) => {
      const before = from.projects.find((x) => x.id === p.id);
      if (!before) return [p];
      const fields = Object.entries(p).filter(([key, value]) => before[key as keyof Project] !== value);
      return fields.length ? [{ ...Object.fromEntries(fields), id: p.id }] : [];
    });
    patch.order = to.projects.filter(isHere).map((p) => p.id);
    patch.gone = from.projects.filter((p) => !to.projects.some((x) => x.id === p.id)).map((p) => p.id);
  }
  if (to.sessions !== from.sessions) {
    const changed = Object.entries(to.sessions).filter(([id, known]) => from.sessions[id] !== known);
    const gone = Object.keys(from.sessions).filter((id) => !to.sessions[id]).map((id) => [id, null]);
    patch.sessions = Object.fromEntries([...changed, ...gone]);
  }
  return Object.keys(patch).length ? patch : null;
}

/** The same as `apply` in `state.rs`. */
export function apply(s: Saved, { view, shared, projects = [], order = [], gone = [], sessions = {} }: Patch): Saved {
  const next: Saved = { ...s, ...view };
  if (shared?.pluginFolders) next.pluginFolders = shared.pluginFolders;
  if (shared && 'skillsFolder' in shared) next.skillsFolder = shared.skillsFolder ?? undefined;
  if (shared?.lastChoice) next.lastChoice = shared.lastChoice;
  if (projects.length || order.length || gone.length) {
    const all = s.projects.filter((p) => !gone.includes(p.id)).map((p) => {
      const changed = projects.find((x) => x.id === p.id);
      return changed ? { ...p, ...changed } : p;
    });
    for (const p of projects) if (!s.projects.some((x) => x.id === p.id)) all.push(p as Project);
    // They change places among themselves. The other projects stay where they are.
    const sorted = order.flatMap((id) => all.find((p) => p.id === id) ?? []);
    next.projects = all.map((p) => (order.includes(p.id) ? sorted.shift()! : p));
  }
  if (Object.keys(sessions).length) {
    next.sessions = Object.fromEntries(Object.entries({ ...s.sessions, ...sessions }).filter((e): e is [string, Known] => e[1] !== null));
  }
  return next;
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
  projects.filter((p) => p.open || !p.unlisted).reverse().sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0)).slice(0, most);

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

/** Without the choices about what is not in this list, such as a skill that only another project has. */
export const only = (choice: Selection, all: Addons): Selection => {
  const of = (kind: AddonKind) => Object.fromEntries(Object.entries(choice[kind]).filter(([key]) => all[kind].some((a) => a.key === key)));
  return { skills: of('skills'), plugins: of('plugins'), folders: of('folders'), servers: of('servers') };
};

/** What an older Armstrong saved, with the kinds of add-on that it did not know yet. */
export const projectUpToDate = (p: Project): Project => ({ ...p, defaults: combine(p.defaults, undefined) });
export const upToDate = (saved: Saved): Saved => ({
  ...saved,
  ...(saved.lastChoice && { lastChoice: combine(saved.lastChoice, undefined) }),
  projects: saved.projects.map(projectUpToDate),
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
