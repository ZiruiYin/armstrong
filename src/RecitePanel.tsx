import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { isMac } from './engine';
import { copyText, Prose } from './Prose';
import { useRecite, type Recite } from './recite';
import { useSide } from './side';
import { PanelSwitch } from './SidePanel';
import { ask } from './store';
import type { Talk } from './talk';
import { flash, Icon } from './ui';

/** The panel beside the conversation: what you say, and below it what Claude makes of it. */
export function RecitePanel({ recite, talk, home, onShape }: { recite: Recite; talk: Talk; home: string; onShape: () => void }) {
  useRecite(recite);
  useSide(talk.side);
  const el = useRef<HTMLTextAreaElement>(null);
  const { said, structure, prompt } = recite.now;
  const { busy, why, next, hearing } = recite;

  useEffect(() => {
    const focus = () => el.current?.focus({ preventScroll: true });
    recite.focus = focus;
    if (recite.here) focus();
    return () => { if (recite.focus === focus) recite.focus = null; };
  }, [recite]);

  // It listens only while you can see that it does.
  useEffect(() => {
    recite.panelIn(home);
    return () => recite.panelOut();
  }, [recite, home]);
  useEffect(() => { if (hearing && el.current) el.current.scrollTop = el.current.scrollHeight; }, [hearing, said]);

  const toBox = () => {
    recite.here = false;
    talk.focusBox?.();
  };
  const hide = () => {
    recite.hide();
    toBox();
  };
  const startAgain = async () => {
    if (recite.unused && !(await ask({ title: 'Your changes are not used yet', yes: 'Start again', no: 'Keep it', danger: true, text: 'You changed the prompt, and did not copy it or put it in the box. Starting again throws it away.' }))) return;
    recite.startAgain();
    recite.focus?.();
  };
  const put = () => {
    const { text, shell } = talk.draft;
    // It would run as a command there.
    if (shell && text) return flash('The box has a shell command in it. Run or clear it first');
    const all = [text.trimEnd(), prompt.trim()].filter(Boolean).join('\n\n');
    talk.setDraft({ text: all, caret: all.length, shell: false });
    recite.take();
    toBox();
    // The cursor is at the end, which may be out of sight.
    requestAnimationFrame(() => document.querySelector('.write')?.scrollTo({ top: 1e6 }));
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return; // The letters are still being chosen.
    if (e.key !== 'Escape') return;
    // Claude must never get this one: it would stop its work.
    e.preventDefault();
    e.stopPropagation();
    if (hearing) void recite.hush();
    else if (busy) recite.stop();
    else hide();
  };
  const onSaidKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || !(isMac ? e.metaKey : e.ctrlKey) || e.nativeEvent.isComposing) return;
    e.preventDefault();
    onShape();
  };

  const look = (what: typeof next) => (next === what ? 'btn primary' : 'btn ghost');
  return (
    <aside className="recite" aria-label="Recite" onKeyDown={onKey} onFocus={() => { recite.here = true; }}>
      <header>
        {talk.side.open ? <PanelSwitch talk={talk} recite={recite} on="recite" /> : <h2>Recite</h2>}
        <button className="icon-btn" aria-label="Close Recite" title="Close (Esc). Your words stay" onClick={hide}><Icon name="close" size={14} /></button>
      </header>
      <label htmlFor="recite-said">What you say</label>
      <textarea
        ref={el} id="recite-said" className="said" value={said} spellCheck={false} onKeyDown={onSaidKey} onChange={(e) => recite.say(e.target.value)}
        readOnly={!!hearing} placeholder="Press Record and talk. It may be a mess. You can also type."
      />
      <div className="acts">
        {hearing
          ? <button className="btn light" title="Esc" disabled={hearing.state === 'last'} onClick={() => { void recite.hush(); recite.focus?.(); }}>Stop</button>
          : <button className={look('record')} title="Claude writes down what you say" onClick={() => { recite.record(); recite.focus?.(); }}>Record</button>}
        <button className="btn ghost" disabled={!said && !prompt} onClick={() => void startAgain()}>Start again</button>
        {busy
          ? <button className="btn light" title="Esc" onClick={() => { recite.stop(); recite.focus?.(); }}>Stop shaping</button>
          : <button className={look('shape')} disabled={!said.trim()} title={isMac ? 'Cmd+Enter' : 'Ctrl+Enter'} onClick={onShape}>Shape</button>}
      </div>
      <div className="word" role="status">
        {hearing?.state === 'on' ? <p><i className="rec" aria-hidden="true" />Listening… <Seconds since={hearing.since} /></p>
          : hearing ? <p>{hearing.state === 'soon' ? 'One moment…' : 'Writing down the last words…'}</p>
          : busy ? <p><i className="moon" aria-hidden="true" />Shaping… <Seconds since={busy.since} /></p>
          : why ? <p className="bad">{why}</p>
          : recite.last && !said && !prompt ? <button className="flat" title="What you said before, and the prompt that you used" onClick={() => recite.bringBack()}>Bring back the last one</button>
          : !talk.source && <p>This session has no messages yet, so Claude only has your words to go by.</p>}
      </div>
      {structure && <section className={busy ? 'structure old' : 'structure'} aria-label="Structure"><h3>Structure</h3><Prose text={structure} /></section>}
      {(prompt || structure) && (
        <>
          <label htmlFor="recite-prompt">Prompt <small>You can edit it</small></label>
          <textarea id="recite-prompt" className={busy ? 'prompt old' : 'prompt'} value={prompt} readOnly={!!busy} spellCheck={false} onChange={(e) => recite.edit(e.target.value)} />
          <div className="acts">
            <button className="btn ghost" disabled={!prompt.trim()} onClick={() => { copyText(prompt); recite.take(); }}>Copy</button>
            <button className={look('put')} disabled={!prompt.trim() || !!busy} title="After what is already in the box. It is not sent" onClick={put}>Put in box</button>
          </div>
        </>
      )}
    </aside>
  );
}

export function Seconds({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  return <>{Math.max(0, Math.floor((now - since) / 1000))} s</>;
}
