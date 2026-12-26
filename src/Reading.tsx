import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as engine from './engine';
import { Copy, copyText, paint, Prose, Typed, Web } from './Prose';
import { flowOf } from './flows';
import type { Body, Hunk, Item, Said, Step, Talk } from './talk';
import { useTalk } from './talk';
import { Icon, type IconName } from './ui';
import { FlowEnd, FlowLine, Phases } from './Workflow';

/* The conversation, drawn to be read. Everything Claude's terminal tells is here, one line for each step,
   and what is folded opens with a click. */

type Did = Extract<Item, { kind: 'step' }>;
type Thinking = Item & { kind: 'think' };

/* ---------- What is in a step ---------- */

export function Diff({ parts, file }: { parts: Hunk[]; file: string }) {
  const language = file.split('.').pop() ?? '';
  return (
    <pre className="diff">
      {parts.map((part, p) => {
        let was = part.old;
        let is = part.new;
        return [
          p > 0 && <span key={`${p}-gap`} className="gap">⋯</span>,
          ...part.lines.map((line, i) => {
            const sign = line[0] ?? ' ';
            const cls = sign === '+' ? 'p' : sign === '-' ? 'm' : '';
            const no = sign === '-' ? was : is;
            if (sign !== '+') was++;
            if (sign !== '-') is++;
            return [
              <span key={`${p}-${i}n`} className={`no ${cls}`}>{part.new || part.old ? no : ''}</span>,
              <span key={`${p}-${i}s`} className={`sign ${cls}`}>{sign === '-' ? '−' : sign}</span>,
              <span key={`${p}-${i}c`} className={`code ${cls}`}>{paint(line.slice(1), language) || ' '}</span>,
            ];
          }),
        ];
      })}
    </pre>
  );
}

function Picture({ source, at, nth }: { source: string; at: number; nth: number }) {
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    let gone = false;
    void engine.talkPicture(source, at, nth).catch(() => null).then((u) => !gone && setUrl(u));
    return () => { gone = true; };
  }, [source, at, nth]);
  return url === null ? <span>This picture cannot be shown.</span> : <img src={url} alt="" />;
}

const MOONS: Record<string, string> = { completed: 'done', in_progress: 'doing' };

export function Part({ body: b, file, source }: { body: Body; file: string; source: string }) {
  switch (b.as) {
    case 'text': return <div className="body"><pre>{b.code ? paint(b.text, file.split('.').pop() ?? '') : b.text}</pre><Copy text={() => b.text} /></div>;
    case 'words': return <div className="body words"><Prose text={b.text} /></div>;
    case 'diff': return <div className="body">{b.file && <p className="body-file">{b.file}</p>}<Diff parts={b.parts} file={b.file ?? file} /></div>;
    case 'todo': return <ul className="todo">{b.list.map((t, i) => <li key={i} className={MOONS[t.state] ?? ''}><i /><span>{t.text}</span></li>)}</ul>;
    case 'links': return <ul className="body words links">{b.links.map((l, i) => <li key={i}><Web url={l.url}>{l.title}</Web> <small>{l.url.split('/')[2]}</small></li>)}</ul>;
    case 'answers': return <Answers list={b.list} />;
    case 'phases': return <Phases list={b.list} />;
    case 'flow': return null;
    case 'picture': return <div className="body words"><Picture source={source} at={b.at} nth={b.nth} /></div>;
  }
}

const Answers = ({ list }: { list: [string, string][] }) => (
  <dl className="mine answers">{list.map(([q, a], i) => <div key={i}><dt>{q}</dt><dd>{a}</dd></div>)}</dl>
);

/* ---------- One step ---------- */

/** In words: what was done, what is being done, what you did not allow, and what did not work out. */
const ACTS: Record<string, [did: string, doing: string, wanted: string, icon: IconName, tried?: string]> = {
  read: ['Read', 'Reading', 'Wanted to read', 'file', 'Tried to read'],
  edit: ['Edited', 'Editing', 'Wanted to edit', 'pencil', 'Tried to edit'],
  write: ['Wrote', 'Writing', 'Wanted to write', 'file', 'Tried to write'],
  run: ['Ran', 'Running', 'Wanted to run', 'run'],
  search: ['Searched for', 'Searching for', 'Wanted to search for', 'search'],
  find: ['Looked for', 'Looking for', 'Wanted to look for', 'search'],
  web: ['Looked up', 'Looking up', 'Wanted to look up', 'globe'],
  page: ['Read the page', 'Reading the page', 'Wanted to read the page', 'globe', 'Tried to read the page'],
  helper: ['Asked a helper to', 'Asked a helper to', 'Wanted to ask a helper to', 'branch'],
  todo: ['To-do list', 'To-do list', 'To-do list', 'list'],
  skill: ['Used the skill', 'Using the skill', 'Wanted to use the skill', 'book'],
  plan: ['Plan', 'Plan', 'Plan', 'list'],
  ask: ['Asked you', 'Asks you', 'Asked you', 'dots'],
  mcp: ['Used', 'Using', 'Wanted to use', 'plug', 'Tried to use'],
  flow: ['Ran the workflow', 'Starting the workflow', 'Wanted to run the workflow', 'branch', 'Tried to run the workflow'],
  behind: ['In the background', 'In the background', 'In the background', 'run'],
  other: ['Used', 'Using', 'Wanted to use', 'dots', 'Tried to use'],
};
const FILES = ['read', 'edit', 'write'];

const splitPath = (path: string): [folder: string, name: string] => {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return [path.slice(0, Math.max(at, 0)), path.slice(at + 1)];
};

function bodyOf(item: Did): Body[] {
  const { given, done, act } = item;
  if (!done) return given;
  // What really changed takes the place of what was going to change.
  const covered = ['edit', 'todo', 'plan'].includes(act) && done.body.length > 0 && !done.bad && !done.refused;
  return [...(covered ? [] : given), ...done.body];
}

/** The place of a file, without the folder of the project. */
const within = (path: string, ...homes: string[]): string => {
  const same = (p: string) => p.toLowerCase().replaceAll('\\', '/');
  const home = homes.find((h) => same(path).startsWith(`${same(h)}/`));
  return home === undefined ? path : path.slice(home.length + 1);
};
/** Where each project really is, when it was opened by a link. */
const realOf = new Map<string, string>();
/** The same, once it is known. */
export const realHome = (home: string): string => realOf.get(home) ?? home;

export const StepRow = memo(function StepRow({ item, working, home, real, source }: { item: Did; working: boolean; home: string; real: string; source: string }) {
  const [open, setOpen] = useState(false);
  const { act, tool, done } = item;
  const [did, doing, wanted, icon, tried] = ACTS[act] ?? ACTS.other!;
  const all = bodyOf(item);
  const busy = working && !done;
  // Without a result, nobody knows that it was done.
  let verb = !done ? (working ? doing : wanted) : done.refused ? wanted : (done.bad && tried) || did;
  if (done?.short === 'in the background') verb = act === 'run' ? 'Started' : did;
  if (tool === 'TaskCreate') verb = 'Planned';
  if (tool === 'TaskUpdate') verb = 'To-do';
  // Claude's file may still have an older text with a plan. The one that was approved is the right one.
  const plan = act === 'plan' && done?.body.find((b) => b.as === 'words');
  const target = FILES.includes(act) ? within(item.target, home, real) : plan ? /\S.*/.exec(plan.text.replace(/^[#\s]+/, ''))?.[0] ?? item.target : item.target;
  const [folder, name] = FILES.includes(act) ? splitPath(target) : ['', target];
  const isTool = act === 'mcp' || act === 'other';
  const what = isTool ? tool.replaceAll('_', ' ') : name;
  const small = (isTool ? [item.about, target] : [folder, act === 'run' || act === 'helper' ? '' : item.about]).filter(Boolean).join('  ');
  let plus = 0;
  let minus = 0;
  for (const b of done?.body ?? []) if (b.as === 'diff') for (const line of b.parts.flatMap((p) => p.lines)) line[0] === '+' ? plus++ : line[0] === '-' && minus++;

  return (
    <details className={`step${done?.bad ? ' bad' : ''}${all.length ? '' : ' bare'}`} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary onClick={(e) => !all.length && e.preventDefault()} title={act === 'run' ? item.about || undefined : undefined}>
        {busy ? <span className="moon" /> : <Icon name={all.some((b) => b.as === 'picture') ? 'picture' : icon} />}
        <span className="verb">{verb}</span>
        <span className={act === 'run' ? 'what mono' : 'what'} title={item.target}>{what}{small && <small>{small}</small>}</span>
        <span className="got">
          {plus + minus > 0 ? <>{!!plus && <span className="plus">+{plus}</span>}{!!minus && <span className="minus">−{minus}</span>}</> : done?.short}
        </span>
        <span className="arrow"><Icon name="chevron" size={12} /></span>
      </summary>
      {open && all.map((b, i) => <Part key={i} body={b} file={act === 'flow' ? 'script.js' : item.target} source={source} />)}
    </details>
  );
});

function Thought({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="step" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <Icon name="dots" /><span className="verb">Thought</span><span className="what soft">{text.trim().split('\n')[0]!.replace(/[*_`#]/g, '')}</span><span className="got" />
        <span className="arrow"><Icon name="chevron" size={12} /></span>
      </summary>
      {open && <div className="body words"><Prose text={text} /></div>}
    </details>
  );
}

/* ---------- Everything else ---------- */

export const lengthOf = (ms: number): string => {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${s % 60} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

/** Claude puts "[Image #1]" where a picture belongs. With the picture itself below, that says nothing. */
function Words({ said, pictures }: { said: Said[]; pictures: boolean }) {
  const own = (text: string) => (pictures ? text.replace(/\[Image #\d+\] ?/g, '').trim() : text);
  return said.map((s, i) => (s.as === 'text' ? own(s.text) && <Typed key={i} text={own(s.text)} command={!i} /> : (
    <details key={i} className="pasted"><summary>Pasted text, {s.text.split('\n').length} lines</summary><pre>{s.text}</pre></details>
  )));
}

function Ran({ text, answer }: { text: string; answer?: { text: string; bad: boolean } }) {
  return <div className="ran">{text && <header><span>You ran</span>{text}</header>}{answer?.text && <pre className={answer.bad ? 'bad' : undefined}>{answer.text}</pre>}</div>;
}

function Local({ text, answer }: { text: string; answer?: { text: string; bad: boolean } }) {
  const said = answer?.text ?? '';
  return (
    <div className="local">
      {text && <span className="cmd">{text}</span>}
      {said && (said.includes('\n') ? <div className="body"><pre>{said}</pre><Copy text={() => said} /></div> : <span className={text.length + said.length > 75 ? 'under' : undefined}>{said.split(/`([^`]+)`/).map((s, i) => (i % 2 ? <code key={i}>{s}</code> : s))}</span>)}
    </div>
  );
}

const Other = memo(function Other({ item, source, last }: { item: Exclude<Item, Did>; source: string; last: () => string }): ReactNode {
  switch (item.kind) {
    case 'you':
      return (
        <div className="mine">
          <Words said={item.said} pictures={item.pictures.length > 0} />
          {item.pictures.length > 0 && (
            <div className="with">
              {item.pictures.map((p, i) => (p.as === 'picture' ? <Picture key={i} source={source} at={p.at} nth={p.nth} /> : p.as === 'shown' ? (p.url ? <img key={i} src={p.url} alt={p.name} /> : <span key={i}>{p.name}</span>) : null))}
            </div>
          )}
        </div>
      );
    case 'command': return <Local text={item.text} answer={item.answer} />;
    case 'shell': return <Ran text={item.text} answer={item.answer} />;
    case 'say': return <Prose text={item.text} />;
    case 'cut':
      return <details className="cut"><summary>Earlier messages were summed up<span className="arrow"><Icon name="chevron" size={12} /></span></summary><Prose text={item.text} /></details>;
    case 'note': return <p className="aside-note">{item.text}</p>;
    case 'trouble': return <p className="aside-note bad" role="alert">{item.text}</p>;
    case 'recap': return <div className="recap"><Prose text={`Recap: ${item.text}`} /></div>;
    case 'time': return <div className="ended"><button className="flat" onClick={() => copyText(last())}>Copy answer</button><span>Took {lengthOf(item.ms)}</span></div>;
    case 'link': return <p className="aside-note"><Web url={item.url}>{item.name}</Web></p>;
    case 'think': return <div className="steps"><Thought text={item.text} /></div>;
  }
});

/** A plan is a text to decide on, so it lies open until you have answered. */
function Plan({ step }: { step: Step }) {
  const text = step.given.find((b) => b.as === 'words')?.text ?? '';
  if (!text) return null;
  return <section className="plan" aria-label="Plan"><header><Icon name="list" /><strong>Plan</strong><Copy text={() => text} /></header><Prose text={text} /></section>;
}

type Group = { key: number } & ({ steps: (Did | Thinking)[] } | { answers: [string, string][] } | { item: Exclude<Item, Did> });

function grouped(items: Item[]): Group[] {
  const all: Group[] = [];
  for (const item of items) {
    // Answers to questions are your own words.
    const answers = item.kind === 'step' && item.act === 'ask' ? item.done?.body.find((b) => b.as === 'answers') : undefined;
    if (answers) all.push({ key: item.key, answers: answers.list });
    else if (item.kind === 'step' || item.kind === 'think') {
      const before = all.at(-1);
      if (before && 'steps' in before) before.steps.push(item as Did | Thinking);
      else all.push({ key: item.key, steps: [item as Did | Thinking] });
    } else all.push({ key: item.key, item });
  }
  return all;
}

/** How near the end still counts as being at the end. */
const NEAR = 90;

export function Reading({ talk, home, name, onFocus }: { talk: Talk; home: string; name: string; onFocus: () => void }) {
  const version = useTalk(talk);
  const el = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const top = useRef(0);
  const before = useRef<{ height: number; from: number } | null>(null);
  const { items, seen, asks } = talk;
  const working = seen.working !== null || asks.length > 0;
  const flows = talk.flows.running.length;
  const plan = asks.find((a) => a.step.act === 'plan');
  const groups = useMemo(() => grouped(items), [items]);
  const source = talk.source ?? '';
  const [real, setReal] = useState(realOf.get(home) ?? home);
  useEffect(() => {
    void engine.realFolder(home).catch(() => null).then((r) => { realOf.set(home, r ?? home); setReal(r ?? home); });
  }, [home]);

  const more = async () => {
    const box = el.current;
    if (!talk.from || !box || before.current) return;
    before.current = { height: box.scrollHeight - box.scrollTop, from: talk.from };
    if (!(await talk.earlier())) before.current = null;
  };

  useLayoutEffect(() => {
    const box = el.current;
    if (!box) return;
    if (before.current && talk.from !== before.current.from) {
      // What you were reading stays where it was.
      box.scrollTop = box.scrollHeight - before.current.height;
      before.current = null;
    } else if (atEnd.current) {
      const open = box.querySelector<HTMLElement>('.plan');
      // A plan is read from its first line.
      box.scrollTop = open ? open.offsetTop - 12 : box.scrollHeight;
      top.current = box.scrollTop;
    }
  }, [version, plan?.id]);

  // Something opened, the window changed, a picture arrived: stay at the end if you were there.
  useEffect(() => {
    const box = el.current!;
    const watch = new ResizeObserver(() => {
      box.parentElement?.style.setProperty('--bar', `${box.offsetWidth - box.clientWidth}px`);
      if (!atEnd.current || box.querySelector('.plan')) return;
      box.scrollTop = box.scrollHeight;
      top.current = box.scrollTop;
    });
    watch.observe(box);
    // With the room that is left for the box, which grows when a workflow is opened there.
    watch.observe(box.firstElementChild!, { box: 'border-box' });
    return () => watch.disconnect();
  }, []);

  // Not enough to fill the screen, though there is more.
  useEffect(() => {
    const box = el.current!;
    if (talk.from && box.scrollHeight <= box.clientHeight + 200) void more();
  }, [version]);

  useEffect(() => highlighting(el.current!, onFocus), [onFocus]);

  const answerBefore = (key: number) => () => {
    const at = items.findIndex((i) => i.key === key);
    const said = items.slice(0, at).findLast((i) => i.kind === 'say');
    return said?.kind === 'say' ? said.text : '';
  };
  return (
    <div
      ref={el}
      className="reading"
      tabIndex={-1}
      onScroll={(e) => {
        const box = e.currentTarget;
        // Only going up leaves the end. It also moves away by itself, when something is added.
        if (box.scrollHeight - box.scrollTop - box.clientHeight < NEAR) atEnd.current = true;
        else if (box.scrollTop < top.current) atEnd.current = false;
        top.current = box.scrollTop;
        if (box.scrollTop < 600) void more();
      }}
    >
      <div className="talk" role="log" aria-label="Conversation">
        {!items.length && !working && (
          <div className="start"><h3>What shall we work on?</h3><p>{[talk.model, talk.effort && `${talk.effort} effort`, name].filter(Boolean).join(', ')}</p></div>
        )}
        {groups.map((g) => {
          if ('steps' in g) {
            const steps = g.steps.filter((i) => !(plan && i.kind === 'step' && i.act === 'plan' && !i.done));
            return steps.length > 0 && <div key={g.key} className="steps">{steps.map((i) => (i.kind === 'think' ? <Thought key={i.key} text={i.text} /> : flowOf(i.done?.body) ? <FlowLine key={i.key} talk={talk} item={i} /> : i.act === 'flowend' ? <FlowEnd key={i.key} talk={talk} item={i} source={source} /> : <StepRow key={i.key} item={i} working={working} home={home} real={real} source={source} />))}</div>;
          }
          if ('answers' in g) return <Answers key={g.key} list={g.answers} />;
          return <Other key={g.key} item={g.item} source={source} last={answerBefore(g.key)} />;
        })}
        {plan && <Plan step={plan.step} />}
        {seen.working !== null && <div className="busy" role="status"><span className="moon" /><span>{seen.working || 'Working'}</span></div>}
        {seen.working === null && !asks.length && flows > 0 && <div className="busy" role="status"><span className="moon" /><span>Waiting for {flows} workflow{flows > 1 ? 's' : ''} to finish</span></div>}
      </div>
    </div>
  );
}

/**
 * Highlighting copies, as in PowerShell. The highlight stays, and pulling across a step does not open it.
 * A plain click goes back to where you type.
 */
function highlighting(el: HTMLElement, onFocus: () => void): () => void {
  const marked = () => {
    const s = getSelection();
    return !s || s.isCollapsed || !el.contains(s.anchorNode) ? '' : s.toString();
  };
  const down = (e: MouseEvent) => {
    if (e.button) return;
    window.addEventListener('mouseup', () => setTimeout(() => {
      const text = marked();
      if (text.trim()) copyText(text);
    }), { once: true });
  };
  const click = (e: MouseEvent) => {
    const at = e.target as Element;
    if (marked()) {
      if (at.closest('summary, a')) {
        e.preventDefault();
        e.stopPropagation();
      }
    } else if (!at.closest('summary, button, a')) onFocus();
  };
  el.addEventListener('mousedown', down);
  el.addEventListener('click', click, true);
  return () => {
    el.removeEventListener('mousedown', down);
    el.removeEventListener('click', click, true);
  };
}
