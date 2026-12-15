// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamRunOrderEditor } from '../../src/renderer/components/TeamRunOrderEditor';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { TEAM_ORDER_CYCLE } from '../../src/shared/team-run-order';
import { TEAM_RUN_WAITING } from '../../src/shared/team-run-gate';

function orderFixture() {
  const members = { workspaceId: 'ws', projectId: 'p', memberId: 'owner' };
  const make = (id: string, title: string) => ({
    id, title, columnId: 'first', priority: 'normal', nextStep: null, plannedDueDate: null, runningSince: null,
    memberRun: null, completedAt: null, revision: 6, assigneeMemberId: null, planningArea: null,
  }) as CollaborativeTeamBoard['cards'][number];
  const parent = make('a','Inventar'), child = make('b','Shop');
  const board: CollaborativeTeamBoard = { projectName: 'Spiel', observedAt: new Date().toISOString(),
    projectPauseState: 'active', queueState: 'off', cards: [child,parent], columns: [], recentMemberRuns: [], truncated: false };
  const save = vi.fn(async () => ({ repeated: false }));
  const reload = vi.fn(async () => {});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { changeTeamRunOrder: save });
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const render = () => act(async () => {
    root.render(<TeamRunOrderEditor {...members} board={board} card={child} onReload={reload} />);
  });
  const choose = () => act(async () => {
    const select = host.querySelector('select')!;
    select.value = parent.id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const button = (text: string) => [...host.querySelectorAll('button')].find(b => b.textContent!.includes(text));
  const click = (text: string) => act(async () => button(text)!.click());
  return { host, render, click, choose, save, reload, child, parent, board, button };
}

it('shows the direction before saving and confirms just one explicit edge', async () => {
  const f = orderFixture();
  await f.render();
  await f.choose();
  expect(Array.from(f.host.querySelectorAll('.team-order-direction > *'), e => e.textContent?.trim()))
    .toEqual(['Inventar','danach','Shop']);
  expect(f.save).not.toHaveBeenCalled();
  await f.click('Abbrechen');
  expect(f.save).not.toHaveBeenCalled();
  await f.choose();
  await f.click('Reihenfolge bestätigen');
  expect(f.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'add', expectedMemberId: 'owner',
    childCardId: 'b', prerequisiteCardId: 'a', confirmed: true, expectedChildRevision: 6, expectedPrerequisiteRevision: 6 }));
  expect(f.reload).toHaveBeenCalledOnce();
});

it('does not silently retarget a stale choice or permit a start during pause', async () => {
  const f = orderFixture();
  await f.render();
  await f.choose();
  f.parent.revision++;
  await f.render();
  expect(f.button('Reihenfolge bestätigen')?.disabled).toBe(true);
  expect(f.host.textContent).toContain('Plan hat sich geändert');
  await f.click('Abbrechen');
  await f.choose();
  f.board.projectPauseState = 'paused';
  await f.render();
  expect(f.button('Reihenfolge bestätigen')?.disabled).toBe(true);
  expect(f.save).not.toHaveBeenCalled();
});

it('only removes a manual edge, explains a cycle without showing arbitrary server text, and reuses the mutation', async () => {
  const f = orderFixture();
  f.child.runGate = { cardId: 'b', canStart: false, dependencies: [
    { prerequisiteCardId: 'a', detail: TEAM_RUN_WAITING.missing, runId: null, source: 'whiteboard', status: 'blocked' },
  ] };
  await f.render();
  expect(f.button('lösen')).toBeUndefined();
  f.child.runGate.dependencies[0]!.source = 'manual';
  await f.render();
  await f.click('Vorgänger');
  await f.click('Verknüpfung lösen');
  expect(f.save).toHaveBeenCalledWith(expect.objectContaining({ action: 'remove' }));
  f.child.runGate = undefined;
  f.child.revision++;
  await f.render();
  await f.choose();
  f.save.mockRejectedValueOnce(new Error('internal ' + TEAM_ORDER_CYCLE));
  await f.click('Reihenfolge bestätigen');
  expect(f.host.textContent).toContain('Kreis');
  expect(f.host.textContent).not.toContain('internal');
  await f.click('Reihenfolge bestätigen');
  expect(f.save.mock.calls[2]).toEqual(f.save.mock.calls[1]);
});
