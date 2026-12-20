// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { Card, CardPriority, Column, StudioAPI } from '../../src/shared/types';
import { PlannerTableView } from '../../src/renderer/components/PlannerTableView';
import { TeamPlannerTableView } from '../../src/renderer/components/TeamPlannerTableView';

type Row = CollaborativeTeamBoard['cards'][number];
const target = { workspaceId: 'w', projectId: 'p', expectedMemberId: 'owner' };
const column: Column = { id: 'todo', projectId: target.projectId, name: 'To do', autoStart: false,
  position: 0, agentId: null, model: null, effort: null };
const stamp = '2026-01-02T03:04:05.000Z';

function fixture() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const row: Row = { id: 'map', columnId: column.id, title: 'Update map', priority: 'low', revision: 3,
    planningArea: 'Routes', nextStep: null, plannedDueDate: null, completedAt: null, assigneeMemberId: null,
    runningSince: null, memberRun: null };
  const save = vi.fn(async (_id: string, area: string | null, step: string | null, date: string | null) => {
    Object.assign(row, { planningArea: area, nextStep: step, plannedDueDate: date, revision: row.revision + 1 });
    return true;
  });
  const priority = vi.fn(async (_id: string, value: CardPriority) => {
    row.priority = value; row.revision++;
    return true;
  });
  const plan = vi.fn<StudioAPI['setTeamCardPlanning']>(async input => {
    await save(input.cardId, input.planningArea, input.nextStep, input.plannedDueDate ?? null);
    return { ...input, revision: row.revision, repeated: false };
  });
  const rank = vi.fn<StudioAPI['setTeamCardPriority']>(async input => {
    await priority(input.cardId, input.priority);
    return { ...input, revision: row.revision, repeated: false };
  });
  const open = vi.fn(), proposal = vi.fn(), reload = vi.fn(async () => {});
  const start = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { setTeamCardPlanning: plan, setTeamCardPriority: rank, startTeamMemberAgent: start,
    startSession: start });
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  let canLeave = () => true;
  const registerLeaveGuard = (guard: () => boolean) => { canLeave = guard; return () => { canLeave = () => true; }; };
  const render = async (mode: 'local' | 'team' = 'team', options: {
    legacy?: boolean; readOnly?: boolean; propose?: boolean; locked?: boolean; filtered?: boolean; member?: string;
  } = {}) => {
    const board: CollaborativeTeamBoard = { projectName: 'Map', observedAt: stamp, columns: [column], cards: [{ ...row }],
      recentMemberRuns: [], truncated: false, projectPauseState: 'active', queueState: 'off', supportsTableEdits: !options.legacy };
    const card: Card = { ...row, projectId: target.projectId, description: '', labels: [], wireframeRequired: false,
      createdAt: stamp, updatedAt: stamp, position: 0, archivedAt: null };
    await act(async () => {
      root.render(mode === 'local' ?
        <PlannerTableView cards={[card]} columns={[column]} sessions={[]} projectMembers={null} language="en"
          groupBy="area" onOpenCard={open} onSavePlanning={save} onSavePriority={priority} /> :
        <TeamPlannerTableView board={{ ...board, cards: options.filtered ? [] : board.cards }} allCards={board.cards}
          language="en" members={null} groupBy="area" onOpenCard={open} registerLeaveGuard={registerLeaveGuard}
          canPropose={options.propose} onOpenProposal={proposal} edit={options.readOnly ? undefined : {
            ...target, expectedMemberId: options.member ?? target.expectedMemberId, canPlan: !options.propose,
            locked: Boolean(options.locked), reload,
          }} />);
    });
  };
  const find = <T extends HTMLElement = HTMLButtonElement,>(selector: string) => host.querySelector<T>(selector)!;
  const click = async (selector: string) => act(async () => find(selector).click());
  const submit = () => click('form button[type=submit]');
  const fields = () => [...host.querySelectorAll<HTMLInputElement>('form input')];
  const fill = async (index: number, value: string) => act(async () => {
    const field = fields()[index]!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const choose = (value: string) => act(async () => {
    const select = find<HTMLSelectElement>('select');
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return { row, render, click, submit, fields, fill, find, choose, save, priority, plan, rank, open, proposal, reload, start,
    leave: () => canLeave() };
}

// Identical interaction contract, independently backed by the local and authenticated data paths.
it.each(['local', 'team'] as const)('uses the %s row to set and clear a date, change priority and reopen the same card', async mode => {
  const f = fixture();
  await f.render(mode);
  await f.click('.planner-table-date-cell button');
  expect(document.activeElement).toBe(f.fields()[2]);
  await f.fill(0, '  Geography ');
  await f.fill(1, 'Check signs');
  await f.fill(2, '2028-02-29');
  await f.submit();
  expect(f.save).toHaveBeenCalledExactlyOnceWith('map', 'Geography', 'Check signs', '2028-02-29');
  if (mode === 'team') expect(f.plan).toHaveBeenCalledExactlyOnceWith({ ...target, cardId: 'map', expectedRevision: 3,
    mutationId: expect.any(String), planningArea: 'Geography', nextStep: 'Check signs', expectedPlannedDueDate: null,
    plannedDueDate: '2028-02-29' });
  await f.render(mode);
  await f.click('.planner-table-next-cell button');
  expect(f.fields().map(field => field.value)).toEqual(['Geography', 'Check signs', '2028-02-29']);
  await f.fill(2, '');
  await f.submit();
  expect(f.save).toHaveBeenLastCalledWith('map', 'Geography', 'Check signs', null);
  await f.render(mode);
  await f.choose('high');
  expect(f.priority).toHaveBeenCalledExactlyOnceWith('map', 'high');
  if (mode === 'team') expect(f.rank).toHaveBeenCalledExactlyOnceWith({ ...target, cardId: 'map', expectedRevision: 5,
    mutationId: expect.any(String), priority: 'high' });
  await f.render(mode);
  expect(f.find<HTMLSelectElement>('select').value).toBe('high');
  expect(f.start).not.toHaveBeenCalled();
  expect(f.open).not.toHaveBeenCalled();
  await f.click('tr[data-card-id] td:first-child button');
  expect(f.open).toHaveBeenCalledExactlyOnceWith('map');
});

it('retains the unsent draft across filtering, offline lock and a competing date change, rebasing only edited fields', async () => {
  const f = fixture();
  vi.stubGlobal('confirm', vi.fn(() => false));
  await f.render();
  await f.click('.planner-table-next-cell button');
  await f.fill(1, 'Print tickets');
  expect(f.leave()).toBe(false);
  await f.render('team', { locked: true, filtered: true });
  expect(f.fields()[1]?.value).toBe('Print tickets');
  expect(f.fields()[1]?.disabled).toBe(true);
  await f.submit();
  f.row.plannedDueDate = '2029-03-04';
  await f.render();
  await f.submit();
  expect(f.plan).not.toHaveBeenCalled();
  await f.click('[role=status] button');
  expect(f.fields().map(field => field.value)).toEqual(['Routes', 'Print tickets', '2029-03-04']);
  expect(f.plan).not.toHaveBeenCalled();
  await f.submit();
  expect(f.plan).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ expectedPlannedDueDate: '2029-03-04',
    plannedDueDate: '2029-03-04', nextStep: 'Print tickets' }));
  expect(f.leave()).toBe(true);
});

it('reuses the exact uncertain mutation and revision through a newer poll, with no second edit', async () => {
  const f = fixture();
  f.plan.mockRejectedValueOnce(Error('Coordinator is unavailable.'));
  await f.render();
  await f.click('.planner-table-next-cell button');
  await f.fill(1, 'Review');
  await f.submit();
  const original = f.plan.mock.calls[0]![0];
  expect(f.find('[role=alert]')).toBeTruthy();
  f.row.revision++; f.row.nextStep = 'Review';
  f.plan.mockResolvedValueOnce({ ...original, revision: f.row.revision, repeated: true });
  await f.render();
  expect(f.fields()[1]?.disabled).toBe(true);
  await f.click('form > button');
  expect(f.plan.mock.calls).toEqual([[original], [original]]);
  expect(f.find('form')).toBeNull();
  expect(f.save).not.toHaveBeenCalled();
});

it('drops drafts on role loss and account switch, preserves proposal access and fails closed on legacy servers', async () => {
  const f = fixture();
  await f.render();
  await f.click('.planner-table-next-cell button');
  await f.fill(0, 'First account');
  await f.render('team', { member: 'replacement' });
  expect(f.find('form')).toBeNull();
  await f.click('.planner-table-next-cell button');
  expect(f.fields()[0]?.value).toBe('Routes');
  await f.fill(0, 'Second account');
  await f.render('team', { readOnly: true, propose: true });
  expect(f.find('form, select, .planner-table-edit-trigger')).toBeNull();
  await f.click('.team-planner-table-action button');
  expect(f.proposal).toHaveBeenCalledExactlyOnceWith('map');
  await f.render('team', { legacy: true });
  expect(f.find('form, select, .planner-table-edit-trigger')).toBeNull();
  await f.render('team', { propose: true });
  expect(f.find('.planner-table-edit-trigger')).toBeNull();
  expect(f.find('select')).toBeTruthy();
  f.row.planningArea = '[Sensitive planning text hidden]';
  await f.render();
  expect(f.find('.planner-table-edit-trigger')).toBeNull();
  expect(f.plan).not.toHaveBeenCalled();
  expect(f.rank).not.toHaveBeenCalled();
});
