import { useCallback, useEffect, useState } from 'react';

const HOUR = 3_600_000;
/** Shorter breaks need no report. */
export const PAUSE = 2 * HOUR;
/** A report that is still open after this belongs to another day. The next one begins anew. */
const OPEN = 12 * HOUR;
const EVERY = 30_000, PROJECTS = 40;
const KEY = 'branchloom:last-here';

/** From the last sign of the person in this project until they came back. */
export interface Away { since: number; until: number }
interface Visit { at: number; away?: Away }

export function visited(before: Visit | undefined, now: number): Visit {
  if (!before || now < before.at) return { at: now };
  if (now - before.at < PAUSE) return { ...before, at: now };
  const open = before.away && now - before.away.until < OPEN ? before.away : undefined;
  return { at: now, away: { since: open?.since ?? before.at, until: now } };
}

const time = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
function read(): Record<string, Visit> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (!saved || typeof saved !== 'object') return {};
    return Object.fromEntries(Object.entries(saved as Record<string, Visit | null>).flatMap(([id, visit]) => !visit || !time(visit.at) ? []
      : [[id, { at: visit.at, ...(time(visit.away?.since) && time(visit.away?.until) && { away: { since: visit.away.since, until: visit.away.until } }) }]]));
  } catch { return {}; }
}
/** Only ids and times. */
function save(place: string, visit: Visit) {
  const rows = Object.entries({ ...read(), [place]: visit }).sort(([, a], [, b]) => b.at - a.at).slice(0, PROJECTS);
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(rows))); }
  catch { /* Without storage there is no report. */ }
}

/** Notices when the person comes back to this project after a pause, also after a new start of the app. Nothing leaves the device. */
export function useAway(place: string | null) {
  const [found, setFound] = useState<{ place: string; away: Away } | null>(null);
  useEffect(() => {
    if (!place) return;
    let last = -Infinity, point: string | undefined;
    const here = () => {
      const now = Date.now();
      if (document.hidden || Math.abs(now - last) < EVERY) return;
      last = now;
      const visit = visited(read()[place], now), { away } = visit;
      save(place, visit);
      setFound(before => !away ? null : before?.place === place && before.away.since === away.since && before.away.until === away.until ? before : { place, away });
    };
    // Only a real hand counts. A test window of an agent can close at night and give the focus back to this one,
    // and the browser also reports a pointer that only lies there while the page moves below it.
    const moved = ({ screenX, screenY }: PointerEvent) => {
      const next = `${screenX} ${screenY}`;
      if (point !== undefined && point !== next) here();
      point = next;
    };
    const signs = ['pointerdown', 'keydown', 'wheel'] as const;
    for (const sign of signs) window.addEventListener(sign, here, { capture: true, passive: true });
    window.addEventListener('pointermove', moved, { passive: true });
    return () => {
      for (const sign of signs) window.removeEventListener(sign, here, { capture: true });
      window.removeEventListener('pointermove', moved);
    };
  }, [place]);
  const close = useCallback(() => {
    if (!place) return;
    save(place, { at: Date.now() });
    setFound(null);
  }, [place]);
  return { away: found?.place === place ? found.away : null, close };
}
