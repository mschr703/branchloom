// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { CalendarDay, dayLines } from '../../src/renderer/components/CalendarDay';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const host = document.createElement('div');
let root: ReturnType<typeof createRoot> | null = null;
afterEach(async () => { await act(async () => root?.unmount()); root = null; host.remove(); });

async function show(lines: number, titles: string[], onMore = vi.fn(), onPick = vi.fn()) {
  document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(<CalendarDay day={{ day: 9, inMonth: true }} label="Tag 9" today={false} selected={false} lines={lines}
    entries={titles.map(title => ({ id: title, kind: 'planned', title, onOpen: () => undefined }))}
    more={count => `noch ${count}`} onPick={onPick} onMore={onMore} />));
  return { onMore, onPick, shown: [...host.querySelectorAll('.calendar-day-entry')].map(item => item.textContent) };
}

it('gives a low day fewer lines and a high one more', () => {
  expect([60, 80, 104, 150].map(dayLines)).toEqual([1, 2, 3, 5]);
  expect(dayLines(20)).toBe(1);
  expect(dayLines(900)).toBe(8);
});

it('names what fits and keeps the last line for the rest', async () => {
  expect((await show(2, ['Boot', 'Steg'])).shown).toEqual(['Boot', 'Steg']);
  await act(async () => root!.unmount());
  expect((await show(2, ['Boot', 'Steg', 'Möwe'])).shown).toEqual(['Boot']);
  expect(host.querySelector('.calendar-day-more')?.textContent).toBe('noch 2');
});

it('opens the whole day from the rest instead of picking the day', async () => {
  const { onMore, onPick } = await show(1, ['Boot', 'Steg']);
  const more = host.querySelector<HTMLButtonElement>('button.calendar-day-more')!;
  expect(more.textContent).toBe('noch 2');
  await act(async () => more.click());
  expect(onMore).toHaveBeenCalledOnce();
  expect(onPick).not.toHaveBeenCalled();
});
