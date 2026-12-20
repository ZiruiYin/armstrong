import { lexer, type Token, type Tokens } from 'marked';
import { memo, type ReactNode } from 'react';
import * as engine from './engine';
import { flash } from './ui';

/* Text the way Claude writes it: headings, lists, tables and code. Nothing in it is ever taken as HTML. */

const WORDS = /\b(const|let|var|function|return|if|else|elif|for|while|of|in|new|class|extends|import|export|from|default|async|await|private|public|readonly|this|self|true|false|True|False|None|null|undefined|type|interface|fn|pub|use|mut|match|impl|struct|enum|def|with|as|not|and|or|try|except|catch|throw|raise)\b/;
const painter = (comment: RegExp) =>
  new RegExp([comment, /('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`)/, WORDS, /\b(\d[\d_.]*)\b/, /([A-Za-z_]\w*)(?=\()/].map((r) => r.source).join('|'), 'g');
const SLASHES = painter(/(\/\/[^\n]*)/);
const HASHES = painter(/((?<![\w$])#[^\n]*)/);
const HASHED = /^(py|python|rb|ruby|sh|bash|zsh|yaml|yml|toml|r|ps1|powershell|dockerfile|makefile|gitignore|env|conf)$/i;
const PLAIN = /^(|text|txt|md|markdown|log|console|output|plain\w*)$/i;

/** Colours for code, by its language or the end of its file name. Very long code stays plain, so it opens at once. */
export function paint(code: string, language: string): ReactNode {
  if (PLAIN.test(language) || code.length > 60_000) return code;
  const all: ReactNode[] = [];
  let at = 0;
  for (const m of code.matchAll(HASHED.test(language) ? HASHES : SLASHES)) {
    if (m.index > at) all.push(code.slice(at, m.index));
    all.push(<span key={m.index} className={m[1] ? 'c' : m[2] ? 's' : m[3] ? 'k' : m[4] ? 'n' : 'f'}>{m[0]}</span>);
    at = m.index + m[0].length;
  }
  all.push(code.slice(at));
  return all;
}

export const copyText = (text: string): void =>
  void navigator.clipboard.writeText(text).then(() => flash('Copied'), () => flash('Could not copy that'));

export function Copy({ text, label = 'Copy' }: { text: () => string; label?: string }) {
  return <button className="flat copy" onClick={() => copyText(text())}>{label}</button>;
}

export function Web({ url, children }: { url: string; children: ReactNode }) {
  return <a href={url} title={url} onClick={(e) => { e.preventDefault(); void engine.openLink(url).catch(() => undefined); }}>{children}</a>;
}

const HTML: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': '\u00a0' };
const letters = (text: string) => text.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (c) => HTML[c] ?? c);

const inline = (tokens: Token[] | undefined): ReactNode =>
  (tokens ?? []).map((t, i): ReactNode => {
    switch (t.type) {
      case 'strong': return <strong key={i}>{inline(t.tokens)}</strong>;
      case 'em': return <em key={i}>{inline(t.tokens)}</em>;
      case 'del': return <del key={i}>{inline(t.tokens)}</del>;
      case 'codespan': return <code key={i}>{(t as Tokens.Codespan).text}</code>;
      case 'br': return <br key={i} />;
      case 'link': {
        const link = t as Tokens.Link;
        // A place in a file, which has nowhere to open.
        return /^https?:/.test(link.href) ? <Web key={i} url={link.href}>{inline(link.tokens)}</Web> : <span key={i} title={link.href}>{inline(link.tokens)}</span>;
      }
      case 'image': return <span key={i}>{(t as Tokens.Image).text || (t as Tokens.Image).href}</span>;
      case 'text':
        if ('tokens' in t && t.tokens) return <span key={i}>{inline(t.tokens)}</span>;
        // Claude's own lines are lines.
        return letters((t as Tokens.Text).text).split('\n').flatMap((line, n) => (n ? [<br key={`${i}-${n}`} />, line] : [line]));
      case 'escape': return (t as Tokens.Escape).text;
      default: return t.raw;
    }
  });

const blocks = (tokens: Token[]): ReactNode =>
  tokens.map((t, i): ReactNode => {
    switch (t.type) {
      case 'space': case 'def': return null;
      case 'heading': return (t as Tokens.Heading).depth === 1 ? <h2 key={i}>{inline(t.tokens)}</h2> : <h3 key={i}>{inline(t.tokens)}</h3>;
      case 'code': {
        const code = t as Tokens.Code;
        const language = code.lang?.split(/\s/)[0] ?? '';
        return <div key={i} className="sheet"><pre>{paint(code.text, language)}</pre><Copy text={() => code.text} /></div>;
      }
      case 'blockquote': return <blockquote key={i}>{blocks(t.tokens ?? [])}</blockquote>;
      case 'hr': return <hr key={i} />;
      case 'list': {
        const list = t as Tokens.List;
        const items = list.items.map((item, n) => (
          <li key={n} className={item.task ? (item.checked ? 'task done' : 'task') : undefined}>{item.task && <i />}{blocks(item.tokens.filter((x) => x.type !== 'checkbox'))}</li>
        ));
        return list.ordered ? <ol key={i} start={Number(list.start) || 1}>{items}</ol> : <ul key={i}>{items}</ul>;
      }
      case 'table': {
        const table = t as Tokens.Table;
        return (
          <div key={i} className="table">
            <table>
              <thead><tr>{table.header.map((c, n) => <th key={n} align={c.align ?? undefined}>{inline(c.tokens)}</th>)}</tr></thead>
              <tbody>{table.rows.map((row, r) => <tr key={r}>{row.map((c, n) => <td key={n} align={c.align ?? undefined}>{inline(c.tokens)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        );
      }
      // In a list, text that is not a paragraph of its own.
      case 'text': return <span key={i}>{'tokens' in t && t.tokens ? inline(t.tokens) : inline([t])}</span>;
      case 'paragraph': return <p key={i}>{inline(t.tokens)}</p>;
      default: return <p key={i}>{t.raw.trim()}</p>; // HTML is shown as the letters it is.
    }
  });

export const Prose = memo(function Prose({ text }: { text: string }) {
  return <div className="prose">{blocks(lexer(text))}</div>;
});

/** Your own message. Files, commands and code stand out, and the rest stays as you typed it. */
export function Typed({ text, command = true }: { text: string; command?: boolean }) {
  return text.split(/```\w*\n?([\s\S]*?)```/).map((part, i) => {
    if (i % 2) return <pre key={i}><code>{part.replace(/\n$/, '')}</code></pre>;
    return part.replace(/^\n|\n$/g, '').split(/(`[^`\n]+`|(?<=^|\s)@[^\s]+|(?<![\s\S])\/[\w:.-]+(?=\s|$))/).map((p, n) => {
      if (!(n % 2)) return p;
      if (p[0] === '`') return <code key={`${i}-${n}`}>{p.slice(1, -1)}</code>;
      if (p[0] === '/' && (i || n > 1 || !command)) return p;
      return <span key={`${i}-${n}`} className={p[0] === '/' ? 'cmd' : 'ref'}>{p}</span>;
    });
  });
}
