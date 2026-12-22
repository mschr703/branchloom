import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { setProjectRunPause } from '../../src/main/project-pause';
import { projectPlanningData, PLANNING_CHANGED } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { checkedTeamTransfer, readTeamTransfer, undoTeamTransfer } from '../../src/main/team-idea-transfer';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { teamIdeaList, teamIdeaText, teamTrelloIdeas } from '../../src/main/team-trello-ideas';
import { applyTeamWhiteboardMutation, readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { reconcileTeamBoardCards, setTeamBoardAutoFill } from '../../src/main/team-whiteboard-auto-fill';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, setTeamProjectAccess } from '../../src/main/team-workspace';
import type { PlanningEdit } from '../../src/shared/project-planning';
import { TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../../src/shared/team-run-order';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-transfer-')), file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ path: root, name: 'Synthetic' }).id;
  const [todo, other] = store.snapshot(projectId).columns.map(column => column.id) as [string, string];
  const { credential, workspaceId, owner } = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  const invite = (role: 'viewer' | 'editor' | 'admin') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, credential, workspaceId, role, projectId).secret, 'Person ' + role);
  let source = 0;
  const collected = new Map<string, string>();
  const collect = (...titles: string[]) => {
    const items = titles.map(title => ({ title, sourceId: collected.get(title) ?? (++source + 10).toString(16).padStart(24, '0'), description: 'Text ' + title, listName: 'Roadmap' }));
    for (const item of items) collected.set(item.title, item.sourceId);
    return teamTrelloIdeas(store, projectId, { action: 'collect', confirmed: true, items }, credential);
  };
  const ideas = () => teamIdeaList(store, projectId, credential).ideas;
  const idea = (title: string) => ideas().find(row => row.title === title)!.id;
  const mutate = (operation: unknown) => applyTeamWhiteboardMutation(store, { projectId, credential, operation, mutationId: randomUUID() });
  const box = (title: string) => mutate({ kind: 'create-node', title, description: 'Box ' + title, x: 40, y: 80, shape: 'card' }).node!.id;
  const boxes = () => readTeamWhiteboard(store, { projectId, credential }).nodes;
  const planning = () => projectPlanningData(store, projectId, { action: 'read', source: 'ideas' }, credential);
  const transfer = (edits: (Partial<PlanningEdit> & { id: string })[], token = credential) => {
    const { digest } = projectPlanningData(store, projectId, { action: 'read', source: 'ideas' }, token);
    return projectPlanningData(store, projectId, { action: 'apply', source: 'ideas', confirmed: true, reorder: true, place: 'start', digest, columnId: todo,
      edits: edits.map(edit => ({ priority: 'none' as const, after: [], ...edit })) }, token).cardIds!;
  };
  const read = (token = credential) => readTeamTransfer(store, projectId, token).transfer;
  const undo = (stamp = read()!.stamp, token = credential) => undoTeamTransfer(store, projectId, { action: 'undo', stamp, confirmed: true }, token).returned;
  const titles = () => store.snapshot(projectId).cards.filter(card => !card.archivedAt).map(card => card.title).sort();
  return { get store() { return store; }, get db() { return store.db; }, projectId, workspaceId, credential, ownerId: owner.id, todo, other, invite, collect, ideas, idea,
    mutate, box, boxes, planning, transfer, read, undo, titles, restart: () => { store.close(); store = new StudioStore(file); } };
}

it('takes the last shared transfer back and leaves the collection, the Whiteboard and the board as before', () => {
  const f = fixture(), old = f.store.createCard({ projectId: f.projectId, columnId: f.todo, title: 'Existing' });
  f.collect('Price', 'Rule', 'Stays open');
  const box = f.box('Place'), ideas = f.ideas(), [node] = f.boxes();
  expect(f.read()).toBeNull();
  const cards = f.transfer([{ id: f.idea('Price'), priority: 'high', area: 'World' }, { id: box, after: [f.idea('Price')] }, { id: f.idea('Rule'), reference: true }]);
  f.restart();
  expect(f.read()).toMatchObject({ by: 'Owner', stay: [], back: [{ ideaId: f.idea('Price'), cardId: cards[0], title: 'Price' },
    { ideaId: box, cardId: cards[1], title: 'Place' }, { ideaId: f.idea('Rule'), cardId: cards[2], title: 'Rule' }] });

  expect(f.undo()).toEqual([{ id: f.idea('Price'), cardId: cards[0], reference: false, priority: 'high', area: 'World' },
    { id: box, cardId: cards[1], reference: false, priority: 'none' }, { id: f.idea('Rule'), cardId: cards[2], reference: true, priority: 'none' }]);
  f.restart();
  expect(f.read()).toBeNull();
  expect(f.store.snapshot(f.projectId).cards).toEqual([{ ...old, position: expect.any(Number) }]);
  expect(f.ideas()).toEqual(ideas);
  expect(teamIdeaText(f.store, f.projectId, f.idea('Price'), f.credential).description).toBe('Text Price');
  expect(f.boxes()).toEqual([{ ...node!, revision: expect.any(Number), updatedAt: expect.any(String) }]);
  expect(f.boxes()[0]!.revision).toBeGreaterThan(node!.revision);
  for (const table of ['trello_imports', 'team_whiteboard_promotions', 'card_run_dependencies', 'card_references'])
    expect(f.db.prepare('SELECT count(*) FROM ' + table).pluck().get()).toBe(0);

  // A renewed import and a renewed transfer still know the source, so nothing appears twice.
  expect(f.collect('Price')).toMatchObject({ created: 0, skipped: 1 });
  f.transfer([{ id: box }, { id: f.idea('Price') }]);
  expect(f.titles()).toEqual(['Existing', 'Place', 'Price']);
  expect(f.read()!.back).toHaveLength(2);
});

it('keeps every shared card where something has happened since and names the reason', () => {
  const f = fixture(), names = ['Free', 'Edited', 'Moved', 'Discussed', 'Basis', 'Needs basis', 'Revised'];
  f.collect(...names);
  const gone = f.box('Gone'), rewritten = f.box('Rewritten'), shifted = f.box('Shifted'), linked = f.box('Linked');
  const cards = f.transfer([...names.map(title => ({ id: f.idea(title), after: title === 'Needs basis' ? [f.idea('Basis')] : [] })),
    { id: gone }, { id: rewritten }, { id: shifted }, { id: linked }]);
  const { store, db, projectId } = f, card = (title: string) => cards[[...names, 'Gone', 'Rewritten', 'Shifted', 'Linked'].indexOf(title)]!;
  store.updateCard({ id: card('Edited'), priority: 'low' });
  store.moveCard({ id: card('Moved'), columnId: f.other });
  store.saveNote({ projectId, title: 'Knowledge', body: '', tags: [], links: [card('Discussed')] });
  store.updateCard({ id: card('Needs basis'), nextStep: 'Go' });
  db.prepare('UPDATE cards SET content_revision=content_revision+1 WHERE id=?').run(card('Revised'));
  db.prepare('DELETE FROM whiteboard_nodes WHERE id=?').run(gone);
  db.prepare("UPDATE whiteboard_nodes SET description='New wording' WHERE id=?").run(rewritten);
  // The place on the Whiteboard belongs to the box and not to the card.
  db.prepare('UPDATE whiteboard_nodes SET x=400, y=400, content_revision=content_revision+1 WHERE id=?').run(shifted);
  const second = f.box('Second view');
  db.prepare("UPDATE whiteboard_nodes SET reference_kind='card', card_id=? WHERE id=?").run(card('Linked'), second);

  const preview = f.read()!;
  expect(preview.back.map(item => item.title)).toEqual(['Free', 'Shifted']);
  expect(Object.fromEntries(preview.stay.map(item => [item.title, item.reason]))).toEqual({ Edited: 'edited', Moved: 'edited', Discussed: 'used', Basis: 'needed',
    'Needs basis': 'edited', Revised: 'edited', Gone: 'source', Rewritten: 'edited', Linked: 'used' });
  f.undo();
  expect(f.titles()).toEqual(['Basis', 'Discussed', 'Edited', 'Gone', 'Linked', 'Moved', 'Needs basis', 'Revised', 'Rewritten']);
  expect(f.ideas().filter(row => !row.taken).map(row => row.title)).toEqual(['Free']);
  expect(f.boxes().find(node => node.id === shifted)).toMatchObject({ x: 400, y: 400, planState: 'draft', reference: null });
  expect(f.read()).toBeNull();
});

it('removes the box that the team server placed for a card, but keeps a card whose box somebody arranged', () => {
  const f = fixture();
  setTeamBoardAutoFill(f.db, f.projectId, true, 0);
  f.collect('Untouched', 'Arranged');
  const [, arranged] = f.transfer(['Untouched', 'Arranged'].map(title => ({ id: f.idea(title) })));
  const fill = () => reconcileTeamBoardCards(f.store, { writable: () => true }, () => {});
  fill();
  expect(f.boxes()).toHaveLength(2);
  expect(f.read()!.back.map(item => item.title)).toEqual(['Untouched', 'Arranged']);
  const box = f.boxes().find(node => node.reference?.kind === 'card' && node.reference.cardId === arranged)!;
  f.mutate({ kind: 'update-node', id: box.id, expectedRevision: box.revision, x: 900, y: 900 });
  expect(f.read()).toMatchObject({ back: [{ title: 'Untouched' }], stay: [{ title: 'Arranged', reason: 'used' }] });
  f.undo();
  fill();
  expect(f.boxes().map(node => node.id)).toEqual([box.id]);
});

it('checks the right to release plans for every reading and every undo', () => {
  const f = fixture(), admin = f.invite('admin');
  f.collect('A', 'B');
  f.transfer([{ id: f.idea('A') }, { id: f.idea('B') }], admin.credential);
  const { stamp } = f.read()!;
  for (const role of ['viewer', 'editor'] as const) {
    const user = f.invite(role);
    expect(() => f.read(user.credential)).toThrow('not permitted');
    expect(() => f.undo(stamp, user.credential)).toThrow('not permitted');
  }
  expect(() => f.read('wrong')).toThrow();
  // The owner sees whose transfer it was. The person who made it loses the way back together with the right.
  expect(f.read()!.by).toBe('Person admin');
  setTeamProjectAccess(f.db, f.credential, f.projectId, admin.member.id, 'read');
  expect(() => f.undo(stamp, admin.credential)).toThrow('not permitted');
  expect(f.titles()).toEqual(['A', 'B']);
  expect(f.undo(stamp)).toHaveLength(2);
});

it('refuses a stale, unconfirmed, repeated or unsafe undo and changes nothing', () => {
  const f = fixture(), { store, db, projectId, credential } = f;
  f.collect('A', 'B', 'C');
  const [a] = f.transfer([{ id: f.idea('A') }, { id: f.idea('B') }]);
  const { stamp } = f.read()!, before = f.ideas();
  const refused = (act: () => unknown, reason: string) => { expect(act).toThrow(reason); expect(f.titles()).toEqual(['A', 'B']); expect(f.ideas()).toEqual(before); };
  const raw = (change: unknown) => () => undoTeamTransfer(store, projectId, change, credential);
  for (const wrong of [null, [], { action: 'undo', stamp }, { action: 'undo', stamp, confirmed: 'yes' }, { action: 'read', stamp, confirmed: true },
    { action: 'undo', stamp: 'x', confirmed: true }, { action: 'undo', stamp, confirmed: true, cards: [a] }]) refused(raw(wrong), TEAM_ORDER_INVALID);
  refused(() => f.undo('0'.repeat(64)), PLANNING_CHANGED);
  db.exec("CREATE TEMP TRIGGER fail BEFORE DELETE ON cards WHEN OLD.title='B' BEGIN SELECT RAISE(ABORT, 'Synthetic stop'); END");
  refused(() => f.undo(stamp), 'Synthetic stop');
  db.exec('DROP TRIGGER fail');
  setProjectRunPause(store, { projectId, paused: true });
  refused(() => f.undo(stamp), TEAM_ORDER_LOCKED);
  setProjectRunPause(store, { projectId, paused: false });
  db.prepare("INSERT INTO project_queues(project_id,state,updated_at) VALUES(?,'running','x') ON CONFLICT(project_id) DO UPDATE SET state='running'").run(projectId);
  refused(() => f.undo(stamp), TEAM_ORDER_LOCKED);
  db.prepare("UPDATE project_queues SET state='off' WHERE project_id=?").run(projectId);
  // Somebody edits a card between the preview and the confirmation.
  store.updateCard({ id: a!, nextStep: 'Next' });
  refused(() => f.undo(stamp), PLANNING_CHANGED);
  const fresh = f.read()!;
  expect(fresh.back.map(item => item.title)).toEqual(['B']);
  expect(f.undo(fresh.stamp)).toHaveLength(1);
  expect(() => f.undo(fresh.stamp)).toThrow(PLANNING_CHANGED);
  // Only the last transfer is offered.
  f.transfer([{ id: f.idea('B') }]);
  f.transfer([{ id: f.idea('C') }]);
  expect(f.read()!.back.map(item => item.title)).toEqual(['C']);
});

it('works over the network, respects the project revision and leaves an older team server alone', async () => {
  const f = fixture(), viewer = f.invite('viewer');
  f.collect('A', 'B');
  f.transfer([{ id: f.idea('A'), priority: 'high', area: 'World' }, { id: f.idea('B') }]);
  const server = new TeamCoordinatorHttp(f.store), url = await server.start();
  onTestFinished(() => server.close());
  const scope = { workspaceId: f.workspaceId, projectId: f.projectId, expectedMemberId: f.ownerId };
  const client = (memberId: string, credential: string, request?: typeof fetch) =>
    new TeamRemoteClient({ get: async () => ({ coordinatorUrl: url, memberId, credential }) } as never, {} as never, request);
  const asked: string[] = [];
  const older = client(f.ownerId, f.credential, async (target, init) => {
    asked.push(new URL(String(target)).pathname);
    const response = await fetch(target, init);
    if (asked.at(-1) !== '/v1/workspace') return response;
    const { protocolCapabilities, ...rest } = await response.json() as { protocolCapabilities: Record<string, number> };
    return Response.json({ ...rest, protocolCapabilities: { ...protocolCapabilities, ideaTransfer: undefined } });
  });
  expect(await older.teamTransfer(scope)).toBeUndefined();
  await expect(older.undoTeamTransfer(scope, 'a'.repeat(64))).rejects.toThrow('Teamserver');
  expect(asked.some(path => path.includes('idea-transfer'))).toBe(false);

  await expect(client(viewer.member.id, viewer.credential).teamTransfer({ ...scope, expectedMemberId: viewer.member.id })).rejects.toThrow();
  await expect(client(f.ownerId, f.credential).teamTransfer({ ...scope, expectedMemberId: viewer.member.id })).rejects.toThrow();
  const path = url + '/v1/projects/' + f.projectId + '/idea-transfer', headers = { authorization: 'Bearer ' + f.credential, 'content-type': 'application/json' };
  const { stamp } = f.read()!, command = { action: 'undo', stamp, confirmed: true };
  expect((await fetch(path + '?all=1', { headers })).status).toBe(400);
  expect((await fetch(path, { method: 'POST', headers, body: JSON.stringify({ ...command, note: 'x'.repeat(2000) }) })).status).toBeGreaterThanOrEqual(400);
  expect((await fetch(path, { method: 'POST', headers: { ...headers, authorization: 'Bearer ' + viewer.credential }, body: JSON.stringify(command) })).status).toBe(403);
  expect((await fetch(path, { method: 'POST', headers, body: JSON.stringify({ ...command, stamp: '0'.repeat(64) }) })).status).toBe(409);
  setProjectRunPause(f.store, { projectId: f.projectId, paused: true });
  await expect(client(f.ownerId, f.credential).undoTeamTransfer(scope, stamp)).rejects.toThrow(TEAM_ORDER_LOCKED);
  setProjectRunPause(f.store, { projectId: f.projectId, paused: false });
  await expect(client(f.ownerId, f.credential).undoTeamTransfer(scope, '0'.repeat(64))).rejects.toThrow(PLANNING_CHANGED);
  expect(f.titles()).toEqual(['A', 'B']);

  let valid = 1;
  const guarded = new TeamCoordinatorHttp(f.store, undefined, Date.now, undefined, null, false,
    (id, revision) => id === f.projectId && (!revision || (revision === 'current' && valid-- > 0)));
  const other = await guarded.start() + '/v1/projects/' + f.projectId + '/idea-transfer';
  onTestFinished(() => guarded.close());
  const post = (revision?: string) => fetch(other, { method: 'POST', headers: { ...headers, ...(revision && { 'x-branchloom-project-revision': revision }) }, body: JSON.stringify(command) });
  expect((await post()).status).toBe(403);
  expect((await post('current')).status).toBe(403);
  expect(f.titles()).toEqual(['A', 'B']);

  const now = await client(f.ownerId, f.credential).teamTransfer(scope);
  expect(now).toEqual(f.read());
  expect(await client(f.ownerId, f.credential).undoTeamTransfer(scope, now!.stamp)).toEqual([
    { id: f.idea('A'), cardId: now!.back[0]!.cardId, reference: false, priority: 'high', area: 'World' }, { id: f.idea('B'), cardId: now!.back[1]!.cardId, reference: false, priority: 'none' }]);
  expect(f.titles()).toEqual([]);
  expect(await client(f.ownerId, f.credential).teamTransfer(scope)).toBeNull();
});

it('accepts only a complete answer for the requested project and tolerates a newer reason', () => {
  const f = fixture();
  f.collect('A', 'B');
  const [, b] = f.transfer([{ id: f.idea('A') }, { id: f.idea('B') }]);
  f.store.updateCard({ id: b!, priority: 'low' });
  const transfer = f.read()!, good = { projectId: f.projectId, transfer };
  expect(checkedTeamTransfer({ ...good, later: 1, transfer: { ...transfer, later: 1 } }, f.projectId)).toEqual(transfer);
  expect(checkedTeamTransfer({ projectId: f.projectId, transfer: null }, f.projectId)).toBeNull();
  expect(checkedTeamTransfer({ ...good, transfer: { ...transfer, stay: [{ ...transfer.stay[0], reason: 'later' }] } }, f.projectId)!.stay[0]!.reason).toBe('used');
  for (const wrong of [null, {}, { ...good, projectId: f.workspaceId }, { ...good, transfer: { ...transfer, stamp: 'x' } }, { ...good, transfer: { ...transfer, back: [] } },
    { ...good, transfer: { ...transfer, back: [...transfer.back, ...transfer.back] } }, { ...good, transfer: { ...transfer, back: [{ ...transfer.back[0], title: 7 }] } },
    { ...good, transfer: { ...transfer, at: 'soon' } }, { ...good, transfer: { ...transfer, by: 7 } }])
    expect(() => checkedTeamTransfer(wrong, f.projectId)).toThrow(TEAM_ORDER_INVALID);
});

it('reviews and takes back the largest possible transfer within the promised size', () => {
  const f = fixture(), names = Array.from({ length: 5000 }, (_, index) => ('Ж' + index + ' ' + 'ж'.repeat(160)).slice(0, 160));
  f.collect(...names);
  f.transfer(f.ideas().map(({ id }) => ({ id })));
  const answer = readTeamTransfer(f.store, f.projectId, f.credential);
  expect(answer.transfer!.back).toHaveLength(5000);
  expect(Buffer.byteLength(JSON.stringify(answer))).toBeLessThan(4 * 1024 * 1024);
  expect(f.undo()).toHaveLength(5000);
  expect(f.titles()).toEqual([]);
}, 60_000);
