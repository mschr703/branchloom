// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useMemberAway, useVisibleTeamPresence } from '../../src/renderer/use-visible-team-presence';
import type { TeamPresenceMember } from '../../src/shared/team-presence';

let clean: () => Promise<void>;
afterEach(async () => { await clean?.(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

function setup() {
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const member: TeamPresenceMember = {
    memberId: 'peer', displayName: 'Ada', view: 'board', cardId: 'card', observedAt: '2026-01-01T10:00:00Z',
  };
  const lookup = vi.fn(async () => ({ member: { id: 'myself' } }));
  const presence = vi.fn(async (): Promise<TeamPresenceMember[]> => [member, { ...member, memberId: 'myself' }]);
  vi.stubGlobal('studio', { teamWorkspace: lookup, teamProjectPresence: presence });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  function Probe({ id, epoch }: { id: string; epoch: number }) {
    const data = useVisibleTeamPresence('team', id, epoch);
    return <span>{JSON.stringify(data?.members ?? [])}</span>;
  }
  clean = async () => { await act(async () => root.unmount()); host.remove(); };
  const render = (id = 'project', epoch = 0) => act(async () => root.render(<Probe id={id} epoch={epoch} />));
  const visible = (show: boolean) => act(async () => {
    hidden = !show; document.dispatchEvent(new Event('visibilitychange'));
  });
  const tick = (milliseconds: number) => act(async () => vi.advanceTimersByTimeAsync(milliseconds));
  return { member, lookup, presence, render, visible, tick, rows: () => JSON.parse(host.textContent!) };
}

it('keeps fresh edit signals and timestamps even when the member and selected card stay the same', async () => {
  const { member, presence, render, tick, rows } = setup();
  await render();
  expect(rows()).toEqual([member]);
  presence.mockResolvedValueOnce([{ ...member, editing: true }]);
  await tick(4_000);
  expect(rows()).toEqual([{ ...member, editing: true }]);
  const later = { ...member, observedAt: '2026-01-01T10:00:05Z' };
  presence.mockResolvedValueOnce([later]);
  await tick(4_000);
  expect(rows()).toEqual([later]);
  presence.mockRejectedValueOnce(new Error('offline'));
  await tick(4_000);
  expect(rows()).toEqual([]);
});

it('hides stale data on a stalled request and drops its late response', async () => {
  const { member, presence, render, tick, rows } = setup();
  await render();
  let resolve!: (members: TeamPresenceMember[]) => void;
  presence.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await tick(15_001);
  expect(rows()).toEqual([]);
  await tick(5_000);
  await act(async () => resolve([member]));
  expect(rows()).toEqual([]);
  await tick(4_000);
  expect(rows()).toEqual([member]);
});

it('does not repopulate the UI from a stale project, a hidden window or a replaced login', async () => {
  const { member, presence, render, tick, rows, visible, lookup } = setup();
  await render();
  let resolve!: (members: TeamPresenceMember[]) => void;
  presence.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await tick(4_000);
  await visible(false);
  await act(async () => resolve([member]));
  expect(rows()).toEqual([]);
  await visible(true);
  expect(rows()).toEqual([member]);
  presence.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await render('second');
  expect(rows()).toEqual([]);
  lookup.mockResolvedValueOnce({ member: { id: 'peer' } });
  await render('second', 1);
  expect(rows()).toEqual([{ ...member, memberId: 'myself' }]);
  await act(async () => resolve([member]));
  expect(rows()).toEqual([{ ...member, memberId: 'myself' }]);
});

it('expires each actual edit separately, including the time spent fetching a server response', async () => {
  const { member, presence, render, tick, rows } = setup();
  let resolve!: (members: TeamPresenceMember[]) => void;
  presence.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await render();
  await tick(1_000);
  await act(async () => resolve([
    { ...member, visibleForMs: 3_900, editing: true, editingForMs: 1_500 },
    { ...member, memberId: 'old', visibleForMs: 800 },
  ]));
  expect(rows()).toHaveLength(1);
  expect(rows()[0].editing).toBe(true);
  await tick(501);
  expect(rows()[0].editing).toBeUndefined();
  await tick(2_400);
  expect(rows()).toEqual([]);
});

it('does not renew the editing claim when the next request stalls', async () => {
  const { member, presence, render, tick, rows } = setup();
  presence.mockResolvedValueOnce([{ ...member, editing: true }]).mockReturnValueOnce(new Promise(() => {}));
  await render();
  await tick(10_001);
  expect(rows()).toEqual([member]);
  await tick(5_000);
  expect(rows()).toEqual([]);
});

it('calls somebody away only after a while, because another window may just be in front', async () => {
  const { member, render, tick } = setup();
  await render();
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  function Away({ members, id = 'peer' }: { members?: TeamPresenceMember[]; id?: string }) { return <span>{String(useMemberAway(id, members))}</span>; }
  const show = async (members?: TeamPresenceMember[], id?: string) => { await act(async () => root.render(<Away members={members} id={id} />)); return host.textContent; };
  // Nobody has looked yet, and then the first look finds nobody.
  expect(await show()).toBe('false');
  expect(await show([])).toBe('true');
  expect(await show([member])).toBe('false');
  expect(await show([])).toBe('false');
  await tick(20_000);
  expect(await show([member])).toBe('false');
  expect(await show([])).toBe('false');
  await tick(30_000);
  expect(host.textContent).toBe('true');
  // A hidden window does not look. What it finds afterwards counts at once.
  expect(await show()).toBe('true');
  expect(await show([member])).toBe('false');
  expect(await show()).toBe('false');
  expect(await show([])).toBe('true');
  await act(async () => root.unmount());
  host.remove();
});
