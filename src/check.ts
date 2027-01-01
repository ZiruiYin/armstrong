import { emit, emitTo } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { readAgain, reading } from './check-reading';
import { words } from './check-words';
import { Defaults } from './Dialogs';
import * as engine from './engine';
import { ageBar, apply, difference, newProject, nothing, recentProjects, type Saved, type Tab } from './model';
import * as store from './store';
import { talkFor } from './talk';
import { allScreens, findScreen, type Screen } from './terminals';

/* The automatic check. It runs inside the real window, on Windows and on Mac, with a stand-in for
   Claude. `node test/app.mjs` starts it twice: the second time everything has to be back. These look at the
   real terminal. The reading view has a check of its own, in check-reading.ts. */

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until(what: string, fn: () => unknown, ms = 20_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) {
    if (fn()) return;
    // Nobody is there to answer. A question that was not expected is a mistake.
    const q = store.now().question;
    if (q) throw new Error(`Asked “${q.title}” while waiting for: ${what}`);
  }
  const { runs, prompts, running } = store.now();
  const screens = [...allScreens()].map((s) => `${s.tabId}${s.tabId === tab()?.id ? ' (in front)' : ''}:\n${s.text().trim().slice(-1500)}`);
  throw new Error(`Waited for: ${what}\nScroll bar: ${findScreen(tab()?.id)?.bar.belief()}\n${JSON.stringify({ runs, prompts, running })}\n${screens.join('\n')}`);
}

export const project = () => store.activeProject(store.now())!;
export const tab = (): Tab | undefined => store.activeTab(project());
const text = () => (findScreen(tab()?.id)?.text() ?? '').replace(/\s+/g, ' ');
// Long words are cut at the edge of the terminal, so compare without spaces.
const shows = (word: string) => text().replaceAll(' ', '').includes(word.replaceAll(' ', ''));
const type = (line: string) => findScreen(tab()!.id)!.type(`${line}\r`);
const status = () => store.statusOfTab(store.now(), tab()!);
const title = () => store.titleOf(store.now(), tab()!.sessionId);
const on = (q: string) => document.querySelector(q);
const button = (word: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === word);
const press = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click();
/** Put text in a field as typing does. React does not hear a plain change of `value`. */
function fill(field: HTMLInputElement, text: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Ctrl, or Command on a Mac. */
const main = engine.isMac ? 'Meta' : 'Control';
const keyIs = (kind: string, key: string, held: boolean) => (document.activeElement ?? window).dispatchEvent(
  new KeyboardEvent(kind, { key, ctrlKey: held && !engine.isMac, metaKey: held && engine.isMac, bubbles: true, cancelable: true }));
const numbers = () => [...document.querySelectorAll('.project-tab kbd')].map((k) => k.textContent).join();

/** Press, let the program ask for the mouse again, move, let go. The program must hear the move. */
async function dragging(screen: Screen): Promise<void> {
  const { term } = screen;
  const ask = (modes: string) => new Promise<void>((r) => term.write(modes, r));
  const reports: string[] = [];
  const heard = term.onData((data) => reports.push(data));
  screen['open'] = false; // The shell does not need to hear this.
  const all = '\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h';
  await ask(all);
  const el = term.element!.querySelector('.xterm-screen')!;
  const at = el.getBoundingClientRect();
  const mouse = (kind: string, x: number, buttons: number) =>
    el.dispatchEvent(new MouseEvent(kind, { clientX: at.x + x, clientY: at.y + 30, buttons, bubbles: true, cancelable: true }));
  mouse('mousedown', 40, 1);
  await ask(all);
  mouse('mousemove', 140, 1);
  mouse('mouseup', 140, 0);
  await ask('\x1b[?1003l\x1b[?1002l\x1b[?1000l\x1b[?1006l');
  screen['open'] = true;
  heard.dispose();
  if (!reports.some((r) => r.startsWith('\x1b[<32;'))) throw new Error(`The drag was lost: ${JSON.stringify(reports)}`);
}

/** Take a tab by its name and let go of it over another one. With `escape`, change your mind first. */
async function dragTab(tabId: string, overId: string, escape = false): Promise<void> {
  const el = (id: string) => document.querySelector<HTMLElement>(`[data-tab="${id}"]`)!;
  const middle = (id: string) => { const r = el(id).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
  const [from, to] = [middle(tabId), middle(overId)];
  const point = (kind: string, x: number, on: EventTarget = window) =>
    on.dispatchEvent(new PointerEvent(kind, { clientX: x, clientY: from.y, button: 0, bubbles: true, cancelable: true }));
  const name = el(tabId).querySelector('button')!;
  point('pointerdown', from.x, name);
  for (let i = 1; i <= 8; i++) {
    point('pointermove', from.x + ((to.x - from.x) * i) / 8);
    await wait(10);
  }
  if (escape) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  point('pointerup', to.x, name);
  name.click(); // A browser sends this after letting go. It must not switch to the tab.
  await wait(50);
  if (el(tabId).style.transform || on('[data-dragged]')) throw new Error('The tab is still lifted');
}

/** Drag the scroll bar's thumb to a place from 0 to 1, and let go. */
async function dragBar(to: number): Promise<void> {
  const bar = document.querySelector<HTMLElement>('.scroll-bar')!;
  const track = bar.getBoundingClientRect();
  const thumb = bar.firstElementChild!.getBoundingClientRect();
  const from = thumb.y + thumb.height / 2;
  const end = track.y + thumb.height / 2 + to * (track.height - thumb.height);
  const point = (kind: string, y: number) =>
    bar.dispatchEvent(new PointerEvent(kind, { clientX: thumb.x + 2, clientY: y, button: 0, bubbles: true, cancelable: true }));
  bar.setPointerCapture = () => undefined; // There is no real pointer to hold.
  point('pointerdown', from);
  for (let i = 1; i <= 5; i++) {
    point('pointermove', from + ((end - from) * i) / 5);
    await wait(10);
  }
  point('lostpointercapture', end);
}

async function first(folder: string, done: (what: string) => void): Promise<void> {
  if (on('.version')?.textContent !== `v${store.now().version}`) throw new Error('No version at the top right');
  const right = on('.version')!.getBoundingClientRect().right;
  if (window.innerWidth - right > 4) throw new Error('The version is not at the right edge');
  done('shows the version at the top right');
  await until('its own letters', () => [...document.fonts].some((f) => f.family === 'Commissioner' && f.status === 'loaded'));
  done('loads its own letters');

  if (talkFor(tab()!.id).way !== 'reading') throw new Error('It should begin with the reading view');
  talkFor(tab()!.id).setWay('terminal');
  // The first start loads PowerShell and Node from the disk, which on a busy computer can take long.
  await until('a new session in the home folder', () => shows('STAND-IN ready: new') && status() === 'new', 60_000);
  done('opens at the home folder with one session');

  await store.addProject(`${folder}/project one`, nothing());
  await until('a session in the new project', () => shows('STAND-IN ready: new'));
  type('hello');
  await until('an answer', () => shows('ANSWER to hello'));
  await until('its title', () => title() === 'About hello' && status() === 'finished');
  done('runs a session, lists it and shows its title');

  // One letter at a time, as fast as it goes, the way typing arrives.
  for (const c of `count ${'abcdefghij'.repeat(200)}`) findScreen(tab()!.id)!.type(c);
  type('');
  await until('all 2000 letters', () => shows('COUNTED 2000 in order'), 90_000);
  done('loses no letters when typing fast');

  await dragging(findScreen(tab()!.id)!);
  done('keeps a mouse drag when Claude asks for the mouse again');

  const id = tab()!.sessionId;
  await store.rename(id, 'My name');
  await until('the new name in the list', () => store.now().lists[project().id]?.[0]?.title === 'My name' && title() === 'My name');
  done('renames a session');

  await until('the skill and the plugins', () => store.now().addons[project().id]?.skills.length === 1 && store.now().addons[project().id]?.plugins.length === 2);
  const addons = store.now().addons[project().id]!;
  if (addons.plugins.map((p) => p.name).join() !== 'release-kit,this-project') throw new Error(`Wrong plugins: ${addons.plugins.map((p) => p.name).join()}`);
  done('lists your plugins and those of this project, however its path was typed');
  if (addons.servers.map((a) => `${a.name} ${a.on}`).join() !== 'notes true,paused false,search true') throw new Error(`Wrong MCP servers: ${JSON.stringify(addons.servers)}`);
  const box = (name: string) => [...document.querySelectorAll('.addon-row')].find((r) => r.querySelector('.addon-name')?.firstChild?.textContent === name)?.querySelector('input');
  await until('the MCP servers in the panel', () => box('notes')?.checked && box('search')?.checked && box('paused'));
  if (box('paused')!.checked || !box('paused')!.disabled || box('notes')!.disabled) throw new Error('A server that is off in Claude should be off, and stay off');
  done('lists your MCP servers and those of this project');
  store.tick(tab()!, 'skills', addons.skills[0]!, false);
  box('notes')!.click();
  await until('the Save Selection button', () => button('Save Selection'));
  void store.saveSelection(tab()!);
  await until('the same conversation, with the skill off', () => shows('STAND-IN ready: resumed') && shows('"write-tests":"off"') && shows('"deniedMcpServers":[{"serverName":"notes"}]') && shows('EARLIER hello'));
  if (Object.keys(store.now().ticks).length) throw new Error('Nothing should be left to save');
  if (box('notes')!.checked) throw new Error('The MCP server should be off now');
  done('Save Selection restarts the session and keeps the conversation');
  done('switches an MCP server off for one session');

  await until('Claude in the tab', () => status() === 'finished');
  type('work 3');
  await until('working', () => status() === 'working');
  store.tick(tab()!, 'plugins', addons.plugins[0]!, false);
  void store.saveSelection(tab()!);
  if (!store.now().queued.length || shows('release-kit')) throw new Error('It should wait for the reply');
  await until('a restart after the reply', () => shows('"release-kit@market":false') && shows('EARLIER work 3'));
  done('Save Selection waits while Claude works');

  await until('Claude in the tab', () => status() === 'finished');
  findScreen(tab()!.id)!.type('half a thought');
  await until('the unsent text', () => shows('half a thought'));
  store.tick(tab()!, 'plugins', addons.plugins[0]!, true);
  void store.saveSelection(tab()!);
  await until('a question about the unsent text', () => store.now().question?.title === 'You have unsent text');
  store.now().question!.answer(false);
  await wait(300);
  if (!shows('half a thought') || !store.now().ticks[tab()!.id]) throw new Error('“Not yet” should leave everything as it was');
  store.undoTicks(tab()!.id);
  type('');
  await until('an answer', () => shows('ANSWER to half a thought'));
  done('asks before a restart clears unsent text, and only then');

  await until('Claude in the tab', () => status() === 'finished');
  type('work 2');
  await until('working', () => status() === 'working');
  await emit('close-asked'); // What the window's close button sends.
  await until('a question about closing', () => store.now().question?.title === 'Claude is still working');
  store.now().question!.answer(false);
  await until('the reply, with Armstrong still open', () => shows('ANSWER to work 2'));
  done('asks before closing while Claude works');

  await until('Claude in the tab', () => status() === 'finished');
  type('ask');
  await until('waiting for an answer', () => status() === 'waiting');
  done('shows when Claude waits for an answer');
  type('thanks');
  type('/clear');
  await until('the tab to follow /clear', () => tab()!.sessionId !== id && shows(`CLEARED ${tab()!.sessionId}`));
  done('follows /clear to the new session');

  type('/exit');
  await until('the Start Claude button', () => button('Start Claude'));
  type('echo still-$(1+1)-here'.replace('$(1+1)', project().path.includes('\\') || /^[A-Za-z]:/.test(project().path) ? '$(1+1)' : '$((1+1))'));
  await until('a normal prompt', () => shows('still-2-here'));
  if (!shows('project one')) throw new Error('The prompt should be in the project folder');
  done('leaving Claude leaves a normal prompt');

  store.openSession(project().id, id);
  await until('the old session in a new tab', () => project().tabs.length === 2 && shows('EARLIER hello') && title() === 'My name');
  const group = store.addFolder(project().id);
  store.moveToFolder(project().id, id, group);
  store.showPanel('right', true);
  await until('the folder in the panel', () => on('.folder .session-title')?.textContent === 'New folder');
  const hour = 3_600_000;
  const bars = [0, 1, 24, 24 * 12, 24 * 400].map((h) => ageBar(Date.now() - h * hour));
  if (bars[0] !== 0 || bars.some((b, i) => i > 0 && b <= bars[i - 1]!) || bars.at(-1)! > 204) throw new Error(`Wrong bars for older sessions: ${bars}`);
  if (!on('.session-row')!.getAttribute('style')?.includes('--age')) throw new Error('A session has no bar for its age');
  done('opens a past session and groups it');

  await inBackground(done);

  store.newSession(project().id);
  await until('a third tab', () => shows('STAND-IN ready: new'));
  type('delete me');
  await until('its title', () => title() === 'About delete me');
  const gone = tab()!.sessionId;
  await store.closeTab(tab()!.id, true);
  await until('the tab to close', () => project().tabs.length === 2);
  if (store.now().running.some((l) => l.sessionId === gone)) await until('its program to stop', () => !store.now().running.some((l) => l.sessionId === gone));
  done('closing a tab stops its session');

  const many = Array.from({ length: 12 }, (_, i) => ({ ...newProject(`/p${i}`), usedAt: i }));
  if (recentProjects(many).map((p) => p.name).join() !== 'p11,p10,p9,p8,p7,p6,p5,p4,p3,p2') throw new Error('Not the 10 most recent projects');
  const one = project().id;
  const starts = { ...nothing(), skills: { 'write-tests': false } };
  store.setDefaults(one, starts);
  await store.closeProject(one);
  if (project().id === one) throw new Error('The project should be closed');
  press('Open project');
  const items = () => [...document.querySelectorAll<HTMLElement>('.menu [role=menuitem]')];
  await until('the list of recent projects', () => items().length === 3);
  if (!items()[0]!.textContent!.trim().startsWith('project one') || items()[2]!.textContent!.trim() !== 'Choose Folder') throw new Error(`Wrong list: ${items().map((x) => x.textContent).join(' | ')}`);
  items()[0]!.click();
  await until('its most recent session', () => project().id === one && shows('EARLIER delete me'));
  if (on('.menu') || on('dialog')) throw new Error('It should open without asking');
  if (project().tabs.length !== 3 || project().folders.length !== 1 || JSON.stringify(project().defaults) !== JSON.stringify(starts)) throw new Error('The project did not come back as it was');
  await store.closeTab(tab()!.id, true);
  done('+ lists recent projects, and brings one back as it was');

  await store.addProject(`${folder}/project two`, nothing());
  await until('the most recent of the sessions that were there', () => project().name === 'project two' && shows('EARLIER said last'));
  if (project().tabs.length !== 1) throw new Error('It should open one session');
  const two = project();
  await store.closeProject(two.id);
  await store.showProject(one);
  done('a new project opens on its most recent session');

  press('Open project');
  await until('the list with the closed project', () => items().length === 4);
  if (document.querySelectorAll('.menu-row .icon-btn').length !== 1) throw new Error('Only a closed project can leave the list');
  press('Remove project two from this list');
  await until('the list without it', () => items().length === 3 && !items().some((x) => x.textContent!.includes('project two')));
  items()[0]!.click();
  await until('the list to close', () => !on('.menu') && project().id === one);
  await store.addProject(`${folder}/project two`, nothing());
  await until('the same project again', () => project().id === two.id && project().tabs[0]?.id === two.tabs[0]!.id && shows('EARLIER said last'));
  await store.closeProject(two.id);
  if (!recentProjects(store.now().saved.projects).some((p) => p.id === two.id)) throw new Error('Opening it should put it back on the list');
  await store.showProject(one);
  done('a project can leave the list, until it is opened again');

  // The system's own window for choosing a folder cannot be used here, so this begins after it.
  const adding = async (name: string, change: string[]): Promise<{ ticks: Record<string, boolean>; note: string }> => {
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    const { pluginFolders, skillsFolder } = store.now().saved;
    root.render(createElement(Defaults, { path: `${folder}/${name}`, pluginFolders, skillsFolder, onClose: () => root.unmount() }));
    const boxes = () => [...document.querySelectorAll<HTMLElement>('dialog .addon-row label')];
    const box = (l: HTMLElement) => l.querySelector('input')!;
    const called = (l: HTMLElement) => l.querySelector('.addon-name')!.firstChild!.textContent!;
    await until('what can be chosen', () => boxes().length);
    const ticks = Object.fromEntries(boxes().map((l) => [called(l), box(l).checked]));
    const note = on('dialog .modal-note')!.textContent!;
    for (const c of change) box(boxes().find((l) => called(l) === c)!).click();
    await wait(50);
    button('Add project')!.click();
    await until(`${name} with a session`, () => project().name === name && !on('dialog') && shows('STAND-IN ready: new'));
    return { ticks, note };
  };
  const three = await adding('project three', ['notes', 'only-here', 'release-kit']);
  if (!three.ticks['notes'] || !three.ticks['only-here'] || !three.ticks['release-kit'] || three.note.includes('last project')) throw new Error(`The first one should begin with Claude's own settings: ${JSON.stringify(three)}`);
  await until('its choices in its session', () => shows('"serverName":"notes"') && shows('"only-here":"off"') && shows('"release-kit@market":false'));
  const added = [project().id];
  const four = await adding('project four', ['release-kit']);
  if (four.ticks['notes'] || four.ticks['release-kit'] || four.ticks['write-tests'] === false || 'only-here' in four.ticks || !four.note.includes('last project')) throw new Error(`The next one should begin with the same ticks: ${JSON.stringify(four)}`);
  await until('them in its session too', () => shows('"serverName":"notes"') && shows('"release-kit@market":true'));
  if (shows('only-here') || 'only-here' in project().defaults.skills) throw new Error('A skill that this project does not have should not be in it');
  added.push(project().id);
  const last = store.now().saved.lastChoice!;
  if (last.servers['notes'] !== false || last.plugins['release-kit@market'] !== true || last.skills['only-here'] !== false) throw new Error(`Wrong choice for the next one: ${JSON.stringify(last)}`);
  // Changing a project later is about that project only.
  store.setDefaults(added[1]!, nothing());
  if (store.now().saved.lastChoice !== last) throw new Error('Only adding a project should be remembered');
  const told = difference({ ...store.now().saved, lastChoice: undefined }, store.now().saved, () => true)!;
  if (Object.keys(told).join() !== 'shared' || apply({ ...store.now().saved, lastChoice: undefined }, told).lastChoice !== last) throw new Error('Other windows should hear it');
  for (const p of added) {
    await store.closeProject(p);
    store.forgetProject(p);
  }
  await store.showProject(one);
  done('a project you add begins with the ticks of the one before it');

  store.openSession(project().id, id);
  const order = () => project().tabs.map((t) => t.id).join();
  const rowOrder = () => [...document.querySelectorAll<HTMLElement>('.tabs [data-tab]')].map((e) => e.dataset['tab']).join();
  store.newSession(one);
  const [left, mine, extra] = project().tabs.map((t) => t.id) as [string, string, string];
  store.showTab(one, mine);
  await wait(100);
  await dragTab(left, extra);
  if (order() !== [mine, extra, left].join() || rowOrder() !== order()) throw new Error('The left tab should be at the right end now');
  if (tab()!.id !== mine) throw new Error('Dragging a tab should not switch to it');
  await dragTab(left, mine, true);
  if (order() !== [mine, extra, left].join()) throw new Error('Escape should put the tab back');
  await dragTab(left, extra);
  if (order() !== [mine, left, extra].join() || rowOrder() !== order()) throw new Error('The tab should be in the middle now');
  await store.closeTab(extra, true);
  const opened = () => store.now().saved.projects.filter((p) => p.open).map((p) => p.id);
  const home = opened()[0]!;
  await dragTab(one, home);
  if (opened().join() !== [one, home].join()) throw new Error('The project should be first now');
  done('drags session tabs and project tabs into another order');

  // Held for a moment, Ctrl (Command on a Mac) numbers the projects, and a number goes there.
  keyIs('keydown', main, true);
  keyIs('keydown', 'x', true);
  await wait(300);
  if (numbers()) throw new Error('Another key with it should not show the numbers');
  keyIs('keyup', main, false);
  keyIs('keydown', main, true);
  await until('a number on each project', () => numbers() === '1,2');
  keyIs('keydown', '2', true);
  await until('the second project', () => project().id === home && numbers() === '1,2');
  keyIs('keydown', '9', true);
  await wait(50);
  if (project().id !== home) throw new Error('There is no ninth project to go to');
  keyIs('keydown', '1', true);
  await until('the first project', () => project().id === one);
  keyIs('keyup', main, false);
  await until('the folders again', () => !numbers());
  done('numbers the projects while Ctrl is held, and goes to one by its number');
  await until('Claude in the tab', () => status() === 'finished');
  // A place in text that Claude scrolls itself, and in text that the terminal keeps.
  const bar = () => !!document.querySelector<HTMLElement>('.scroll-bar') && !document.querySelector<HTMLElement>('.scroll-bar')!.hidden;
  const line = () => Number(/LINE (\d+) of/.exec(findScreen(tab()!.id)!.text())?.[1]);
  type('pages 900');
  await until('the last page', () => shows('LINE 900 of 900'));
  findScreen(tab()!.id)!.type('\x1b[<64;2;2M'.repeat(3));
  await until('a scroll bar', bar);
  await dragBar(0);
  await until('the first line, by dragging to the top', () => line() === 1);
  await wait(500);
  await dragBar(0.5);
  await until('the middle, by dragging there', () => line() > 330 && line() < 530);
  // A narrower window that is then dragged wider, a while after the last move. Claude draws everything again
  // at every width, and the bar stays where it was.
  await wait(2000);
  const pane = document.querySelector<HTMLElement>('.pane')!;
  const wide = pane.getBoundingClientRect().width;
  pane.style.width = `${wide - 200}px`;
  await wait(600);
  for (let step = 1; step <= 10; step++) {
    pane.style.width = `${wide - 200 + 32 * step}px`;
    await wait(60);
  }
  await wait(600);
  pane.style.width = '';
  await wait(1500);
  const thumb = document.querySelector('.scroll-bar > div')!.getBoundingClientRect();
  const track = document.querySelector('.scroll-bar')!.getBoundingClientRect();
  const at = (thumb.top - track.top) / (track.height - thumb.height);
  if (!(at > 0.3 && at < 0.7) || line() < 330 || line() > 530) throw new Error(`After a resize the bar is at ${at.toFixed(2)} and the text at line ${line()}`);
  await dragBar(1);
  await until('the last line, by dragging to the end', () => shows('LINE 900 of 900'));
  findScreen(tab()!.id)!.type('q');
  await until('the prompt', () => shows('LEFT the pages'));
  // The same when Claude is busy and takes long to answer. Quiet is not the end then.
  type('pages 900 slow 500');
  await until('the last page again', () => shows('LINE 900 of 900'));
  findScreen(tab()!.id)!.type('\x1b[<64;2;2M'.repeat(3));
  await until('a scroll bar again', bar);
  await dragBar(0);
  await until('the first line of a slow one', () => line() === 1);
  await dragBar(0.5);
  await until('the middle of a slow one', () => line() > 330 && line() < 530);
  await wait(1500);
  if (line() < 330 || line() > 530) throw new Error(`It should stay in the middle, and is at line ${line()}`);
  findScreen(tab()!.id)!.type('q');
  const kept = findScreen(tab()!.id)!.term;
  // It answers late, so the pages may still be there for a while. What is typed meanwhile would go to them.
  await until('the prompt again', () => kept.buffer.active.type === 'normal');
  await new Promise<void>((r) => kept.write('\r\nkept'.repeat(200) + '\r\n', r));
  await until('a scroll bar for kept text', bar);
  await dragBar(0);
  await until('the start of the kept text', () => kept.buffer.active.viewportY === 0);
  await dragBar(1);
  await until('the end of the kept text', () => kept.buffer.active.viewportY === kept.buffer.active.baseY);
  done('scrolls by dragging the bar');

  const listed = () => store.now().addons[one]?.skills.map((a) => a.name).join();
  type('learn new-one');
  await until('a skill made just now', () => listed() === 'new-one,write-tests', 10_000);
  done('shows a new skill within seconds');

  press('Settings');
  const path = () => on('#skills-folder') as HTMLInputElement;
  const says = (word: string) => !!on('.setting')?.textContent?.includes(word);
  await until('the folder Claude uses', () => says('2 skills found') && says("Claude's own folder") && /claude.skills$/.test(path().value));
  fill(path(), `${folder}/not there`);
  await until('a word about the missing folder', () => says('This folder is not there') && button('Save')?.disabled);
  fill(path(), `"${folder}/my skills"`);
  await until('the skill in the chosen folder', () => says('1 skill found') && !button('Save')?.disabled);
  button('Save')!.click();
  const question = () => [...allScreens()].find((s) => s.tabId.startsWith('trust'));
  const asked = () => !!question()?.text().includes('TRUST this folder?');
  await until("Claude's question about the folder", asked);
  const refused = question();
  refused!.type('no\r');
  await until('an offer to ask again', () => button('Ask again'));
  if (store.now().saved.skillsFolder) throw new Error('No means that the folder is not used');
  button('Ask again')!.click();
  await until('the question again', () => question() !== refused && asked());
  question()!.type('yes\r');
  await until('its skill in the panel', () => !on('dialog') && listed() === 'new-one,Tidy,write-tests' && button('Restart session'));
  if (button('Undo')) throw new Error('There is nothing to undo');
  button('Restart session')!.click();
  await until('Claude with the chosen folder', () => shows('STAND-IN ready: resumed') && shows('GLOBAL tidy-up') && status() === 'finished');
  if (shows('ASKS AGAIN')) throw new Error('One yes should be enough');
  if (button('Restart session')) throw new Error('It has been restarted');
  store.tick(tab()!, 'skills', store.now().addons[one]!.skills.find((a) => a.name === 'Tidy')!, false);
  void store.saveSelection(tab()!);
  await until('that skill switched off by its folder name', () => shows('"tidy-up":"off"') && shows('GLOBAL tidy-up'));
  done('takes global skills from a folder you choose, once you have said that you trust it');
  await twoWindows(done);
  await wait(600);
}

/** A session can go to the background, out of the tab's shell. To you it is the same one, in the same tab. */
async function inBackground(done: (what: string) => void): Promise<void> {
  const others = project().tabs.length;
  const jobs = () => store.now().running.filter((l) => l.jobId);
  store.newSession(project().id);
  await until('a tab for the background', () => shows('STAND-IN ready: new'));
  type('before it went');
  await until('its title', () => title() === 'About before it went');
  const [here, before] = [tab()!.id, tab()!.sessionId];
  await store.rename(before, 'One name');
  const folder = project().folders[0]!.id;
  store.moveToFolder(project().id, before, folder);
  type('park 9');
  await until('work in the background', () => tab()!.sessionId !== before && status() === 'working');
  if (tab()!.id !== here || title() !== 'One name' || !project().folders[0]!.sessions.includes(tab()!.sessionId)) throw new Error(`It should be the same session: ${title()}`);
  void store.closeTab(here);
  await until('a question about closing', () => store.now().question?.title === 'Claude is still working');
  store.now().question!.answer(false);
  await until('one line for it in the list', () => {
    const ids = store.now().lists[project().id]?.map((l) => l.id) ?? [];
    return ids.includes(tab()!.sessionId) && !ids.includes(before);
  });
  await until('the end of its work', () => status() === 'finished');
  done('goes along with a session that moves to the background, and asks before closing cuts it off');

  void store.restartTab(here);
  await until('the same conversation, back in the tab', () => shows(`STAND-IN ready: resumed ${tab()!.sessionId}`) && shows('EARLIER said in the background') && status() === 'finished');
  if (jobs().length || title() !== 'One name') throw new Error(`Nothing should be in the background now: ${JSON.stringify(jobs())}`);
  done('a restart brings it back from the background');

  const again = tab()!.sessionId;
  type('/background 60');
  await until('work without a Claude in the tab', () => tab()!.sessionId !== again && status() === 'working' && store.now().prompts.includes(here));
  if (button('Start Claude')) throw new Error('Starting Claude would cut the work off');
  store.moveToFolder(project().id, tab()!.sessionId, null);
  await store.closeTab(here, true);
  await until('nothing in the background', () => project().tabs.length === others && !jobs().length);
  done('closing a tab stops what it has in the background');
}

/** How another window looks. */
interface Look {
  label: string;
  projects: string[];
  /** The project it shows. */
  front: string | null;
  empty: boolean;
  text: string;
  status: string | null;
  question: string | null;
  numbers: string;
  windows: number;
  /** The folders of all projects, as this window knows them. */
  folders: string[];
  skillsFolder: string | null;
}

/** The second window in the check: it does what the first one asks, and says how it looks. */
export async function help(): Promise<void> {
  const here = getCurrentWebviewWindow();
  await here.listen<{ what: string; about: string }>('check-ask', async ({ payload: { what, about } }) => {
    if (what === 'show') await store.showProject(about);
    if (what === 'type') type(about);
    if (what === 'answer') store.now().question?.answer(about === 'yes');
    if (what === 'hold') keyIs('keydown', main, true);
    if (what === 'let go') keyIs('keyup', main, false);
    const s = store.now();
    const look: Look = {
      label: here.label, projects: store.projectsHere(s).map((p) => p.id), front: project()?.id ?? null, empty: !!on('.no-project'),
      text: text(), status: tab() ? status() : null, question: s.question?.title ?? null, numbers: numbers(), windows: s.windows,
      folders: s.saved.projects.flatMap((p) => p.folders.map((f) => f.name)), skillsFolder: s.saved.skillsFolder ?? null,
    };
    await emitTo('main', 'check-look', look);
  });
}

const ask = (what: string, about = '') => emit('check-ask', { what, about });

/** Wait until the other window looks like this. */
async function other(what: string, fn: (l: Look) => unknown): Promise<Look> {
  let last: Look | null = null;
  const stop = await getCurrentWebviewWindow().listen<Look>('check-look', (e) => { last = e.payload; });
  try {
    await until(`${what}, in the other window`, () => (void ask('look'), last && fn(last)));
  } catch (e) {
    throw new Error(`${String(e)}\nThe other window: ${JSON.stringify(last)}`);
  } finally {
    stop();
  }
  return last!;
}

async function twoWindows(done: (what: string) => void): Promise<void> {
  // What one window sends makes the same of another one's copy.
  const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ ...newProject(`/${id}`), id, open: id !== 'b' })) as [ReturnType<typeof newProject>, ReturnType<typeof newProject>, ReturnType<typeof newProject>];
  const from: Saved = { ...store.now().saved, projects: [a, b, c], sessions: { x: { title: 'x' }, y: { title: 'y' } }, skillsFolder: '/s' };
  const to: Saved = { ...from, fontSize: 20, projects: [{ ...c, activeTab: 't' }, b, newProject('/d')], sessions: { x: { title: 'z' }, w: { title: 'w' } }, skillsFolder: undefined };
  const made = apply(from, JSON.parse(JSON.stringify(difference(from, to, (p) => p.open))) as object);
  const plain = (s: Saved) => JSON.stringify({ ...s, projects: s.projects.map((p) => [p.id, p.activeTab]).sort(), sessions: Object.entries(s.sessions).sort() });
  if (plain(made) !== plain(to) || difference(to, to, () => true)) throw new Error(`Wrong copy: ${plain(made)}, not ${plain(to)}`);

  const one = project().id;
  const home = store.projectsHere(store.now()).find((p) => p.id !== one)!.id;
  if (on('[aria-label="Close all windows"]')) throw new Error('There is only one window to close');
  press('New window');
  await until('a second window', () => store.now().windows === 2 && on('[aria-label="Close all windows"]'));
  const second = await other('no project yet', (l) => l.empty && !l.projects.length && l.windows === 2);
  if (second.skillsFolder !== store.now().saved.skillsFolder) throw new Error('Both windows have the same settings');
  done('opens another window, with no project yet');

  await store.showProject(home);
  await ask('show', one);
  await until('the project, in the window where it is open', () => project().id === one);
  await other('still no project', (l) => !l.projects.length);
  done('a project that is open in one window is shown there, and not opened twice');

  await store.closeProject(home);
  await ask('show', home);
  await other('the project that was closed here', (l) => l.projects.join() === home && l.front === home && l.text.includes('STAND-IN ready') && l.status === 'new');
  if (store.projectsHere(store.now()).map((p) => p.id).join() !== one) throw new Error('It should be gone here');
  press('Open project');
  const item = () => [...document.querySelectorAll<HTMLElement>('.menu [role=menuitem]')].find((x) => x.textContent!.includes('Other window'));
  await until('a word about the other window in the list', item);
  item()!.click();
  await wait(300);
  if (project().id !== one || store.projectsHere(store.now()).length !== 1) throw new Error('It should stay in the other window');
  done('a project that is closed in one window can be opened in another');

  keyIs('keydown', main, true);
  await ask('hold');
  await until('one number here', () => numbers() === '1');
  await other('one number', (l) => l.numbers === '1');
  keyIs('keydown', '2', true);
  await wait(100);
  if (project().id !== one) throw new Error('The second project is in another window');
  keyIs('keyup', main, false);
  await ask('let go');
  done('each window numbers its own projects');

  const folder = project().folders[0]!;
  store.changeFolder(one, folder.id, { name: 'Told around' });
  await other('a change that was made here', (l) => l.folders.includes('Told around'));
  store.changeFolder(one, folder.id, { name: folder.name });
  done('a window hears what changes in another');

  const closing = () => emitTo(second.label, 'close-asked'); // What its close button sends.
  const sessions = store.now().saved.projects.find((p) => p.id === home)!.tabs.map((t) => t.sessionId);
  await ask('type', 'work 3');
  await other('working', (l) => l.status === 'working');
  await closing();
  await other('a question about closing', (l) => l.question === 'Claude is still working');
  if (store.now().question) throw new Error('Only the window that closes should ask');
  await ask('answer', 'no');
  await other('the reply', (l) => !l.question && l.text.includes('ANSWER to work 3') && l.status === 'finished');
  await closing();
  await until('one window', () => store.now().windows === 1 && !on('[aria-label="Close all windows"]'));
  if (store.now().saved.projects.find((p) => p.id === home)!.open) throw new Error('Its project should be closed');
  await until('its program to stop', () => !store.now().running.some((l) => sessions.includes(l.sessionId)));
  if (status() !== 'finished') throw new Error('The sessions here should go on');
  done('closing one of two windows stops its own sessions only, and asks first');

  // Left open, to come back next time.
  press('New window');
  await other('no project yet', (l) => l.empty && l.label !== second.label);
  await ask('show', home);
  await other('its conversation', (l) => l.front === home && l.text.includes('EARLIER work 3'));
}

async function second(done: (what: string) => void): Promise<void> {
  if (project().name !== 'project one' || project().tabs.length !== 2) throw new Error('The tabs are not back');
  if (project().tabs[0] !== tab()) throw new Error('The session tabs are not in the order they were dragged to');
  if (store.projectsHere(store.now())[0] !== project()) throw new Error('The project tabs are not in the order they were dragged to');
  if (!store.now().saved.panels.right || project().folders[0]?.sessions.length !== 1) throw new Error('The panel or the folder is not back');
  await until('the same conversation', () => shows('STAND-IN ready: resumed') && shows('EARLIER hello') && shows('"write-tests":"off"') && shows('"serverName":"notes"') && shows('GLOBAL tidy-up'));
  if (title() !== 'My name') throw new Error(`The name is not back: ${title()}`);
  const others = Object.keys(store.now().runs).length;
  if (others !== 1) throw new Error(`${others} tabs started. Only the one on the screen should.`);
  if (store.now().saved.lastChoice?.servers['notes'] !== false) throw new Error('The ticks for the next project are not back');
  done('brings back projects, tabs, names, folders, settings and the conversation');
  if (store.now().windows !== 2 || store.projectsHere(store.now()).length !== 1) throw new Error('The second window is not back');
  const home = store.now().saved.projects.find(store.isAway)!.id;
  await other('its project and conversation', (l) => l.projects.join() === home && l.front === home && l.text.includes('EARLIER work 3'));
  done('brings back every window with its own projects');
  // Closing Armstrong has to stop this one too.
  await until('Claude in the tab', () => status() === 'finished');
  type('/background 60');
  await until('work in the background', () => status() === 'working' && store.now().running.some((l) => l.jobId && l.tabId === tab()!.id));
}

export async function run(folder: string, isFirst: boolean): Promise<void> {
  const passed: string[] = [];
  let failed: string | null = null;
  try {
    let from = Date.now();
    const done = (what: string) => {
      passed.push(`${what} (${((Date.now() - from) / 1000).toFixed(1)}s)`);
      from = Date.now();
    };
    if (folder.includes('armstrong-words-')) await words(folder, done);
    else if (folder.includes('armstrong-reading-')) await (isFirst ? reading(folder, done) : readAgain(done));
    else await (isFirst ? first(folder, done) : second(done));
  } catch (e) {
    failed = e instanceof Error ? e.message : String(e);
  }
  await store.saveNow();
  await engine.quit(JSON.stringify({ passed, failed }));
}
