import { Channel, invoke } from '@tauri-apps/api/core';
import type { Addon, Addons, Now, Patch, Project, Saved, Selection, Session } from './model';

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
}

export interface Size { cols: number; rows: number }

export const opening = () => invoke<Opening>('opening');
export const save = (patch: Patch) => invoke<void>('save', { patch });
/** Open a project in this window. Nothing comes back when another window has it: that one comes forward. */
export const claimProject = (id: string) => invoke<Project | null>('claim_project', { id });
export const newWindow = () => invoke<void>('new_window');
export const closeWindow = () => invoke<void>('close_window');
export const quit = (report?: string) => invoke<void>('quit', { report });

export function tabOpen(tabId: string, cwd: string, size: Size, claude: Start | null, onData: (bytes: Uint8Array) => void): Promise<number> {
  const screen = new Channel<ArrayBuffer>();
  screen.onmessage = (data) => onData(new Uint8Array(data));
  return invoke<number>('tab_open', { tabId, cwd, size, claude, screen });
}
export const tabWrite = (tabId: string, data: string) => invoke<void>('tab_write', { tabId, data });
export const tabDrawn = (tabId: string, run: number, bytes: number) => invoke<void>('tab_drawn', { tabId, run, bytes });
export const tabResize = (tabId: string, size: Size) => invoke<void>('tab_resize', { tabId, size });
export const tabClose = (tabId: string) => invoke<void>('tab_close', { tabId });

/** On a Mac, Claude writes é as one letter, while a folder's own name may hold it as two. */
/** About how many lines a conversation takes on a screen this wide. */
export const sessionLines = (id: string, cols: number) => invoke<number>('session_lines', { id, cols });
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
