// Makes every icon file from the two drawings in src-tauri/icons/art: npm run icons
// Needs Edge on Windows, or Chrome on a Mac, to draw them.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const icons = path.resolve('src-tauri', 'icons');
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chrome' });
const page = await browser.newPage();
async function draw(name, size) {
  const svg = fs.readFileSync(path.join(icons, 'art', name)).toString('base64');
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0"><img src="data:image/svg+xml;base64,${svg}" width="${size}" height="${size}" style="display:block">`);
  return page.screenshot({ omitBackground: true });
}

// Tauri's own tool makes the Mac file and the larger pictures.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'armstrong-icons-'));
const big = path.join(work, 'big.png');
fs.writeFileSync(big, await draw('icon.svg', 1024));
const tool = path.resolve('node_modules', '@tauri-apps', 'cli', 'tauri.js');
const { status } = spawnSync(process.execPath, [tool, 'icon', big, '--output', work], { stdio: 'inherit' });
if (status) process.exit(status);
for (const file of ['icon.icns', 'icon.png', '128x128.png', '128x128@2x.png']) fs.copyFileSync(path.join(work, file), path.join(icons, file));
fs.rmSync(work, { recursive: true });
fs.writeFileSync(path.join(icons, '32x32.png'), await draw('small.svg', 32));

// The Windows file, with the simple drawing for small sizes. The window itself uses the first one and
// shrinks it, so that is a sharp 64.
const sizes = [[64, 'small.svg'], [16, 'small.svg'], [20, 'small.svg'], [24, 'small.svg'], [32, 'small.svg'], [40, 'small.svg'], [48, 'icon.svg'], [128, 'icon.svg'], [256, 'icon.svg']];
const pictures = [];
for (const [size, name] of sizes) pictures.push(await draw(name, size));
await browser.close();
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let at = head.length;
sizes.forEach(([size], i) => {
  const entry = 6 + 16 * i;
  head.writeUInt8(size % 256, entry);
  head.writeUInt8(size % 256, entry + 1);
  head.writeUInt16LE(1, entry + 4);
  head.writeUInt16LE(32, entry + 6);
  head.writeUInt32LE(pictures[i].length, entry + 8);
  head.writeUInt32LE(at, entry + 12);
  at += pictures[i].length;
});
fs.writeFileSync(path.join(icons, 'icon.ico'), Buffer.concat([head, ...pictures]));
