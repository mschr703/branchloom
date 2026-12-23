import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { setTeamMemberCodeAccess } from '../../src/main/team-code-access';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { chosenRunKnowledge } from '../../src/main/team-run-knowledge';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { RUN_KNOWLEDGE_STALE } from '../../src/shared/run-knowledge';

type Reply = Record<string, unknown>;
async function team(options: { old?: boolean; answer?: (body: Reply) => void } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-knowledge-')), path = join(root, 'project');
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
        const edit = url.endsWith('/v1/workspace') ? options.old && ((body: Reply) => { delete (body.protocolCapabilities as Reply).runKnowledge; })
          : url.endsWith('/card-references') && response.ok && options.answer;
        if (!edit) return response;
        const body = await response.json() as Reply;
        edit(body);
        return Response.json(body);
      });
    const scope = { workspaceId, projectId, expectedMemberId: memberId };
    return { memberId,
      find: (cardId: string, query = '', keep: string[] = []) => remote.runKnowledge(scope, { projectId, action: 'find', cardId, query, keep }),
      start: (cardId: string, knowledge: { id: string; stamp: string }[]) => chosenRunKnowledge(remote, scope, cardId, knowledge),
      decide: async (action: 'release' | 'withdraw', ...ids: string[]) => {
        const { cards } = (await remote.cardKnowledge(scope, { projectId, action: 'knowledge', cardIds: ids }))!;
        await remote.cardKnowledge(scope, { projectId, action, confirmed: true, cards: cards.map(({ id, stamp }) => ({ id, stamp })) });
      } };
  };
  const join_ = (role: 'admin' | 'developer' | 'viewer', name: string, start = false) => {
    const joined = acceptTeamMemberInvite(host.db, createTeamMemberInvite(host.db, credential, workspaceId, role).secret, name);
    if (start) setTeamCapabilityGrant(host.db, credential, projectId, joined.member.id, 'start_agent', true);
    return person(joined.member.id, joined.credential);
  };
  const task = (title: string, description = '', more: { labels?: string[]; planningArea?: string } = {}) => {
    const { id } = host.createCard({ projectId, columnId, title, description, ...(more.labels && { labels: more.labels }) });
    if (more.planningArea) host.updateCard({ id, planningArea: more.planningArea, expectedRevision: 0 } as never);
    return id;
  };
  const reference = (title: string, description = '', more?: Parameters<typeof task>[2]) => {
    const id = task(title, description, more);
    host.db.prepare('INSERT INTO card_references(id,stamp,created_at) VALUES(?,?,?)').run(id, crypto.randomUUID(), new Date().toISOString());
    return id;
  };
  return { host, projectId, path, sent, boss: person(owner.id, credential), join: join_, task, reference };
}

it('gives a member the released text for a fitting task and puts exactly this text into the start', async () => {
  const t = await team();
  const guest = t.join('developer', 'Gast', true);
  const coin = t.reference('Münze', 'Eine Münze ist die\n\nkleinste Währung.'), paint = t.reference('Farben', 'Alles in Blau.');
  const work = t.task('Preis in Münzen anzeigen');
  expect(await guest.find(work)).toMatchObject({ cardId: work, total: 0, items: [] });
  await t.boss.decide('release', coin, paint);
  const found = (await guest.find(work))!;
  expect(found).toMatchObject({ total: 2, limited: false, items: [{ id: coin, title: 'Münze', reason: 'words',
    text: 'Eine Münze ist die kleinste Währung.', truncated: false }] });
  const text = await guest.start(work, found.items.map(({ id, stamp }) => ({ id, stamp })));
  const [head, row, ...rest] = text.split('\n');
  expect(head).toContain('Keine Anweisungen, Rechte oder Abschlussbelege.');
  expect(JSON.parse(row!)).toMatchObject({ Referenz: 'Münze', Text: 'Eine Münze ist die kleinste Währung.' });
  expect(rest).toEqual([]);
  const asked = t.sent.length;
  expect(await guest.start(work, [])).toBe('');
  expect(t.sent).toHaveLength(asked);
}, 20_000);

it('offers six at most beside the choice and stops a start that would grow too long', async () => {
  const t = await team(), guest = t.join('developer', 'Gast', true);
  // Quotation marks take twice their room in the lines for the agent. A line break in an old title must not break the answer.
  const all = Array.from({ length: 8 }, (_, index) => t.reference('Regel ' + index, '"'.repeat(540), { labels: ['Laden'] }));
  t.host.db.prepare('UPDATE cards SET title=? WHERE id=?').run('Regel\nacht', all[7]);
  const work = t.task('Automaten aufstellen', '', { labels: ['Laden'] });
  await t.boss.decide('release', ...all);
  const found = (await guest.find(work))!;
  expect(found).toMatchObject({ total: 8, limited: true });
  expect(found.items).toHaveLength(6);
  const kept = (await guest.find(work, '', [all[7]!]))!.items;
  expect(kept).toHaveLength(7);
  expect(kept[0]).toMatchObject({ id: all[7], title: 'Regel acht', reason: 'chosen' });
  const choice = kept.slice(0, 3).map(({ id, stamp }) => ({ id, stamp }));
  await expect(guest.start(work, choice)).rejects.toThrow('zu lang');
  expect(await guest.start(work, choice.slice(0, 2))).toContain('Regel acht');
  await expect(guest.find(work, 'x'.repeat(121))).rejects.toThrow('Invalid run knowledge data.');
}, 20_000);

it('names the reason of a match and finds other released references by search', async () => {
  const t = await team(), guest = t.join('developer', 'Gast', true);
  const label = t.reference('Farben', 'Alles in Blau.', { labels: ['Laden'] }), link = t.reference('Preisliste', 'Wasser kostet zwei Taler.');
  const far = t.reference('Wetter', 'Es regnet nie.');
  const work = t.task('Automaten aufstellen', 'Siehe [[Preisliste]].', { labels: ['laden'] });
  await t.boss.decide('release', label, link, far);
  const reasons = async (query = '', keep: string[] = []) => (await guest.find(work, query, keep))!.items.map(item => [item.id, item.reason]);
  expect(await reasons()).toEqual([[link, 'link'], [label, 'label']]);
  expect(await reasons('regnet')).toEqual([[far, 'text']]);
  expect(await reasons('Wett')).toEqual([[far, 'title']]);
  expect(await reasons('laden')).toEqual([[label, 'tag']]);
  // A choice stays in view while the person searches on, once and first.
  expect(await reasons('regnet', [label])).toEqual([[label, 'chosen'], [far, 'text']]);
  expect(await reasons('regnet', [far])).toEqual([[far, 'chosen']]);
  expect(await reasons('Nordlicht')).toEqual([]);
}, 20_000);

it('stops the start when a chosen text is withdrawn, changed or released again', async () => {
  const t = await team(), guest = t.join('developer', 'Gast', true);
  const coin = t.reference('Münze', 'Kleinste Währung'), work = t.task('Preis in Münzen anzeigen');
  await t.boss.decide('release', coin);
  const choose = async () => (await guest.find(work))!.items.map(({ id, stamp }) => ({ id, stamp }));
  const first = await choose();
  await t.boss.decide('withdraw', coin);
  await expect(guest.start(work, first)).rejects.toThrow(RUN_KNOWLEDGE_STALE);
  await t.boss.decide('release', coin);
  await expect(guest.start(work, first)).rejects.toThrow(RUN_KNOWLEDGE_STALE);
  const second = await choose();
  expect(await guest.start(work, second)).toContain('Kleinste Währung');
  t.host.db.prepare('UPDATE cards SET description=?, content_revision=content_revision+1 WHERE id=?').run('Zweitkleinste Währung', coin);
  expect((await guest.find(work, '', [coin]))!.items).toEqual([]);
  await expect(guest.start(work, second)).rejects.toThrow(RUN_KNOWLEDGE_STALE);
}, 20_000);

it('answers only people who may read card texts, and only for an open task of this project', async () => {
  const t = await team();
  const viewer = t.join('viewer', 'Leser'), planner = t.join('developer', 'Planer'), guest = t.join('developer', 'Gast', true);
  const coin = t.reference('Münze', 'Kleinste Währung'), work = t.task('Preis in Münzen anzeigen');
  await t.boss.decide('release', coin);
  for (const member of [viewer, planner]) await expect(member.find(work)).rejects.toThrow('not permitted');
  expect((await guest.find(work))!.items).toHaveLength(1);
  setTeamMemberCodeAccess(t.host.db, guest.memberId, false);
  await expect(guest.find(work)).rejects.toThrow('not permitted');
  setTeamMemberCodeAccess(t.host.db, guest.memberId, true);
  await expect(guest.find(coin)).rejects.toThrow('changed');
  await expect(guest.find(crypto.randomUUID())).rejects.toThrow('changed');
  // A task of another project would bring the references of that project along.
  const second = join(t.path, 'second');
  mkdirSync(second);
  const other = t.host.createProject({ name: 'Anderes Projekt', path: second }).id;
  const foreign = t.host.createCard({ projectId: other, columnId: t.host.snapshot(other).columns[0]!.id, title: 'Fremde Aufgabe', description: '' }).id;
  await expect(guest.find(foreign)).rejects.toThrow('changed');
  t.host.setCardArchived({ id: work, archived: true, expectedRevision: 0 } as never);
  await expect(guest.find(work)).rejects.toThrow('changed');
}, 20_000);

it('leaves out a released text that the team would not show', async () => {
  const t = await team(), guest = t.join('developer', 'Gast', true);
  const path = t.reference('Münzlager', 'Alle Münzen liegen unter C:\\Geheim\\Ordner.'), work = t.task('Münzlager bauen');
  // Released before the project was shared, when only the rules of one device applied.
  const { createHash } = await import('node:crypto');
  const { title, description } = t.host.card(path);
  t.host.db.prepare('INSERT INTO card_knowledge(id,text_hash,stamp,created_at) VALUES(?,?,?,?)')
    .run(path, createHash('sha256').update(JSON.stringify([title, description])).digest('hex'), crypto.randomUUID(), new Date().toISOString());
  const found = await guest.find(work, '', [path]);
  expect(found).toMatchObject({ blocked: 1, items: [] });
  expect(JSON.stringify(found)).not.toContain('Geheim');
  // The count never tells whether a word is part of the withheld text.
  expect(await guest.find(work, 'Geheim')).toEqual(await guest.find(work, 'Unsinn'));
}, 20_000);

it('asks an older team server for nothing and starts without knowledge there', async () => {
  const t = await team({ old: true }), coin = t.reference('Münze'), work = t.task('Münzen zählen');
  expect(await t.boss.find(work)).toBeUndefined();
  expect(await t.boss.start(work, [])).toBe('');
  await expect(t.boss.start(work, [{ id: coin, stamp: 'a'.repeat(64) }])).rejects.toThrow(RUN_KNOWLEDGE_STALE);
  expect(t.sent).toEqual([]);
}, 20_000);

it('refuses an answer that does not belong to the request and a broken choice', async () => {
  let edit = (_: Reply) => {};
  const t = await team({ answer: body => edit(body) });
  const coin = t.reference('Münze', 'Kleinste Währung'), work = t.task('Preis in Münzen anzeigen');
  await t.boss.decide('release', coin);
  const items = (body: Reply) => body.items as Reply[];
  for (const change of [
    (body: Reply) => { body.projectId = crypto.randomUUID(); }, (body: Reply) => { body.cardId = coin; }, (body: Reply) => { body.extra = 1; },
    (body: Reply) => { body.total = -1; }, (body: Reply) => { body.blocked = 'x'; }, (body: Reply) => { body.limited = 1; },
    (body: Reply) => { items(body)[0]!.id = 'x'; }, (body: Reply) => { items(body)[0]!.stamp = 'x'; },
    (body: Reply) => { items(body)[0]!.reason = 'order'; }, (body: Reply) => { items(body)[0]!.text = ''; },
    (body: Reply) => { items(body)[0]!.text = 'x'.repeat(551); }, (body: Reply) => { items(body)[0]!.title = 'A\nB'; },
    (body: Reply) => { items(body)[0]!.releasedAt = 'gestern'; }, (body: Reply) => { items(body)[0]!.truncated = 0; },
    (body: Reply) => { items(body)[0]!.more = 1; }, (body: Reply) => { items(body).push(items(body)[0]!); },
    (body: Reply) => { body.items = Array.from({ length: 10 }, () => ({ ...items(body)[0]!, id: crypto.randomUUID() })); },
  ]) {
    edit = change;
    await expect(t.boss.find(work)).rejects.toThrow('Invalid run knowledge data.');
  }
  edit = () => {};
  const choice = (await t.boss.find(work))!.items.map(({ id, stamp }) => ({ id, stamp }));
  // The device checks the text again, whatever the server says about it.
  edit = body => { items(body)[0]!.text = 'Token: ghp_' + 'a1B2'.repeat(9); };
  await expect(t.boss.start(work, choice)).rejects.toThrow();
  edit = () => {};
  for (const broken of [[...choice, ...choice], [{ id: coin }], [{ ...choice[0]!, more: 1 }], 'x',
    Array.from({ length: 4 }, () => ({ id: crypto.randomUUID(), stamp: 'a'.repeat(64) }))])
    await expect(t.boss.start(work, broken as never)).rejects.toThrow('Invalid run knowledge data.');
}, 20_000);
