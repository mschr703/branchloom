import { randomUUID } from 'node:crypto';
import { expect, it, onTestFinished, vi } from 'vitest';
import { privateChatAnswer, type runPrivateChat } from '../../src/main/cloud-private-chat';
import { DeviceManagerService } from '../../src/main/device-manager';
import { StudioStore } from '../../src/main/store';
import type { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionSecret } from '../../src/main/team-connection-store';
import { deviceManagerErrors as errors } from '../../src/shared/device-manager';

function fixture(live = false) {
  const store = new StudioStore(':memory:');
  const scope = { workspaceId: randomUUID(), memberId: randomUUID(), projectId: randomUUID() };
  const { workspaceId, memberId, projectId } = scope;
  const agentId = store.agents().find(a => a.kind === 'codex')!.id;
  const origin = 'https://synthetic.example';
  const secret: TeamConnectionSecret = { workspaceId, memberId, role: 'viewer', displayName: 'Synthetic reader',
    coordinatorUrl: origin + '/cloud', credential: 'x'.repeat(43) };
  const workspace = { workspaceName: 'Other workspace', member: { workspaceId, id: memberId, role: 'viewer',
    revokedAt: null, displayName: secret.displayName }, projects: [{ id: projectId, name: 'Synthetic work', archived: false,
    canEditDraft: false, canManageTask: false, canStartAgent: false, canShareResult: false, canAcceptPlan: false, canProposePlan: false }] };
  const columnId = randomUUID();
  const card = { id: randomUUID(), title: 'Waterwheel', columnId, revision: 1, nextStep: 'Confidential draft' };
  const board = { projectPauseState: 'active', truncated: false, columns: [{ id: columnId, name: 'Planning' }],
    cards: [card, { ...card, id: randomUUID(), title: 'Unrelated card' }] };
  const remote = { workspace: vi.fn(async () => structuredClone(workspace)), board: vi.fn(async () => structuredClone(board)),
    postProjectMessage: vi.fn(), listProjectMessages: vi.fn(), teamManagerSettings: vi.fn(), projectMembers: vi.fn() };
  const run = vi.fn<typeof runPrivateChat>().mockResolvedValue('Synthetic advice');
  const service = new DeviceManagerService(store, { get: async () => ({ ...secret }) }, remote as unknown as TeamRemoteClient,
    origin, undefined, 'win32', undefined, live ? undefined : run);
  onTestFinished(() => { service.dispose(); store.close(); });
  const open = async () => (await service.cloudPrivateChat({ ...scope, action: 'open' }))!;
  const select = async () => (await service.cloudPrivateChat({ ...scope, action: 'select', agentId, ticket: (await open()).ticket }))!;
  const ask = (ticket: string, question = 'Synthetic question', cardId?: string) =>
    service.cloudPrivateChat({ ...scope, action: 'ask', ticket, agentId, question, confirmed: true, cardId });
  return { scope, service, workspace, board, secret, card, open, select, ask, run, remote, agentId };
}

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1')('answers privately using a real agent without publishing a message or changing the board', async () => {
  const f = fixture(true);
  const before = structuredClone(f.board);
  const profile = await f.select();
  const first = (await f.ask(profile.ticket, 'Hallo! Was ist ein Kanban-Board? Erkläre es in einem kurzen Satz.'))!;
  expect(first.answer?.trim().length).toBeGreaterThan(10);
  expect(first.answer).not.toMatch(/found no (?:index |indexed )?sources|Waterwheel|Confidential draft/i);
  const next = (await f.ask(first.ticket, 'Name the selected card and quote its exact column name.', f.card.id))!;
  expect(next.answer).toContain('Waterwheel');
  expect(next.answer).toContain('Planning');
  expect(next.answer).not.toMatch(/Unrelated card|Confidential draft/);
  expect(f.board).toEqual(before);
  expect(f.remote.postProjectMessage).not.toHaveBeenCalled();
  expect(f.run).not.toHaveBeenCalled();
}, 180_000);

it('allows a viewer to ask their own device privately with no manager rights or shared conversation traffic', async () => {
  const f = fixture();
  expect((await f.open()).agentId).toBeNull();
  await expect(f.service.settings(f.scope)).rejects.toThrow(errors.denied);
  const profile = await f.select();
  expect((await f.open()).agentId).toBe(f.agentId);
  await expect(f.ask(profile.ticket)).rejects.toThrow(errors.changed);
  const initial = await f.open();
  const first = (await f.ask(initial.ticket))!;
  await expect(f.ask(initial.ticket)).rejects.toThrow(errors.changed);
  const second = (await f.ask(first.ticket, 'And why?'))!;
  expect(f.run.mock.calls[1]![2]).toContain('Synthetic advice');
  expect(f.run.mock.calls[1]![2]).not.toMatch(/Waterwheel|Unrelated card|Synthetic work|Confidential draft/);
  const third = (await f.ask(second.ticket, 'Which column?', f.card.id))!;
  expect(f.run.mock.calls[2]![2]).toContain('Waterwheel');
  expect(f.run.mock.calls[2]![2]).not.toMatch(/Unrelated card|Confidential draft|Synthetic advice|Synthetic reader/);
  expect(third.attempts).toBe(3);
  expect(JSON.stringify([...f.remote.workspace.mock.calls, ...f.remote.board.mock.calls]))
    .not.toMatch(/Synthetic question|Synthetic advice|And why|Which column/);
  for (const fn of [f.remote.postProjectMessage, f.remote.listProjectMessages, f.remote.projectMembers, f.remote.teamManagerSettings])
    expect(fn).not.toHaveBeenCalled();
  await f.service.cloudPrivateChat({ ...f.scope, action: 'close', ticket: third.ticket });
  const reopened = await f.open();
  await f.ask(reopened.ticket, 'Next', f.card.id);
  expect(f.run.mock.calls[3]![2]).not.toContain('Synthetic advice');
});

it.each(['revoked', 'archived', 'paused', 'identity', 'card'] as const)('discards an answer after %s changes', async change => {
  const f = fixture();
  const view = await f.select();
  f.run.mockImplementationOnce(async () => {
    if (change === 'revoked') f.workspace.projects.length = 0;
    if (change === 'archived') f.workspace.projects[0]!.archived = true;
    if (change === 'paused') f.board.projectPauseState = 'requested';
    if (change === 'identity') f.secret.memberId = randomUUID();
    if (change === 'card') f.card.revision++;
    return 'Unverified response';
  });
  await expect(f.ask(view.ticket, 'Synthetic question', f.card.id)).rejects.toThrow(/DEVICE_MANAGER_(DENIED|CHANGED)/);
  expect(f.run).toHaveBeenCalledOnce();
  expect(f.remote.postProjectMessage).not.toHaveBeenCalled();
});

it('aborts only the matching ticket and will not launch twice or retry a paid attempt', async () => {
  const f = fixture();
  const view = await f.select();
  const started = Promise.withResolvers<void>();
  f.run.mockImplementationOnce((_agent, signal) => new Promise((_resolve, reject) => {
    started.resolve();
    signal.addEventListener('abort', () => reject(Error(errors.cancelled)), { once: true });
  }));
  const pending = f.ask(view.ticket);
  await started.promise;
  expect(f.service.busy).toBe(true);
  await expect(f.ask(view.ticket)).rejects.toThrow(errors.busy);
  await expect(f.service.cloudPrivateChat({ ...f.scope, action: 'close', ticket: randomUUID() })).rejects.toThrow(errors.changed);
  await f.service.cloudPrivateChat({ ...f.scope, action: 'close', ticket: view.ticket });
  await expect(pending).rejects.toThrow(errors.cancelled);
  expect(f.service.busy).toBe(false);
  expect(f.run).toHaveBeenCalledOnce();
  expect((await f.open()).attempts).toBe(1);
});

it('requires deliberate confirmation, the selected profile, safe input and the device budget', async () => {
  const f = fixture();
  await expect(f.service.cloudPrivateChat({ ...f.scope, action: 'ask', ticket: (await f.select()).ticket,
    agentId: f.agentId, question: 'Not approved', confirmed: false as never })).rejects.toThrow(errors.input);
  await expect(f.ask((await f.open()).ticket, '-----BEGIN ' + 'PRIVATE KEY-----')).rejects.toThrow(errors.input);
  await expect(f.ask((await f.open()).ticket, 'Question', randomUUID())).rejects.toThrow(errors.input);
  expect(f.run).not.toHaveBeenCalled();
  let page = await f.open();
  for (let i = 0; i < page.limit; ++i) page = (await f.ask(page.ticket))!;
  await expect(f.ask(page.ticket)).rejects.toThrow(errors.limit);
  expect(f.run).toHaveBeenCalledTimes(page.limit);
  expect(() => privateChatAnswer({ answer: 'Not grounded', basis: 'card' }, false)).toThrow(errors.invalidAnswer);
  expect(() => privateChatAnswer({ answer: 'Text', basis: 'general', post: true }, false)).toThrow(errors.invalidAnswer);
});
