import { useEffect, useRef, useState, type ReactNode } from 'react';
import { statusLabel, type Status } from './model';

const paths = {
  plus: 'M8 3v10M3 8h10',
  close: 'M4 4l8 8M12 4l-8 8',
  chevron: 'M6 4l4 4-4 4',
  folder: 'M2 4.5h4l1.5 1.5H14v7H2z',
  folderPlus: 'M2 4.5h4l1.5 1.5H14v7H2zM8 7.8v3.4M6.3 9.5h3.4',
  pencil: 'M3 13l.7-2.8L11 3l2 2-7.2 7.3z',
  gear: 'M8 5.8a2.2 2.2 0 100 4.4 2.2 2.2 0 000-4.4zM8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6L5 5M11 11l1.4 1.4M3.6 12.4L5 11M11 5l1.4-1.4',
  window: 'M8.5 3H2v10h12V7.5M2 6h6.5M12 1.8v4M10 3.8h4',
  windows: 'M5 4V2h9v7h-2M2 5h9v8H2zM4.7 7.2l3.6 3.6M8.3 7.2l-3.6 3.6',
  dots: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  panelLeft: 'M2 3h12v10H2zM6 3v10',
  panelRight: 'M2 3h12v10H2zM10 3v10',
  file: 'M4 2h5l3 3v9H4zM9 2v3h3',
  search: 'M7 2.8a4.2 4.2 0 100 8.4 4.2 4.2 0 000-8.4zM10.2 10.2l3.3 3.3',
  run: 'M3 4l4 4-4 4M8.5 12H13',
  globe: 'M8 2a6 6 0 100 12A6 6 0 008 2zM2 8h12M8 2c2.4 2.4 2.4 9.6 0 12M8 2c-2.4 2.4-2.4 9.6 0 12',
  book: 'M8 4C6.5 3 4.5 3 2.5 3.3v9c2-.3 4-.3 5.5.7 1.5-1 3.5-1 5.5-.7v-9C11.5 3 9.5 3 8 4zM8 4v9',
  plug: 'M6 2v3.5M10 2v3.5M4 5.5h8V8a4 4 0 01-8 0zM8 12v2.5',
  picture: 'M2 3h12v10H2zM2 11l3.5-3.5 3 3 2-2L14 12M10.5 6h.01',
  branch: 'M4.5 2.5v11M4.5 10c0-3 7-1.5 7-5M11.5 5V2.5',
  list: 'M3 4h.5M3 8h.5M3 12h.5M6.5 4H13M6.5 8H13M6.5 12H13',
};

export type IconName = keyof typeof paths;

export function Icon({ name, size = 16 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={name === 'dots' ? 2 : 1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

let flashing: HTMLElement | undefined;

/** A word that goes away by itself. For messages that matter there is `notice`. */
export function flash(text: string): void {
  flashing?.remove();
  const el = document.createElement('div');
  flashing = el;
  el.className = 'notice flash';
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), 1400);
}

export function Dot({ status }: { status: Status }) {
  return <span className={`dot dot-${status}`} role="img" aria-label={statusLabel[status]} title={statusLabel[status]} />;
}

export function InlineEdit({ value, label, onDone }: { value: string; label: string; onDone: (next: string | null) => void }) {
  const [text, setText] = useState(value);
  const settled = useRef(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.select(), []);
  const settle = (next: string | null) => {
    if (settled.current) return;
    settled.current = true;
    onDone(next && next.trim() && next.trim() !== value ? next.trim() : null);
  };
  return (
    <input
      ref={ref}
      className="inline-edit"
      aria-label={label}
      value={text}
      autoFocus
      onChange={(e) => setText(e.target.value)}
      onBlur={() => settle(text)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') settle(text);
        if (e.key === 'Escape') {
          e.preventDefault();
          settle(null);
        }
      }}
    />
  );
}

/** A list of things to do, at a point on the screen. Its buttons have role="menuitem". */
export function Menu({ x, y, label, wide, onClose, children }: { x: number; y: number; label: string; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const items = () => [...(ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
    items()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (e.key !== 'Escape' && !step) return;
      e.preventDefault();
      e.stopPropagation();
      if (step) {
        const all = items();
        all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]?.focus();
      } else {
        close.current();
        before?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return (
    <>
      <div className="menu-back" onMouseDown={onClose} />
      <div ref={ref} className={wide ? 'menu wide' : 'menu'} role="menu" aria-label={label} style={{ left: x, top: y, maxHeight: `calc(100vh - ${y + 8}px)` }}>{children}</div>
    </>
  );
}

export function Modal({ title, onClose, children, size }: { title: string; onClose: () => void; children: ReactNode; size: 'small' | 'medium' | 'wide' }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${size}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="modal-body">
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
