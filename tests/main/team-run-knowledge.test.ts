import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { requireMemberDecisions } from '../../src/main/manager-run-decisions';
import { setTeamMemberCodeAccess } from '../../src/main/team-code-access';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { chosenRunKnowledge } from '../../src/main/team-run-knowledge';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, setTeamCapabilityGrant, setTeamProjectAccess, teamMemberRunForCard } from '../../src/main/team-workspace';
import { RUN_KNOWLEDGE_STALE } from '../../src/shared/run-knowledge';

type Reply = Record<string, unknown>;
async function team(options: { old?: boolean; answer?: (body: Reply) => void; run?: (run: Reply) => void } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-knowledge-')), path = join(root, 'project');
  const file = join(root, 'team.sqlite'), host = new StudioStore(file), server = new TeamCoordinatorHttp(host);
  onTestFinished(async () => { await server.close(); host.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  mkdirSync(path);
  const projectId = host.createProject({ name: 'Automatenstadt', path }).id, columnId = host.snapshot(projectId).columns[0]!.id;
  const { workspaceId, credential, owner } = createTeamWorkspace(host.db, { projectId, workspaceName: 'Team', ownerName: 'Owner' });
  const coordinatorUrl = await server.start();
  const sent: unknown[] = [];
  const person = (memberId: string, key: string) => {
    const remote = new TeamRemoteClient({ get: async () => ({ workspaceId, coordinatorUrl, memberId, credential: key }) } as never, {} as never,
      async (input, init) => {
        const url = String(input);
        // An older team server reads only what it knows from a claim.
        const response = await fetch(input, options.old && url.endsWith('/claim')
          ? { ...init, body: JSON.stringify({ ...JSON.parse(String(init?.body)), knowledge: undefined }) } : init);
        if (url.endsWith('/card-references')) sent.push(JSON.parse(String(init?.body)));
        const edit = url.endsWith('/v1/workspace') ? options.old && ((body: Reply) => { delete (body.protocolCapabilities as Reply).runKnowledge; })
          : url.endsWith('/card-references') && response.ok ? options.answer
          : url.endsWith('/member-runs') && init?.method !== 'POST' && options.run && ((body: Reply) => options.run!(body.run as Reply));
        if (!edit) return response;
        const body = await response.json() as Reply;
        edit(body);
        return Response.json(body);
      });
    const scope = { workspaceId, projectId, expectedMemberId: memberId }, deviceId = crypto.randomUUID();
    return { memberId,
      reserve: async (cardId: string) => (await remote.reserveMemberRun({ ...scope, cardId, deviceId, expectedRevision: 0, mutationId: crypto.randomUUID() })).run,
      claim: (runId: string, knowledge?: { id: string; stamp: string }[]) => remote.claimMemberRun({ workspaceId, projectId, runId, deviceId, knowledge }),
      fail: (runId: string) => remote.reportMemberRun({ ...scope, runId, deviceId, state: 'failed', exitCode: 1,
        changedPaths: ['unreleased.ts'], handoff: { notes: { new: 'Was withheld.', use: '', checked: '', open: '' }, git: null } }),
      finish: (runId: string) => remote.reportMemberRun({ ...scope, runId, deviceId, state: 'succeeded', exitCode: 0,
        handoff: { notes: { new: 'Farbe Blau.', use: '', checked: '', open: '' }, git: null } }),
      report: (runId: string) => remote.reportMemberRun({ ...scope, runId, deviceId, state: 'running' }),
      run: (cardId: string) => remote.memberRunForCard({ workspaceId, projectId, cardId }),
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
  return { host, file, credential, projectId, path, sent, boss: person(owner.id, credential), join: join_, task, reference };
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

/** Runs need a real commit as their base. */
const commit = (path: string) => { for (const args of [['init', '-q'], ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
  'commit', '--allow-empty', '-qm', 'base']]) execFileSync('git', args, { cwd: path }); };

it('names the references of a claimed run to everyone who reads the project, without their texts', async () => {
  const t = await team(), guest = t.join('developer', 'Gast', true), reader = t.join('viewer', 'Leserin');
  commit(t.path);
  const coin = t.reference('Münze', 'Kleinste Währung.'), paint = t.reference('Farben', 'Alles in Blau.'), other = t.reference('Töne', 'Leise.');
  const work = t.task('Preis anzeigen');
  await t.boss.decide('release', coin, paint, other);
  const chosen = (await guest.find(work, '', [coin, paint]))!.items.filter(item => item.reason === 'chosen');
  const run = await guest.reserve(work);
  expect(await reader.run(work)).not.toHaveProperty('knowledge');
  expect(await guest.claim(run.id, chosen.map(({ id, stamp }) => ({ id, stamp })))).toMatchObject({ claimed: true });
  const evidence = [coin, paint].map(id => ({ id, title: id === coin ? 'Münze' : 'Farben', releasedAt: chosen.find(item => item.id === id)!.releasedAt }));
  expect((await reader.run(work))!.knowledge).toEqual(evidence);
  // A second claim is refused as a new start and changes nothing.
  expect(await guest.claim(run.id, [])).toMatchObject({ claimed: false });
  // The evidence says what the agent received then. Later changes belong to later runs.
  await t.boss.decide('withdraw', coin);
  t.host.db.prepare('UPDATE cards SET title=? WHERE id=?').run('Taler', coin);
  t.host.db.prepare('DELETE FROM cards WHERE id=?').run(paint);
  await guest.report(run.id);
  expect((await reader.run(work))!.stopRequestedAt).toEqual(expect.any(String));
  expect(() => requireMemberDecisions(t.host.db, t.projectId, work, run.id)).toThrow();
  const reopened = new StudioStore(t.file);
  onTestFinished(() => reopened.close());
  expect(teamMemberRunForCard(reopened.db, t.credential, t.projectId, work)).toMatchObject({ state: 'running', knowledge: evidence, stopRequestedAt: expect.any(String) });
  expect(() => requireMemberDecisions(reopened.db, t.projectId, work, run.id)).toThrow();
  expect(JSON.stringify(await reader.run(work))).not.toMatch(/Kleinste|Blau/);
}, 20_000);

it('refuses to claim with a reference that is no longer released as chosen, and keeps the reservation', async () => {
  const t = await team(), guest = t.join('developer', 'Gast', true);
  commit(t.path);
  const coin = t.reference('Münze', 'Kleinste Währung.'), paint = t.reference('Farben', 'Alles in Blau.'), work = t.task('Preis anzeigen');
  await t.boss.decide('release', coin, paint);
  const [first, second] = (await guest.find(work, '', [coin, paint]))!.items.map(({ id, stamp }) => ({ id, stamp }));
  const run = await guest.reserve(work);
  await t.boss.decide('withdraw', paint);
  await expect(guest.claim(run.id, [first!, second!])).rejects.toThrow(RUN_KNOWLEDGE_STALE);
  await expect(guest.claim(run.id, [{ ...first!, stamp: 'a'.repeat(64) }])).rejects.toThrow(RUN_KNOWLEDGE_STALE);
  // A release of the same text later is a new release.
  await t.boss.decide('release', paint);
  await expect(guest.claim(run.id, [second!])).rejects.toThrow(RUN_KNOWLEDGE_STALE);
  expect(await guest.run(work)).toMatchObject({ state: 'reserved' });
  expect(await guest.claim(run.id, [first!])).toMatchObject({ claimed: true });
  expect((await guest.run(work))!.knowledge?.map(item => item.title)).toEqual(['Münze']);
}, 20_000);

it('never confirms a reference a team withholds, not even for a changed client', async () => {
  const t = await team(), guest = t.join('developer', 'Gast', true);
  commit(t.path);
  const secret = t.reference('Zugang', 'Kleinste Währung.'), work = t.task('Preis anzeigen');
  await t.boss.decide('release', secret);
  const item = (await guest.find(work, '', [secret]))!.items[0]!;
  // The same release, but its text now carries a credential.
  const description = 'token ghp_' + 'a1B2'.repeat(9);
  t.host.db.prepare('UPDATE cards SET description=? WHERE id=?').run(description, secret);
  t.host.db.prepare('UPDATE card_knowledge SET text_hash=? WHERE id=?')
    .run(createHash('sha256').update(JSON.stringify(['Zugang', description])).digest('hex'), secret);
  const run = await guest.reserve(work);
  await expect(guest.claim(run.id, [{ id: secret, stamp: item.stamp }])).rejects.toThrow(RUN_KNOWLEDGE_STALE);
}, 20_000);

it('starts without evidence on an older team server', async () => {
  const t = await team({ old: true }), guest = t.join('developer', 'Gast', true);
  commit(t.path);
  const work = t.task('Preis anzeigen'), run = await guest.reserve(work);
  expect(await guest.claim(run.id, [{ id: work, stamp: 'a'.repeat(64) }])).toMatchObject({ claimed: true });
  expect(await guest.run(work)).not.toHaveProperty('knowledge');
}, 20_000);

it('accepts only complete evidence from the team server', async () => {
  const entry = { id: crypto.randomUUID(), title: 'Münze', releasedAt: '2026-12-23T09:00:00.000Z' };
  let knowledge: unknown = [entry];
  const t = await team({ run: run => { run.knowledge = knowledge; } }), guest = t.join('developer', 'Gast', true);
  commit(t.path);
  const work = t.task('Preis anzeigen');
  await guest.reserve(work);
  expect((await guest.run(work))!.knowledge).toEqual([entry]);
  for (const wrong of [null, {}, [], [entry, entry], [{ ...entry, text: 'Mehr' }], [{ ...entry, title: '' }], [{ ...entry, title: 'a\nb' }],
    [{ ...entry, title: 'a'.repeat(201) }], [{ ...entry, releasedAt: 'bald' }], [{ ...entry, id: 'x' }],
    Array.from({ length: 4 }, () => ({ ...entry, id: crypto.randomUUID() }))]) {
    knowledge = wrong;
    await expect(guest.run(work), JSON.stringify(wrong)).rejects.toThrow();
  }
}, 20_000);

it('asks only the affected device to stop after access is lost, even if it is restored before the next check-in', async () => {
  const t = await team(), guest = t.join('developer', 'Gast', true), other = t.join('developer', 'Zweiter', true);
  commit(t.path);
  const task = t.task('Fenster'), parallel = t.task('Fahrplan');
  const run = await guest.reserve(task), safe = await other.reserve(parallel);
  await guest.claim(run.id);
  await other.claim(safe.id);
  await guest.report(run.id);
  await other.report(safe.id);
  setTeamProjectAccess(t.host.db, t.credential, t.projectId, guest.memberId, 'none');
  setTeamProjectAccess(t.host.db, t.credential, t.projectId, guest.memberId, null);
  expect(await guest.report(run.id)).toMatchObject({ stopRequestedAt: expect.any(String) });
  expect(await other.report(safe.id)).toMatchObject({ stopRequestedAt: null });
  expect(() => requireMemberDecisions(t.host.db, t.projectId, task, run.id)).toThrow();
  expect(() => requireMemberDecisions(t.host.db, t.projectId, parallel, safe.id)).not.toThrow();
  const queued = await guest.reserve(t.task('Reiseplan'));
  setTeamMemberCodeAccess(t.host.db, guest.memberId, false);
  setTeamMemberCodeAccess(t.host.db, guest.memberId, true);
  expect(await guest.claim(queued.id)).toMatchObject({ claimed: false, run: { state: 'cancelled' } });
  setTeamMemberCodeAccess(t.host.db, other.memberId, false);
  setTeamMemberCodeAccess(t.host.db, other.memberId, true);
  expect(await other.report(safe.id)).toMatchObject({ stopRequestedAt: expect.any(String) });
}, 20_000);

it('tracks an inherited team report without claiming the second worker selected its reference', async () => {
  const t = await team(), guest = t.join('developer', 'Gast', true);
  commit(t.path);
  const paint = t.reference('Farben', 'Alles in Blau.'), work = t.task('Preis anzeigen');
  await t.boss.decide('release', paint);
  const chosen = (await guest.find(work, '', [paint]))!.items.filter(item => item.reason === 'chosen');
  const first = await guest.reserve(work);
  await guest.claim(first.id, chosen.map(({ id, stamp }) => ({ id, stamp })));
  await guest.report(first.id);
  await guest.finish(first.id);
  const second = await guest.reserve(work);
  expect((await guest.claim(second.id)).run.task?.previous?.notes?.new).toBe('Farbe Blau.');
  await guest.report(second.id);
  await t.boss.decide('withdraw', paint);
  const result = await guest.run(work);
  expect(result).not.toHaveProperty('knowledge');
  expect(result?.stopRequestedAt).toEqual(expect.any(String));
  await expect(guest.finish(second.id)).rejects.toThrow();
  expect(await guest.fail(second.id)).toMatchObject({ state: 'failed', changedPaths: [] });
  expect(t.host.db.prepare('SELECT handoff_json FROM team_member_runs WHERE id=?').pluck().get(second.id)).toBeNull();
}, 20_000);
