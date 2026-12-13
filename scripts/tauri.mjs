// Runs the Tauri tool, with build files outside this folder: there are thousands, and OneDrive or
// iCloud would try to sync them all.
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

export function buildEnv() {
  if (process.env.CARGO_TARGET_DIR || process.env.CI) return process.env;
  const base = process.platform === 'win32' ? process.env.LOCALAPPDATA : path.join(os.homedir(), 'Library', 'Caches');
  return { ...process.env, CARGO_TARGET_DIR: path.join(base, 'Armstrong-build') };
}

export const targetDir = () => buildEnv().CARGO_TARGET_DIR ?? path.resolve('src-tauri', 'target');

if (process.argv[1] === import.meta.filename) {
  const tool = path.resolve('node_modules', '@tauri-apps', 'cli', 'tauri.js');
  const { status } = spawnSync(process.execPath, [tool, ...process.argv.slice(2)], { stdio: 'inherit', env: buildEnv() });
  process.exit(status ?? 1);
}
