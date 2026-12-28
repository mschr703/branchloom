import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StarterPack } from '../../src/main/starter-pack';
import { StudioStore } from '../../src/main/store';
import { setTeamMemberCodeAccess } from '../../src/main/team-code-access';
import type { StarterScope, TaskTarget } from '../../src/shared/starter-pack';
import { teamCardFixture } from './team-card-fixture';

const text = 'Add a bench\n\nCheck it at night';
function confirm(scope: StarterScope, append: TaskTarget) {
  return { ...scope, action: 'create' as const, ordered: true, columnId: append.columnId,
    plan: { id: randomUUID(), confirmed: true as const, digest: append.source, sourceIds: [], append },
    cards: [{ key: 'bench', title: 'Add a bench', description: text, priority: 'high' as const, after: [] }] };
}

function local() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-target-')), store = new StudioStore(join(root, 'test.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Example', path: root }).id, scope = { projectId };
  const columnId = store.snapshot(projectId).columns.find(column => !column.autoStart)!.id;
  const card = store.createCard({ projectId, columnId, title: 'Station', description: 'Existing notes  ' });
  const boardChanged = vi.fn(), pack = new StarterPack({ store, remote: {} as never, boardChanged });
  const read = () => ({ ...scope, action: 'targets' as const,
    digest: projectPlanningData(store, projectId, { action: 'read', source: 'ideas', whole: true }).digest });
  const preview = async () => (await pack.submit({ ...read(), cardId: card.id })).preview!;
  return { store, scope, card, pack, boardChanged, read, preview };
}

it('previews only the chosen local card and appends exactly once while preserving its existing attributes', async () => {
  const { store, scope, card, pack, boardChanged, read, preview } = local();
  const listed = await pack.submit(read());
  expect(listed.targets).toMatchObject([{ id: card.id, title: card.title }]);
  expect(JSON.stringify(listed)).not.toContain('Existing notes');
  const before = await preview(), call = confirm(scope, before.target);
  expect(before.description).toBe(card.description);
  expect(store.card(card.id).description).toBe(card.description);
  expect(boardChanged).not.toHaveBeenCalled();
  expect(await pack.submit(call)).toMatchObject({ cards: [{ cardId: card.id }] });
  expect(await pack.submit(call)).toMatchObject({ cards: [{ cardId: card.id }] });
  expect(store.snapshot(scope.projectId).cards).toHaveLength(1);
  expect(store.card(card.id)).toMatchObject({ title: card.title, columnId: card.columnId, priority: card.priority,
    description: card.description + '\n\n' + text });
  expect(boardChanged).toHaveBeenCalledOnce();
  expect(await pack.taskTransfer({ ...scope, action: 'read' })).toMatchObject({ appended: true, state: 'complete', cardIds: [card.id] });
  await pack.taskTransfer({ ...scope, action: 'acknowledge', planId: call.plan.id });
  const other = confirm(scope, (await preview()).target);
  delete (other.plan as { append?: TaskTarget }).append;
  expect(await pack.submit(other)).toMatchObject({ notApplied: true });
  expect(store.snapshot(scope.projectId).cards).toHaveLength(1);
});

it('refuses partial, hidden, running and outdated local targets without reserving the draft or creating a new card', async () => {
  const { store, scope, card, pack, preview, boardChanged, read } = local();
  const call = confirm(scope, (await preview()).target);
  await expect(pack.submit({ ...call, cards: [...call.cards, { ...call.cards[0]!, key: 'other', title: 'Other' }] }))
    .rejects.toThrow();
  store.updateCard({ id: card.id, description: 'Changed by hand' });
  expect(await pack.submit(call)).toMatchObject({ notApplied: true });
  const current = confirm(scope, (await preview()).target);
  const session = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id });
  expect((await pack.submit(read())).targets).toEqual([]);
  expect(await pack.submit(current)).toMatchObject({ notApplied: true });
  store.finishSession(session.id, 'exited', 0);
  expect(await pack.submit(current)).toMatchObject({ notApplied: true });
  expect(store.card(card.id).description).toBe('Changed by hand');
  const secret = 'gh' + 'p_' + 'Ab12'.repeat(9);
  store.updateCard({ id: card.id, description: secret });
  expect(await pack.submit({ ...read(), cardId: card.id })).toEqual({ cards: [], protected: true });
  expect(await pack.taskTransfer({ ...scope, action: 'read' })).toBeNull();
  expect(boardChanged).not.toHaveBeenCalled();
  expect(store.snapshot(scope.projectId).cards).toHaveLength(1);
});

async function shared() {
  const launch = vi.fn(() => ({ id: randomUUID() })), f = await teamCardFixture(launch);
  const localStore = new StudioStore(join(f.root, 'member.sqlite'));
  onTestFinished(() => localStore.close());
  const scope = { projectId: f.projectId, team: { workspaceId: f.scope.workspaceId, expectedMemberId: f.admin.member.id } };
  const open = (send: typeof fetch = fetch) => {
    const remote = f.client(f.admin, send);
    const pack = new StarterPack({ store: localStore, remote, boardChanged: vi.fn() });
    const read = async () => {
      const inventory = await remote.projectPlanning({ projectId: f.projectId, ...scope.team }, { action: 'read', source: 'ideas', whole: true });
      const result = await pack.submit({ ...scope, action: 'targets', digest: inventory.digest, cardId: f.card.id });
      return confirm(scope, result.preview!.target);
    };
    return { pack, read };
  };
  return { f, scope, open, launch };
}

async function pendingId(pack: StarterPack, scope: StarterScope) {
  const pending = await pack.taskTransfer({ ...scope, action: 'read' });
  if (pending?.state !== 'pending' || !pending.deliveryId) throw Error('Missing pending delivery');
  return pending.deliveryId;
}

it('recovers the exact team change after a lost reply and restart without creating a card or starting an agent', async () => {
  const { f, scope, open, launch } = await shared();
  const { pack, read } = open(async (address, init) => {
    const response = await fetch(address, init);
    if (String(address).endsWith('/card-changes') && response.ok) {
      await response.text();
      throw Error('Simulated lost receipt');
    }
    return response;
  });
  const call = await read();
  expect(await pack.submit(call)).toMatchObject({ failure: expect.any(String) });
  expect(f.store.card(f.card.id).description).toBe(f.card.description + '\n\n' + text);
  // The committed addition is still readable when there is no longer any manual destination.
  for (const { id } of f.store.snapshot(f.projectId).columns)
    f.store.updateColumn({ id, autoStart: true, agentId: f.store.agents()[0]!.id });
  await f.restart();
  const again = open().pack;
  expect(await again.taskTransfer({ ...scope, action: 'read' })).toMatchObject({ state: 'pending', appended: true });
  expect(await again.taskTransfer({ ...scope, action: 'resume', planId: call.plan.id, deliveryId: await pendingId(again, scope) }))
    .toEqual({ state: 'complete', planId: call.plan.id, appended: true, cardIds: [f.card.id] });
  expect(f.store.snapshot(f.projectId).cards).toHaveLength(1);
  expect(f.store.card(f.card.id).description).toBe(f.card.description + '\n\n' + text);
  expect(f.store.db.prepare('SELECT previous FROM team_card_descriptions WHERE card_id=?').pluck().all(f.card.id)).toEqual([f.card.description]);
  expect(launch).not.toHaveBeenCalled();
});

it('keeps an undelivered addition out of the starter pack and refuses it when the column starts agents', async () => {
  const { f, scope, open, launch } = await shared();
  const { pack, read } = open(async (address, init) => {
    if (String(address).endsWith('/card-changes')) throw Error('Disconnected before sending');
    return fetch(address, init);
  });
  const call = await read();
  expect(await pack.submit(call)).toMatchObject({ failure: expect.any(String) });
  const again = open().pack;
  expect(await again.submit({ ...scope, action: 'read' })).toEqual({ cards: [], pendingAppend: true });
  await expect(again.submit({ ...scope, action: 'create', columnId: '', cards: [], ordered: true })).rejects.toThrow();
  await expect(again.submit({ ...scope, action: 'drop' })).rejects.toThrow();
  f.store.updateColumn({ id: f.card.columnId, autoStart: true, agentId: f.store.agents()[0]!.id });
  const deliveryId = await pendingId(again, scope);
  expect(await again.taskTransfer({ ...scope, action: 'resume', planId: call.plan.id, deliveryId }))
    .toMatchObject({ state: 'pending', appended: true });
  expect(f.store.card(f.card.id).description).toBe(f.card.description);
  expect(f.store.db.prepare('SELECT count(*) FROM team_card_descriptions').pluck().get()).toBe(0);
  expect(launch).not.toHaveBeenCalled();
  const aside = { ...scope, action: 'setAside' as const, confirmed: true as const, planId: call.plan.id, deliveryId };
  await expect(again.taskTransfer({ ...aside, planId: randomUUID() })).rejects.toThrow();
  await expect(again.taskTransfer({ ...aside, confirmed: false } as never)).rejects.toThrow();
  setTeamMemberCodeAccess(f.store.db, f.admin.member.id, false);
  await expect(again.taskTransfer(aside)).rejects.toThrow();
  expect(f.store.db.prepare('SELECT count(*) FROM team_task_append_outcomes').pluck().get()).toBe(0);
  setTeamMemberCodeAccess(f.store.db, f.admin.member.id, true);
  expect(await again.taskTransfer(aside)).toMatchObject({ state: 'aside', status: 'stopped' });
  expect(await again.taskTransfer({ ...scope, action: 'read' })).toBeNull();
});

it.each([true, false])('serializes a delayed delivery and a stop even after restart (delivery first %s)', async delivered => {
  const { f, scope, open, launch } = await shared();
  let send!: () => Promise<Response>;
  const { pack, read } = open(async (address, init) => {
    if (String(address).endsWith('/card-changes')) {
      send = () => fetch(f.address() + new URL(String(address)).pathname, { ...init, signal: undefined });
      throw Error('Delivery pending');
    }
    return fetch(address, init);
  });
  const call = await read();
  expect(await pack.submit(call)).toMatchObject({ failure: expect.any(String) });
  if (delivered) {
    const early = await send();
    expect(early.status).toBe(200);
    await early.text();
    // An accepted delivery from a coordinator that predates cancellation must still win.
    f.store.db.prepare('DELETE FROM team_task_append_outcomes').run();
  }
  const sent: string[] = [];
  const again = open(async (address, init) => {
    if (String(address).endsWith('/card-changes')) sent.push(String(init?.body));
    return fetch(address, init);
  }).pack;
  const deliveryId = await pendingId(again, scope);
  const response = await again.taskTransfer({ ...scope, action: 'setAside', confirmed: true, planId: call.plan.id, deliveryId });
  expect(response).toMatchObject(delivered ? { state: 'complete', cardIds: [f.card.id] } : { state: 'aside', status: 'stopped' });
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toContain('bench');
  await f.restart();
  const late = await send();
  expect(late.status).toBe(delivered ? 200 : 409);
  await late.text();
  expect(f.store.db.prepare('SELECT count(*) FROM team_card_descriptions').pluck().get()).toBe(Number(delivered));
  expect(f.store.db.prepare('SELECT state FROM team_task_append_outcomes').pluck().all()).toEqual([delivered ? 'accepted' : 'stopped']);
  if (!delivered) {
    expect(await open().pack.submit(call)).toMatchObject({ notApplied: true });
    const refreshed = { ...call, plan: { ...call.plan, confirmationId: randomUUID() } };
    const offline = open(async (address, init) => {
      if (String(address).endsWith('/card-changes')) throw Error('Disconnected');
      return fetch(address, init);
    }).pack;
    expect(await offline.submit(refreshed)).toMatchObject({ failure: expect.any(String) });
    const current = open().pack;
    await expect(current.taskTransfer({ ...scope, action: 'setAside', confirmed: true, planId: call.plan.id, deliveryId })).rejects.toThrow();
    await expect(current.taskTransfer({ ...scope, action: 'resume', planId: call.plan.id, deliveryId })).rejects.toThrow();
    expect(await current.submit(refreshed)).toMatchObject({ cards: [{ cardId: f.card.id }] });
  }
  expect(f.store.card(f.card.id).description).toBe(f.card.description + '\n\n' + text);
  expect(launch).not.toHaveBeenCalled();
});

it.each(['unsupported', 'uncertain'] as const)('sets aside only the affected task when a stop is %s', async status => {
  const { f, scope, open } = await shared();
  const { pack, read } = open(async (address, init) => {
    if (String(address).endsWith('/card-changes')) throw Error('Connection interrupted');
    return fetch(address, init);
  });
  const call = await read();
  expect(await pack.submit(call)).toMatchObject({ failure: expect.any(String) });
  f.store.updateCard({ id: f.card.id, description: 'Another author' });
  const regular = open();
  const deliveryId = await pendingId(regular.pack, scope);
  expect(await regular.pack.taskTransfer({ ...scope, action: 'resume', planId: call.plan.id, deliveryId })).toMatchObject({ state: 'pending' });
  let stops = 0;
  const next = open(async (address, init) => {
    if (String(address).endsWith('/card-changes')) {
      stops++;
      return Response.json({ ...JSON.parse(String(init?.body)), mutationId: randomUUID(), state: 'stopped' });
    }
    const response = await fetch(address, init);
    if (!String(address).endsWith('/v1/workspace') || status !== 'unsupported') return response;
    const body = await response.json() as { protocolCapabilities: { taskAppendStop?: number } };
    delete body.protocolCapabilities.taskAppendStop;
    return Response.json(body);
  });
  expect(await next.pack.taskTransfer({ ...scope, action: 'setAside', confirmed: true, planId: call.plan.id, deliveryId }))
    .toMatchObject({ state: 'aside', status });
  expect(stops).toBe(status === 'unsupported' ? 0 : 1);
  expect(await regular.pack.taskTransfer({ ...scope, action: 'read' })).toBeNull();
  const other = await regular.read();
  expect(await regular.pack.submit(other)).toMatchObject({ notApplied: true });
  const unrelated = { ...other, plan: { ...other.plan, id: randomUUID() },
    cards: [{ ...other.cards[0]!, title: 'Lamp', description: 'Add a lamp' }] };
  expect(await regular.pack.submit(unrelated)).toMatchObject({ cards: [{ cardId: f.card.id }] });
  expect(f.store.card(f.card.id).description).toBe('Another author\n\nAdd a lamp');
});

it('checks the revision inside the team write, preserves someone else’s work, then permits a fresh confirmation', async () => {
  const { f, scope, open, launch } = await shared();
  let first = true;
  const { pack, read } = open(async (address, init) => {
    if (String(address).endsWith('/card-changes') && first) {
      first = false;
      f.store.updateCard({ id: f.card.id, description: 'Changed while sending  \n' });
    }
    return fetch(address, init);
  });
  expect(await pack.submit(await read())).toMatchObject({ notApplied: true });
  expect(f.store.card(f.card.id).description).toBe('Changed while sending  \n');
  expect(await pack.taskTransfer({ ...scope, action: 'read' })).toBeNull();
  expect(await pack.submit(await read())).toMatchObject({ cards: [{ cardId: f.card.id }] });
  expect(f.store.card(f.card.id).description).toBe('Changed while sending  \n\n' + text);
  expect(launch).not.toHaveBeenCalled();
});

it('never gives a reader or a paused admin the right to apply a private draft', async () => {
  const { f, scope, open } = await shared();
  const { pack, read } = open(), call = await read();
  const reader = new StarterPack({ store: f.store, remote: f.client(f.viewer), boardChanged: vi.fn() });
  await expect(reader.submit({ ...scope, team: { ...scope.team, expectedMemberId: f.viewer.member.id },
    action: 'targets', digest: call.plan.digest })).rejects.toThrow();
  setTeamMemberCodeAccess(f.store.db, f.admin.member.id, false);
  expect(await pack.submit(call)).toMatchObject({ notApplied: true });
  expect(f.store.card(f.card.id).description).toBe(f.card.description);
});

it('allows no extra operation in an append and checks the planning permission at the last possible moment', async () => {
  const { f, open, launch } = await shared();
  const { pack, read } = open(async (address, init) => {
    if (String(address).endsWith('/card-changes')) setTeamMemberCodeAccess(f.store.db, f.admin.member.id, false);
    return fetch(address, init);
  });
  const call = await read(), target = call.plan.append;
  const command = { ...f.scope, action: 'apply', replyId: null, reason: 'Task plan', expectedAutoStart: false,
    mutationId: randomUUID(), expectedRevision: target.revision, taskTarget: target, change: { cardId: target.id, text } };
  for (const extra of [{ change: { ...command.change, title: 'Renamed' } }, { expectedAutoStart: true },
    { change: { ...command.change, old: f.card.description } }, { expectedRevision: target.revision + 1 }]) {
    const response = await f.raw('/card-changes', { ...command, ...extra });
    expect(response.status).toBe(400);
    await response.text();
  }
  expect((await pack.submit(call)).cards.every(item => !item.cardId)).toBe(true);
  expect(f.store.card(f.card.id)).toMatchObject({ title: f.card.title, description: f.card.description });
  expect(f.store.db.prepare('SELECT count(*) FROM team_card_change_requests').pluck().get()).toBe(0);
  expect(launch).not.toHaveBeenCalled();
});

it('requires explicit coordinator support before sharing a task or reserving it on the device', async () => {
  const { f, scope, open } = await shared(), call = await open().read();
  // The existing workspace reader accepts additional capabilities without exposing them as project fields.
  expect(await f.client(f.admin).workspace(f.scope.workspaceId)).toMatchObject({ member: { id: f.admin.member.id } });
  let advertised: unknown;
  const writes: string[] = [];
  const { pack } = open(async (address, init) => {
    if (String(address).endsWith('/card-changes')) writes.push(String(init?.body));
    const response = await fetch(address, init);
    if (!String(address).endsWith('/v1/workspace')) return response;
    const value = await response.json() as { protocolCapabilities: { taskAppend?: unknown } };
    expect(value.protocolCapabilities.taskAppend).toBe(1);
    value.protocolCapabilities.taskAppend = advertised;
    return Response.json(value);
  });
  for (advertised of [undefined, '1', true]) {
    expect(await pack.submit({ ...scope, action: 'targets', digest: call.plan.digest })).toEqual({ cards: [], unsupported: true });
    expect(await pack.submit(call)).toEqual({ cards: [], notApplied: true });
  }
  expect(writes).toEqual([]);
  expect(await pack.taskTransfer({ ...scope, action: 'read' })).toBeNull();
  expect(f.store.card(f.card.id).description).toBe(f.card.description);
});
