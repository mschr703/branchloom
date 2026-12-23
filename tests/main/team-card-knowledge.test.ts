import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { localCardKnowledge } from '../../src/main/card-knowledge';
import { previewCardMemory } from '../../src/main/card-memory';
import { StudioStore } from '../../src/main/store';
import { setTeamMemberCodeAccess } from '../../src/main/team-code-access';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, setTeamCapabilityGrant, type TeamCapability } from '../../src/main/team-workspace';
import type { KnowledgeRequest } from '../../src/shared/card-knowledge';

type Reply = Record<string, unknown>;
async function team(options: { old?: boolean; answer?: (body: Reply) => void } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-knowledge-')), path = join(root, 'project');
  const host = new StudioStore(join(root, 'team.sqlite')), server = new TeamCoordinatorHttp(host);
  onTestFinished(async () => { await server.close(); host.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  mkdirSync(path);
  const projectId = host.createProject({ name: 'Automatenstadt', path }).id, columnId = host.snapshot(projectId).columns[0]!.id;
  const { workspaceId, credential, owner } = createTeamWorkspace(host.db, { projectId, workspaceName: 'Team', ownerName: 'Owner' });
  const coordinatorUrl = await server.start();
  const sent: unknown[] = [];
  const person = (memberId: string, key: string) => {
    const remote = new TeamRemoteClient({ get: async () => ({ workspaceId, coordinatorUrl, memberId, credential: key }) } as never, {} as never,
      async (input, init) => {
        const url = String(input), response = await fetch(input, init);
        if (url.endsWith('/card-references')) sent.push(JSON.parse(String(init?.body)));
        const edit = url.endsWith('/v1/workspace') ? options.old && ((body: Reply) => { delete (body.protocolCapabilities as Reply).cardKnowledge; })
          : url.endsWith('/card-references') && response.ok && options.answer;
        if (!edit) return response;
        const body = await response.json() as Reply;
        edit(body);
        return Response.json(body);
      });
    const ask = (request: Omit<Extract<KnowledgeRequest, { action: 'knowledge' }>, 'projectId'> | Omit<Extract<KnowledgeRequest, { confirmed: true }>, 'projectId'>) =>
      remote.cardKnowledge({ workspaceId, projectId, expectedMemberId: memberId }, { projectId, ...request } as KnowledgeRequest);
    const look = async (...cardIds: string[]) => (await ask({ action: 'knowledge', cardIds }))!.cards;
    return { memberId, key, ask, look, decide: async (action: 'release' | 'withdraw', ...ids: string[]) =>
      (await ask({ action, confirmed: true, cards: (await look(...ids)).map(({ id, stamp }) => ({ id, stamp })) }))!.cards };
  };
  const join_ = (role: 'admin' | 'developer' | 'viewer', name: string) => {
    const joined = acceptTeamMemberInvite(host.db, createTeamMemberInvite(host.db, credential, workspaceId, role).secret, name);
    return person(joined.member.id, joined.credential);
  };
  const grant = (memberId: string, capability: TeamCapability, allowed: boolean) =>
    setTeamCapabilityGrant(host.db, credential, projectId, memberId, capability, allowed);
  const reference = (title: string, description = '') => {
    const { id } = host.createCard({ projectId, columnId, title, description });
    host.db.prepare('INSERT INTO card_references(id,stamp,created_at) VALUES(?,?,?)').run(id, crypto.randomUUID(), new Date().toISOString());
    return id;
  };
  return { host, url: coordinatorUrl, projectId, columnId, sent, boss: person(owner.id, credential), join: join_, grant, reference };
}

it('lets an owner release a shared reference and shows the state to everyone', async () => {
  const { host, projectId, columnId, boss, join, grant, reference } = await team();
  const guest = join('developer', 'Gast');
  grant(guest.memberId, 'start_agent', true);
  const coin = reference('Münze', 'Eine Münze ist die kleinste Währung.');
  const before = host.db.prepare('SELECT * FROM cards').all();
  expect(await boss.decide('release', coin)).toMatchObject([{ id: coin, state: 'released' }]);
  expect(host.db.prepare('SELECT * FROM cards').all()).toEqual(before);
  expect(await guest.look(coin)).toMatchObject([{ state: 'released', text: 'Eine Münze ist die kleinste Währung.' }]);
  // Runs that start on the hosting device can pick it like any other knowledge.
  const work = host.createCard({ projectId, columnId, title: 'Preis in Münzen anzeigen' });
  expect(previewCardMemory(host, { projectId, cardId: work.id, agentId: host.agents()[0]!.id }).items).toMatchObject([{ id: coin, kind: 'reference' }]);
  expect(await boss.decide('withdraw', coin)).toMatchObject([{ state: 'open', releasedAt: null }]);
  expect(host.db.prepare("SELECT command, payload_json AS payload FROM team_card_commands WHERE card_id=? ORDER BY rowid").all(coin))
    .toEqual([{ command: 'card_knowledge', payload: '{"action":"release"}' }, { command: 'card_knowledge', payload: '{"action":"withdraw"}' }]);
}, 20_000);

it('keeps the text and the decision with the people who have them today', async () => {
  const { host, boss, join, grant, reference } = await team();
  const coin = reference('Münze', 'Geheime Regel');
  const viewer = join('viewer', 'Leser'), planner = join('developer', 'Planer'), admin = join('admin', 'Admin');
  grant(planner.memberId, 'start_agent', false);
  const [shown] = await boss.look(coin);
  for (const member of [viewer, planner]) {
    const cards = await member.look(coin);
    expect(cards).toMatchObject([{ title: 'Münze', state: 'open', text: null, truncated: false }]);
    expect(JSON.stringify(cards)).not.toContain('Geheime');
    await expect(member.ask({ action: 'release', confirmed: true, cards: [{ id: coin, stamp: shown!.stamp }] })).rejects.toThrow();
  }
  expect(host.db.prepare('SELECT count(*) FROM card_knowledge').pluck().get()).toBe(0);
  expect((await admin.look(coin))[0]!.text).toBe('Geheime Regel');
  // Without the right to read the text, nobody can confirm it either.
  setTeamMemberCodeAccess(host.db, admin.memberId, false);
  expect((await admin.look(coin))[0]!.text).toBeNull();
  await expect(admin.ask({ action: 'release', confirmed: true, cards: [{ id: coin, stamp: shown!.stamp }] })).rejects.toThrow();
  setTeamMemberCodeAccess(host.db, admin.memberId, true);
  expect(await admin.decide('release', coin)).toMatchObject([{ state: 'released' }]);
}, 20_000);

it('leaves the decision with owners and admins, even with every single right', async () => {
  const { boss, join, grant, reference } = await team();
  const planner = join('developer', 'Planer'), coin = reference('Münze', 'Kleinste Währung');
  for (const right of ['manage_task', 'accept_plan', 'start_agent'] as const) grant(planner.memberId, right, true);
  const [shown] = await boss.look(coin);
  expect((await planner.look(coin))[0]!.text).toBe('Kleinste Währung');
  await expect(planner.ask({ action: 'release', confirmed: true, cards: [{ id: coin, stamp: shown!.stamp }] })).rejects.toThrow();
  expect((await boss.look(coin))[0]!.state).toBe('open');
}, 20_000);

it('withholds a text that the team would not show either', async () => {
  const { host, boss, reference } = await team();
  const hidden = reference('Zugang C:\\Geheim\\Ordner', 'Nur eine Regel.'), spoken = reference('Zugang', 'Das Kennwort ist hunter2'),
    reversed = reference('Regel', 'Der Preis \u202eist umgekehrt.');
  expect(await boss.look(hidden, spoken, reversed)).toMatchObject([
    { title: '[Sensitive title hidden]', state: 'protected', text: null },
    { state: 'protected', text: null }, { state: 'protected', text: null }]);
  const path = reference('Ablage', 'Alles liegt unter C:\\Geheim\\Ordner.');
  expect(await boss.look(path)).toMatchObject([{ state: 'protected', text: null }]);
  await expect(boss.decide('release', path)).rejects.toThrow('changed');
  expect(host.db.prepare('SELECT count(*) FROM card_knowledge').pluck().get()).toBe(0);
}, 20_000);

it('keeps the local way closed for a team project', async () => {
  const { host, projectId, reference } = await team();
  expect(() => localCardKnowledge(host, { projectId, action: 'knowledge', cardIds: [reference('Münze')] })).toThrow('Teamansicht');
});

it('offers nothing on an older team server and sends it nothing', async () => {
  const { boss, sent, reference } = await team({ old: true });
  const coin = reference('Münze');
  expect(await boss.ask({ action: 'knowledge', cardIds: [coin] })).toBeUndefined();
  await expect(boss.ask({ action: 'release', confirmed: true, cards: [{ id: coin, stamp: 'a'.repeat(64) }] })).rejects.toThrow('aktualisieren');
  expect(sent).toEqual([]);
}, 20_000);

it('refuses an answer that does not belong to the request', async () => {
  let edit = (_: Reply) => {};
  const { boss, reference } = await team({ answer: body => edit(body) });
  const coin = reference('Münze', 'Kleinste Währung'), shop = reference('Laden');
  const cards = (body: Reply) => body.cards as Reply[];
  for (const change of [
    (body: Reply) => { body.projectId = crypto.randomUUID(); },
    (body: Reply) => { body.extra = 1; },
    (body: Reply) => { cards(body)[0]!.id = shop; },
    (body: Reply) => { cards(body).pop(); },
    (body: Reply) => { cards(body)[0]!.state = 'approved'; },
    (body: Reply) => { cards(body)[0]!.state = 'released'; },
    (body: Reply) => { cards(body)[0]!.text = 'x'.repeat(551); },
    (body: Reply) => { cards(body)[0]!.title = ''; },
    (body: Reply) => { cards(body)[0]!.stamp = 'x'; },
  ]) {
    edit = change;
    await expect(boss.look(coin)).rejects.toThrow('Invalid card knowledge data.');
  }
  // A server that only claims to have saved something is not believed.
  edit = () => {};
  const [{ id, stamp }] = await boss.look(coin) as [{ id: string; stamp: string }];
  edit = body => { cards(body)[0]!.state = 'open'; cards(body)[0]!.releasedAt = null; };
  await expect(boss.ask({ action: 'release', confirmed: true, cards: [{ id, stamp }] })).rejects.toThrow('Invalid card knowledge data.');
  await expect(boss.ask({ action: 'release', confirmed: true, cards: [{ id: shop, stamp: 'x' }] })).rejects.toThrow('Invalid card knowledge data.');
}, 20_000);

it('answers a broken request without touching anything', async () => {
  const { host, url, projectId, boss, reference } = await team();
  const coin = reference('Münze', 'Kleinste Währung'), [{ stamp }] = await boss.look(coin) as [{ stamp: string }];
  const send = (body: object) => fetch(url + '/v1/projects/' + projectId + '/card-references', { method: 'POST',
    headers: { authorization: 'Bearer ' + boss.key, 'content-type': 'application/json' }, body: JSON.stringify({ projectId, ...body }) });
  const cards = [{ id: coin, stamp }];
  for (const body of [{ action: 'release', cards }, { action: 'release', confirmed: false, cards }, { action: 'release', confirmed: true, cards: [] },
    { action: 'release', confirmed: true, cards: [...cards, ...cards] }, { action: 'release', confirmed: true, cards, more: 1 },
    { action: 'knowledge', cardIds: Array.from({ length: 101 }, () => crypto.randomUUID()) }])
    expect((await send(body)).status, JSON.stringify(body).slice(0, 90)).toBe(400);
  expect(host.db.prepare('SELECT count(*) FROM card_knowledge').pluck().get()).toBe(0);
  expect((await send({ action: 'release', confirmed: true, cards })).status).toBe(200);
}, 20_000);
