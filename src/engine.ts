import { Channel, invoke } from '@tauri-apps/api/core';
import type { Addon, Addons, Now, Patch, Project, Saved, Selection, Session } from './model';
import type { AgentWords, Flow } from './flows';
import type { News, Part } from './talk';

export const isMac = navigator.userAgent.includes('Mac');

/* What the screen can ask of the Rust side. Each one matches a command in src-tauri/src/main.rs. */

export interface Opening {
  screen: Saved | null;
  /** How many windows there are. */
  windows: number;
  home: string;
  platform: 'windows' | 'mac';
  claudeFound: boolean;
  /** Where Claude itself looks for global skills. */
  skillsHome: string;
  running: Now;
  /** Set when this run is the automatic check: the folder it may play in. */
  check: string | null;
}

export interface Start {
  sessionId: string;
  copyOf?: string;
  name?: string;
  skillsFolder?: string;
  addons: Selection;
  /** Only to look at what Claude offers: none of your own hooks run. */
  quiet?: boolean;
  /** Only to write down what you say. It can do nothing else. */
  listens?: boolean;
}

export interface Size { cols: number; rows: number }

export const opening = () => invoke<Opening>('opening');
export const save = (patch: Patch) => invoke<void>('save', { patch });
/** Open a project in this window. Nothing comes back when another window has it: that one comes forward. */
export const claimProject = (id: string) => invoke<Project | null>('claim_project', { id });
export const newWindow = () => invoke<void>('new_window');
export const closeWindow = () => invoke<void>('close_window');
export const quit = (report?: string) => invoke<void>('quit', { report });

export function tabOpen(tabId: string, cwd: string, size: Size, claude: Start | null, onData: (bytes: Uint8Array) => void, onNews: (news: News) => void): Promise<number> {
  const screen = new Channel<ArrayBuffer>();
  screen.onmessage = (data) => onData(new Uint8Array(data));
  const news = new Channel<News>();
  news.onmessage = onNews;
  return invoke<number>('tab_open', { tabId, cwd, size, claude, screen, news });
}
export const tabWrite = (tabId: string, data: string) => invoke<void>('tab_write', { tabId, data });
/** Hold Space down there, or let it go. */
export const tabHold = (tabId: string, down: boolean) => invoke<void>('tab_hold', { tabId, down });
export const tabDrawn = (tabId: string, run: number, bytes: number) => invoke<void>('tab_drawn', { tabId, run, bytes });
export const tabResize = (tabId: string, size: Size) => invoke<void>('tab_resize', { tabId, size });
export const tabClose = (tabId: string) => invoke<void>('tab_close', { tabId });

/** Your yes to something that Claude asked, with your answers if it asked for those. */
export const allow = (ask: number, input: unknown = null) => invoke<void>('allow', { ask, input });
/** A question was answered in Claude's own terminal. */
export const letGo = (ask: number) => invoke<void>('let_go', { ask });

/** The end of a conversation, what was added since, or the part before a place in its file. Null when it has no file yet. */
export const talkRead = (id: string, where: { since?: number; before?: number } = {}) => invoke<Part | null>('talk_read', { id, ...where });
/** How a run of a workflow goes. `task` is the start of it that is meant, and `since` when that was. */
export const workflow = (id: string, run: string, task: string, since: number) => invoke<Flow | null>('workflow', { id, run, task, since });
export const workflowAgent = (id: string, run: string, agent: string) => invoke<AgentWords | null>('workflow_agent', { id, run, agent });
export const talkPicture = (id: string, at: number, nth: number) => invoke<string | null>('talk_picture', { id, at, nth });
/** What you typed to Claude in this project before, oldest first. */
export const typedBefore = (cwd: string) => invoke<string[]>('typed_before', { cwd });
export const claudeVersion = () => invoke<string | null>('claude_version');
/** What each of Claude's commands can be given, as Claude describes it. */
/** What a command can be given, and its other names. */
export interface Extra { hint: string; also: string[] }
export const commandHints = (cwd: string) => invoke<Record<string, Extra>>('command_hints', { cwd });

/** What a second Claude, out of sight, makes of what you said out loud. Structure is null when it answered in another form. */
export interface Shaped { structure: string | null; prompt: string }
export const recite = (run: string, cwd: string, start: Start, ask: { said: string; draft: string }) => invoke<Shaped>('recite', { run, cwd, start, ask });
export const reciteStop = (run: string) => invoke<void>('recite_stop', { run });

/** Where a link, or a short Windows name such as `RUNNER~1`, really leads. Claude names files by that. */
export const realFolder = (path: string) => invoke<string | null>('real_folder', { path });
/** Folders end in a slash. */
export const projectFiles = (cwd: string) => invoke<string[]>('project_files', { cwd });
export const folders = (path: string) => invoke<string[]>('folders', { path });
/** Writes a pasted picture to a file, because Claude takes pictures by their place, and says where. */
export const keepPicture = async (picture: Blob) =>
  invoke<string>('keep_picture', new Uint8Array(await picture.arrayBuffer()), { headers: { kind: picture.type.replace('image/', '') } });
export const pickFiles = (title: string, start?: string) => invoke<string[]>('pick_files', { title, start });

/** About how many lines a conversation takes on a screen this wide. */
export const sessionLines = (id: string, cols: number) => invoke<number>('session_lines', { id, cols });
/** On a Mac, Claude writes é as one letter, while a folder's own name may hold it as two. */
export const listSessions = (cwd: string) => invoke<Session[]>('list_sessions', { cwd: isMac ? cwd.normalize('NFC') : cwd });
export const sessionExists = (id: string) => invoke<boolean>('session_exists', { id });
export const renameSession = (id: string, title: string) => invoke<void>('rename_session', { id, title });
export const removeSession = (id: string) => invoke<void>('remove_session', { id });

export const listAddons = (cwd: string, folders: string[], skillsFolder?: string) => invoke<Addons>('list_addons', { cwd, folders, skillsFolder });
/** How many skills are in a folder. Fails with the reason when it cannot be used. */
export const lookInSkillsFolder = (path: string) => invoke<number>('look_in_skills_folder', { path });
/** The folder through which Claude gets to your skills, and whether you told Claude that you trust it. */
export const skillsWayIn = (path: string) => invoke<{ path: string; trusted: boolean } | null>('skills_way_in', { path });
export const readPluginFolder = (path: string) => invoke<Addon>('read_plugin_folder', { path });

export const missing = (paths: string[]) => invoke<string[]>('missing', { paths });
export const pickFolder = (title: string, start?: string) => invoke<string | null>('pick_folder', { title, start });
export const openLink = (url: string) => invoke<void>('open_link', { url });
