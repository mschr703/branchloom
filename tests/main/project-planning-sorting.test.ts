import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { PLANNING_CHANGED, projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import type { PlanningChange, PlanningEdit, ProjectPlanningState } from '../../src/shared/project-planning';
import { TEAM_ORDER_INVALID } from '../../src/shared/team-run-order';

const edit = (id: string, more: Partial<PlanningEdit> = {}): PlanningEdit => ({ id, priority: 'none', after: [], ...more });
const apply = (digest: string, edits: PlanningEdit[], reorder = false) => ({ action: 'apply' as const, confirmed: true as const, digest, edits, reorder });

/** Columns named after topics, as on an imported board, between columns that report the state of work. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-sorting-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Synthetic harbour', path: root }).id;
  const names = ['Ideen', 'Fehler', 'In Arbeit', 'Automatik', 'Review', 'Fertig'];
  const columns = Object.fromEntries(store.snapshot(projectId).columns.map((column, i) => {
    store.db.prepare('UPDATE columns SET name=?, auto_start=? WHERE id=?').run(names[i], Number(names[i] === 'Automatik'), column.id);
    return [names[i]!, column.id];
  }));
  const card = (title: string, column = 'Ideen', planningArea?: string) => {
    const { id } = store.createCard({ projectId, columnId: columns[column]!, title });
    if (planningArea) store.updateCard({ id, planningArea });
    return id;
  };
  const agentId = store.saveAgent({ kind: 'codex', name: 'Planung', enabled: true, command: 'codex', args: [], model: null }).id;
  const order = (column: string) => store.snapshot(projectId).cards.filter(item => item.columnId === columns[column]).sort((a, b) => a.position - b.position).map(item => item.title);
  const revision = (id: string) => store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(id) as number;
  const reviewed = (cardId: string) => store.db.prepare(`INSERT INTO card_qa_reports (id, card_id, project_id, requested_url, started_at, ended_at, status, diagnostics_json)
    VALUES ('qa', ?, ?, 'http://127.0.0.1', 'now', 'now', 'passed', '[]')`).run(cardId, projectId);
  return { store, projectId, columns, card, agentId, order, revision, reviewed,
    data: (change: PlanningChange = { action: 'read' }) => projectPlanningData(store, projectId, change) };
}
type Fixture = ReturnType<typeof fixture>;

it('moves confirmed cards to the end of an open column and saves their area, while the others keep their places', () => {
  const f = fixture();
  const [a, b, c, d] = ['Tür klemmt', 'Steg bauen', 'Netz reißt', 'Kai fegen'].map(title => f.card(title)) as [string, string, string, string];
  f.card('Alter Fehler', 'Fehler');
  const before = f.data(), old = f.revision(a);
  expect(before.areas).toBe(true);
  expect(before.boardColumns?.map(column => column.name)).toEqual(['Ideen', 'Fehler', 'In Arbeit', 'Review']);
  const saved = f.data(apply(before.digest, [edit(c, { columnId: f.columns.Fehler, area: 'Fischfang' }), edit(d, { priority: 'high' }), edit(a, { columnId: f.columns.Fehler }), edit(b)], true));
  expect(f.order('Fehler')).toEqual(['Alter Fehler', 'Netz reißt', 'Tür klemmt']);
  expect(f.order('Ideen')).toEqual(['Kai fegen', 'Steg bauen']);
  expect(f.store.card(c)).toMatchObject({ planningArea: 'Fischfang', columnId: f.columns.Fehler });
  expect(saved.cards.find(item => item.id === c)).toMatchObject({ area: 'Fischfang', column: 'Fehler' });
  // A move alone keeps the evidence of a local card.
  expect([f.revision(a), f.revision(c)]).toEqual([old, 1]);
  expect(f.store.db.prepare('SELECT from_column_name, to_column_name FROM card_column_events WHERE card_id=?').all(a)).toEqual([{ from_column_name: 'Ideen', to_column_name: 'Fehler' }]);
  expect(f.store.db.prepare('SELECT * FROM sessions').all()).toEqual([]);
});

it('leaves a card between them untouched when others leave the column or swap places', () => {
  const f = fixture();
  const [a, , c, d] = ['Tür klemmt', 'Bleibt stehen', 'Netz reißt', 'Kai fegen'].map(title => f.card(title)) as [string, string, string, string];
  f.data(apply(f.data().digest, [edit(d), edit(a, { columnId: f.columns.Fehler }), edit(c)], true));
  expect(f.order('Ideen')).toEqual(['Bleibt stehen', 'Kai fegen', 'Netz reißt']);
});

it('moves an explanation together with its marker and never changes its priority', () => {
  const f = fixture();
  const rule = f.card('Regel Münzen');
  f.store.updateCard({ id: rule, priority: 'low' });
  f.data(apply(f.data().digest, [edit(rule, { priority: 'urgent', reference: true, columnId: f.columns.Fehler, area: 'Handel' })], true));
  expect(f.store.card(rule)).toMatchObject({ priority: 'low', planningArea: 'Handel', columnId: f.columns.Fehler });
  expect(f.store.snapshot(f.projectId).references).toEqual([rule]);
});

it('refuses columns that start agents, finish work or belong elsewhere, and saves nothing', () => {
  const f = fixture();
  const a = f.card('Tür klemmt'), automatic = f.card('Netz', 'Automatik'), other = f.store.createProject({ name: 'Other', path: mkdtempSync(join(tmpdir(), 'branchloom-other-')) }).id;
  const { digest } = f.data(), foreign = f.store.snapshot(other).columns[0]!.id;
  for (const edits of [[edit(a, { columnId: f.columns.Automatik })], [edit(a, { columnId: f.columns.Fertig })], [edit(a, { columnId: foreign })], [edit(a, { columnId: 'Fehler' })], [{ ...edit(a), columnId: null as never }],
    [edit(automatic, { columnId: f.columns.Fehler })], [edit(a, { area: '' })], [edit(a, { area: ' Kai' })], [edit(a, { priority: 'high' }), edit(automatic, { columnId: f.columns.Ideen })]])
    expect(() => f.data(apply(digest, edits))).toThrow(TEAM_ORDER_INVALID);
  expect(f.data().digest).toBe(digest);
  expect(() => f.data({ action: 'apply', source: 'ideas', confirmed: true, reorder: true, digest, columnId: f.columns.Ideen!, edits: [edit(a, { columnId: f.columns.Fehler })] })).toThrow(TEAM_ORDER_INVALID);
});

it('notices a changed area or a changed empty column before confirming', () => {
  const f = fixture();
  const a = f.card('Tür klemmt');
  const first = f.data().digest;
  f.store.db.prepare('UPDATE columns SET auto_start=1 WHERE id=?').run(f.columns.Fehler);
  expect(() => f.data(apply(first, [edit(a, { area: 'Kai' })]))).toThrow(PLANNING_CHANGED);
  const second = f.data().digest;
  f.store.db.prepare("UPDATE cards SET planning_area='Boote' WHERE id=?").run(a);
  expect(() => f.data(apply(second, [edit(a, { area: 'Kai' })]))).toThrow(PLANNING_CHANGED);
});

type Prompt = { goal: string; items: { n: number; title: string; topic?: string; area?: string; column: string }[]; columns?: { c: number; name: string }[]; areas?: string[] };
/** Bugs belong to the bug column. The area is the last word of a title. */
const sorter = (seen: Prompt[], change = (answer: Record<string, unknown>, _input: Prompt) => answer): PlannerRunner => async (_agent, _signal, _schema, prompt, parse) => {
  const input = JSON.parse(prompt.split('\n').find(line => line.startsWith('{"goal"'))!) as Prompt;
  seen.push(input);
  const all = input.items.map(item => item.n), pick = (test: (title: string) => boolean) => input.items.filter(item => test(item.title)).map(item => item.n);
  const mixed = pick(title => title.startsWith('Beides'));
  const bugs = input.columns?.find(column => column.name === 'Fehler');
  const names = [...new Set(input.items.map(item => item.title.split(' ').at(-1)!))];
  return parse(change({ groups: [{ name: 'Erste Fassung', items: all, reason: 'Synthetic', priority: 'high', role: 'code', reviewer: 'none' }], links: [], duplicates: [],
    ...(!input.items[0]!.topic && { triage: { task: all.filter(n => !mixed.includes(n)), concept: [], reference: [], mixed, unclear: [], now: [] },
      areas: names.slice(0, 12).map(name => ({ name: input.areas?.find(area => area.toLowerCase() === name) ?? name, items: pick(title => title.endsWith(' ' + name)) })),
      moves: bugs ? [{ column: bugs.c, items: pick(title => title.includes('klemmt') || title.startsWith('Beides')) }] : [] }) }, input));
};
async function propose(f: Fixture, run: PlannerRunner, remote: object = {}, team?: { workspaceId: string; expectedMemberId: string }) {
  const service = new ProjectPlanningService(f.store, remote as never, undefined, run);
  onTestFinished(() => service.dispose());
  const scope = { projectId: f.projectId, ...(team && { team }) };
  const before = await service.handle({ ...scope, action: 'read' });
  let plan: ProjectPlanningState = await service.handle({ ...scope, action: 'start', agentId: f.agentId, goal: '', digest: before.digest, confirmed: true });
  while (plan.status === 'running') {
    await new Promise(resolve => setTimeout(resolve, 10));
    plan = await service.handle({ ...scope, action: 'status', jobId: plan.jobId! });
  }
  const confirm = (edits: PlanningEdit[]) => service.handle({ ...scope, action: 'apply', jobId: plan.jobId!, digest: plan.digest, edits, reorder: false, confirmed: true });
  return { plan, confirm, row: (id: string) => plan.suggestions.find(item => item.id === id)! };
}

it('proposes a column and an area only where the board leaves room for it', async () => {
  const f = fixture(), seen: Prompt[] = [];
  const bug = f.card('Tür klemmt am kai'), task = f.card('Schild malen am markt'), known = f.card('Netz klemmt im hafen', 'Ideen', 'Fischfang');
  const mixed = f.card('Beides am kai'), busy = f.card('Lampe klemmt am kai', 'In Arbeit'), checked = f.card('Uhr klemmt am turm');
  f.reviewed(checked);
  const { plan, confirm, row } = await propose(f, sorter(seen));
  // Only columns for topics are offered. A proposal never claims that work has started or was reviewed.
  expect(seen[0]!.columns?.map(column => column.name)).toEqual(['Ideen', 'Fehler']);
  expect(seen[0]!.items.find(item => item.title.startsWith('Netz'))).toMatchObject({ area: 'Fischfang' });
  expect(row(bug)).toMatchObject({ columnId: f.columns.Fehler, area: 'kai' });
  expect(row(task)).toMatchObject({ area: 'markt' });
  expect(row(task)).not.toHaveProperty('columnId');
  expect(row(known)).toMatchObject({ columnId: f.columns.Fehler, area: 'Fischfang' });
  for (const id of [mixed, busy, checked]) expect(row(id)).not.toHaveProperty('columnId');
  expect(row(checked)).not.toHaveProperty('area');
  expect(plan.boardColumns?.map(column => column.name)).toEqual(['Ideen', 'Fehler', 'In Arbeit', 'Review']);
  // The plan refuses this itself, before anything goes to a board or a team server.
  await expect(confirm([edit(bug, { columnId: f.columns.Fertig })])).rejects.toThrow('Invalid project planning request');
  // A person may still choose another open column.
  await confirm([edit(bug, { columnId: f.columns.Fehler, area: 'kai' }), edit(task, { columnId: f.columns.Review })]);
  expect([f.order('Fehler'), f.order('Review')]).toEqual([['Tür klemmt am kai'], ['Schild malen am markt']]);
});

it('uses one spelling of an area across a large board', async () => {
  const f = fixture(), seen: Prompt[] = [];
  f.card('Alte Karte', 'Fehler', 'Markt');
  for (let i = 0; i < 170; i++) f.card(`Aufgabe ${String(i).padStart(3, '0')} am ${i % 2 ? 'markt' : 'kai'}`);
  const { plan } = await propose(f, sorter(seen, (answer, input) => !input.items[0]!.topic && seen.length === 2 ?
    { ...answer, areas: (answer.areas as { name: string }[]).map(area => ({ ...area, name: area.name.toUpperCase() })) } : answer));
  expect(seen.map(input => input.areas)).toEqual([['Markt'], ['Markt', 'kai'], ['Markt', 'kai'], undefined]);
  expect(new Set(plan.suggestions.map(item => item.area))).toEqual(new Set(['Markt', 'kai']));
});

it('asks again about an unknown column and keeps a card in place if the answer names two', async () => {
  const f = fixture(), seen: Prompt[] = [];
  const bug = f.card('Tür klemmt am kai'), task = f.card('Schild malen am markt');
  const { plan, row } = await propose(f, sorter(seen, (answer, input) => ({ ...answer,
    moves: seen.length === 1 ? [{ column: 9, items: [1] }] : [{ column: 1, items: [input.items.find(item => item.title.startsWith('Schild'))!.n] }, { column: 2, items: input.items.map(item => item.n) }] })));
  expect([plan.status, seen.length]).toEqual(['ready', 2]);
  expect(row(bug).columnId).toBe(f.columns.Fehler);
  expect(row(task)).not.toHaveProperty('columnId');
});

it('offers no columns to the agent on a board that only reports the state of work', async () => {
  const f = fixture(), seen: Prompt[] = [];
  f.store.db.prepare("UPDATE columns SET name='Planning' WHERE id=?").run(f.columns.Fehler);
  f.card('Tür klemmt am kai');
  const { plan } = await propose(f, sorter(seen, answer => { const { moves: _, ...rest } = answer; return rest; }));
  expect(plan.status).toBe('ready');
  expect(seen[0]).not.toHaveProperty('columns');
});

async function team(f: Fixture) {
  const owner = createTeamWorkspace(f.store.db, { projectId: f.projectId, workspaceName: 'Synthetic team', ownerName: 'Owner' });
  const server = new TeamCoordinatorHttp(f.store);
  const coordinatorUrl = await server.start();
  onTestFinished(() => server.close());
  return (role: 'admin' | 'editor', request?: typeof fetch) => {
    const user = acceptTeamMemberInvite(f.store.db, createTeamMemberInvite(f.store.db, owner.credential, owner.workspaceId, role).secret, role);
    const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl, memberId: user.member.id, credential: user.credential }) } as never, {} as never, request);
    const ids = { workspaceId: owner.workspaceId, expectedMemberId: user.member.id };
    return { client, ids, scope: { ...ids, projectId: f.projectId }, credential: user.credential };
  };
}

it('sorts a shared board for an admin and records each change once', async () => {
  const f = fixture();
  const bug = f.card('Tür klemmt am kai'), task = f.card('Schild malen am markt'), secret = f.card('Kasse prüfen am markt', 'Ideen', 'Key sk-' + 'x'.repeat(28));
  const connect = await team(f), admin = connect('admin'), editor = connect('editor');
  const { plan, confirm, row } = await propose(f, sorter([]), admin.client, admin.ids);
  expect(plan.boardColumns?.map(column => column.name)).toEqual(['Ideen', 'Fehler', 'In Arbeit', 'Review']);
  expect(row(bug)).toMatchObject({ columnId: f.columns.Fehler, area: 'kai' });
  // The hidden area is not shown, but it still counts as existing.
  expect(JSON.stringify(plan)).not.toContain('sk-x');
  expect(row(secret).area).toBe(plan.cards.find(card => card.id === secret)!.area);
  const before = [f.revision(bug), f.revision(task)];
  await expect(editor.client.projectPlanning(editor.scope, apply(plan.digest, [edit(task, { area: 'Markt' })]))).rejects.toThrow('not permitted');
  await expect(admin.client.projectPlanning(admin.scope, apply(plan.digest, [edit(task, { area: 'Key sk-' + 'y'.repeat(28) })]))).rejects.toThrow(TEAM_ORDER_INVALID);
  expect(() => projectPlanningData(f.store, f.projectId, apply(plan.digest, [edit(task, { area: 'Key sk-' + 'y'.repeat(28) })]), admin.credential)).toThrow(TEAM_ORDER_INVALID);
  await confirm([edit(bug, { columnId: f.columns.Fehler, area: 'kai', priority: 'high' }), edit(task, { columnId: f.columns.Fehler })]);
  expect(f.order('Fehler')).toEqual(['Tür klemmt am kai', 'Schild malen am markt']);
  expect([f.revision(bug), f.revision(task)]).toEqual(before.map(value => value + 1));
  const log = f.store.db.prepare("SELECT card_id, payload_json, base_revision, committed_revision FROM team_card_commands WHERE command='project_planning' ORDER BY rowid").all() as
    { card_id: string; payload_json: string; base_revision: number; committed_revision: number }[];
  expect(log.map(entry => [entry.card_id, entry.committed_revision - entry.base_revision])).toEqual([[bug, 1], [task, 1]]);
  expect(JSON.parse(log[0]!.payload_json)).toMatchObject({ columnId: f.columns.Fehler, area: 'kai' });
});

it('keeps the answers for older apps unchanged and asks an older team server for nothing new', async () => {
  const f = fixture();
  const bug = f.card('Tür klemmt am kai', 'Ideen', 'Kai');
  const connect = await team(f), current = connect('admin');
  const plain = projectPlanningData(f.store, f.projectId, { action: 'read' }, current.credential);
  expect(Object.keys(plain).sort()).toEqual(['canApply', 'canPlan', 'cards', 'digest', 'excluded']);
  expect(Object.keys(plain.cards[0]!)).toHaveLength(6);
  const bodies: string[] = [];
  const old = connect('admin', async (target, init) => {
    if (String(target).endsWith('/project-planning')) bodies.push(String(init?.body ?? ''));
    const response = await fetch(target, init);
    if (!String(target).endsWith('/v1/workspace')) return response;
    const payload = await response.json() as { protocolCapabilities: Record<string, unknown> };
    delete payload.protocolCapabilities.boardSorting;
    return Response.json(payload, { status: response.status });
  });
  const { plan, confirm, row } = await propose(f, sorter([], answer => { const { moves: _m, areas: _a, ...rest } = answer; return rest; }), old.client, old.ids);
  expect(plan.status).toBe('ready');
  expect([plan.areas, plan.boardColumns]).toEqual([undefined, undefined]);
  expect(row(bug)).not.toHaveProperty('area');
  await expect(confirm([edit(bug, { area: 'Boote' })])).rejects.toThrow();
  for (const change of [{ area: 'Boote' }, { columnId: f.columns.Fehler! }])
    await expect(old.client.projectPlanning(old.scope, apply(plan.digest, [edit(bug, change)]))).rejects.toThrow(PLANNING_CHANGED);
  expect(bodies.join()).not.toMatch(/sorting|"apply"/);
});
