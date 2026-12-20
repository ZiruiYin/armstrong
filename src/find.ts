/* Finding things by a few of their letters, for the lists above what you type. */

/** From here on, the letters stand together in the name. */
export const SURE = 30;

/** How well a name fits. 0 is not at all. `q` is in small letters. */
export function score(name: string, q: string): number {
  if (!q) return 1;
  const n = name.toLowerCase();
  if (n === q) return 100;
  if (n.startsWith(q)) return 80 - n.length / 100;
  const at = n.indexOf(q);
  if (at > 0) {
    const part = n.split(/[:\-_/\\. ]/).findIndex((p) => p.startsWith(q));
    return (part >= 0 ? 60 - part : 40) - n.length / 100;
  }
  if (q.length < 2) return 0;
  let k = 0;
  for (const c of n) if (c === q[k]) k++;
  return k === q.length ? 15 - n.length / 100 : 0;
}

/** The ones that fit, the best first. Equal ones keep their order. */
export function best<T>(all: T[], by: (x: T) => number, most = 400): T[] {
  return all
    .map((x, i) => [by(x), i, x] as const)
    .filter(([s]) => s > 0)
    .sort((a, b) => b[0] - a[0] || a[1] - b[1])
    .slice(0, most)
    .map(([, , x]) => x);
}

/** The name in parts, with the letters that were found marked. */
export function lit(name: string, q: string): [text: string, found: boolean][] {
  if (!q || !score(name, q)) return [[name, false]];
  const n = name.toLowerCase();
  let pos = 0;
  let at = -1;
  for (const part of n.split(/(?<=[:\-_/\\. ])/)) {
    if (at < 0 && part.startsWith(q)) at = pos;
    pos += part.length;
  }
  if (at < 0) at = n.indexOf(q);
  if (at >= 0) return ([[name.slice(0, at), false], [name.slice(at, at + q.length), true], [name.slice(at + q.length), false]] as [string, boolean][]).filter(([t]) => t);
  let k = 0;
  return [...name].map((c) => {
    const found = c.toLowerCase() === q[k];
    if (found) k++;
    return [c, found];
  });
}
