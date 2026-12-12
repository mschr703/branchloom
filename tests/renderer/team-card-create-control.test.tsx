// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamCardCreateControl } from '../../src/renderer/components/TeamCardCreateControl';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';

const board = { columns: [
  { id: 'todo', name: 'To Do', startsAgent: false },
  { id: 'running', name: 'Executing', startsAgent: true },
], cards: [], queueState: 'off' } as unknown as CollaborativeTeamBoard;
const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
});

it('shows direct creation only to an approver and retries an uncertain reply with the same mutation ID', async () => {
  const createTeamCard = vi.fn().mockRejectedValueOnce(new Error('Coordinator is unavailable.'))
    .mockResolvedValue({ cardId: 'created-card', repeated: true });
  Object.defineProperty(window, 'studio', { configurable: true, value: { createTeamCard } });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onCreated = vi.fn().mockRejectedValueOnce(new Error('Board reload failed.'))
    .mockResolvedValue(undefined);
  const onOpenWhiteboard = vi.fn();
  const render = (canCreate: boolean, canPropose: boolean, currentBoard = board) =>
    <TeamCardCreateControl workspaceId="workspace" projectId="project" board={currentBoard}
      canCreate={canCreate} canPropose={canPropose} onCreated={onCreated} onOpenWhiteboard={onOpenWhiteboard} />;
  try {
    await act(async () => { root.render(render(true, true)); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-card-create-trigger')!.click(); });
    expect([...host.querySelectorAll('option')].map((option) => option.textContent)).toEqual(['To Do']);
    const title = host.querySelector<HTMLInputElement>('input')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, ' Shared task ');
      title.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
    await act(async () => { host.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Coordinator is unavailable');
    await act(async () => { host.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Board reload failed');
    expect(host.querySelector('form')).not.toBeNull();
    await act(async () => { host.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(createTeamCard).toHaveBeenCalledTimes(3);
    expect(createTeamCard.mock.calls[0]![0]).toEqual(createTeamCard.mock.calls[1]![0]);
    expect(createTeamCard.mock.calls[1]![0]).toEqual(createTeamCard.mock.calls[2]![0]);
    expect(createTeamCard.mock.calls[0]![0]).toMatchObject({ columnId: 'todo', title: 'Shared task' });
    expect(onCreated).toHaveBeenCalledWith('created-card');
    await act(async () => { root.render(render(false, true)); });
    expect(host.querySelector('.team-card-create-trigger')).toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-card-create-proposal button')!.click(); });
    expect(onOpenWhiteboard).toHaveBeenCalledOnce();
    await act(async () => { root.render(render(false, false)); });
    expect(host.querySelector('.team-card-create-proposal')).toBeNull();
    await act(async () => { root.render(render(true, false, { ...board, queueState: 'running' })); });
    expect(host.querySelector<HTMLButtonElement>('.team-card-create-trigger')?.disabled).toBe(true);
    expect(host.querySelector('.team-card-create-hint')?.textContent).toContain('Projektlauf zuerst anhalten');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});
