import * as engine from './engine';
import type { Body, Item, Talk } from './talk';

/* Claude's workflows in one conversation: which there are, how each one goes, and the one that is open to look
   at. The conversation says when one began and ended. What its agents do is read from Claude's files, again and
   again as long as it runs and you can see it. */

/* ---------- What comes from the Rust side: the same shapes as in claude/workflows.rs ---------- */

export interface Phase { title: string; about: string }
export interface Agent {
  id: string;
  label: string;
  phase: string;
  state: 'doing' | 'done' | 'failed' | 'stopped';
  model: string | null;
  tokens: number;
  started: number;
  ms: number | null;
  asked: string;
  answered: string;
}
export interface Flow {
  name: string;
  about: string;
  state: 'doing' | 'done' | 'failed' | 'stopped';
  error: string;
  ms: number | null;
  tokens: number;
  phases: Phase[];
  agents: Agent[];
}
export interface AgentWords { asked: string; answered: Body | null }

/* ---------- One run ---------- */

export type FlowState = Flow['state'] | 'paused';
type FlowBody = Extract<Body, { as: 'flow' }>;
export type Run = Omit<FlowBody, 'as'> & { since: number };

/** The run that a step is about, when it is about one. */
export const flowOf = (all: Body[] | undefined): FlowBody | undefined => all?.find((b) => b.as === 'flow');

/** A phase, with the agents that were started in it. More of them may still come. */
export interface Shown extends Phase { agents: Agent[]; over: number; state: '' | 'doing' | 'done' | 'failed' }

const PAUSE = 5000;

export class Flows {
  /** The run you look at. There is one at a time. */
  open: string | null = null;
  /** Since when the Claude in this tab runs. A workflow ends with the Claude that started it. */
  private claude: number | null = null;
  private readonly data = new Map<string, Flow>();
  /** What was said about the end of a task. */
  private readonly told = new Map<string, FlowState>();
  private readonly tried = new Map<string, { times: number; at: number }>();
  private readonly busy = new Set<string>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private known: { version: number; runs: Run[] } = { version: -1, runs: [] };

  constructor(private readonly talk: Talk) {}

  /** All of them, in the order they were started. One that went on after a stop counts from then. */
  get runs(): Run[] {
    const version = this.talk.getVersion();
    if (this.known.version === version) return this.known.runs;
    const all = new Map<string, Run>();
    for (const item of this.talk.items) {
      if (item.kind !== 'step') continue;
      if (item.act === 'flowend') this.ended(item);
      const began = item.act === 'flow' && flowOf(item.done?.body);
      if (!began) continue;
      all.delete(began.run);
      // The file of its script may be gone. What Claude was given has the phases too.
      const phases = began.phases.length ? began.phases : item.given.find((b) => b.as === 'phases')?.list ?? [];
      all.set(began.run, { ...began, phases, since: item.when ?? item.heard ?? 0 });
    }
    this.known = { version, runs: [...all.values()] };
    return this.known.runs;
  }

  private ended(item: Extract<Item, { kind: 'step' }>): void {
    const task = flowOf(item.given)?.task;
    if (task) this.told.set(task, item.tool as FlowState);
  }

  /** Claude's own notice, which may not come into the conversation. Only this says that a stop was a pause. */
  notice(text: string): void {
    const task = /<task-id>([\w-]+)<\/task-id>/.exec(text)?.[1];
    const how = /<summary>[^<]* was (paused|stopped) by /.exec(text)?.[1];
    if (task && how) this.told.set(task, how as FlowState);
  }

  toldOf(task: string): FlowState | undefined { return this.told.get(task); }
  dataOf(run: Run): Flow | undefined { return this.data.get(key(run)); }

  stateOf(run: Run): FlowState {
    const told = this.told.get(run.task);
    const data = this.dataOf(run);
    if (data && data.state !== 'doing') return data.state === 'stopped' && told === 'paused' ? 'paused' : data.state;
    if (told) return told;
    return this.claude !== null && this.claude <= run.since + 1000 ? 'doing' : 'stopped';
  }

  get running(): Run[] { return this.runs.filter((r) => this.stateOf(r) === 'doing'); }

  /** How long it has been going, or how long it took. */
  lengthOf(run: Run): number | null {
    const data = this.dataOf(run);
    if (data?.ms != null) return data.ms;
    // After a pause, those that were done before it do not count again.
    const began = Math.min(...(data?.agents ?? []).map((a) => a.started).filter((at) => at >= run.since), Infinity);
    if (this.stateOf(run) === 'doing') return Date.now() - (began === Infinity ? run.since : began);
    const last = Math.max(...(data?.agents ?? []).map((a) => a.started + (a.ms ?? 0)));
    return began === Infinity || last <= began ? null : last - began;
  }

  /** The phases of the plan, also those that have not begun, and any others that came. */
  phasesOf(run: Run): Shown[] {
    const data = this.dataOf(run);
    const ends = this.stateOf(run) !== 'doing';
    const all = data && data.state !== 'doing' ? data.phases : [...run.phases, ...(data?.phases ?? []).filter((p) => !run.phases.some((q) => q.title === p.title))];
    const agents = (data?.agents ?? []).map((a): Agent => (ends && a.state === 'doing' ? { ...a, state: 'stopped' } : a));
    if (agents.some((a) => !a.phase) || !all.length) all.push({ title: '', about: '' });
    return all.map((p) => {
      const own = agents.filter((a) => a.phase === p.title);
      const over = own.filter((a) => a.state === 'done' || a.state === 'failed').length;
      const state = !own.length || (over < own.length && ends) ? '' : over < own.length ? 'doing' : own.some((a) => a.state === 'done') ? 'done' : 'failed';
      return { ...p, title: p.title || 'Agents', agents: own, over, state };
    });
  }

  toggle(run: string | null): void {
    this.open = this.open === run ? null : run;
    this.talk.redraw();
  }

  setClaude(since: number | null): void {
    if (this.claude === since) return;
    this.claude = since;
    this.talk.redraw();
  }

  /* ---------- Reading how they go ---------- */

  /** Called whenever something changed, or can be seen again. */
  wake(): void {
    if (this.timer || !this.talk.shown || !this.running.length) return;
    this.timer = setInterval(() => {
      const all = this.talk.shown ? this.running : [];
      if (all.length) return all.forEach((r) => void this.fetch(r));
      clearInterval(this.timer);
      this.timer = undefined;
    }, 1000);
    this.running.forEach((r) => void this.fetch(r));
  }

  /** One that is over, and that you can see. Its last file may come a moment later. */
  need(run: Run): void {
    const data = this.dataOf(run);
    if (this.stateOf(run) === 'doing' || (data && data.state !== 'doing')) return;
    const { times, at } = this.tried.get(key(run)) ?? { times: 0, at: 0 };
    if (times > 2) return;
    if (Date.now() - at < PAUSE) return void setTimeout(() => this.need(run), PAUSE);
    this.tried.set(key(run), { times: times + 1, at: Date.now() });
    void this.fetch(run).then(() => {
      const now = this.dataOf(run);
      if (!now || now.state === 'doing') setTimeout(() => this.need(run), times ? PAUSE : 1000);
    });
  }

  private async fetch(run: Run): Promise<void> {
    const home = run.home || this.talk.source;
    if (!home || this.busy.has(key(run))) return;
    this.busy.add(key(run));
    const flow = await engine.workflow(home, run.run, run.task, run.since).catch(() => null);
    this.busy.delete(key(run));
    if (!flow || JSON.stringify(flow) === JSON.stringify(this.dataOf(run))) return;
    this.data.set(key(run), flow);
    this.talk.redraw();
  }

  words(run: Run, agent: string): Promise<AgentWords | null> {
    return engine.workflowAgent(run.home || this.talk.source || '', run.run, agent).catch(() => null);
  }

  dispose(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }
}

const key = (run: Run): string => `${run.run} ${run.task}`;
