import { getVersion } from '@tauri-apps/api/app';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { useSyncExternalStore } from 'react';
import * as engine from './engine';
import {
  apply, combine, difference, firstTime, folderName, moved, newProject, nothing, projectUpToDate, samePath, uid, upToDate,
  type Addon, type AddonKind, type Addons, type Folder, type Known, type Live, type Now, type Patch, type Project, type Saved, type Selection, type Session, type Status, type Tab,
} from './model';
import { dropRecite, forgetRecite, saveRecites } from './recite';
import { dropTalk, talkFor } from './talk';
import { allScreens, dropScreen, findScreen, screenFor } from './terminals';

/* Everything the screen shows, and everything that can be done to it. */

/** How a tab's shell is doing. A tab that is not in the list has not been started this time. */
export type Run =
  | { state: 'starting' }
  /** With the global skills folder it was started with. */
  | { state: 'open'; skillsFolder?: string }
  /** Not started, and why. */
  | { state: 'elsewhere' | 'gone' }
  | { state: 'failed'; why: string };

export interface Question {
  title: string;
  text: string;
  yes: string;
  no?: string;
  danger?: boolean;
  answer: (yes: boolean) => void;
}

export interface State {
  saved: Saved;
  /** How many windows Armstrong has. */
  windows: number;
  home: string;
  version: string;
  claudeFound: boolean;
  skillsHome: string;
  running: Live[];
  /** Tabs whose shell shows its prompt: Claude was left, or never started. */
  prompts: string[];
  runs: Record<string, Run>;
  lists: Record<string, Session[]>;
  addons: Record<string, Addons>;
  /** Boxes ticked in a tab and not saved yet. */
  ticks: Record<string, Selection>;
  /** Tabs that restart as soon as Claude has finished its reply. */
  queued: string[];
  /** Project folders that are not there any more. */
  missing: string[];
  notice: string | null;
  question: Question | null;
}

let state: State | null = null;
const listeners = new Set<() => void>();
let saving: ReturnType<typeof setTimeout> | undefined;

const here = getCurrentWebviewWindow();

export const now = (): State => {
  if (!state) throw new Error('Armstrong has not opened yet');
  return state;
};

export const useStore = (): State | null =>
  useSyncExternalStore((fn) => (listeners.add(fn), () => listeners.delete(fn)), () => state);

function set(next: Partial<State>): void {
  const before = now();
  state = { ...before, ...next };
  if (state.saved !== before.saved) {
    clearTimeout(saving);
    saving = setTimeout(() => void saveNow(), 250);
  }
  listeners.forEach((fn) => fn());
}

/** What the Rust side has. It tells the other windows what changed here, and this one what changed there. */
let sent: Saved;
let sending: Promise<void> = Promise.resolve();

export function saveNow(): Promise<void> {
  clearTimeout(saving);
  saveRecites();
  const { saved } = now();
  const patch = difference(sent, saved, isHere);
  if (patch) {
    sent = saved;
    // One after the other, so that they arrive in order.
    sending = sending.then(() => engine.save(patch)).catch((e: unknown) => notice(String(e)));
  }
  return sending;
}

/** Something changed outside this window. What was changed here and not sent yet stays. */
function take(patch: Patch): void {
  const unsent = difference(sent, now().saved, isHere);
  sent = apply(sent, patch);
  set({ saved: unsent ? apply(sent, unsent) : sent, windows: patch.windows ?? now().windows });
}

function onChanged(patch: Patch): void {
  // A project that is open here only changes here, so this is late news from the window it was in before.
  // Except for a plugin folder that was dropped: that leaves the defaults of every project.
  const projects = patch.projects?.flatMap((p) => {
    const mine = now().saved.projects.some((x) => x.id === p.id && isHere(x));
    return !mine ? [p] : p.defaults ? [{ id: p.id, defaults: p.defaults }] : [];
  });
  take({ ...patch, projects });
  if (Object.keys(patch.shared ?? {}).length) void refreshAddons(true);
}

export const notice = (text: string | null): void => set({ notice: text });

export const ask = (q: Omit<Question, 'answer'>): Promise<boolean> =>
  new Promise((resolve) => set({ question: { ...q, answer: (yes) => { set({ question: null }); resolve(yes); } } }));

/* ---------- Small changes to what is saved ---------- */

const change = (fn: (s: Saved) => Saved): void => set({ saved: fn(now().saved) });

const changeProject = (id: string, fn: (p: Project) => Project): void =>
  change((s) => ({ ...s, projects: s.projects.map((p) => (p.id === id ? fn(p) : p)) }));

const changeKnown = (sessionId: string, next: Partial<Known>): void =>
  change((s) => ({ ...s, sessions: { ...s.sessions, [sessionId]: { ...(s.sessions[sessionId] ?? { title: '' }), ...next } } }));

const without = <T,>(all: Record<string, T>, key: string): Record<string, T> => {
  const { [key]: _, ...rest } = all;
  return rest;
};

const setRun = (tabId: string, run: Run | null): void =>
  set({ runs: run ? { ...now().runs, [tabId]: run } : without(now().runs, tabId) });

/* ---------- Questions about now ---------- */

/** Open in this window. A project is never open in two. */
export const isHere = (p: Project): boolean => p.open && p.window === here.label;
export const isAway = (p: Project): boolean => p.open && p.window !== here.label;
export const projectsHere = (s: State): Project[] => s.saved.projects.filter(isHere);
export const activeProject = (s: State): Project | undefined =>
  s.saved.projects.find((p) => p.id === s.saved.activeProject && isHere(p));
export const activeTab = (p: Project | undefined): Tab | undefined => p?.tabs.find((t) => t.id === p.activeTab);
const homeOf = (tabId: string): { project: Project; tab: Tab } | undefined => {
  for (const project of now().saved.projects) {
    const tab = project.tabs.find((t) => t.id === tabId);
    if (tab) return { project, tab };
  }
  return undefined;
};
export const liveIn = (s: State, tabId: string): Live | undefined => s.running.find((l) => l.tabId === tabId);
const elsewhere = (s: State, sessionId: string): boolean =>
  s.running.some((l) => l.sessionId === sessionId && l.tabId === null);

/** Claude names a new session after its folder until it has read the first message. */
const ownName = (l: Live | undefined): string | null => (l?.nameSource === 'auto' || l?.nameSource === 'user' ? l.name : null);

export function titleOf(s: State, sessionId: string): string {
  const known = s.saved.sessions[sessionId];
  const live = s.running.find((l) => l.sessionId === sessionId);
  const listed = Object.values(s.lists).flat().find((x) => x.id === sessionId)?.title;
  if (known?.renamedAt && (live ? !(live.nameSince && live.nameSince > known.renamedAt) : !listed)) return known.title;
  return ownName(live) || listed || known?.title || 'New session';
}

const status = (live: Live | undefined, started: boolean | undefined): Status => {
  if (live) return live.status === 'busy' ? 'working' : live.status === 'waiting' ? 'waiting' : started ? 'finished' : 'new';
  return started ? 'off' : 'new';
};
export const statusOfTab = (s: State, tab: Tab): Status => status(liveIn(s, tab.id), s.saved.sessions[tab.sessionId]?.started);
export const statusOfSession = (s: State, id: string): Status => status(s.running.find((l) => l.sessionId === id), true);

/** Closing this tab would cut a reply off, here or in what it has in the background. */
const isBusy = (s: State, tab: Tab): boolean =>
  statusOfTab(s, tab) === 'working' || s.running.some((l) => l.behind === tab.id && l.status === 'busy');

/* ---------- Starting, stopping ---------- */

/** Start the tab's shell, unless it already runs. Called when the tab is on the screen. */
export async function startTab(tabId: string, how: 'claude' | 'copy' = 'claude'): Promise<void> {
  const found = homeOf(tabId);
  const run = now().runs[tabId];
  if (!found || run?.state === 'open' || run?.state === 'starting') return;
  if (now().missing.includes(found.project.path)) return;
  const { project } = found;
  let { tab } = found;

  if (how === 'copy') {
    const known = now().saved.sessions[tab.sessionId];
    const copy: Tab = { id: tab.id, sessionId: uid(), copyOf: tab.sessionId };
    const title = titleOf(now(), tab.sessionId);
    changeProject(project.id, (p) => ({ ...p, tabs: p.tabs.map((t) => (t.id === tabId ? copy : t)) }));
    changeKnown(copy.sessionId, { title: `${title} (copy)`, addons: known?.addons });
    tab = copy;
  } else if (elsewhere(now(), tab.sessionId)) {
    setRun(tabId, { state: 'elsewhere' });
    return;
  }

  setRun(tabId, { state: 'starting' });
  try {
    const known = now().saved.sessions[tab.sessionId];
    if (known?.started && !(await engine.sessionExists(tab.sessionId))) {
      setRun(tabId, { state: 'gone' });
      return;
    }
    const { skillsFolder } = now().saved;
    const start: engine.Start = { sessionId: tab.sessionId, skillsFolder, addons: known?.addons ?? nothing() };
    if (tab.copyOf) start.copyOf = tab.copyOf;
    if (known?.renamedAt) start.name = known.title;
    const screen = screenFor(tabId, now().saved.fontSize);
    const talk = talkFor(tabId);
    screen.onNews = talk.hear;
    screen.onDrawn = talk.drawn;
    talk.restarted();
    await screen.start(project.path, now().claudeFound ? start : null);
    if (!homeOf(tabId)) return void engine.tabClose(tabId); // Closed while it was starting.
    setRun(tabId, { state: 'open', skillsFolder });
  } catch (e) {
    setRun(tabId, { state: 'failed', why: String(e) });
  }
}

/** Close the shell and start a new one that brings the same conversation back. */
export async function restartTab(tabId: string): Promise<void> {
  findScreen(tabId)?.stopped();
  setRun(tabId, { state: 'starting' });
  await engine.tabClose(tabId).catch(() => undefined);
  // What it had in the background has stopped too.
  const { sessionId } = homeOf(tabId)?.tab ?? {};
  set({ running: now().running.filter((l) => l.tabId !== tabId && !(l.jobId && l.sessionId === sessionId)), prompts: now().prompts.filter((t) => t !== tabId) });
  setRun(tabId, null);
  await startTab(tabId);
}

/** A conversation that Claude has deleted: keep the tab, begin again. */
export function startOver(tabId: string): void {
  const found = homeOf(tabId);
  if (!found) return;
  const sessionId = uid();
  changeProject(found.project.id, (p) => ({ ...p, tabs: p.tabs.map((t) => (t.id === tabId ? { id: t.id, sessionId } : t)) }));
  changeKnown(sessionId, { addons: now().saved.sessions[found.tab.sessionId]?.addons });
  setRun(tabId, null);
  void startTab(tabId);
}

function endTab(tabId: string): void {
  findScreen(tabId)?.stopped();
  dropScreen(tabId);
  dropTalk(tabId);
  dropRecite(tabId);
  set({ runs: without(now().runs, tabId), ticks: without(now().ticks, tabId), queued: now().queued.filter((q) => q !== tabId) });
}

/* ---------- Tabs ---------- */

export function newSession(projectId: string): void {
  const tab: Tab = { id: uid(), sessionId: uid() };
  const project = now().saved.projects.find((p) => p.id === projectId);
  if (!project) return;
  changeKnown(tab.sessionId, { addons: project.defaults });
  changeProject(projectId, (p) => ({ ...p, tabs: [...p.tabs, tab], activeTab: tab.id }));
}

export const showTab = (projectId: string, tabId: string): void => changeProject(projectId, (p) => ({ ...p, activeTab: tabId }));

export const moveTab = (projectId: string, tabId: string, to: number): void =>
  changeProject(projectId, (p) => ({ ...p, tabs: moved(p.tabs, tabId, to) }));

/** `to` counts the projects in this window only. The others stay where they are in the list. */
export const moveProject = (id: string, to: number): void =>
  change((s) => {
    const open = moved(s.projects.filter(isHere), id, to);
    return { ...s, projects: s.projects.map((p) => (isHere(p) ? open.shift()! : p)) };
  });

export function openSession(projectId: string, sessionId: string): void {
  const project = now().saved.projects.find((p) => p.id === projectId);
  if (!project) return;
  const open = project.tabs.find((t) => t.sessionId === sessionId);
  if (open) return showTab(projectId, open.id);
  const tab: Tab = { id: uid(), sessionId };
  changeKnown(sessionId, { title: titleOf(now(), sessionId), started: true });
  changeProject(projectId, (p) => ({ ...p, tabs: [...p.tabs, tab], activeTab: tab.id }));
}

export async function closeTab(tabId: string, sure = false): Promise<boolean> {
  const found = homeOf(tabId);
  if (!found) return true;
  if (!sure && isBusy(now(), found.tab)) {
    const yes = await ask({
      title: 'Claude is still working', yes: 'Stop and close', no: 'Keep it open', danger: true,
      text: `“${titleOf(now(), found.tab.sessionId)}” is in the middle of a reply. Closing the tab cuts it off. The rest of the conversation is kept.`,
    });
    if (!yes) return false;
  }
  changeProject(found.project.id, (p) => {
    const at = p.tabs.findIndex((t) => t.id === tabId);
    const tabs = p.tabs.filter((t) => t.id !== tabId);
    return { ...p, tabs, activeTab: p.activeTab === tabId ? tabs[Math.min(at, tabs.length - 1)]?.id ?? null : p.activeTab };
  });
  endTab(tabId);
  await engine.tabClose(tabId).catch(() => undefined);
  return true;
}

/** Next or previous tab, as Ctrl+Tab does. */
export function stepTab(by: 1 | -1): void {
  const p = activeProject(now());
  if (!p?.tabs.length) return;
  const at = p.tabs.findIndex((t) => t.id === p.activeTab);
  const next = p.tabs[(at + by + p.tabs.length) % p.tabs.length];
  if (next) showTab(p.id, next.id);
}

/* ---------- Projects ---------- */

const projectOf = (id: string): Project | undefined => now().saved.projects.find((p) => p.id === id);

/** Counts visits, so that of two quick clicks the last one wins. */
let visits = 0;

/** Ask for a project that is not open here. No means that another window has it, and that one comes forward. */
async function claim(id: string): Promise<boolean> {
  await saveNow(); // It may be new.
  try {
    const project = await engine.claimProject(id);
    if (project) take({ projects: [projectUpToDate(project)] });
    return !!project;
  } catch (e) {
    notice(String(e));
    return false;
  }
}

/**
 * Go to a project, and open it if it was closed. When it opens, or has no tab, its most recent
 * session comes up. A new session is only for a folder that has none. A project that is open in another
 * window is shown there.
 */
export async function showProject(id: string): Promise<void> {
  const visit = ++visits;
  let project = projectOf(id);
  if (!project) return;
  const opening = !isHere(project);
  const away = isAway(project);
  const look = async (p: Project) => (await Promise.all([refreshList(p), refreshMissing([p.path])]))[0][0]?.id;
  let latest = !away && (opening || !project.tabs.length) ? await look(project) : undefined;
  if (visit !== visits) return;
  if (opening && !(await claim(id))) return;
  if (away) latest = await look(project); // That window closed it just now.
  project = projectOf(id);
  if (!project) return;
  changeProject(id, (p) => ({ ...p, usedAt: Date.now(), unlisted: false }));
  if (visit === visits) change((s) => ({ ...s, activeProject: id }));
  if (!now().missing.includes(project.path)) {
    if (latest) openSession(id, latest);
    else if (opening && !project.tabs.length) newSession(id);
  }
  void refresh();
}

/** `lastChoice` is what the next project you add begins with. */
export async function addProject(path: string, defaults: Selection, lastChoice?: Selection): Promise<void> {
  // Another window may have added it while this one was asking.
  const known = now().saved.projects.find((p) => samePath(p.path, path));
  if (known) return showProject(known.id);
  const project = newProject(path, defaults);
  change((s) => ({ ...s, projects: [...s.projects, project], lastChoice: lastChoice ?? s.lastChoice }));
  await showProject(project.id);
}

/** Let the system's own window pick a folder. Gives back its path if Armstrong does not know it yet. */
export async function chooseFolder(): Promise<string | null> {
  const path = await engine.pickFolder('Choose a project folder', activeProject(now())?.path ?? now().home);
  const known = path && now().saved.projects.find((p) => samePath(p.path, path));
  if (!known) return path;
  await showProject(known.id);
  return null;
}

/** Its tabs stop, and come back when the project is opened again. */
export async function closeProject(id: string): Promise<void> {
  const project = now().saved.projects.find((p) => p.id === id);
  if (!project) return;
  const busy = project.tabs.filter((t) => isBusy(now(), t)).length;
  if (busy && !(await ask({
    title: 'Claude is still working', yes: 'Stop and close', no: 'Keep it open', danger: true,
    text: `${busy === 1 ? 'One session' : `${busy} sessions`} in ${project.name} ${busy === 1 ? 'is' : 'are'} in the middle of a reply. Closing the project cuts that off. The conversations are kept.`,
  }))) return;
  const open = projectsHere(now());
  const at = open.findIndex((p) => p.id === id);
  const rest = open.filter((p) => p.id !== id);
  change((s) => ({
    ...s,
    projects: s.projects.map((p) => (p.id === id ? { ...p, open: false, window: null } : p)),
    activeProject: s.activeProject === id ? rest[Math.min(at, rest.length - 1)]?.id ?? null : s.activeProject,
  }));
  void saveNow(); // At once: another window may want to open it.
  await Promise.all(project.tabs.map((t) => { endTab(t.id); return engine.tabClose(t.id).catch(() => undefined); }));
  void refresh();
}

/** Off the list behind +, until it is opened again. Its tabs, folders and settings are kept. */
export const unlistProject = (id: string): void => changeProject(id, (p) => ({ ...p, unlisted: true }));

export const setDefaults = (id: string, defaults: Selection): void => changeProject(id, (p) => ({ ...p, defaults }));

/** The project's folder was moved: point to where it is now. */
export async function findFolder(id: string): Promise<void> {
  const path = await engine.pickFolder('Where is this project now?', now().home);
  if (!path) return;
  // One folder is one project, or it could be open in two windows.
  if (now().saved.projects.some((p) => p.id !== id && samePath(p.path, path))) return notice('That folder already has a project. You can open it with +.');
  changeProject(id, (p) => ({ ...p, path, name: folderName(path) }));
  await refreshMissing();
  await showProject(id);
}

export function forgetProject(id: string): void {
  const rest = now().saved.projects.filter((p) => p.id !== id);
  change((s) => ({ ...s, projects: rest, activeProject: rest.find(isHere)?.id ?? null }));
  void saveNow();
}

/* ---------- Sessions ---------- */

export async function rename(sessionId: string, title: string): Promise<void> {
  changeKnown(sessionId, { title, renamedAt: Date.now() });
  await engine.renameSession(sessionId, title).catch((e: unknown) => notice(String(e)));
  await refreshList();
}

export async function removeSession(projectId: string, sessionId: string): Promise<void> {
  if (elsewhere(now(), sessionId)) return notice('That session is open in another terminal. Close it there first.');
  const project = now().saved.projects.find((p) => p.id === projectId);
  for (const t of project?.tabs.filter((x) => x.sessionId === sessionId) ?? []) await closeTab(t.id, true);
  try {
    await engine.removeSession(sessionId);
    forgetRecite(sessionId);
    change((s) => ({
      ...s,
      sessions: without(s.sessions, sessionId),
      projects: s.projects.map((p) => ({ ...p, folders: p.folders.map((f) => ({ ...f, sessions: f.sessions.filter((x) => x !== sessionId) })) })),
    }));
  } catch (e) {
    notice(String(e));
  }
  await refreshList();
}

const changeFolders = (projectId: string, fn: (f: Folder[]) => Folder[]): void => changeProject(projectId, (p) => ({ ...p, folders: fn(p.folders) }));

export function moveToFolder(projectId: string, sessionId: string, folderId: string | null): void {
  changeFolders(projectId, (all) => all.map((f) => {
    const rest = f.sessions.filter((x) => x !== sessionId);
    return f.id === folderId ? { ...f, open: true, sessions: [...rest, sessionId] } : { ...f, sessions: rest };
  }));
}
export function addFolder(projectId: string): string {
  const id = uid();
  changeFolders(projectId, (all) => [...all, { id, name: 'New folder', open: true, sessions: [] }]);
  return id;
}
export const changeFolder = (projectId: string, id: string, next: Partial<Folder>): void =>
  changeFolders(projectId, (all) => all.map((f) => (f.id === id ? { ...f, ...next } : f)));
export const deleteFolder = (projectId: string, id: string): void => changeFolders(projectId, (all) => all.filter((f) => f.id !== id));

/* ---------- Plugins, MCP servers and skills ---------- */

export function tick(tab: Tab, kind: AddonKind, addon: Addon, on: boolean): void {
  const s = now();
  const ticks = combine(s.ticks[tab.id], undefined);
  const savedAs = s.saved.sessions[tab.sessionId]?.addons?.[kind][addon.key] ?? addon.on;
  if (on === savedAs) delete ticks[kind][addon.key];
  else ticks[kind][addon.key] = on;
  const any = Object.values(ticks).some((k) => Object.keys(k).length);
  set({ ticks: any ? { ...s.ticks, [tab.id]: ticks } : without(s.ticks, tab.id), queued: any ? s.queued : s.queued.filter((q) => q !== tab.id) });
}

export const undoTicks = (tabId: string): void =>
  set({ ticks: without(now().ticks, tabId), queued: now().queued.filter((q) => q !== tabId) });

/** Claude runs here with another global skills folder than the one chosen now. */
export function hasOldSkills(s: State, tabId: string): boolean {
  const run = s.runs[tabId];
  return run?.state === 'open' && run.skillsFolder !== s.saved.skillsFolder && !!liveIn(s, tabId);
}

/** Leave out the path to go back to Claude's own folder. */
export async function setSkillsFolder(skillsFolder?: string): Promise<void> {
  change((s) => ({ ...s, skillsFolder }));
  await refreshAddons(true);
}

/** Save Selection. A session in the middle of a reply is left alone until it has finished. */
export async function saveSelection(tab: Tab): Promise<void> {
  const st = statusOfTab(now(), tab);
  if (st === 'working' || st === 'waiting') {
    if (!now().queued.includes(tab.id)) set({ queued: [...now().queued, tab.id] });
    return;
  }
  await applySelection(tab.id);
}

async function applySelection(tabId: string): Promise<void> {
  const tab = homeOf(tabId)?.tab;
  const ticks = now().ticks[tabId];
  if (!tab || (!ticks && !hasOldSkills(now(), tabId))) return undoTicks(tabId);
  const runs = !!liveIn(now(), tabId);
  if (runs && (findScreen(tabId)?.unsent ?? 0) > 0) {
    const yes = await ask({
      title: 'You have unsent text', yes: 'Restart anyway', no: 'Not yet',
      text: `Restarting “${titleOf(now(), tab.sessionId)}” clears what you typed and did not send.`,
    });
    if (!yes) return set({ queued: now().queued.filter((q) => q !== tabId) });
  }
  const before = now().saved.sessions[tab.sessionId]?.addons;
  if (ticks) changeKnown(tab.sessionId, { addons: combine(before, ticks) });
  undoTicks(tabId);
  if (!runs) return;
  await restartTab(tabId);
  const run = now().runs[tabId];
  if (ticks && run?.state === 'failed') {
    changeKnown(tab.sessionId, { addons: before });
    notice(`The new selection could not be used, so the old one is back. ${run.why}`);
    await restartTab(tabId);
  }
}

export async function addPluginFolder(): Promise<Addon | null> {
  const path = await engine.pickFolder('Choose a plugin folder', now().home);
  if (!path) return null;
  try {
    const addon = await engine.readPluginFolder(path);
    change((s) => ({ ...s, pluginFolders: s.pluginFolders.some((f) => samePath(f, path)) ? s.pluginFolders : [...s.pluginFolders, path] }));
    await refreshAddons(true);
    return addon;
  } catch (e) {
    notice(String(e));
    return null;
  }
}

/** Off the list, and off in every session and project that had it on. */
export function dropPluginFolder(path: string): void {
  const off = (c: Selection): Selection => (path in c.folders ? { ...c, folders: without(c.folders, path) } : c);
  change((s) => ({
    ...s,
    pluginFolders: s.pluginFolders.filter((f) => f !== path),
    lastChoice: s.lastChoice && off(s.lastChoice),
    projects: s.projects.map((p) => (path in p.defaults.folders ? { ...p, defaults: off(p.defaults) } : p)),
    sessions: Object.fromEntries(Object.entries(s.sessions).map(([id, k]) => [id, k.addons && path in k.addons.folders ? { ...k, addons: off(k.addons) } : k])),
  }));
  void refreshAddons(true);
}

/* ---------- Panels and text size ---------- */

export const showPanel = (side: 'left' | 'right', open: boolean): void => change((s) => ({ ...s, panels: { ...s.panels, [side]: open } }));

export function setFontSize(px: number): void {
  const fontSize = Math.max(8, Math.min(32, px));
  change((s) => ({ ...s, fontSize }));
  for (const screen of allScreens()) screen.setFontSize(fontSize);
}

/* ---------- Keeping up with the world ---------- */

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export async function refreshList(project = activeProject(now())): Promise<Session[]> {
  if (!project) return [];
  const list = await engine.listSessions(project.path).catch(() => null);
  if (!list) return now().lists[project.id] ?? [];
  if (!same(list, now().lists[project.id])) set({ lists: { ...now().lists, [project.id]: list } });
  for (const s of list) {
    const known = now().saved.sessions[s.id];
    if (!known) continue;
    const title = titleOf(now(), s.id);
    // Claude does not know about a name given here while it runs, and may write its own after it.
    if (known.renamedAt && title === known.title && s.title !== known.title) void engine.renameSession(s.id, known.title);
    if (!known.started || title !== known.title) changeKnown(s.id, { started: true, title });
  }
  return list;
}

/** The look at the plugins, MCP servers and skills that is going on. Only the newest one counts. */
let looking: { at: string } | null = null;
export async function refreshAddons(must = false): Promise<void> {
  const project = activeProject(now());
  if (!project || (!must && looking?.at === project.id)) return;
  const look = (looking = { at: project.id });
  const addons = await engine.listAddons(project.path, now().saved.pluginFolders, now().saved.skillsFolder).catch(() => null);
  if (looking !== look) return;
  looking = null;
  if (addons && !same(addons, now().addons[project.id])) set({ addons: { ...now().addons, [project.id]: addons } });
}

/** Looks at the projects in this window, and at `also`: one that is about to open. */
async function refreshMissing(also: string[] = []): Promise<void> {
  const missing = await engine.missing([...projectsHere(now()).map((p) => p.path), ...also]).catch(() => now().missing);
  if (!same(missing, now().missing)) set({ missing });
}

export const refresh = (): Promise<unknown> => Promise.all([refreshMissing(), refreshList(), refreshAddons()]);

/** The same conversation has another id now. Its name, its ticks and its folder go along. */
function goesOn(from: string, to: string): void {
  const known = now().saved.sessions[from];
  changeKnown(to, { ...known });
  change((s) => ({
    ...s,
    projects: s.projects.map((p) => (p.folders.some((f) => f.sessions.includes(from))
      ? { ...p, folders: p.folders.map((f) => ({ ...f, sessions: f.sessions.map((x) => (x === from ? to : x)) })) } : p)),
  }));
  if (known?.renamedAt) void rename(to, known.title);
}

function onRunning({ live: running, prompts }: Now): void {
  set({ running, prompts });
  for (const live of running) {
    if (!live.tabId) continue;
    const found = homeOf(live.tabId);
    if (!found || now().runs[live.tabId]?.state !== 'open') continue;
    if (found.tab.sessionId !== live.sessionId) {
      // /clear or /resume inside Claude moved this tab to another session. In the background it is the same one,
      // under another id.
      const known = now().saved.sessions[found.tab.sessionId];
      if (live.was === found.tab.sessionId) goesOn(live.was, live.sessionId);
      else changeKnown(live.sessionId, { addons: known?.addons });
      changeProject(found.project.id, (p) => ({ ...p, tabs: p.tabs.map((t) => (t.id === live.tabId ? { id: t.id, sessionId: live.sessionId } : t)) }));
    }
  }
  for (const tabId of now().queued) {
    const live = liveIn(now(), tabId);
    if (!live || live.status === 'idle') {
      set({ queued: now().queued.filter((q) => q !== tabId) });
      void applySelection(tabId);
    }
  }
  // A session that was open in another terminal and is free now.
  for (const [tabId, run] of Object.entries(now().runs)) {
    const tab = homeOf(tabId)?.tab;
    if (run.state === 'elsewhere' && tab && !elsewhere(now(), tab.sessionId)) setRun(tabId, null);
  }
  void refreshList();
}

/** The shell itself ended, for example because you typed `exit`. */
function onEnded({ tabId, run }: { tabId: string; run: number }): void {
  if (findScreen(tabId)?.isRun(run)) void closeTab(tabId, true);
}

/* ---------- Windows ---------- */

export async function newWindow(): Promise<void> {
  await saveNow(); // The new one starts with this one's panels and text size.
  await engine.newWindow().catch((e: unknown) => notice(String(e)));
}

/** Nothing is in the middle of a reply in these projects, or you said that it may stop. */
async function mayStop(projects: Project[], yes: string, after: string): Promise<boolean> {
  const s = now();
  const busy = projects.flatMap((p) => p.tabs).filter((t) => isBusy(s, t));
  return !busy.length || ask({
    title: 'Claude is still working', yes, no: 'Keep it open', danger: true,
    text: `${busy.length === 1 ? `“${titleOf(s, busy[0]!.sessionId)}” is` : `${busy.length} sessions are`} in the middle of a reply. Closing cuts that off. ${after}`,
  });
}

/** All windows close, and all of them come back next time. */
export async function closeAll(): Promise<void> {
  if (!(await mayStop(now().saved.projects.filter((p) => p.open), 'Close Armstrong', 'Everything else comes back next time.'))) return;
  await saveNow();
  await engine.quit();
}

/** The X of this window. With other windows open you are done with this one. Alone, it is Armstrong itself. */
async function onCloseAsked(): Promise<void> {
  if (now().windows < 2) return closeAll();
  if (!(await mayStop(projectsHere(now()), 'Close window', 'The conversations are kept.'))) return;
  await saveNow();
  await engine.closeWindow();
}

export async function open(): Promise<engine.Opening> {
  const [start, version] = await Promise.all([engine.opening(), getVersion()]);
  state = {
    saved: start.screen ? upToDate(start.screen) : firstTime(start.home), windows: start.windows,
    home: start.home, version, claudeFound: start.claudeFound, skillsHome: start.skillsHome, running: start.running.live, prompts: start.running.prompts,
    runs: {}, lists: {}, addons: {}, ticks: {}, queued: [], missing: [], notice: null, question: null,
  };
  // The first time, the Rust side has nothing yet.
  sent = start.screen ? state.saved : { ...state.saved, panels: { ...state.saved.panels }, pluginFolders: [], projects: [], sessions: {} };
  // Only what is meant for this window, or for all of them.
  await Promise.all([
    here.listen<Patch>('changed', (e) => onChanged(e.payload)),
    here.listen<string>('show-project', (e) => void showProject(e.payload)),
    here.listen<Now>('running', (e) => onRunning(e.payload)),
    here.listen<{ tabId: string; run: number }>('tab-ended', (e) => onEnded(e.payload)),
    here.listen('close-asked', () => void onCloseAsked()),
    here.listen('quit-asked', () => void closeAll()),
  ]);
  await refreshMissing();
  if (!start.screen) await showProject(now().saved.activeProject!);
  listeners.forEach((fn) => fn());
  void refresh();
  setInterval(() => document.visibilityState === 'visible' && void Promise.all([refreshList(), refreshAddons()]), 4000);
  window.addEventListener('focus', () => void refresh());
  return start;
}
