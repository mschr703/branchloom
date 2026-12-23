// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectPlanningButton, RequestedPlanning } from '../../src/renderer/components/ProjectPlanning';
import { requestPlanning } from '../../src/renderer/requested-planning';
import type { ProjectPlanningRequest, ProjectPlanningState } from '../../src/shared/project-planning';

const board = { projectId: 'harbour' }, ideas = { ...board, source: 'ideas' as const };
const team = { ...board, team: { workspaceId: 'workspace', expectedMemberId: 'member' } };
const state = (ideas: boolean): ProjectPlanningState => ({ status: 'idle', digest: 'first', cards: [], completed: 0, covered: 0, batches: 0, total: 0,
  excluded: { archived: 0, completed: 0, locked: 0 }, canApply: true, canPlan: true, agents: [], suggestions: [], unclassified: [], ...(ideas && { ideaColumns: [] }) });
const api = vi.fn(async (request: ProjectPlanningRequest) => state(request.source === 'ideas'));
let root: Root;
const dialogs = () => document.querySelectorAll('.pp-dialog').length;
const render = (...children: React.ReactNode[]) => act(async () => root.render(<>{children}</>));
const pass = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
const asked = () => api.mock.calls.map(([{ action: _action, ...scope }]) => scope);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(window, 'studio', { configurable: true, value: { projectPlanning: api } });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  api.mockClear();
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.advanceTimersByTime(60_000);
  document.body.replaceChildren(); vi.useRealTimers(); vi.unstubAllGlobals();
});

it('opens a requested proposal at the button for the same board or the same ideas, and only once', async () => {
  await render(<ProjectPlanningButton key="a" scope={team} />, <ProjectPlanningButton key="b" scope={ideas} />, <ProjectPlanningButton key="c" scope={board} chatGoal="Sort" />,
    <ProjectPlanningButton key="d" scope={board} />, <ProjectPlanningButton key="e" scope={board} />, <RequestedPlanning key="f" language="de" />);
  await act(async () => requestPlanning(board));
  await pass(5_000);
  expect(dialogs()).toBe(1);
  expect(asked()).toEqual([board]);
});

it('waits for a view that is still loading', async () => {
  await render(<RequestedPlanning key="f" language="de" />);
  await act(async () => requestPlanning(ideas));
  await pass(300);
  expect(dialogs()).toBe(0);
  const applied = vi.fn();
  await render(<ProjectPlanningButton key="b" scope={ideas} onApplied={applied} />, <RequestedPlanning key="f" language="de" />);
  await pass(5_000);
  expect(dialogs()).toBe(1);
});

it('opens the proposal by itself if no view offers this plan', async () => {
  await render(<ProjectPlanningButton key="d" scope={board} />, <ProjectPlanningButton key="t" scope={team} disabled />, <RequestedPlanning key="f" language="de" />);
  await act(async () => requestPlanning(team));
  expect(dialogs()).toBe(0);
  await pass(5_000);
  expect(dialogs()).toBe(1);
  expect(asked()).toEqual([team]);
  await act(async () => document.querySelector<HTMLButtonElement>('.pp-dialog header button')!.click());
  await pass(5_000);
  expect(dialogs()).toBe(0);
});

it('leaves an open planning dialog alone', async () => {
  await render(<ProjectPlanningButton key="d" scope={board} />, <ProjectPlanningButton key="b" scope={ideas} />, <RequestedPlanning key="f" language="de" />);
  await act(async () => document.querySelector<HTMLButtonElement>('.pp-open')!.click());
  await act(async () => { expect(requestPlanning(ideas)).toBe(false); });
  await pass(5_000);
  expect(dialogs()).toBe(1);
  expect(asked()).toEqual([board]);
});
