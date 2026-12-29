import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { runLocalMemberProcess } from '../../src/main/team-member-worker';
import { fixture } from './team-joint-fixture';
import { teamAgentContext } from '../../src/main/team-agent-bridge';
import { checkedRunHandoff } from '../../src/shared/team-run-handoff';
import type { TeamCoordinationGroup } from '../../src/shared/team-coordination';

it('includes the verified predecessor note even when recent messages come from other runs', () => {
  const parent = randomUUID(), child = randomUUID(), runId = randomUUID();
  const updatedAt = new Date().toISOString();
  const note = (text: string, origin = randomUUID()) => ({ id: randomUUID(), cardId: parent,
    runId: origin, kind: 'note' as const, text, replyTo: null, createdAt: updatedAt });
  const group: TeamCoordinationGroup = { id: randomUUID(), revision: 1, updatedAt, stale: false,
    agreement: 'Read only the latest schema.',
    cards: [parent, child].map(id => ({ id, active: true, changed: false, title: 'Card' })),
    messages: [note('Only confirmed text', runId),note('Previous A'),note('Previous B'),note('Previous C')] };
  const order = { groupId: group.id, revision: group.revision, predecessors: [{ cardId: parent, runId }], successors: [] };
  const prompt = teamAgentContext(group,child,false,true,undefined,undefined,order);
  expect(prompt).toContain('Only confirmed text');
  expect(prompt).toContain('currentHandoff');
  expect(prompt).not.toContain('Previous');
  expect(prompt).not.toContain(runId);
  expect(prompt).toContain('No files were transferred');
  expect(prompt).not.toContain('Ask once');
  const local = teamAgentContext(group,child,false,true,undefined,undefined,
    { ...order, predecessors: [{ cardId: parent, runId: null, noteIds: [group.messages[0]!.id] }] });
  expect(local).toContain('currentHandoff');
  expect(local).toContain('Only confirmed text');
  expect(local).not.toContain('Previous');
  expect(local).not.toContain(runId);
  expect(() => teamAgentContext(group, child,false,true,undefined,undefined,{ ...order, successors: [randomUUID()] })).toThrow();
  for (const change of [{ revision: 2 }, { groupId: randomUUID() }, { successors: [parent] },
    { predecessors: [{ cardId: child, runId }] }, { predecessors: [{ cardId: parent, runId: 'private' }] }]) {
    expect(() => checkedRunHandoff({ ...order, ...change },child,group)).toThrow();
  }
});

it('passes the launch direction over HTTP and invalidates the dependent result on an upstream retry', async () => {
  const f = await fixture(false);
  const a = f.shop.run.cardId, b = f.inventory.run.cardId;
  await f.owner.remote.changeTeamRunOrder({ ...f.project, action: 'add', expectedMemberId: f.ownerId, confirmed: true,
    childCardId: b, prerequisiteCardId: a, mutationId: randomUUID(), expectedChildRevision: 0, expectedPrerequisiteRevision: 0 });
  const run = async (client: typeof f.guest, cardId: string, expectedRevision: number) => {
    const deviceId = client.device.deviceId();
    const res = await client.remote.reserveMemberRun({ ...f.project, cardId, deviceId, expectedRevision,
      mutationId: randomUUID(), coordinationVersion: 1 });
    const target = { ...f.project, deviceId, runId: res.run.id };
    const claim = await client.remote.claimMemberRun({ ...target, coordination: res.coordination });
    await client.remote.reportMemberRun({ ...target, state: 'running' });
    await client.remote.reportMemberRun({ ...target, state: 'succeeded', exitCode: 0, changedPaths: [cardId + '.txt'] });
    return claim;
  };
  const first = await run(f.owner,a,0);
  expect(first.handoff).toMatchObject({ predecessors: [], successors: [b] });
  const followup = await run(f.guest,b,1);
  expect(followup.handoff).toMatchObject({ predecessors: [{ cardId: a, runId: first.run.id }], successors: [] });
  const status = async () => (await f.owner.remote.teamManagerCoordination(f.project)).groups[0]!;
  expect((await status()).state).toBe('unchecked');
  const columnId = f.serverStore.card(a).columnId;
  const create = (title: string) => f.serverStore.createCard({ projectId: f.project.projectId, columnId, title, description: '' }).id;
  const c = create('Summary'), d = create('Export');
  for (const [childCardId, prerequisiteCardId] of [[c,b],[d,c]] as const) {
    await f.owner.remote.changeTeamRunOrder({ ...f.project, action: 'add', expectedMemberId: f.ownerId, confirmed: true,
      childCardId, prerequisiteCardId, mutationId: randomUUID(), expectedChildRevision: 0, expectedPrerequisiteRevision: 1 });
  }
  await run(f.owner,c,1);
  const gates = async () => (await f.owner.remote.board(f.project)).cards
    .filter(card => [c,d].includes(card.id)).map(card => card.runGate?.canStart);
  expect(await gates()).toEqual([true,true]);
  await run(f.owner,a,0);
  expect(await gates()).toEqual([false,false]);
  const change = await status();
  expect(change.state).toBe('waiting');
  expect(change.runs.find(r => r.cardId === b)?.runId).toBeNull();
  expect(change.detail).toContain('Vorgänger');
  await expect(f.owner.local.overview(f.request)).rejects.toThrow();
  const current = await run(f.guest,b,1);
  expect(current.handoff?.predecessors[0]?.runId).not.toBe(first.run.id);
  expect((await gates()).filter(Boolean)).toHaveLength(1);
  await run(f.owner,c,1);
  expect(await gates()).toEqual([true,true]);
  expect((await status()).state).toBe('unchecked');
  const host = reserveCardSession(f.serverStore, { cardId: a, agentId: f.serverStore.agents()[0]!.id });
  f.serverStore.finishSession(host.id, 'exited', 1);
  expect(await gates()).toEqual([false,false]);
}, 30_000);

it('withholds old launch notes when a producer restarts between claim and the initial read', async () => {
  const f = await fixture(false);
  const a = f.shop.run.cardId, b = f.inventory.run.cardId;
  await f.owner.remote.changeTeamRunOrder({ ...f.project, action: 'add', expectedMemberId: f.ownerId, confirmed: true,
    childCardId: b, prerequisiteCardId: a, mutationId: randomUUID(), expectedChildRevision: 0, expectedPrerequisiteRevision: 0 });
  const guest = f.guest.remote;
  const deviceId = f.guest.device.deviceId();
  const child = await guest.reserveMemberRun({ ...f.project, deviceId, cardId: b, expectedRevision: 1,
    mutationId: randomUUID(), coordinationVersion: 1 });
  const target = { ...f.project, deviceId, runId: child.run.id };
  const claimed = await guest.claimMemberRun({ ...target, coordination: child.coordination });
  expect(claimed.handoff?.predecessors[0]?.runId).toBe(f.shop.run.id);
  const request = { ...target, cardId: b, groupId: f.request.groupId, revision: f.request.revision };
  await guest.readTeamRunCoordination(request);
  await f.owner.remote.reserveMemberRun({ ...f.project, deviceId: f.owner.device.deviceId(), cardId: a,
    expectedRevision: 0, mutationId: randomUUID(), coordinationVersion: 1 });
  await expect(guest.readTeamRunCoordination(request)).rejects.toThrow();
  await expect(guest.postTeamCoordination({ ...request, mutationId: randomUUID(), kind: 'note', text: 'Old handoff' }))
    .rejects.toThrow();
});

it('does not meter a process that never spawned', async () => {
  const onUsage = vi.fn();
  await expect(runLocalMemberProcess({ cwd: process.cwd(), executable: 'test-missing-cli-' + randomUUID(),
    args: [], codexJson: true, onUsage })).rejects.toThrow();
  await new Promise(resolve => setImmediate(resolve));
  expect(onUsage).not.toHaveBeenCalled();
});

it.each([
  { name: 'refuses a coordinated successor while its outside contribution is still absent', hasFiles: true },
  { name: 'refuses further reads and posts after a remote ancestor changes only its planned date', hasFiles: false },
])('$name', async ({ hasFiles }) => {
  const f = await fixture(false);
  const a = f.shop.run.cardId, b = f.inventory.run.cardId;
  const { projectId } = f.project;
  const columnId = f.serverStore.card(a).columnId;
  const create = (title: string) => f.serverStore.createCard({ projectId, columnId, title, description: '' }).id;
  const c = create('Summary'), peer = create('Reviewer');
  for (const [childCardId, prerequisiteCardId] of [[b, a], [c, b]] as const) {
    await f.owner.remote.changeTeamRunOrder({ ...f.project, action: 'add', expectedMemberId: f.ownerId, confirmed: true,
      childCardId, prerequisiteCardId, mutationId: randomUUID(), expectedChildRevision: 0,
      expectedPrerequisiteRevision: prerequisiteCardId === b ? 1 : 0 });
  }
  const { group } = await f.owner.remote.saveTeamCoordination({ ...f.project, cardId: c, cardIds: [c, peer],
    groupId: null, expectedRevision: 0, expectedCards: { [c]: 1, [peer]: 0 }, expectedMessages: 0,
    agreement: 'Read the inventory summary.' });
  const start = async (cardId: string) => {
    const deviceId = f.guest.device.deviceId();
    const res = await f.guest.remote.reserveMemberRun({ ...f.project, deviceId, cardId, expectedRevision: 1,
      coordinationVersion: 1, mutationId: randomUUID() });
    const target = { ...f.project, deviceId, runId: res.run.id };
    await f.guest.remote.claimMemberRun({ ...target, coordination: res.coordination });
    await f.guest.remote.reportMemberRun({ ...target, state: 'running' });
    return target;
  };
  // B and C belong to different agreements. Only a text-only handoff can
  // reach C on the old base, which the date-change scenario needs to start.
  await f.guest.remote.reportMemberRun({ ...await start(b), state: 'succeeded', exitCode: 0,
    changedPaths: hasFiles ? ['inventory.txt'] : [] });
  if (hasFiles) {
    await expect(start(c)).rejects.toThrow('Team data changed');
    expect(f.serverStore.db.prepare('SELECT COUNT(*) FROM team_member_runs WHERE card_id = ?').pluck().get(c)).toBe(0);
    return;
  }
  const request = { ...await start(c), cardId: c, groupId: group!.id, revision: group!.revision };
  await f.guest.remote.readTeamRunCoordination(request);
  f.serverStore.updateCard({ id: a, plannedDueDate: '2031-04-04' });
  await expect(f.guest.remote.readTeamRunCoordination(request)).rejects.toThrow();
  await expect(f.guest.remote.postTeamCoordination({ ...request, mutationId: randomUUID(), kind: 'note', text: 'Old plan' }))
    .rejects.toThrow();
}, 30_000);
