import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { localCardReferences } from '../../src/main/card-reference';
import { REFERENCE_LOCKED } from '../../src/main/card-reference-lock';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { saveTeamCoordination } from '../../src/main/team-coordination';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { teamTrelloIdeas } from '../../src/main/team-trello-ideas';
import { acceptTeamMemberInvite, changeTeamAgentBase, createTeamMemberInvite, createTeamWorkspace, moveTeamCard,
  reserveTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { ReferenceRequest } from '../../src/shared/card-reference';
import { TEAM_ORDER_CHANGED } from '../../src/shared/team-run-order';

type Reply = Record<string, unknown>;
async function team(options: { old?: boolean; answer?: (body: Reply) => void } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-references-'));
  const host = new StudioStore(join(root, 'team.sqlite')), device = new StudioStore(join(root, 'device.sqlite'));
  const server = new TeamCoordinatorHttp(host), path = join(root, 'project');
  mkdirSync(path);
  const projectId = host.createProject({ name: 'Automatenstadt', path }).id;
  const { workspaceId, credential, owner } = createTeamWorkspace(host.db, { projectId, workspaceName: 'Team', ownerName: 'Owner' });
  const guest = acceptTeamMemberInvite(host.db, createTeamMemberInvite(host.db, credential, workspaceId, 'developer').secret, 'Gast');
  setTeamCapabilityGrant(host.db, credential, projectId, guest.member.id, 'start_agent', true);
  changeTeamAgentBase(host, credential, projectId, true, { kind: 'commit', expectedRevision: 0, commit: 'a'.repeat(40) });
  const columnId = host.snapshot(projectId).columns[0]!.id;
  const card = (title: string) => host.createCard({ projectId, columnId, title, description: 'Text zu ' + title }).id;
  const coordinatorUrl = await server.start();
  const sent: string[] = [];
  const client = (memberId: string, key: string) => new TeamRemoteClient({ get: async () => ({ workspaceId, coordinatorUrl, memberId, credential: key }) } as never,
    {} as never, async (input, init) => {
      const url = String(input), references = url.endsWith('/card-references');
      if (references) sent.push(String(init?.body));
      const response = await fetch(input, init);
      if (!(options.old && url.endsWith('/v1/workspace')) && !(references && response.ok && options.answer)) return response;
      const body = await response.json() as Reply;
      if (references) options.answer!(body);
      else delete body.protocolCapabilities;
      return Response.json(body);
    });
  const person = (memberId: string, key: string) => {
    const remote = client(memberId, key), scope = { workspaceId, projectId, expectedMemberId: memberId };
    return { remote, scope, credential: key, ask: async (request: Omit<ReferenceRequest, 'projectId'>) =>
      (await remote.cardReferences(scope, { projectId, ...request } as ReferenceRequest))! };
  };
  const boss = person(owner.id, credential);
  const service = new ProjectPlanningService(device, boss.remote);
  onTestFinished(async () => {
    service.dispose(); await server.close(); host.close(); device.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const change = async (action: 'convert' | 'restore', ...ids: string[]) => {
    const { preview } = await boss.ask({ action: 'preview', cardIds: ids } as never);
    const rows = action === 'convert' ? preview! : (await boss.ask({ action: 'list' })).items.filter(row => ids.includes(row.id));
    return boss.ask({ action, confirmed: true, cards: rows.map(({ id, stamp }) => ({ id, stamp })) } as never);
  };
  const reserve = (cardId: string, key = guest.credential) => reserveTeamMemberRun(host, { credential: key, projectId, cardId, deviceId: randomUUID(),
    expectedRevision: host.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(cardId) as number,
    mutationId: randomUUID(), coordinationVersion: 1 }, new Date(), true);
  return { host, server, projectId, workspaceId, columnId, card, sent, service, boss, change, reserve,
    guest: person(guest.member.id, guest.credential), planning: { projectId, source: 'ideas' as const, team: { workspaceId, expectedMemberId: owner.id } } };
}

it('turns a shared card into a reference for everyone and back into the same startable task', async () => {
  const { host, projectId, card, boss, guest, change, reserve } = await team();
  const info = card('Spielidee und Regeln'), work = card('Münze einwerfen');
  const before = host.db.prepare('SELECT * FROM cards ORDER BY id').all();
  expect((await boss.ask({ action: 'list' })).items).toEqual([]);
  expect((await change('convert', info)).items).toMatchObject([{ id: info, title: 'Spielidee und Regeln' }]);
  expect(host.db.prepare('SELECT * FROM cards ORDER BY id').all()).toEqual(before);
  // Every member can see it, and nobody can start it, no matter which app version asks.
  expect((await guest.ask({ action: 'list' })).items.map(row => row.id)).toEqual([info]);
  expect(() => reserve(info)).toThrow(REFERENCE_LOCKED);
  expect(reserve(work).run.cardId).toBe(work);
  await change('restore', info);
  expect((await guest.ask({ action: 'list' })).items).toEqual([]);
  expect(reserve(info).run.cardId).toBe(info);
  expect(host.db.prepare("SELECT command, base_revision AS a, committed_revision AS b FROM team_card_commands WHERE card_id=?").all(info))
    .toEqual([{ command: 'card_reference', a: 0, b: 0 }, { command: 'card_reference', a: 0, b: 0 }]);
  expect(host.db.prepare('SELECT count(*) FROM team_projects WHERE project_id=?').pluck().get(projectId)).toBe(1);
}, 20_000);

it('leaves the decision to owners and admins and refuses a changed card', async () => {
  const { host, card, boss, guest, sent } = await team();
  const id = card('Farben');
  await expect(guest.ask({ action: 'preview', cardIds: [id] } as never)).rejects.toThrow();
  const { preview } = await boss.ask({ action: 'preview', cardIds: [id] } as never);
  const convert = { action: 'convert', confirmed: true, cards: [{ id, stamp: preview![0]!.stamp }] } as never;
  await expect(guest.ask(convert)).rejects.toThrow();
  host.updateCard({ id, title: 'Farben und Hinweise' });
  await expect(boss.ask(convert)).rejects.toThrow(TEAM_ORDER_CHANGED);
  await expect(boss.ask({ action: 'convert', cards: [{ id, stamp: 'x' }] } as never)).rejects.toThrow();
  expect((await boss.ask({ action: 'list' })).items).toEqual([]);
  expect(sent.length).toBeGreaterThan(3);
}, 20_000);

it('protects reserved, coordinated and automatically started work', async () => {
  const { host, projectId, workspaceId, columnId, card, boss, change, reserve } = await team();
  const running = card('Automat füllen'), pair = [card('Limo A'), card('Limo B')], info = card('Überblick');
  reserve(running);
  const agree = (cardIds: string[]) => saveTeamCoordination(host, { workspaceId, projectId, credential: boss.credential, cardId: cardIds[0]!,
    cardIds, groupId: null, expectedRevision: 0, agreement: 'Gemeinsames Format' });
  agree(pair);
  const { preview } = await boss.ask({ action: 'preview', cardIds: [running, ...pair, info] } as never);
  const states = new Map(preview!.map(row => [row.id, row.protection]));
  expect([running, ...pair, info].map(id => states.get(id))).toEqual(['running', 'planned', 'planned', null]);
  await change('convert', info);
  // A column with an automatic start takes the card, but starts nothing.
  const agentId = host.saveAgent({ kind: 'codex', name: 'Bauen', enabled: true, command: 'codex', args: [], model: null }).id;
  const auto = host.snapshot(projectId).columns.find(column => column.id !== columnId)!.id;
  host.updateColumn({ id: auto, autoStart: true, agentId });
  const move = moveTeamCard(host, { credential: boss.credential, projectId, cardId: info, columnId: auto, expectedRevision: 0,
    mutationId: randomUUID(), agentStarterAvailable: true });
  expect(move.agentLaunch).toBeNull();
  // Later group plans, follow-ups and old app versions meet the same lock in the database.
  const other = card('Preis anzeigen');
  expect(() => agree([other, info])).toThrow(REFERENCE_LOCKED);
  // An incomplete row fails for every card. Only for the reference the lock answers first.
  for (const table of ['team_member_runs', 'team_agent_launches', 'team_follow_starts', 'team_workflow_bindings', 'team_coordination_cards']) {
    const start = (id: string) => () => host.db.prepare(`INSERT INTO ${table}(card_id) VALUES(?)`).run(id);
    expect(start(info)).toThrow(REFERENCE_LOCKED);
    expect(start(other)).toThrow(/NOT NULL/);
  }
}, 20_000);

it('never asks an older team server and shows no choice there', async () => {
  const { boss, card, sent, service, planning } = await team({ old: true });
  await expect(boss.ask({ action: 'preview', cardIds: [card('Überblick')] } as never)).rejects.toThrow();
  expect(await boss.remote.cardReferences(boss.scope, { projectId: boss.scope.projectId, action: 'list' })).toBeUndefined();
  expect(sent).toEqual([]);
  expect((await service.handle({ ...planning, action: 'read' })).cardReferences).toBeUndefined();
}, 20_000);

it('refuses an answer about other cards or with unexpected fields', async () => {
  for (const answer of [(body: Reply) => { body.projectId = randomUUID(); }, (body: Reply) => { body.note = 'x'; },
    (body: Reply) => { (body.preview as Reply[])[0]!.id = randomUUID(); }, (body: Reply) => { (body.preview as Reply[])[0]!.protection = 'maybe'; }]) {
    const { boss, card } = await team({ answer });
    await expect(boss.ask({ action: 'preview', cardIds: [card('Überblick')] } as never)).rejects.toThrow();
  }
}, 40_000);

it('lets an explanation from the shared ideas arrive as a reference and keeps it out of later plans', async () => {
  const { host, projectId, boss, service, planning } = await team();
  teamTrelloIdeas(host, projectId, { action: 'collect', confirmed: true, items: ['Münze einwerfen', 'Spielkonzept'].map((title, i) => ({ title,
    sourceId: (i + 100).toString(16).padStart(24, '0'), description: 'Text zu ' + title, listName: 'Ideen' })) }, boss.credential);
  const before = await service.handle({ ...planning, action: 'read' });
  expect(before.cardReferences).toBe(true);
  const id = (title: string) => before.cards.find(card => card.title === title)!.id;
  const result = await service.handle({ ...planning, action: 'transfer', digest: before.digest, columnId: before.ideaColumns![0]!.id,
    ideaIds: [id('Spielkonzept'), id('Münze einwerfen')], references: [id('Spielkonzept')], place: 'end', confirmed: true });
  const { items } = await boss.ask({ action: 'list' });
  expect(items.map(row => row.id)).toEqual([result.cardIds![0]]);
  expect(host.card(items[0]!.id).description).toBe('Text zu Spielkonzept');
  const board = await boss.remote.projectPlanning(boss.scope, { action: 'read' });
  expect(board).toMatchObject({ cards: [{ title: 'Münze einwerfen' }], excluded: { archived: 0, completed: 0, locked: 1 } });
}, 20_000);

it('keeps references when a local project is opened to a team on the same device', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-share-references-'));
  const store = new StudioStore(join(root, 'local.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Automatenstadt', path: root }).id;
  const id = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Regeln' }).id;
  const { preview } = localCardReferences(store, { projectId, action: 'preview', cardIds: [id] });
  localCardReferences(store, { projectId, action: 'convert', confirmed: true, cards: [{ id, stamp: preview![0]!.stamp }] });
  const { credential } = createTeamWorkspace(store.db, { projectId, workspaceName: 'Team', ownerName: 'Owner' });
  expect(store.snapshot(projectId).references).toEqual([id]);
  expect(projectPlanningData(store, projectId, { action: 'read' }, credential).cards).toEqual([]);
});
