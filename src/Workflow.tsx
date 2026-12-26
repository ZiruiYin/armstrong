import { Fragment, useEffect, useRef, useState } from 'react';
import { flowOf, type Agent, type Flows, type FlowState, type Phase, type Run } from './flows';
import { lengthOf, Part } from './Reading';
import type { Item, Talk } from './talk';
import { Icon } from './ui';

/* A workflow of Claude's. In the conversation it is one line. While it runs, it is also a row on the box, and from
   there it springs up, with its phases and agents, below a conversation that goes on. */

type Did = Extract<Item, { kind: 'step' }>;

/** Draws again each second, for the time. */
function useSeconds(runs: boolean): void {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!runs) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [runs]);
}

const many = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`);
const agentsOf = (n: number): string => `${n} agent${n === 1 ? '' : 's'}`;

/** "7 of 17 agents, 3 h 28 min", and once it is over "34 agents, 4 h 46 min, 4.9M tokens". */
function count(flows: Flows, run: Run): string {
  const state = flows.stateOf(run);
  const data = flows.dataOf(run);
  const ms = flows.lengthOf(run);
  const all = data?.agents ?? [];
  const over = all.filter((a) => a.state === 'done' || a.state === 'failed').length;
  return [
    state === 'failed' || state === 'stopped' || state === 'paused' ? state : '',
    all.length && (over < all.length ? `${over} of ${agentsOf(all.length)}` : state === 'doing' ? `${over} of ${agentsOf(over)}` : agentsOf(over)),
    ms !== null && lengthOf(ms),
    state !== 'doing' && !!data?.tokens && `${many(data.tokens)} tokens`,
  ].filter(Boolean).join(', ');
}

/* ---------- In the conversation ---------- */

const VERBS: Record<FlowState, string> = { doing: 'Running the workflow', done: 'Ran the workflow', failed: 'Ran the workflow', stopped: 'Stopped the workflow', paused: 'Paused the workflow' };

/** Where it was started. A click opens the panel, also long after. */
export function FlowLine({ talk, item }: { talk: Talk; item: Did }) {
  const { flows } = talk;
  const body = flowOf(item.done?.body)!;
  const run = flows.runs.find((r) => r.run === body.run);
  // It was stopped and goes on further down.
  const here = !!run && run.task === body.task;
  const state = here ? flows.stateOf(run) : flows.toldOf(body.task) ?? 'stopped';
  const known = !!run && !!flows.dataOf(run);
  useEffect(() => { if (here) flows.need(run); }, [here, state, known]);
  useSeconds(state === 'doing');
  return (
    <details className={`step${state === 'failed' ? ' bad' : ''}`} open={here && flows.open === body.run}>
      <summary onClick={(e) => { e.preventDefault(); if (run) flows.toggle(run.run); }}>
        {state === 'doing' ? <span className="moon" /> : <Icon name="branch" />}
        <span className="verb">{VERBS[state]}</span>
        <span className="what" title={body.about}>{body.name || item.target}{body.about && <small>{body.about}</small>}</span>
        <span className="got">{here ? count(flows, run) : 'goes on below'}</span>
        <span className="arrow"><Icon name="chevron" size={12} /></span>
      </summary>
    </details>
  );
}

const ENDS: Record<string, string> = { done: 'Workflow finished', failed: 'Workflow failed', stopped: 'Workflow stopped', paused: 'Workflow paused' };

/** Where Claude goes on because of it, with what came out of it. */
export function FlowEnd({ talk, item, source }: { talk: Talk; item: Did; source: string }) {
  const [open, setOpen] = useState(false);
  const { flows } = talk;
  const body = flowOf(item.given);
  const run = flows.runs.find((r) => r.run === body?.run);
  // After a pause, the time is that of the start that came after it.
  const ms = run && run.task === body?.task ? flows.lengthOf(run) : null;
  const all = item.done?.body ?? [];
  return (
    <details className={`step${item.done?.bad ? ' bad' : ''}${all.length ? '' : ' bare'}`} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary onClick={(e) => !all.length && e.preventDefault()}>
        <Icon name="branch" />
        <span className="verb">{ENDS[item.tool] ?? ENDS.done}</span>
        <span className="what" title={item.target}>{run?.name || item.target}</span>
        <span className="got">{ms !== null && lengthOf(ms)}</span>
        <span className="arrow"><Icon name="chevron" size={12} /></span>
      </summary>
      {open && all.map((b, i) => <Part key={i} body={b} file="" source={source} />)}
    </details>
  );
}

/** What it is going to do. */
export const Phases = ({ list }: { list: Phase[] }) => (
  <ol className="phases">{list.map((p, i) => <li key={i}><span>{i + 1}</span><b>{p.title}</b><span>{p.about}</span></li>)}</ol>
);

/* ---------- On the box ---------- */

/** One row for each that runs, and above the one you opened, its panel. A question of Claude's takes the place of that. */
export function FlowRows({ talk, hidden, onDone }: { talk: Talk; hidden: boolean; onDone: () => void }) {
  const { flows } = talk;
  const rows = flows.runs.filter((r) => flows.open === r.run || flows.stateOf(r) === 'doing');
  useSeconds(rows.some((r) => flows.stateOf(r) === 'doing'));
  return rows.map((run) => {
    const open = flows.open === run.run && !hidden;
    const state = flows.stateOf(run);
    const agents = flows.dataOf(run)?.agents ?? [];
    const over = agents.filter((a) => a.state === 'done' || a.state === 'failed').length;
    return (
      <Fragment key={run.run}>
        {open && <FlowPanel flows={flows} run={run} onDone={onDone} />}
        <button className={`queue flow${state === 'failed' ? ' bad' : ''}`} aria-expanded={open} title={open ? 'Close (Esc)' : 'Show its phases and agents'} onClick={() => { flows.toggle(run.run); onDone(); }}>
          {state === 'doing' ? <span className="moon" /> : <i className={`m ${state}`} />}
          <b>{run.name}</b>
          <span className="bar"><i style={{ width: `${(100 * over) / Math.max(1, agents.length)}%` }} /></span>
          <span className="num">{count(flows, run)}</span>
          <span className="up"><Icon name="chevron" size={12} /></span>
        </button>
      </Fragment>
    );
  });
}

function FlowPanel({ flows, run, onDone }: { flows: Flows; run: Run; onDone: () => void }) {
  const [picked, setPicked] = useState<number | null>(null);
  const state = flows.stateOf(run);
  const known = !!flows.dataOf(run);
  useEffect(() => flows.need(run), [run.task, state, known]);
  const phases = flows.phasesOf(run);
  // The one that is under way, or else the last that began.
  const doing = phases.findLastIndex((p) => p.state === 'doing');
  const at = Math.min(picked ?? (doing >= 0 ? doing : Math.max(0, phases.findLastIndex((p) => p.agents.length))), phases.length - 1);
  const phase = phases[at]!;
  const error = flows.dataOf(run)?.state === 'failed' ? flows.dataOf(run)!.error : '';
  return (
    <div className="wf" role="region" aria-label={`Workflow ${run.name}`} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); flows.toggle(null); onDone(); } }}>
      <div className="wf-phases" role="group" aria-label="Phases">
        {phases.map((p, i) => (
          <button key={i} aria-pressed={i === at} title={p.about || undefined} onClick={() => setPicked(i)}>
            <i className={`m ${p.state}`} /><span>{p.title}</span><span className="n">{p.agents.length > 0 && `${p.over} of ${p.agents.length}`}</span>
          </button>
        ))}
      </div>
      <div className="wf-agents" key={at}>
        {error && <p className="wf-about bad">{error.split('\n')[0]}</p>}
        {phase.about && <p className="wf-about">{phase.about}</p>}
        {phase.agents.map((a) => <AgentRow key={a.id || a.label} flows={flows} run={run} agent={a} />)}
        {!phase.agents.length && <p className="wf-about">{state === 'doing' ? 'Not begun yet.' : 'It did not get to this.'}</p>}
      </div>
    </div>
  );
}

function AgentRow({ flows, run, agent: a }: { flows: Flows; run: Run; agent: Agent }) {
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState<Awaited<ReturnType<Flows['words']>>>(null);
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  useEffect(() => {
    if (open && a.id) void flows.words(run, a.id).then((w) => !gone.current && setWords(w));
  }, [open, a.id, a.state]);
  const took = a.state === 'doing' ? (a.started ? Date.now() - a.started : 0) : a.ms;
  const asked = words?.asked || a.asked;
  const said = a.state === 'failed' ? undefined : words?.answered;
  const answer = said && (said.as === 'words' || said.as === 'text') ? said.text : a.answered;
  return (
    <details className="wf-agent" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <i className={`m ${a.state}`} />
        <span className="name" title={a.label}>{a.label}</span>
        <span className="n tok">{[a.model, a.state !== 'doing' && a.tokens > 0 && `${many(a.tokens)} tokens`].filter(Boolean).join(', ')}</span>
        <span className="n">{a.state === 'stopped' ? 'stopped' : a.state === 'failed' && took === null ? 'failed' : took ? lengthOf(took) : ''}</span>
        <span className="arrow"><Icon name="chevron" size={12} /></span>
      </summary>
      {open && (
        <dl>
          {asked && <><dt>Asked to</dt><dd>{asked}</dd></>}
          {answer && <><dt>{a.state === 'failed' ? 'What went wrong' : 'Answered'}</dt><dd className={said?.as === 'text' ? 'mono' : undefined}>{answer}</dd></>}
          {!asked && !answer && <dd>Nothing is written down about it yet.</dd>}
        </dl>
      )}
    </details>
  );
}
