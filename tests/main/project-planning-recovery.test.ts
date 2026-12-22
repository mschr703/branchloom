import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { teamTrelloIdeas } from '../../src/main/team-trello-ideas';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import type { ProjectPlanningState } from '../../src/shared/project-planning';

const model: PlannerRunner = async (_agent, _signal, _schema, prompt, parse) => {
  const items = JSON.parse(prompt.split('\n').at(-1)!).items.map((row: { n: number }) => row.n) as number[];
  const concept = items.slice(-2);
  return parse({ groups: [{ items, name: 'Verleih', reason: 'Zuerst ausleihen', priority: 'high', role: 'code', reviewer: 'none' }],
    triage: { task: items.slice(0, -2), concept, reference: [], mixed: [], unclear: [], now: items.slice(0, 2) },
    links: [], duplicates: [] });
};

/** One coordinator with a board that is already in use, and separate databases for each device. */
async function fixture(existing = 200, count = 200) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-recovery-'));
  const host = new StudioStore(join(root, 'host.sqlite'));
  const server = new TeamCoordinatorHttp(host);
  const closing: (() => void)[] = [];
  onTestFinished(async () => {
    for (const close of closing.reverse()) close();
    await server.close();
    host.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const projectId = host.createProject({ name: 'Bootsverleih', path: root }).id;
  const columnId = host.snapshot(projectId).columns[0]!.id;
  for (let i = 0; i < existing; i++) host.createCard({ projectId, columnId, title: 'Vorhandene Aufgabe ' + i, description: 'Stand ' + i });
  const owner = createTeamWorkspace(host.db, { projectId, workspaceName: 'Team', ownerName: 'Owner' });
  const { workspaceId } = owner;
  const items = Array.from({ length: count }, (_, i) => ({ sourceId: (i + 100).toString(16).padStart(24, '0'),
    title: 'Boot ' + i, description: 'Vollständiger Text ' + i, listName: 'Liste ' + i % 4 }));
  teamTrelloIdeas(host, projectId, { action: 'collect', confirmed: true, items }, owner.credential);
  const coordinatorUrl = await server.start();
  const admin = acceptTeamMemberInvite(host.db, createTeamMemberInvite(host.db, owner.credential, workspaceId, 'admin', projectId).secret, 'Admin');
  const board = () => host.snapshot(projectId).cards;
  const original = board();

  function device(name: string, member: { id: string; credential: string }) {
    const file = join(root, name + '.sqlite');
    const network = { mode: 'ok' as 'ok' | 'offline' | 'unsent, then offline' | 'lost' | 'lost, then offline' };
    const remote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl, memberId: member.id, credential: member.credential }) } as never,
      {} as never, async (input, init) => {
        const applies = String(init?.body ?? '').includes('"action":"apply"');
        if (applies && network.mode === 'unsent, then offline') network.mode = 'offline';
        if (network.mode === 'offline') throw Error('offline');
        const response = await fetch(input, init);
        if (applies && network.mode !== 'ok') {
          // The coordinator has already answered. Only the way back is interrupted.
          await response.arrayBuffer();
          network.mode = network.mode === 'lost' ? 'ok' : 'offline';
          throw Error('connection reset');
        }
        return response;
      });
    let store = new StudioStore(file);
    let service = new ProjectPlanningService(store, remote, undefined, model);
    const stop = () => { service.dispose(); store.close(); };
    closing.push(stop);
    const scope = { projectId, source: 'ideas' as const, team: { workspaceId, expectedMemberId: member.id } };
    return {
      network,
      read: () => service.handle({ ...scope, action: 'read' }),
      transfer: (state: ProjectPlanningState, ideaIds: string[]) => service.handle({ ...scope, action: 'transfer',
        digest: state.digest, columnId, ideaIds, confirmed: true }),
      async plan(state: ProjectPlanningState, ideaIds: string[]) {
        const agentId = store.saveAgent({ kind: 'codex', name: 'Planung', enabled: true, command: 'codex', args: [], model: null }).id;
        let plan = await service.handle({ ...scope, action: 'start', agentId, goal: '', digest: state.digest, ideaIds, confirmed: true });
        while (plan.status === 'running') {
          await new Promise(resolve => setTimeout(resolve, 10));
          plan = await service.handle({ ...scope, action: 'status', jobId: plan.jobId! });
        }
        return plan;
      },
      apply: (plan: ProjectPlanningState, ids: string[]) => service.handle({ ...scope, action: 'apply', jobId: plan.jobId!,
        digest: plan.digest, columnId, reorder: true, confirmed: true,
        edits: ids.map(id => ({ id, priority: 'high' as const, after: [] })) }),
      restart() { stop(); store = new StudioStore(file); service = new ProjectPlanningService(store, remote, undefined, model); },
    };
  }
  const saved = () => {
    const cards = board();
    expect(cards.filter(card => original.some(old => old.id === card.id))).toEqual(original);
    return cards.filter(card => !original.some(old => old.id === card.id));
  };
  return { host, saved, a: device('a', { id: owner.owner.id, credential: owner.credential }),
    b: device('b', { id: admin.member.id, credential: admin.credential }) };
}

it('confirms the actual result when only the answer to a transfer is lost', async () => {
  const { a, saved, host } = await fixture();
  const before = await a.read();
  const ids = before.cards.slice(40, 48).map(card => card.id);
  a.network.mode = 'lost';
  const result = await a.transfer(before, ids);
  expect(result).toMatchObject({ status: 'applied', applied: 8, interrupted: 'saved' });
  expect(result.cards).toHaveLength(192);
  expect(saved().map(card => card.title)).toEqual(before.cards.slice(40, 48).map(card => card.title));
  await expect(a.transfer(before, ids)).rejects.toThrow();
  const next = await a.read();
  expect(next.interrupted).toBeUndefined();
  expect(next.cards.some(card => ids.includes(card.id))).toBe(false);
  await expect(a.transfer(next, ids)).rejects.toThrow();
  expect(saved()).toHaveLength(8);
  expect(host.db.prepare('SELECT count(*) FROM sessions').pluck().get()).toBe(0);
}, 20_000);

it('keeps the open question across a restart until the coordinator can be read again', async () => {
  const { a, saved } = await fixture(3, 12);
  const before = await a.read();
  const ids = before.cards.slice(0, 5).map(card => card.id);
  a.network.mode = 'lost, then offline';
  const pending = await a.transfer(before, ids);
  expect(pending.interrupted).toBe('unknown');
  expect(pending.status).not.toBe('applied');
  await expect(a.read()).rejects.toThrow();
  a.restart();
  a.network.mode = 'ok';
  expect(await a.read()).toMatchObject({ status: 'applied', applied: 5, interrupted: 'saved' });
  expect(saved()).toHaveLength(5);
  const next = await a.read();
  expect(next).toMatchObject({ status: 'idle' });
  expect(next.interrupted).toBeUndefined();
  expect(next.cards).toHaveLength(7);
}, 20_000);

it('reports an unsent transfer as unsaved, and a repeated confirmation creates each card once', async () => {
  const { a, saved } = await fixture(3, 12);
  const before = await a.read();
  const ids = before.cards.slice(0, 5).map(card => card.id);
  a.network.mode = 'offline';
  await expect(a.transfer(before, ids)).rejects.toThrow('unavailable');
  a.network.mode = 'unsent, then offline';
  expect((await a.transfer(before, ids)).interrupted).toBe('unknown');
  a.network.mode = 'ok';
  const checked = await a.read();
  expect(checked).toMatchObject({ status: 'idle', digest: before.digest, interrupted: 'unsaved' });
  expect(saved()).toHaveLength(0);
  expect(await a.transfer(checked, ids)).toMatchObject({ status: 'applied', applied: 5 });
  expect(saved()).toHaveLength(5);
}, 20_000);

it('does not claim a transfer that another device made while the connection was interrupted', async () => {
  const { a, b, saved } = await fixture(3, 12);
  const [first, second] = [await a.read(), await b.read()];
  a.network.mode = 'unsent, then offline';
  await a.transfer(first, first.cards.slice(0, 5).map(card => card.id));
  await b.transfer(second, second.cards.slice(3, 8).map(card => card.id));
  a.network.mode = 'ok';
  expect(await a.read()).toMatchObject({ status: 'idle', interrupted: 'changed' });
  expect(saved()).toHaveLength(5);
}, 20_000);

it('keeps the proposal and its classifications when the answer to a planned transfer is lost', async () => {
  const { a, saved } = await fixture(3, 12);
  const before = await a.read();
  const plan = await a.plan(before, before.cards.slice(0, 6).map(card => card.id));
  expect(plan.status).toBe('ready');
  const chosen = plan.suggestions.filter(row => row.kind === 'task').slice(0, 2).map(row => row.id);
  a.network.mode = 'unsent, then offline';
  expect(await a.apply(plan, chosen)).toMatchObject({ interrupted: 'unknown', jobId: plan.jobId });
  a.network.mode = 'ok';
  const checked = await a.read();
  expect(checked).toMatchObject({ status: 'ready', jobId: plan.jobId, interrupted: 'unsaved' });
  a.network.mode = 'lost, then offline';
  await a.apply(checked, chosen);
  a.network.mode = 'ok';
  // Confirming again before the check must neither create a second set nor lose the open question.
  await expect(a.apply(checked, chosen)).rejects.toThrow();
  a.restart();
  expect(await a.read()).toMatchObject({ status: 'applied', applied: 2, interrupted: 'saved' });
  expect(saved().map(card => card.priority)).toEqual(['high', 'high']);
  const { held } = await a.read();
  expect(held?.rows.map(row => row.kind).sort()).toEqual(['concept', 'concept', 'task', 'task']);
  // Others may have edited these ideas in the meantime. Earlier task approvals need another look.
  expect(held?.changed).toBe(true);
}, 20_000);

it('lets only one of two simultaneous confirmations through on a board that is already in use', async () => {
  const { a, b, saved } = await fixture();
  const [first, second] = await Promise.all([a.read(), b.read()]);
  const own = first.cards.slice(0, 8).map(card => card.id), other = second.cards.slice(4, 12).map(card => card.id);
  const results = await Promise.allSettled([a.transfer(first, own), b.transfer(second, other)]);
  expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(saved()).toHaveLength(8);
  const late = results[0]!.status === 'rejected' ? { device: a, ids: own } : { device: b, ids: other };
  const fresh = await late.device.read();
  expect(fresh.interrupted).toBeUndefined();
  const open = new Set(fresh.cards.map(card => card.id));
  const rest = late.ids.filter(id => open.has(id));
  expect(rest).toHaveLength(4);
  await expect(late.device.transfer(fresh, late.ids)).rejects.toThrow();
  await late.device.transfer(fresh, rest);
  expect(new Set(saved().map(card => card.title)).size).toBe(12);
  expect(saved()).toHaveLength(12);
  expect((await a.read()).cards).toHaveLength(188);
}, 20_000);
