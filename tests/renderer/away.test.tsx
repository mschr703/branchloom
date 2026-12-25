// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PAUSE, useAway, visited } from '../../src/renderer/away';

const HOUR = 3_600_000, evening = new Date(2026, 2, 3, 22, 10).getTime(), morning = new Date(2026, 2, 4, 8, 0).getTime();

it('counts only a real pause and begins it with the last sign of the person', () => {
  expect(visited(undefined, evening)).toEqual({ at: evening });
  expect(visited({ at: evening }, evening + PAUSE - 1)).toEqual({ at: evening + PAUSE - 1 });
  expect(visited({ at: evening }, morning)).toEqual({ at: morning, away: { since: evening, until: morning } });
  // Working on keeps the report that is still open.
  expect(visited({ at: morning, away: { since: evening, until: morning } }, morning + 60_000)).toEqual({ at: morning + 60_000, away: { since: evening, until: morning } });
});

it('keeps an open report over the next short pause, but does not carry yesterday along', () => {
  const open = { at: morning + 60_000, away: { since: evening, until: morning } };
  expect(visited(open, morning + 3 * HOUR).away).toEqual({ since: evening, until: morning + 3 * HOUR });
  const late = { at: evening + 24 * HOUR, away: { since: evening, until: morning } };
  expect(visited(late, morning + 24 * HOUR).away).toEqual({ since: evening + 24 * HOUR, until: morning + 24 * HOUR });
});

it('starts again when the clock was set back', () => {
  expect(visited({ at: morning, away: { since: evening, until: morning } }, evening)).toEqual({ at: evening });
});

let root: ReturnType<typeof createRoot> | undefined, seen: ReturnType<typeof useAway>;
function Probe({ place }: { place: string | null }) { seen = useAway(place); return null; }
const key = () => sign(new KeyboardEvent('keydown', { key: 'a' }));
/** Opens a project and touches it. */
const open = async (place: string | null) => { await act(async () => root!.render(<Probe place={place} />)); await key(); };
const start = async (place: string | null) => { root = createRoot(document.createElement('div')); await open(place); };
const quit = () => act(async () => { root?.unmount(); root = undefined; });
const sign = (event: Event) => act(async () => { window.dispatchEvent(event); });
const pointer = (screenX: number) => sign(new MouseEvent('pointermove', { screenX, screenY: 5 }));
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ now: evening, toFake: ['Date'] });
});
afterEach(async () => { await quit(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

it('reports a night after a new start, once per project, until it is closed', async () => {
  await start('garden');
  expect(seen.away).toBeNull();
  await quit();
  vi.setSystemTime(morning);
  await start('garden');
  expect(seen.away).toEqual({ since: evening, until: morning });
  // Another project has its own last visit. This one was never open.
  await open('harbour');
  expect(seen.away).toBeNull();
  await open('garden');
  expect(seen.away).toEqual({ since: evening, until: morning });
  await quit(); await start('garden');
  expect(seen.away).toEqual({ since: evening, until: morning });
  await act(async () => seen.close());
  expect(seen.away).toBeNull();
  await quit(); await start('garden');
  expect(seen.away).toBeNull();
});

it('notices the return to an app that stayed open, and nobody by a pointer that only lies there', async () => {
  await start('garden');
  await pointer(100);
  vi.setSystemTime(morning);
  await pointer(100);
  expect(seen.away).toBeNull();
  await pointer(101);
  expect(seen.away).toEqual({ since: evening, until: morning });
});

it('waits for the hand of the person, whatever opens the app or gives it the focus', async () => {
  await start('garden'); await quit();
  vi.setSystemTime(morning - HOUR);
  root = createRoot(document.createElement('div'));
  await act(async () => root!.render(<Probe place="garden" />));
  await sign(new Event('focus'));
  expect(seen.away).toBeNull();
  vi.setSystemTime(morning);
  await key();
  expect(seen.away).toEqual({ since: evening, until: morning });
});

it('keeps only ids and times, and works without storage', async () => {
  await start('garden');
  expect(Object.keys(localStorage)).toHaveLength(1);
  expect(JSON.parse(localStorage.getItem(Object.keys(localStorage)[0]!)!)).toEqual({ garden: { at: evening } });
  await quit();
  localStorage.setItem(Object.keys(localStorage)[0]!, '{"garden":{"at":"soon","away":7}}');
  await start('garden');
  expect(seen.away).toBeNull();
  await quit();
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw Error('blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('blocked'); });
  await start('garden');
  expect(seen.away).toBeNull();
});

it('forgets the projects that were not opened for the longest time', async () => {
  await start(null);
  for (let index = 0; index < 45; index++) { vi.setSystemTime(evening + index * 60_000); await open(`project-${index}`); }
  const kept = Object.keys(JSON.parse(localStorage.getItem(Object.keys(localStorage)[0]!)!));
  expect(kept).toHaveLength(40);
  expect(kept).toContain('project-44');
  expect(kept).not.toContain('project-0');
});
