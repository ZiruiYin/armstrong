import { useEffect, useRef, type KeyboardEvent } from 'react';
import { copyText, Prose } from './Prose';
import { realHome, StepRow } from './Reading';
import type { Recite } from './recite';
import { Seconds } from './RecitePanel';
import { forConversation, useSide, type Turn } from './side';
import type { Talk } from './talk';
import { flash, Icon } from './ui';

/** Why a question was not asked yet. It goes by itself after that. */
const HELD = { question: 'Waiting until you’ve answered Claude’s question', screen: 'Waiting until Claude’s own screen is closed' };

/** With both panels open, which one is in front. */
export function PanelSwitch({ talk, recite, on }: { talk: Talk; recite: Recite; on: 'side' | 'recite' }) {
  return (
    <div className="panel-switch" role="group" aria-label="Which panel">
      <button className="flat" aria-pressed={on === 'side'} onClick={() => talk.side.show()}>Side chat</button>
      <button className="flat" aria-pressed={on === 'recite'} onClick={() => { talk.side.back(); recite.show(); }}>Recite</button>
    </div>
  );
}

/** Claude's side chat (/btw): questions on the side, which do not become part of the conversation. */
export function SidePanel({ talk, recite, home }: { talk: Talk; recite: Recite; home: string }) {
  const { side } = talk;
  useSide(side);
  const el = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { turns, draft, note } = side;
  const waiting = side.waiting;
  const last = turns.at(-1);

  useEffect(() => {
    const focus = () => el.current?.focus({ preventScroll: true });
    side.focus = focus;
    if (side.here) focus();
    return () => { if (side.focus === focus) side.focus = null; };
  }, [side]);
  // The newest is at the bottom, in sight.
  useEffect(() => { list.current?.scrollTo({ top: 1e6 }); }, [turns.length, last?.answer, last?.bad, last?.held, last?.steps.length]);

  const toBox = () => {
    side.here = false;
    talk.focusBox?.();
  };
  const ask = () => {
    if (!draft.trim() || waiting) return;
    const question = draft;
    side.write('');
    void side.ask(question);
  };
  const close = () => {
    void side.close();
    toBox();
  };
  const use = (turn: Turn) => {
    const { text, shell } = talk.draft;
    // It would run as a command there.
    if (shell && text) return flash('The box has a shell command in it. Run or clear it first');
    const all = [text.trimEnd(), forConversation(turn)].filter(Boolean).join('\n\n');
    talk.setDraft({ text: all, caret: all.length, shell: false });
    toBox();
    requestAnimationFrame(() => document.querySelector('.write')?.scrollTo({ top: 1e6 }));
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.key !== 'Escape') return;
    // Claude must never get this one: it would stop its work.
    e.preventDefault();
    e.stopPropagation();
    toBox();
  };
  const onAskKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    ask();
  };

  const real = realHome(home);
  const source = talk.source ?? '';
  return (
    <aside className="side-chat" aria-label="Side chat" onKeyDown={onKey} onFocus={() => { side.here = true; }}>
      <header>
        {recite.open ? <PanelSwitch talk={talk} recite={recite} on="side" /> : <h2>Side chat</h2>}
        <button className="icon-btn" aria-label="Close the side chat" title="Close. This side chat ends" onClick={close}><Icon name="close" size={14} /></button>
      </header>
      <div className="side-talk" ref={list}>
        {!turns.length && (
          <p className="side-about">
            Ask Claude something on the side, while it works or not. It knows the conversation, but your questions here do not become part of it. While this panel is open, you can go on asking. Closing it ends this side chat.
          </p>
        )}
        {turns.map((t) => (
          <div key={t.key} className="side-turn">
            <div className="mine">{t.question}</div>
            {t.steps.length > 0 && (
              <div className="steps">
                {t.steps.map((s) => <StepRow key={s.id} item={{ ...s, key: 0 }} working={t === waiting} home={home} real={real} source={source} />)}
              </div>
            )}
            {t.answer !== null ? (
              <>
                <Prose text={t.answer} />
                <div className="side-acts">
                  <button className="flat" onClick={() => copyText(t.answer!)}>Copy</button>
                  <button className="flat" title="Puts the question and the answer in the box. It is not sent" onClick={() => use(t)}>Use in conversation</button>
                </div>
              </>
            ) : t.bad ? <p className="side-word bad">{t.bad}</p> : t.held ? <p className="side-word">{HELD[t.held]}</p> : <p className="side-word"><i className="moon" aria-hidden="true" />Answering… <Seconds since={t.since} /></p>}
          </div>
        ))}
        {note && <p className="side-note">{note}</p>}
      </div>
      <textarea
        ref={el} className="side-ask" rows={2} value={draft} spellCheck={false} aria-label="Side question"
        placeholder={turns.length ? 'Ask a follow-up' : 'Ask a side question'} onKeyDown={onAskKey} onChange={(e) => side.write(e.target.value)}
      />
      <div className="side-foot">
        <span>{waiting ? waiting.held ? 'Your question goes by itself after that' : 'Claude answers first' : 'Enter asks. Esc goes back to the box'}</span>
        <button className="btn primary" disabled={!draft.trim() || !!waiting} onClick={() => { ask(); side.focus?.(); }}>Ask</button>
      </div>
    </aside>
  );
}
