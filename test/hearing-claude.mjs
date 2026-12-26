// The stand-in once more, as a Claude that writes down what you say while Space is held. There is no microphone here:
// it "hears" the same words each time. The second time it stops by itself in the middle, and the fourth time it hears nothing.
import fs from 'node:fs';
import path from 'node:path';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function hear({ root }) {
  const out = process.stdout;
  let words = '';
  let sure = false;
  let sign = '';
  let typed = ''; // What a held key types before it is known to be held.
  let state = null; // 'on' while it listens
  let last = 0;
  let quick = 0;

  const draw = () => {
    const wide = out.columns - 3;
    const lines = [];
    for (const word of words.split(' ')) {
      if (lines.length && `${lines.at(-1)} ${word}`.length <= wide - 1) lines[lines.length - 1] += ` ${word}`;
      else lines.push(word);
    }
    const grey = (l) => (sure || !l ? l : `\x1b[38;2;168;168;168m${l}\x1b[m`);
    const rows = [' ▐▛███▛█   Claude Code v9.9.9', '▝▜██████▀  Haiku 5.5 · Claude Max', '', '─'.repeat(out.columns - 1),
      ...(words || typed || state === 'on' ? lines.map((l, i) => `${i ? ' ' : '❯'} ${typed}${grey(l)}`) : ['❯ \x1b[2mTry "fix the tests"\x1b[22m']),
      '─'.repeat(out.columns - 1), `  ⏸ manual mode on · ? for shortcuts${' '.repeat(40)}${sign}`];
    out.write(`\x1b[?2026h${rows.map((r, i) => `\x1b[${i + 1};1H\x1b[2K${r}`).join('')}\x1b[J\x1b[?2026l`);
  };

  async function listen() {
    state = 'on';
    typed = '';
    const count = path.join(root, 'heard.count');
    const time = (fs.existsSync(count) ? Number(fs.readFileSync(count, 'utf8')) : 0) + 1;
    fs.writeFileSync(count, String(time));
    sign = 'listening…';
    draw();
    const all = time === 4 ? [] : `um time ${time} so ${'the quick brown fox and then '.repeat(12)}the end ${time}`.split(' ');
    for (const word of all) {
      await wait(12);
      if (state !== 'on') break;
      words = `${words} ${word}`.trim();
      draw();
      if (time === 2 && words.length > 60) { sure = true; sign = 'dictation stopped: lost the connection'; state = 'off'; return draw(); }
    }
    while (state === 'on') await wait(20);
    sign = 'Transcribing…';
    draw();
    await wait(200);
    sure = true;
    sign = words ? '' : 'No audio detected from microphone';
    words = words && `${words}.`;
    state = 'off';
    draw();
  }

  // Longer than the real one waits: on a slow computer, the keys come with long gaps between them.
  setInterval(() => { if (state === 'on' && Date.now() - last > 900) state = 'ends'; }, 50);
  process.stdin.setRawMode?.(true);
  process.stdin.on('data', (data) => {
    if (data.includes(3)) process.exit();
    if (String(data).includes('\r')) words = 'IT WAS SENT'; // This must never come.
    if (!/^ +$/.test(String(data))) return;
    // A slow computer hands over the keys late, and more of them at once.
    quick = (Date.now() - last < 700 ? quick : 0) + data.length;
    last = Date.now();
    if (state) return;
    if (quick >= 6) return void listen();
    typed = ' '.repeat(Math.min(quick, 2));
    sign = quick > 2 ? 'keep holding…' : '';
    draw();
  });
  draw();
}
