// Everything that can be checked without opening the window.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { notesOf } from './notes.mjs';
import { buildEnv } from './tauri.mjs';

const run = (cmd, args, cwd) => {
  const { status } = spawnSync(cmd, args, { stdio: 'inherit', cwd, env: buildEnv() });
  if (status) process.exit(status);
};

const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
if (!fs.readFileSync('FEATURES.md', 'utf8').includes(`**Version ${version}`)) {
  console.error(`FEATURES.md does not say it is about version ${version}. Update it with the change.`);
  process.exit(1);
}
notesOf(version); // It stops here when the release page would have nothing to say.
run(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit']);
// Tauri wants the built screen to exist, even for tests.
fs.mkdirSync('dist', { recursive: true });
run('cargo', ['test', '--locked'], 'src-tauri');
