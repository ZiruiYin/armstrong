import { useRef, type MouseEvent as Click, type PointerEvent as Press } from 'react';
import { flushSync } from 'react-dom';

/** This close to the end of a full row, the row scrolls along. */
const EDGE = 28;

/**
 * Drag a tab sideways to another place in its row. The others make room while you drag, and Escape puts
 * it back. Give what this returns to each tab; `move` gets the tab and its new place among them.
 */
export function useTabDrag(move: (id: string, to: number) => void, done: () => void) {
  const dragged = useRef(false);

  const press = (e: Press<HTMLElement>, id: string) => {
    if (e.button !== 0 || (e.target as Element).closest('.icon-btn, input')) return;
    const tab = e.currentTarget;
    const row = tab.parentElement!;
    const tabs = () => [...row.querySelectorAll<HTMLElement>(':scope > [data-tab]')];
    const first = tabs().indexOf(tab);
    const from = e.clientX;
    const grip = from - tab.getBoundingClientRect().left;
    let x = from;
    dragged.current = false;

    const place = () => {
      if (!tab.isConnected) return stop();
      const all = tabs();
      const at = all.indexOf(tab);
      const width = tab.offsetWidth;
      const last = all.at(-1)!;
      // offsetLeft is where a tab belongs, whatever it is moved by on the screen.
      const wanted = x - row.getBoundingClientRect().left + row.scrollLeft - grip;
      const left = Math.max(all[0]!.offsetLeft, Math.min(wanted, last.offsetLeft + last.offsetWidth - width));
      const middle = (t: HTMLElement) => t.offsetLeft + t.offsetWidth / 2;
      let to = at;
      all.forEach((t, i) => {
        if (i > at && left + width > middle(t)) to = i;
        if (i < to && i < at && left < middle(t)) to = i;
      });
      if (to !== at) flushSync(() => move(id, to));
      tab.style.transform = `translateX(${left - tab.offsetLeft}px)`;
    };
    const onMove = (m: PointerEvent) => {
      x = m.clientX;
      if (!dragged.current) {
        if (Math.abs(x - from) < 6) return;
        dragged.current = true;
        tab.dataset['dragged'] = '';
        document.body.classList.add('dragging');
      }
      place();
    };
    const scroll = setInterval(() => {
      const r = row.getBoundingClientRect();
      const by = x < r.left + EDGE ? -8 : x > r.right - EDGE ? 8 : 0;
      if (!dragged.current || !by) return;
      row.scrollLeft += by;
      place();
    }, 16);
    function stop() {
      clearInterval(scroll);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', onKey, true);
      document.body.classList.remove('dragging');
      tab.style.transform = '';
      delete tab.dataset['dragged'];
      if (!dragged.current) return;
      done();
      // The click that follows letting go is part of the drag.
      setTimeout(() => { dragged.current = false; });
    }
    function cancel() {
      if (dragged.current && tab.isConnected) move(id, first);
      stop();
    }
    function onKey(k: KeyboardEvent) {
      if (k.key !== 'Escape' || !dragged.current) return;
      k.preventDefault();
      k.stopPropagation();
      cancel();
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', onKey, true);
  };

  return (id: string) => ({
    'data-tab': id,
    onPointerDown: (e: Press<HTMLElement>) => press(e, id),
    onClickCapture: (e: Click) => dragged.current && e.stopPropagation(),
  });
}
