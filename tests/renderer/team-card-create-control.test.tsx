// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { TeamCardCreateControl, type TeamCardCreateHandle } from '../../src/renderer/components/TeamCardCreateControl';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { PendingTeamCardCreate } from '../../src/main/team-card-create-outbox';

const board = { columns: [
  { id: 'todo', name: 'To Do', startsAgent: false },
  { id: 'running', name: 'Executing', startsAgent: true },
], cards: [], queueState: 'off' } as unknown as CollaborativeTeamBoard;
const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => {
  if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
});

const review = { id: 'review', name: 'Review', startsAgent: false };
const twoColumns = { ...board, columns: [...board.columns, review] };

function columnForm() {
  const pendingTeamCardCreate = vi.fn().mockResolvedValue(null);
  const createTeamCard = vi.fn().mockResolvedValue({ cardId: 'made', repeated: false });
  const acknowledgeTeamCardCreate = vi.fn().mockResolvedValue(undefined);
  const onCreated = vi.fn().mockResolvedValue(undefined);
  const available = vi.fn();
  const onLabelsChanged = vi.fn(async (): Promise<unknown> => undefined);
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    pendingTeamCardCreate, createTeamCard, acknowledgeTeamCardCreate } });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let mounted = true;
  const unmount = async () => {
    if (mounted) await act(async () => { root.unmount(); });
    mounted = false;
  };
  onTestFinished(async () => { await unmount(); host.remove(); });
  const handle = createRef<TeamCardCreateHandle>();
  const render = (current = twoColumns, canCreate = true, projectId = 'project', offline = false, memberId = 'owner', canDescribe = true) => act(async () => {
    root.render(<>
      <button type="button" className="plus" onClick={() => handle.current?.openInColumn(review.id)}>+</button>
      <TeamCardCreateControl ref={handle} workspaceId="workspace" projectId={projectId} board={current} expectedMemberId={memberId}
        canCreate={canCreate} canDescribe={canDescribe} canPropose offline={offline} onCreated={onCreated} onLabelsChanged={onLabelsChanged} onOpenWhiteboard={() => undefined}
        onAvailabilityChange={available} />
    </>);
  });
  const open = (id: string) => act(async () => { handle.current!.openInColumn(id); });
  const input = () => document.querySelector<HTMLInputElement>('.task-composer input')!;
  const select = () => document.querySelector<HTMLSelectElement>('.task-composer select')!;
  const enter = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
  const submit = () => document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  return { host, render, available, open, input, select, enter, submit, unmount,
    pendingTeamCardCreate, createTeamCard, acknowledgeTeamCardCreate, onCreated, onLabelsChanged };
}

const teamLabel = (id: string, name: string) => ({ id, name, color: 'default', revision: 1, cards: 0, stored: 0 });
const withLabels = (...labels: ReturnType<typeof teamLabel>[]) => ({ ...twoColumns, supportsCardDetails: true, supportsLabels: true, labels }) as CollaborativeTeamBoard & typeof twoColumns;
const chips = () => [...document.querySelectorAll('.task-composer .card-label-editor-chip')].map(chip => chip.textContent);
const pick = async (name: string) => {
  await act(async () => document.querySelector<HTMLInputElement>('.task-composer [role=combobox]')!.focus());
  await act(async () => [...document.querySelectorAll<HTMLElement>('.task-composer [role=option]')].find(option => option.textContent === name)!.click());
};

it('creates a card with the chosen shared labels', async () => {
  const f = columnForm();
  await f.render(withLabels(teamLabel('l1', 'Bug'), teamLabel('l2', 'Sound')));
  await f.open('todo');
  await f.enter('Coin check');
  await pick('Sound');
  await act(async () => { f.submit(); });
  expect(f.createTeamCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Coin check', details: { description: '', priority: 'none', labelIds: ['l2'] } }));
});

it('takes a deleted label out of the draft, follows a renamed one and says so before anything is sent', async () => {
  const f = columnForm();
  await f.render(withLabels(teamLabel('l1', 'Bug'), teamLabel('l2', 'Sound')));
  await f.open('todo');
  await f.enter('Coin check');
  await pick('Bug');
  await pick('Sound');
  await f.render(withLabels(teamLabel('l2', 'Audio')));
  expect(chips()).toEqual(['Audio']);
  expect(document.querySelector('.task-composer [role=alert]')!.textContent).toContain('Hier steht der neue Stand');
  expect(f.input().value).toBe('Coin check');
  await act(async () => { f.submit(); });
  expect(f.createTeamCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ details: { description: '', priority: 'none', labelIds: ['l2'] } }));
});

it('loads the labels again when the server refused one and keeps the rest of the draft', async () => {
  const f = columnForm();
  f.createTeamCard.mockRejectedValueOnce(Error('PROJECT_LABEL_CHANGED'));
  await f.render(withLabels(teamLabel('l1', 'Bug'), teamLabel('l2', 'Sound')));
  await f.open('todo');
  await f.enter('Coin check');
  await pick('Bug');
  await pick('Sound');
  await act(async () => { f.submit(); });
  expect(f.onLabelsChanged).toHaveBeenCalledOnce();
  await f.render(withLabels(teamLabel('l2', 'Sound')));
  expect(f.input().value).toBe('Coin check');
  expect(chips()).toEqual(['Sound']);
  expect(document.querySelector('.task-composer [role=alert]')!.textContent).toContain('Hier steht der neue Stand');
});

it('uses one form and one outbox for all column buttons, keeps the title and restores focus on Escape', async () => {
  const f = columnForm();
  await f.render();
  expect(f.available).toHaveBeenLastCalledWith(true);
  await f.open('todo');
  await f.enter('Prepare playtest');
  const plus = f.host.querySelector<HTMLButtonElement>('.plus')!;
  const escape = () => act(async () => { document.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  await escape();
  await act(async () => { plus.focus(); plus.click(); });
  expect(document.querySelectorAll('form')).toHaveLength(1);
  expect(f.select().value).toBe('review');
  expect(f.input().value).toBe('Prepare playtest');
  expect(document.activeElement).toBe(f.input());
  await escape();
  expect(document.querySelector('form')).toBeNull();
  expect(document.activeElement).toBe(plus);
  expect(f.createTeamCard).not.toHaveBeenCalled();
  await f.open('review');
  expect(f.input().value).toBe('Prepare playtest');
  await act(async () => { f.submit(); f.submit(); });
  expect(f.createTeamCard).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace', projectId: 'project',
    expectedMemberId: 'owner', columnId: 'review', title: 'Prepare playtest', mutationId: expect.any(String) });
  expect(f.pendingTeamCardCreate).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'owner' });
  expect(f.onCreated).toHaveBeenCalledExactlyOnceWith('made');
  expect(f.acknowledgeTeamCardCreate).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace', projectId: 'project',
    expectedMemberId: 'owner', cardId: 'made', mutationId: f.createTeamCard.mock.calls[0]![0].mutationId });
  await f.unmount();
  expect(f.available).toHaveBeenLastCalledWith(false);
});

it('drops an unsent draft when another member opens the same board and rejects a mismatched recovery', async () => {
  const f = columnForm();
  await f.render();
  await f.open('todo');
  await f.enter('Unsent title');
  f.pendingTeamCardCreate.mockResolvedValueOnce({ workspaceId: 'workspace', projectId: 'project', memberId: 'owner',
    title: 'Earlier title', mutationId: 'first', cardId: null, columnId: 'todo' });
  await f.render(twoColumns, true, 'project', false, 'admin');
  expect(f.pendingTeamCardCreate).toHaveBeenLastCalledWith({ workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'admin' });
  expect(document.querySelector('input')).toBeNull();
  expect(f.host.textContent).not.toContain('Earlier title');
  expect(f.host.querySelector('[role=alert]')).toBeTruthy();
  await act(async () => f.host.querySelector<HTMLButtonElement>('[role=alert] button')!.click());
  await f.open('todo');
  expect(f.input().value).toBe('');
  expect(f.createTeamCard).not.toHaveBeenCalled();
  expect(f.acknowledgeTeamCardCreate).not.toHaveBeenCalled();
});

it.each(['accepted', 'failed'])('ignores a late %s retry when the member changes', async result => {
  const f = columnForm();
  f.pendingTeamCardCreate.mockResolvedValueOnce({ workspaceId: 'workspace', projectId: 'project', memberId: 'owner',
    title: 'Earlier title', mutationId: 'first', cardId: null, columnId: 'todo' });
  let settle!: () => void;
  f.createTeamCard.mockReturnValueOnce(new Promise((resolve, reject) => {
    settle = () => result === 'accepted' ? resolve({ cardId: 'made' }) : reject(new Error('Late error'));
  }));
  await f.render();
  await act(async () => f.host.querySelector<HTMLButtonElement>('.team-card-create-pending button')!.click());
  expect(f.createTeamCard).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'owner',
    title: 'Earlier title', columnId: 'todo', mutationId: 'first' });
  await f.render(twoColumns, true, 'project', false, 'admin');
  await act(async () => settle());
  expect(f.onCreated).not.toHaveBeenCalled();
  expect(f.acknowledgeTeamCardCreate).not.toHaveBeenCalled();
  expect(f.pendingTeamCardCreate).toHaveBeenCalledTimes(2);
  expect(f.host.textContent).not.toContain('Earlier title');
  expect(f.host.querySelector('[role=alert]')).toBeNull();
});

it('rechecks a recovered prerequisite only through the ordered route and only after a click', async () => {
  const f = columnForm();
  const insertTeamCardBefore = vi.fn(async () => ({ prerequisiteCardId: 'made' }));
  Object.assign(window.studio, { insertTeamCardBefore });
  f.pendingTeamCardCreate.mockResolvedValue({ workspaceId: 'workspace', projectId: 'project', columnId: 'todo',
    memberId: 'owner', title: 'Jump height', mutationId: 'same-request', cardId: null,
    before: { childCardId: 'hud', expectedChildRevision: 7 } });
  await f.render();
  expect(f.host.textContent).toContain('#hud');
  expect(insertTeamCardBefore).not.toHaveBeenCalled();
  await act(async () => f.host.querySelector<HTMLButtonElement>('.team-card-create-pending button')!.click());
  expect(f.createTeamCard).not.toHaveBeenCalled();
  expect(insertTeamCardBefore).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace', projectId: 'project',
    expectedMemberId: 'owner', columnId: 'todo', title: 'Jump height', childCardId: 'hud',
    expectedChildRevision: 7, confirmed: true, mutationId: 'same-request' });
  expect(f.onCreated).toHaveBeenCalledWith('made');
});

it('keeps unsent creation details locked during an outage without sending or redirecting the task', async () => {
  const f = columnForm();
  await f.render();
  await f.open('review');
  await f.enter('Compare builds');
  await f.render(twoColumns, true, 'project', true);
  expect(f.input().value).toBe('Compare builds');
  expect(f.input().disabled).toBe(true);
  expect(f.select().disabled).toBe(true);
  expect(f.available).toHaveBeenLastCalledWith(false);
  expect(document.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  await f.open('todo');
  await f.enter('Late input');
  await act(async () => { f.submit(); });
  expect(f.createTeamCard).not.toHaveBeenCalled();
  await f.render();
  expect(f.input().value).toBe('Compare builds');
  expect(f.input().disabled).toBe(false);
  expect(f.select().value).toBe('review');
  expect(f.pendingTeamCardCreate).toHaveBeenCalledOnce();
  expect(f.createTeamCard).not.toHaveBeenCalled();
  await act(async () => { f.submit(); });
  expect(f.createTeamCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Compare builds', columnId: 'review' }));
});

it.each(['deleted', 'automatic'])('requires a new destination if the chosen column becomes %s', async mode => {
  const f = columnForm();
  await f.render();
  await f.open('review');
  await f.enter('Keep this title');
  await f.render(mode === 'deleted' ? board : { ...board, columns: [...board.columns, { ...review, startsAgent: true }] });
  expect(f.select().value).toBe('');
  expect(document.querySelector('.task-composer [role="alert"]')?.textContent).toContain('Spalte');
  expect(document.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  await act(async () => { f.submit(); });
  expect(f.createTeamCard).not.toHaveBeenCalled();
  await f.open('todo');
  expect(f.input().value).toBe('Keep this title');
  expect(f.select().value).toBe('todo');
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it('prevents column shortcuts from bypassing permissions, auto-start, queue and pending checks', async () => {
  const f = columnForm();
  await f.render(twoColumns, false);
  await f.open('todo');
  expect(f.pendingTeamCardCreate).not.toHaveBeenCalled();
  expect(f.input()).toBeNull();
  // The queue would start an agent on a card in To Do.
  await f.render({ ...twoColumns, queueState: 'running' });
  await f.open('todo');
  expect(f.available).toHaveBeenLastCalledWith(true);
  expect(f.input()).toBeNull();
  await f.render();
  await f.open('running');
  await f.open('unknown');
  expect(f.input()).toBeNull();
  let resolve!: (value: { cardId: string; repeated: boolean }) => void;
  f.createTeamCard.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await f.open('todo');
  await f.enter('Check once');
  await act(async () => { f.submit(); });
  expect(f.available).toHaveBeenLastCalledWith(false);
  await f.open('review');
  expect(f.input()).toBeNull();
  expect(f.host.querySelector('.team-card-create-pending')?.textContent).toContain('Check once');
  await act(async () => { resolve({ cardId: 'made', repeated: false }); });
  expect(f.createTeamCard).toHaveBeenCalledOnce();
  expect(f.available).toHaveBeenLastCalledWith(true);
});

it('waits for the outbox and never exposes a draft to a different project or permission scope', async () => {
  const f = columnForm();
  await f.render();
  await f.open('review');
  await f.enter('First project only');
  let resolve!: (value: null) => void;
  f.pendingTeamCardCreate.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await f.render(twoColumns, true, 'another-project');
  expect(f.available).toHaveBeenLastCalledWith(false);
  await f.open('review');
  expect(f.input()).toBeNull();
  await act(async () => { resolve(null); });
  expect(f.available).toHaveBeenLastCalledWith(true);
  expect(f.input()).toBeNull();
  await f.open('todo');
  expect(f.input().value).toBe('');
  await f.enter('Second project only');
  await f.render(twoColumns, false, 'another-project');
  await f.render(twoColumns, true, 'another-project');
  await f.open('review');
  expect(f.input().value).toBe('');
  expect(f.createTeamCard).not.toHaveBeenCalled();
});

it('resumes an uncertain card after remount and a failed board reload without creating a second card', async () => {
  let saved: PendingTeamCardCreate | null = null;
  const pendingTeamCardCreate = vi.fn(async () => saved);
  const createTeamCard = vi.fn(async (input: { workspaceId: string; projectId: string;
    columnId: string; title: string; mutationId: string }) => {
    const command = { ...input, memberId: 'owner', cardId: null };
    if (saved && JSON.stringify({ ...saved, cardId: null }) !== JSON.stringify(command))
      throw new Error('Second card would be unsafe.');
    saved = command;
    if (createTeamCard.mock.calls.length === 1) throw new Error('Coordinator is unavailable.');
    saved = { ...command, cardId: 'created-card' };
    return { cardId: 'created-card', repeated: true };
  });
  const acknowledgeTeamCardCreate = vi.fn(async () => { saved = null; });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    pendingTeamCardCreate, createTeamCard, acknowledgeTeamCardCreate } });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const host = document.createElement('div'); document.body.append(host);
  const onCreated = vi.fn().mockRejectedValueOnce(new Error('Board reload failed.'))
    .mockResolvedValue(undefined);
  const onOpenWhiteboard = vi.fn();
  const render = (canCreate: boolean, canPropose: boolean, currentBoard = board, canStart = false) =>
    <TeamCardCreateControl canStart={canStart} workspaceId="workspace" projectId="project" board={currentBoard} expectedMemberId="owner"
      canCreate={canCreate} canPropose={canPropose} onCreated={onCreated} onOpenWhiteboard={onOpenWhiteboard} />;
  let root = createRoot(host);
  try {
    await act(async () => { root.render(render(true, true)); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-card-create-trigger')!.click(); });
    expect([...document.querySelectorAll('.task-composer select')[0]!.querySelectorAll('option')].map((option) => option.textContent)).toEqual(['To Do']);
    const input = document.querySelector<HTMLInputElement>('.task-composer input')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, ' Shared task ');
      input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { document.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(host.querySelector('.team-card-create-pending')?.textContent).toContain('Anlage noch nicht bestätigt');
    expect(host.querySelector('.team-card-create-trigger')).toBeNull();
    const firstMutation = createTeamCard.mock.calls[0]![0].mutationId;
    await act(async () => { root.unmount(); }); root = createRoot(host);
    await act(async () => { root.render(render(true, true)); });
    expect(pendingTeamCardCreate.mock.calls.length).toBeGreaterThanOrEqual(2);
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-card-create-pending button')!.click(); });
    expect(createTeamCard.mock.calls[1]![0].mutationId).toBe(firstMutation);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Board reload failed');
    expect(saved?.cardId).toBe('created-card');
    await act(async () => { root.unmount(); }); root = createRoot(host);
    await act(async () => { root.render(render(true, true)); });
    expect(host.querySelector('.team-card-create-pending')?.textContent).toContain('Aufgabe angelegt');
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-card-create-pending button')!.click(); });
    expect(createTeamCard).toHaveBeenCalledTimes(2);
    expect(acknowledgeTeamCardCreate).toHaveBeenCalledWith({ workspaceId: 'workspace',
      projectId: 'project', expectedMemberId: 'owner', mutationId: firstMutation, cardId: 'created-card' });
    expect(host.querySelector('.team-card-create-trigger')).not.toBeNull();
    await act(async () => { root.render(render(false, true)); });
    expect(host.querySelector('.team-card-create-trigger')).toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-card-create-proposal button')!.click(); });
    expect(onOpenWhiteboard).toHaveBeenCalledOnce();
    await act(async () => { root.render(render(false, false)); });
    expect(host.querySelector('.team-card-create-proposal')).toBeNull();
    await act(async () => { root.render(render(true, false, { ...board, queueState: 'running' })); });
    expect(host.querySelector<HTMLButtonElement>('.team-card-create-trigger')?.disabled).toBe(true);
    await act(async () => { root.render(render(true, false, { ...board, queueState: 'running' }, true)); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-card-create-trigger')!.click(); });
    expect(document.querySelector('.task-composer')!.textContent).toContain('In „To Do“ kann ein Agent mit dieser Aufgabe beginnen');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('blocks creation if the protected pending-command check fails', async () => {
  const pendingTeamCardCreate = vi.fn().mockRejectedValueOnce(new Error('Protected storage unavailable.'))
    .mockResolvedValueOnce(null);
  const createTeamCard = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: { pendingTeamCardCreate, createTeamCard } });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamCardCreateControl workspaceId="workspace" projectId="project" expectedMemberId="owner"
      board={board} canCreate canPropose={false} onCreated={async () => undefined} onOpenWhiteboard={() => undefined} />); });
    expect(host.querySelector('.team-card-create-trigger')).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Protected storage unavailable');
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-card-create-pending button')!.click(); });
    expect(host.querySelector('.team-card-create-trigger')).not.toBeNull();
    expect(createTeamCard).not.toHaveBeenCalled();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('returns to editable details after a definite server rejection cleared the command', async () => {
  const pendingTeamCardCreate = vi.fn().mockResolvedValue(null);
  const createTeamCard = vi.fn().mockRejectedValue(new Error('Coordinator request failed (HTTP 400).'));
  Object.defineProperty(window, 'studio', { configurable: true, value: { pendingTeamCardCreate, createTeamCard } });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamCardCreateControl workspaceId="workspace" projectId="project" expectedMemberId="owner"
      board={board} canCreate canPropose={false} onCreated={async () => undefined} onOpenWhiteboard={() => undefined} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-card-create-trigger')!.click(); });
    const input = document.querySelector<HTMLInputElement>('.task-composer input')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Synthetic task');
      input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { document.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(document.querySelector('form')).not.toBeNull();
    expect(document.querySelector<HTMLInputElement>('.task-composer input')!.value).toBe('Synthetic task');
    expect(document.querySelector('.task-composer [role="alert"]')?.textContent).toContain('Angaben prüfen');
    expect(host.querySelector('.team-card-create-pending')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('opens an already confirmed card during a running queue without another POST', async () => {
  const pendingTeamCardCreate = vi.fn().mockResolvedValue({ workspaceId: 'workspace', projectId: 'project',
    memberId: 'owner', columnId: 'todo', title: 'Confirmed task', mutationId: 'mutation', cardId: 'card' });
  const createTeamCard = vi.fn();
  const acknowledgeTeamCardCreate = vi.fn().mockResolvedValue(undefined);
  const onCreated = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    pendingTeamCardCreate, createTeamCard, acknowledgeTeamCardCreate } });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamCardCreateControl workspaceId="workspace" projectId="project" expectedMemberId="owner"
      board={{ ...board, queueState: 'running' }} canCreate canPropose={false}
      onCreated={onCreated} onOpenWhiteboard={() => undefined} />); });
    const button = host.querySelector<HTMLButtonElement>('.team-card-create-pending button')!;
    expect(button.disabled).toBe(false);
    await act(async () => { button.click(); });
    expect(onCreated).toHaveBeenCalledWith('card');
    expect(createTeamCard).not.toHaveBeenCalled();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('checks an uncertain card during a running queue with its original mutation', async () => {
  const command: PendingTeamCardCreate = { workspaceId: 'workspace', projectId: 'project',
    memberId: 'owner', columnId: 'todo', title: 'Uncertain task', mutationId: 'mutation', cardId: null };
  const createTeamCard = vi.fn().mockResolvedValue({ cardId: 'card', repeated: true });
  const acknowledgeTeamCardCreate = vi.fn().mockResolvedValue(undefined);
  const onCreated = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    pendingTeamCardCreate: vi.fn().mockResolvedValue(command), createTeamCard, acknowledgeTeamCardCreate } });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamCardCreateControl workspaceId="workspace" projectId="project" expectedMemberId="owner"
      board={{ ...board, queueState: 'running' }} canCreate canPropose={false}
      onCreated={onCreated} onOpenWhiteboard={() => undefined} />); });
    const button = host.querySelector<HTMLButtonElement>('.team-card-create-pending button')!;
    expect(button.disabled).toBe(false);
    await act(async () => { button.click(); });
    expect(createTeamCard).toHaveBeenCalledWith({ workspaceId: 'workspace', projectId: 'project',
      expectedMemberId: 'owner', columnId: 'todo', title: 'Uncertain task', mutationId: 'mutation' });
    expect(onCreated).toHaveBeenCalledWith('card');
    expect(acknowledgeTeamCardCreate).toHaveBeenCalledOnce();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps a confirmed card visible when the limited board does not include it', async () => {
  const command: PendingTeamCardCreate = { workspaceId: 'workspace', projectId: 'project',
    memberId: 'owner', columnId: 'todo', title: 'Card 201', mutationId: 'mutation', cardId: 'card-201' };
  const acknowledgeTeamCardCreate = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    pendingTeamCardCreate: vi.fn().mockResolvedValue(command), createTeamCard: vi.fn(), acknowledgeTeamCardCreate } });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamCardCreateControl workspaceId="workspace" projectId="project" expectedMemberId="owner"
      board={{ ...board, truncated: true }} canCreate canPropose={false}
      onCreated={async () => { throw new Error('Aufgabe angelegt, im begrenzten Team-Board aber noch nicht sichtbar.'); }}
      onOpenWhiteboard={() => undefined} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-card-create-pending button')!.click(); });
    expect(host.querySelector('.team-card-create-pending')?.textContent).toContain('Card 201');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('im begrenzten Team-Board');
    expect(acknowledgeTeamCardCreate).not.toHaveBeenCalled();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

const detailed = { ...twoColumns, supportsCardDetails: true };
const area = () => document.querySelector<HTMLTextAreaElement>('.task-composer textarea');
async function type(target: HTMLElement, value: string) {
  await act(async () => {
    const kind = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement : target instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(kind.prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event(target instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

it('sends description and priority with the new task and says beforehand who reads them', async () => {
  const f = columnForm();
  await f.render(detailed);
  await f.open('review');
  expect(document.querySelector('.task-composer')!.textContent).toContain('Mitglieder, die hier Agenten starten dürfen');
  await f.enter('Stage plan');
  await type(area()!, 'Lights first\n');
  await type(document.querySelectorAll<HTMLSelectElement>('.task-composer select')[1]!, 'urgent');
  await act(async () => { f.submit(); });
  expect(f.createTeamCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Stage plan', columnId: 'review',
    details: { description: 'Lights first', priority: 'urgent' } }));
});

it('asks an older team server only for what it understands', async () => {
  const f = columnForm();
  await f.render();
  await f.open('todo');
  expect(area()).toBeNull();
  expect(document.querySelectorAll('.task-composer select')).toHaveLength(1);
  await f.enter('Plain');
  await act(async () => { f.submit(); });
  expect(f.createTeamCard.mock.calls[0]![0]).not.toHaveProperty('details');
});

it('explains why someone who may not read descriptions cannot write one either', async () => {
  const f = columnForm();
  await f.render(detailed, true, 'project', false, 'owner', false);
  await f.open('todo');
  expect(area()).toBeNull();
  expect(document.querySelector('.task-composer')!.textContent).toContain('nur Mitglieder, die Agenten starten dürfen');
  expect(document.querySelectorAll('.task-composer select')).toHaveLength(2);
});

it('attaches no file to a team task and says that nothing was transferred', async () => {
  const f = columnForm();
  const stageCardFile = vi.fn();
  Object.assign(window.studio, { stageCardFile });
  await f.render(detailed);
  await f.open('todo');
  const data = { files: [new File(['x'], 'plan.png')], types: ['Files'] };
  await act(async () => { f.input().dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: data })); });
  expect(stageCardFile).not.toHaveBeenCalled();
  expect(document.querySelector('.task-composer [role=alert]')?.textContent).toContain('Es wurde nichts übertragen');
});

it('returns a refused description with its reason, also after a restart', async () => {
  const f = columnForm();
  f.createTeamCard.mockRejectedValueOnce(new Error('The new card description contains protected content.'));
  await f.render(detailed);
  await f.open('todo');
  await f.enter('Keep');
  await type(area()!, 'My text');
  await act(async () => { f.submit(); });
  expect(document.querySelector('.task-composer [role=alert]')?.textContent).toContain('Es wurde nichts gesendet');
  expect(area()!.value).toBe('My text');
  await f.unmount();
  const g = columnForm();
  g.pendingTeamCardCreate.mockResolvedValueOnce({ workspaceId: 'workspace', projectId: 'project', memberId: 'owner', columnId: 'todo',
    title: 'Sealed', mutationId: 'm', cardId: null, details: { description: 'Sealed text', priority: 'low' } });
  g.createTeamCard.mockRejectedValueOnce(new Error('Coordinator request failed (HTTP 400).'));
  await g.render(detailed);
  await act(async () => g.host.querySelector<HTMLButtonElement>('.team-card-create-pending button')!.click());
  expect(g.createTeamCard).toHaveBeenCalledWith(expect.objectContaining({ details: { description: 'Sealed text', priority: 'low' } }));
  expect(area()!.value).toBe('Sealed text');
  expect(document.querySelectorAll<HTMLSelectElement>('.task-composer select')[1]!.value).toBe('low');
});
