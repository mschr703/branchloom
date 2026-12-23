import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { heldIdeas, knownChoices, rememberHeld, rememberTransfer, transferOutcome } from '../../src/main/project-planning-held';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { sharedIdeas } from '../../src/main/team-idea-choices';
import { readTeamTransfer, undoTeamTransfer } from '../../src/main/team-idea-transfer';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { changeTeamIdea, checkedTeamIdeaList, teamIdeaList, teamIdeaText, teamTrelloIdeas } from '../../src/main/team-trello-ideas';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { acceptTrelloIdeas, previewTrelloIdeas } from '../../src/main/trello-ideas';
import type { PlanningScope } from '../../src/shared/project-planning';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../../src/shared/team-run-order';

const mixed = 'Der Automat nimmt nur Münzen. Zeige den Preis vor dem Kauf an.';
const sourceId = (index: number) => String(index).repeat(24);
const task = { title: 'Preis anzeigen', body: 'Zeige den Preis vor dem Kauf an.' }, rule = { title: 'Nur Münzen', body: 'Der Automat nimmt nur Münzen.' };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-split-')), file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ path: root, name: 'Synthetic' }).id, columnId = store.snapshot(projectId).columns[0]!.id;
  const { workspaceId, credential, owner } = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  const invite = (role: 'viewer' | 'editor' | 'admin') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, credential, workspaceId, role, projectId).secret, role);
  const items = ['Before', 'Automat', 'After'].map((title, index) => ({ title, sourceId: sourceId(index + 1), description: index === 1 ? mixed : 'Text', listName: 'Wirtschaft' }));
  const collect = () => teamTrelloIdeas(store, projectId, { action: 'collect', confirmed: true, items }, credential);
  collect();
  const list = (token = credential) => teamIdeaList(store, projectId, token).ideas;
  const row = (title: string, token = credential) => list(token).find(idea => idea.title === title)!;
  const change = (input: Record<string, unknown>, token = credential) => changeTeamIdea(store, projectId, input, token);
  const split = (id = row('Automat').id, extra = {}, token = credential) =>
    change({ action: 'split', ideaId: id, task, rule, confirmed: true, ...extra }, token) as { projectId: string; taskId: string; ruleId: string };
  const undo = (id = row('Automat').id, token = credential) => change({ action: 'undo-split', ideaId: id, confirmed: true }, token);
  const planning = () => projectPlanningData(store, projectId, { action: 'read', source: 'ideas' }, credential);
  const transfer = (...edits: { id: string; reference?: true }[]) => projectPlanningData(store, projectId, { action: 'apply', source: 'ideas', confirmed: true, reorder: true,
    digest: planning().digest, columnId, edits: edits.map(edit => ({ priority: 'none' as const, after: [], ...edit })) }, credential);
  const takeBack = () => undoTeamTransfer(store, projectId, { action: 'undo', confirmed: true, stamp: readTeamTransfer(store, projectId, credential).transfer!.stamp }, credential);
  return { current: () => store, root, projectId, columnId, workspaceId, credential, ownerId: owner.id, invite, items, collect, list, row, change, split, undo, planning, transfer, takeBack,
    restart: () => { store.close(); store = new StudioStore(file); } };
}

it('turns one shared idea into a rule and a task beside it and keeps the original with both', () => {
  const f = fixture(), before = f.row('Automat'), { taskId, ruleId } = f.split();
  f.restart();
  expect(f.list().map(idea => idea.title)).toEqual(['Before', 'Automat', 'Nur Münzen', 'Preis anzeigen', 'After']);
  expect(f.row('Automat')).toEqual({ ...before, taken: true, split: { role: 'source', taskId, ruleId, undo: true } });
  expect(f.row('Preis anzeigen')).toMatchObject({ id: taskId, list: 'Wirtschaft', taken: false, excerpt: task.body, split: { role: 'task', sourceId: before.id } });
  expect(f.row('Nur Münzen')).toMatchObject({ id: ruleId, list: 'Wirtschaft', taken: false, excerpt: rule.body, split: { role: 'rule', sourceId: before.id } });
  expect(teamIdeaText(f.current(), f.projectId, before.id, f.credential).description).toBe(mixed);
  // Everybody may see how the ideas belong together. Only those who release plans may take the split back.
  expect(f.row('Automat', f.invite('viewer').credential).split).toEqual({ role: 'source', taskId, ruleId, undo: false });
  // Both parts can be planned, the original is not offered a second time, and no card appears on its own.
  const { cards, excluded } = f.planning();
  expect(cards.map(card => [card.title, card.column])).toEqual([['Before', 'Wirtschaft'], ['Nur Münzen', 'Wirtschaft'], ['Preis anzeigen', 'Wirtschaft'], ['After', 'Wirtschaft']]);
  expect(excluded).toMatchObject({ completed: 0, locked: 1 });
  expect(f.current().db.prepare('SELECT 1 FROM cards').get()).toBeUndefined();
});

it('creates no second task when the same Trello board is imported again, before and after the transfer', () => {
  const f = fixture(), { projectId } = f, { taskId, ruleId } = f.split();
  const json = JSON.stringify({ name: 'Synthetic', lists: [{ id: 'c'.repeat(24), name: 'Wirtschaft' }],
    cards: [{ id: sourceId(2), idList: 'c'.repeat(24), name: 'Automat', desc: mixed, closed: false }] });
  const again = () => {
    const store = f.current(), cards = store.previewTrelloImport({ projectId, json }), notes = previewTrelloIdeas(store, { projectId, json });
    expect([cards.eligible, cards.duplicates, notes.eligible]).toEqual([0, 1, 0]);
    return [f.collect().created, store.acceptTrelloImport({ projectId, json, fingerprint: cards.fingerprint, sourceIds: [sourceId(2)], columnId: f.columnId }).created.length,
      acceptTrelloIdeas(store, { projectId, json, fingerprint: notes.fingerprint, sourceIds: [sourceId(2)], category: 'backlog' }).created.length];
  };
  expect(again()).toEqual([0, 0, 0]);
  f.transfer({ id: taskId }, { id: ruleId, reference: true });
  f.restart();
  expect(again()).toEqual([0, 0, 0]);
  expect(f.current().db.prepare('SELECT title, description FROM cards ORDER BY title').all()).toEqual([{ title: rule.title, description: rule.body }, { title: task.title, description: task.body }]);
  expect(f.list().map(idea => [idea.title, idea.taken, !!idea.cardId])).toEqual([['Before', false, false], ['Automat', true, false], ['Nur Münzen', true, true], ['Preis anzeigen', true, true], ['After', false, false]]);
});

it('answers a repeated confirmation with the same parts and refuses another one', () => {
  const f = fixture(), { id } = f.row('Automat'), parts = f.split();
  expect(f.split()).toEqual(parts);
  expect(() => f.split(id, { rule: { ...rule, title: 'Other' } })).toThrow(TEAM_ORDER_CHANGED);
  expect(f.list()).toHaveLength(5);
  // A part leads back to exactly one original, so it is not divided once more.
  for (const part of [parts.taskId, parts.ruleId]) expect(() => f.split(part)).toThrow(TEAM_ORDER_CHANGED);
  f.transfer({ id: f.row('Before').id });
  for (const gone of [f.row('Before').id, f.projectId]) expect(() => f.split(gone)).toThrow(TEAM_ORDER_CHANGED);
  // A transferred idea stays used even when its card is deleted for good.
  f.current().db.prepare('DELETE FROM cards').run();
  expect(() => f.split(f.row('Before').id)).toThrow(TEAM_ORDER_CHANGED);
  expect(f.list()).toHaveLength(5);
});

it('refuses unclear, empty and confidential parts without a change', () => {
  const f = fixture(), before = f.list();
  for (const extra of [{ confirmed: false }, { ideaId: 'x' }, { more: 1 }, { task: null }, { task: { ...task, extra: 1 } }, { rule: { title: ' ', body: 'x' } }, { rule: { title: 'x', body: ' ' } },
    { task: { title: 'x'.repeat(161), body: 'x' } }, { rule: { title: 'x', body: 'y'.repeat(30_001) } }, { rule: { title: 'x\ny', body: 'y' } },
    { task: { title: 'x', body: 'password = "Zk4!synthetic-only-9931"' } }]) expect(() => f.split(undefined, extra)).toThrow(TEAM_ORDER_INVALID);
  for (const input of [null, [], { action: 'undo-split', ideaId: f.row('Automat').id }, { action: 'undo-split', ideaId: 'x', confirmed: true }, { action: 'constructor' }])
    expect(() => f.change(input as never)).toThrow(TEAM_ORDER_INVALID);
  expect(f.list()).toEqual(before);
});

it('lets only those split who may release plans, and not while the project stands still', () => {
  const f = fixture(), { id } = f.row('Automat'), admin = f.invite('admin'), { db } = f.current();
  const divide = (token: string) => teamIdeaList(f.current(), f.projectId, token).divide;
  expect(divide(f.credential)).toBe(true);
  for (const role of ['viewer', 'editor'] as const) {
    const { credential } = f.invite(role);
    expect(divide(credential)).toBeUndefined();
    expect(() => f.split(id, {}, credential)).toThrow(/permitted|denied|Zugriff/i);
  }
  db.prepare("INSERT INTO project_queues (project_id, state, updated_at) VALUES (?, 'running', '') ON CONFLICT(project_id) DO UPDATE SET state='running'").run(f.projectId);
  expect(() => f.split()).toThrow(TEAM_ORDER_LOCKED);
  db.prepare("UPDATE project_queues SET state='off' WHERE project_id=?").run(f.projectId);
  expect(f.split(id, {}, admin.credential).taskId).toBeTruthy();
  expect(() => f.undo(id, f.invite('viewer').credential)).toThrow(/permitted|denied|Zugriff/i);
});

it('takes a split back only while both parts are still open', () => {
  const f = fixture(), before = f.list(), { id } = f.row('Automat'), first = f.split();
  expect(f.undo()).toEqual({ projectId: f.projectId, restored: true });
  expect(f.list()).toEqual(before);
  expect(() => f.undo()).toThrow(TEAM_ORDER_CHANGED);
  const { taskId, ruleId } = f.split();
  expect(taskId).not.toBe(first.taskId);
  f.transfer({ id: ruleId, reference: true });
  expect(f.row('Automat').split).toMatchObject({ undo: false });
  expect(() => f.undo(id)).toThrow(TEAM_ORDER_CHANGED);
  // The last transfer can still be taken back. Then the part is open again, and so is the way back to one idea.
  f.takeBack();
  expect(f.row('Automat').split).toMatchObject({ undo: true });
  f.undo(id);
  expect(f.list()).toEqual(before);
});

it('knows the rule as a concept on every device that has seen the list, until somebody decides otherwise', async () => {
  const f = fixture(), device = new StudioStore(join(f.root, 'device.sqlite'));
  onTestFinished(() => device.close());
  const team = { projectId: f.projectId, workspaceId: f.workspaceId, expectedMemberId: f.ownerId };
  const scope: PlanningScope = { projectId: f.projectId, source: 'ideas', team: { workspaceId: f.workspaceId, expectedMemberId: f.ownerId } };
  const remote = { teamIdeas: vi.fn(async () => teamIdeaList(f.current(), f.projectId, f.credential)) };
  const reviews = async () => Object.fromEntries((await sharedIdeas(device, remote, team))!.ideas.map(idea => [idea.title, idea.review?.kind]));
  const { ruleId } = f.split(), preset = { id: ruleId, kind: 'concept' as const, timing: 'later' as const, priority: 'none' as const };
  expect(heldIdeas(device, scope, f.planning())).toBeUndefined();
  expect(await reviews()).toEqual({ Before: undefined, Automat: undefined, 'Nur Münzen': 'concept', 'Preis anzeigen': undefined, After: undefined });
  expect(heldIdeas(device, scope, f.planning())).toEqual({ changed: false, rows: [preset] });
  expect(knownChoices(device, { ...scope, team: { ...scope.team!, expectedMemberId: f.workspaceId } })).toEqual([]);
  // The untouched preset follows from the split itself. Only an own decision is saved.
  rememberHeld(device, scope, f.planning(), [preset]);
  expect(device.db.prepare("SELECT 1 FROM settings WHERE key LIKE 'held-ideas/%'").get()).toBeUndefined();
  rememberHeld(device, scope, f.planning(), [{ ...preset, kind: 'task' }]);
  expect((await reviews())['Nur Münzen']).toBe('task');
  rememberHeld(device, scope, f.planning(), []);
  f.undo();
  await reviews();
  expect(knownChoices(device, scope)).toEqual([]);
});

it('never takes a split for a confirmed transfer whose answer got lost', () => {
  const f = fixture(), scope: PlanningScope = { projectId: f.projectId, source: 'ideas' }, { id } = f.row('Automat'), before = f.planning();
  const pending = { digest: before.digest, completed: before.excluded.completed, ids: [id] };
  rememberTransfer(f.current(), scope, pending);
  f.split();
  expect(transferOutcome(pending, f.planning())).toBe('changed');
});

it('splits over the network and offers nothing where an older team server cannot do it', async () => {
  const f = fixture(), viewer = f.invite('viewer'), server = new TeamCoordinatorHttp(f.current());
  const url = await server.start();
  try {
    const remote = (memberId: string, credential: string) => {
      const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: url, memberId, credential }) } as never, {} as never);
      const scope = { workspaceId: f.workspaceId, projectId: f.projectId, expectedMemberId: memberId };
      return { list: () => client.teamIdeas(scope), split: (ideaId: string, parts = { task, rule }) => client.splitTeamIdea({ ...scope, ideaId, ...parts }),
        undo: (ideaId: string) => client.undoTeamIdeaSplit({ ...scope, ideaId }) };
    };
    const owner = remote(f.ownerId, f.credential), reader = remote(viewer.member.id, viewer.credential), { id } = f.row('Automat');
    expect((await owner.list())!.divide).toBe(true);
    await expect(reader.split(id)).rejects.toThrow();
    await expect(owner.split(id, { task, rule: { title: 'x', body: '' } })).rejects.toThrow(TEAM_ORDER_INVALID);
    const queue = f.current().db.prepare("INSERT INTO project_queues (project_id, state, updated_at) VALUES (?, ?, '') ON CONFLICT(project_id) DO UPDATE SET state=excluded.state");
    queue.run(f.projectId, 'running');
    await expect(owner.split(id)).rejects.toThrow(TEAM_ORDER_LOCKED);
    queue.run(f.projectId, 'off');
    const parts = await owner.split(id);
    expect((await owner.list())!.ideas).toEqual(f.list());
    expect((await reader.list())!.ideas.find(idea => idea.id === id)!.split).toEqual({ role: 'source', ...parts, undo: false });
    await expect(reader.undo(id)).rejects.toThrow();
    await owner.undo(id);
    expect(f.list()).toHaveLength(3);
    await expect(owner.undo(id)).rejects.toThrow();
  } finally { await server.close(); }
  f.split();
  const full = teamIdeaList(f.current(), f.projectId, f.credential), { divide: _divide, ...older } = full;
  expect(checkedTeamIdeaList(full, f.projectId)).toEqual(full);
  expect(checkedTeamIdeaList(older, f.projectId)).not.toHaveProperty('divide');
  for (const wrong of [{ role: 'source', taskId: 'x', ruleId: f.projectId, undo: true }, { role: 'other', sourceId: f.projectId }, { role: 'rule', sourceId: 'x' }, 'rule'])
    expect(() => checkedTeamIdeaList({ ...full, ideas: [{ ...full.ideas[0], split: wrong }] }, f.projectId)).toThrow(TEAM_ORDER_INVALID);
});
