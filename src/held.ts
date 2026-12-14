import { useEffect, useState } from 'react';
import { isMac } from './engine';

/** Long enough that the numbers do not flash up at every Ctrl+C. */
const WAIT = 200;

const KEY = isMac ? 'Meta' : 'Control';
const others = (e: KeyboardEvent): boolean => e.shiftKey || e.altKey || (isMac ? e.ctrlKey : e.metaKey);

/** A dialog is in front, so the projects behind it are out of reach. */
export const dialogOpen = (): boolean => !!document.querySelector('dialog[open]');

/** The number on this key, from 1 to 9. On some keyboards the number row gives a number only with Shift. */
export function numberOf(e: KeyboardEvent): number | null {
  const number = /^[1-9]$/.test(e.key) ? e.key : /^Digit([1-9])$/.exec(e.code)?.[1];
  return number ? Number(number) : null;
}

/** Ctrl, or Command on a Mac, is held down and nothing but numbers was pressed with it. */
export function useHeld(): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      clearTimeout(timer);
      setHeld(false);
    };
    const down = (e: KeyboardEvent) => {
      if (e.key === KEY && !others(e)) {
        if (e.repeat) return;
        clearTimeout(timer);
        timer = setTimeout(() => !dialogOpen() && setHeld(true), WAIT);
      } else if (others(e) || numberOf(e) === null) hide();
    };
    const up = (e: KeyboardEvent) => e.key === KEY && hide();
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', hide); // The key may be let go in another window.
    return () => {
      hide();
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', hide);
    };
  }, []);
  return held;
}
