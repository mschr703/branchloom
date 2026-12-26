import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { projectChangelog } from '../../src/main/changelog';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { PLANNING_CHANGED, projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import type { PlanningChange, PlanningChoice, PlanningEdit, ProjectPlanningState } from '../../src/shared/project-planning';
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
  const card = (title: string, column = 'Ideen', planningArea?: string, description?: string) => {
    const { id } = store.createCard({ projectId, columnId: columns[column]!, title, description });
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
  expect(before.boardColumns?.map(column => column.name)).toEqual(['Ideen', 'Fehler', 'In Arbeit', 'Review', 'Fertig']);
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

it('refuses columns that start agents or belong elsewhere, and saves nothing', () => {
  const f = fixture();
  const a = f.card('Tür klemmt'), automatic = f.card('Netz', 'Automatik'), other = f.store.createProject({ name: 'Other', path: mkdtempSync(join(tmpdir(), 'branchloom-other-')) }).id;
  const { digest } = f.data(), foreign = f.store.snapshot(other).columns[0]!.id;
  for (const edits of [[edit(a, { columnId: f.columns.Automatik })], [edit(a, { columnId: foreign })], [edit(a, { columnId: 'Fehler' })], [{ ...edit(a), columnId: null as never }],
    [edit(automatic, { columnId: f.columns.Fehler })], [edit(a, { passage: 'Tür klemmt' })],
    ...['', 'Netz', 5 as never].map(passage => [edit(a, { columnId: f.columns.Review, passage })]), [edit(a, { area: '' })], [edit(a, { area: ' Kai' })], [edit(a, { priority: 'high' }), edit(automatic, { columnId: f.columns.Ideen })]])
    expect(() => f.data(apply(digest, edits))).toThrow(TEAM_ORDER_INVALID);
  expect(f.data().digest).toBe(digest);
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

type Prompt = { goal: string; items: { n: number; title: string; topic?: string; area?: string; column: string }[]; columns?: { c: number; name: string; purpose?: string }[]; states?: { s: number; name: string; purpose?: string }[]; areas?: string[] };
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
async function propose(f: Fixture, run: PlannerRunner, remote: object = {}, team?: { workspaceId: string; expectedMemberId: string }, includeDescriptions = false) {
  const service = new ProjectPlanningService(f.store, remote as never, undefined, run);
  onTestFinished(() => service.dispose());
  const scope = { projectId: f.projectId, ...(team && { team }) };
  const before = await service.handle({ ...scope, action: 'read' });
  let plan: ProjectPlanningState = await service.handle({ ...scope, action: 'start', agentId: f.agentId, goal: '', digest: before.digest, confirmed: true, ...(includeDescriptions && { includeDescriptions }) });
  while (plan.status === 'running') {
    await new Promise(resolve => setTimeout(resolve, 10));
    plan = await service.handle({ ...scope, action: 'status', jobId: plan.jobId! });
  }
  const confirm = (edits: PlanningEdit[], choices?: PlanningChoice[]) => service.handle({ ...scope, action: 'apply', jobId: plan.jobId!, digest: plan.digest, edits, reorder: false, confirmed: true, ...(choices && { choices }) });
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
  expect(plan.boardColumns?.map(column => column.name)).toEqual(['Ideen', 'Fehler', 'In Arbeit', 'Review', 'Fertig']);
  // The plan refuses this itself, before anything goes to a board or a team server.
  await expect(confirm([edit(bug, { columnId: f.columns.Automatik })])).rejects.toThrow('Invalid project planning request');
  // A person may still choose another open column.
  await confirm([edit(bug, { columnId: f.columns.Fehler, area: 'kai' }), edit(task, { columnId: f.columns.Review })]);
  expect([f.order('Fehler'), f.order('Review')]).toEqual([['Tür klemmt am kai'], ['Schild malen am markt']]);
});

it('takes an explanation out of a column that reports work, but never finished or protected cards', async () => {
  const f = fixture(), seen: Prompt[] = [];
  for (const [name, column] of [['Regeln', 'Fehler'], ['Closed', 'Review']]) f.store.db.prepare('UPDATE columns SET name=? WHERE id=?').run(name, f.columns[column!]);
  const rule = f.card('Regel Münzen', 'In Arbeit'), task = f.card('Kasse bauen', 'In Arbeit'), old = f.card('Regel Ebbe', 'Review'), automatic = f.card('Regel Netz', 'Automatik'), checked = f.card('Regel Waage', 'In Arbeit');
  const open = f.card('Regel Tausch'), unclear = f.card('Regel oder Kran?', 'In Arbeit');
  f.reviewed(checked);
  const { row, confirm, plan } = await propose(f, sorter(seen, (answer, input) => {
    const all = input.items.map(item => item.n), unsure = input.items.filter(item => item.title.endsWith('?')).map(item => item.n);
    const rules = input.items.filter(item => item.title.startsWith('Regel') && !unsure.includes(item.n)).map(item => item.n);
    return { ...answer, moves: [{ column: 2, items: all }], triage: { task: all.filter(n => !rules.includes(n) && !unsure.includes(n)), concept: rules, reference: [], mixed: [], unclear: unsure, now: [] } };
  }));
  expect(seen[0]!.columns?.map(column => column.name)).toEqual(['Ideen', 'Regeln']);
  for (const id of [rule, open]) expect(row(id)).toMatchObject({ kind: 'concept', columnId: f.columns.Fehler });
  for (const id of [task, old, automatic, checked, unclear]) expect(row(id)).not.toHaveProperty('columnId');
  const choices = plan.suggestions.map(({ id, kind, timing, priority }) => ({ id, kind: kind!, timing: timing!, priority }));
  await confirm([edit(rule, { columnId: f.columns.Fehler, reference: true })], choices);
  expect([f.order('Fehler'), f.store.snapshot(f.projectId).references]).toEqual([['Regel Münzen'], [rule]]);
  expect(f.store.snapshot(f.projectId)).not.toHaveProperty('stateSources');
});

/** Sets what the columns are for, the way the column settings store it. */
const describe = (f: Fixture, purposes: Record<string, string>) => Object.entries(purposes).forEach(([column, purpose]) =>
  f.store.db.prepare('UPDATE columns SET purpose=? WHERE id=?').run(purpose, f.columns[column]));

it('sends what a column is for, but never a protected text or a column that starts agents', async () => {
  const f = fixture(), seen: Prompt[] = [], prompts: string[] = [];
  const bug = f.card('Tür klemmt am kai');
  describe(f, { Ideen: 'Key sk-' + 'x'.repeat(28), Fehler: 'Defekte Dinge im Hafen', Review: 'Prüft die Hafenmeisterin', Automatik: 'Startet sofort' });
  const run = sorter(seen);
  const { plan, confirm, row } = await propose(f, async (...input) => { prompts.push(input[3]); return run(...input); });
  expect(seen[0]!.columns).toEqual([{ c: 1, name: 'Ideen' }, { c: 2, name: 'Fehler', purpose: 'Defekte Dinge im Hafen' }]);
  expect(seen[0]!.states).toEqual([{ s: 1, name: 'In Arbeit' }, { s: 2, name: 'Review', purpose: 'Prüft die Hafenmeisterin' }, { s: 3, name: 'Fertig' }]);
  expect(prompts.join()).toContain('kein Auftrag an dich');
  expect(prompts.join() + JSON.stringify(plan)).not.toMatch(/sk-x|Startet sofort/);
  expect(plan.boardColumns?.find(column => column.name === 'Fehler')).toEqual({ id: f.columns.Fehler, name: 'Fehler', purpose: 'Defekte Dinge im Hafen' });
  // Another description of a column changes no card and voids no plan.
  describe(f, { Fehler: 'Alles, was kaputt ist' });
  await confirm([edit(bug, { columnId: row(bug).columnId })]);
  expect(f.order('Fehler')).toEqual(['Tür klemmt am kai']);
});

it('explains a purpose that only a column for a state of work has', async () => {
  const f = fixture(), prompts: string[] = [], run = sorter([]);
  f.card('Tür klemmt am kai');
  describe(f, { Review: 'Prüft die Hafenmeisterin' });
  await propose(f, async (...input) => { prompts.push(input[3]); return run(...input); });
  expect(prompts.join()).toContain('kein Auftrag an dich');
});

it('explains nothing about purposes on a board without any', async () => {
  const f = fixture(), prompts: string[] = [], run = sorter([]);
  f.card('Tür klemmt am kai');
  await propose(f, async (...input) => { prompts.push(input[3]); return run(...input); });
  expect(prompts.join()).not.toContain('purpose');
});

it.each(['Hier wird gerade repariert', 'Wartet auf Ersatzteile', 'Alle fertigen Reparaturen', 'Being repaired right now', 'En cours de réparation', 'Сейчас в работе', '正在修理'])(
  'needs a passage for a column whose purpose reports the state of work: %s', async purpose => {
  const f = fixture(), seen: Prompt[] = [];
  const bug = f.card('Tür klemmt am kai');
  f.card('Lampe malen', 'Fehler');
  f.store.db.prepare("UPDATE columns SET name='Regeln', auto_start=0 WHERE id=?").run(f.columns.Automatik);
  describe(f, { Fehler: purpose });
  const { row } = await propose(f, sorter(seen));
  expect(seen[0]!.columns?.map(column => column.name)).toEqual(['Ideen', 'Regeln']);
  expect(seen[0]!.states?.map(column => column.name)).toEqual(['Fehler', 'In Arbeit', 'Review', 'Fertig']);
  expect(row(bug)).not.toHaveProperty('columnId');
});

it.each(['Fehler aus dem letzten Test', 'Planung der Räume und Wege', 'Regeln, damit das Fertigstellen klappt', 'Ideas for the review page'])(
  'still takes a purpose about a topic for a topic: %s', async purpose => {
  const f = fixture(), seen: Prompt[] = [];
  f.card('Tür klemmt am kai');
  describe(f, { Fehler: purpose });
  await propose(f, sorter(seen));
  expect(seen[0]!.columns).toEqual([{ c: 1, name: 'Ideen' }, { c: 2, name: 'Fehler', purpose }]);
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

it('offers no topic columns on a board that only reports the state of work', async () => {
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
  describe(f, { Fehler: 'Defekte Dinge im Hafen', Review: 'Key sk-' + 'x'.repeat(28) });
  const seen: Prompt[] = [];
  const { plan, confirm, row } = await propose(f, sorter(seen), admin.client, admin.ids);
  expect(plan.boardColumns?.map(({ name, purpose }) => purpose ? [name, purpose] : name)).toEqual(['Ideen', ['Fehler', 'Defekte Dinge im Hafen'], 'In Arbeit', 'Review', 'Fertig']);
  expect(seen[0]!.columns?.at(-1)).toEqual({ c: 2, name: 'Fehler', purpose: 'Defekte Dinge im Hafen' });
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

it('keeps a protected purpose from the agent even if a team server sends it', async () => {
  const f = fixture(), seen: Prompt[] = [];
  f.card('Tür klemmt am kai');
  const admin = (await team(f))('admin', async (target, init) => {
    const response = await fetch(target, init);
    if (!String(target).endsWith('/project-planning')) return response;
    const payload = await response.json() as { boardColumns?: object[] };
    return Response.json({ ...payload, boardColumns: payload.boardColumns?.map(column => ({ ...column, purpose: 'Key sk-' + 'x'.repeat(28) })) });
  });
  const { plan } = await propose(f, sorter(seen), admin.client, admin.ids);
  expect(plan.status).toBe('ready');
  expect(seen[0]!.columns).toEqual([{ c: 1, name: 'Ideen' }, { c: 2, name: 'Fehler' }]);
});

it('keeps the answers for older apps unchanged and asks an older team server for nothing new', async () => {
  const f = fixture();
  const bug = f.card('Tür klemmt am kai', 'Ideen', 'Kai');
  const connect = await team(f), current = connect('admin');
  describe(f, { Fehler: 'Defekte Dinge im Hafen' });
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

/** Answers with the given state and quote for every card whose title starts like this. */
const reporter = (seen: Prompt[], reports: [title: string, state: string, quote: string][], kinds: Record<string, string> = {}) => sorter(seen, (answer, input) => ({ ...answer,
  ...(answer.triage as object && { triage: { ...answer.triage as Record<string, number[]>, ...Object.fromEntries(['task', 'unclear', 'concept', 'now'].map(kind => [kind,
    input.items.filter(item => kind === 'now' ? true : (kinds[item.title.split(' ')[0]!] ?? 'task') === kind).map(item => item.n).slice(0, 80)])) } }),
  states: reports.flatMap(([title, state, quote]) => input.items.filter(item => item.title.startsWith(title)).map(item => ({ item: item.n, state: input.states!.find(row => row.name === state)!.s, quote }))) }));

it('proposes the state of work only with a passage that really stands on the card', async () => {
  const f = fixture(), seen: Prompt[] = [];
  f.store.db.prepare("UPDATE columns SET name='Planning' WHERE id=?").run(f.columns.Fehler);
  const text = (title: string, description: string, column?: string) => f.card(title, column, undefined, description);
  const review = text('Steg am kai', 'Der Steg steht.\nJetzt  wartet er auf die Abnahme. Danach kommt das Geländer.'), done = text('Boje am kai', 'Ist fertig und von Mara geprüft.');
  const invented = text('Netz am kai', 'Bitte flicken.'), undecided = text('Farbe am kai', 'Welche Farbe die Tür bekommt, ist noch offen.');
  const busy = text('Kran am kai', 'Ist fertig.', 'In Arbeit'), rule = text('Regel am kai', 'Ist fertig beschrieben.'), checked = text('Uhr am kai', 'Ist fertig.');
  f.reviewed(checked);
  const { plan, confirm, row } = await propose(f, reporter(seen, [['Steg', 'Review', '„Wartet er auf die  ABNAHME“'], ['Boje', 'Fertig', 'fertig und von Mara geprüft'], ['Netz', 'Fertig', 'ist geflickt'],
    ['Farbe', 'Planning', 'noch offen'], ['Kran', 'Fertig', 'Ist fertig'], ['Regel', 'Fertig', 'Ist fertig'], ['Uhr', 'Fertig', 'Ist fertig']], { Farbe: 'unclear', Regel: 'concept' }), {}, undefined, true);
  expect(plan.status).toBe('ready');
  expect(seen[0]!.states?.map(column => column.name)).toEqual(['Planning', 'In Arbeit', 'Review', 'Fertig']);
  expect(seen[0]).not.toHaveProperty('columns');
  // The person sees the whole sentence, not a cut that could turn its meaning around.
  expect(row(review)).toMatchObject({ columnId: f.columns.Review, passage: 'Jetzt wartet er auf die Abnahme.' });
  expect(row(done)).toMatchObject({ columnId: f.columns.Fertig, passage: 'Ist fertig und von Mara geprüft.', priority: 'none', timing: 'later' });
  expect(row(undecided)).toMatchObject({ kind: 'unclear', columnId: f.columns.Fehler, passage: 'Welche Farbe die Tür bekommt, ist noch offen.' });
  for (const id of [invented, busy, rule, checked]) for (const key of ['columnId', 'passage']) expect(row(id)).not.toHaveProperty(key);
  // Another passage than the shown one, or one for another column, is refused.
  for (const change of [{ columnId: f.columns.Review, passage: 'Der Steg steht.' }, { columnId: f.columns.Fertig, passage: 'Jetzt wartet er auf die Abnahme.' }, { passage: 'Jetzt wartet er auf die Abnahme.' }])
    await expect(confirm([edit(review, change)])).rejects.toThrow('Invalid project planning request');
  // An unclear card can be moved without calling it a task, as long as nothing else changes.
  const choices = plan.suggestions.map(({ id, kind, timing, priority }) => ({ id, kind: kind!, timing: timing!, priority: id === review ? 'none' as const : priority }));
  await expect(confirm([edit(undecided, { columnId: f.columns.Fehler, priority: 'high' })], choices)).rejects.toThrow('Invalid planning choice');
  await confirm([edit(review, { columnId: f.columns.Review, passage: 'Jetzt wartet er auf die Abnahme.' }), edit(undecided, { columnId: f.columns.Fehler })], choices);
  expect([f.order('Review'), f.store.card(undecided).columnId]).toEqual([['Steg am kai'], f.columns.Fehler]);
  // It is a confirmed statement of a person. No run, no check and no completion comes from it.
  const snapshot = f.store.snapshot(f.projectId);
  expect(snapshot.stateSources).toEqual({ [review]: { passage: 'Jetzt wartet er auf die Abnahme.', at: expect.any(String) } });
  expect([snapshot.sessions, f.store.card(review).completedAt]).toEqual([[], null]);
  expect(f.store.db.prepare("SELECT (SELECT COUNT(*) FROM card_qa_reports WHERE card_id=@id) + (SELECT COUNT(*) FROM card_schedule_events WHERE card_id=@id)").pluck().get({ id: review })).toBe(0);
  const history = await projectChangelog(f.store, f.projectId, 'day');
  expect(history.cardEvents!.map(event => [event.cardTitle, event.kind, event.toColumnName, event.passage]))
    .toEqual(expect.arrayContaining([['Steg am kai', 'moved', 'Review', 'Jetzt wartet er auf die Abnahme.'], ['Farbe am kai', 'moved', 'Planning', undefined]]));
  expect([history.agentRunTotal, history.qaTotal, history.reviewTotal]).toEqual([0, 0, 0]);
  // Whoever moves the card later decides anew, even back to the same column.
  for (const column of ['Ideen', 'Review']) {
    f.store.moveCard({ id: review, columnId: f.columns[column]! });
    expect(f.store.snapshot(f.projectId)).not.toHaveProperty('stateSources');
  }
});

it('names an unknown state in the repeat and leaves a card alone that is put into two states', async () => {
  const f = fixture(), seen: Prompt[] = [];
  const card = f.card('Boje am kai', 'Ideen', undefined, 'Ist fertig. Wartet auf Abnahme.');
  const { plan, row } = await propose(f, sorter(seen, answer => ({ ...answer, states: seen.length === 1 ? [{ item: 1, state: 99, quote: 'Ist fertig' }] :
    [{ item: 1, state: 3, quote: 'Ist fertig' }, { item: 1, state: 2, quote: 'Wartet auf Abnahme' }] })), {}, undefined, true);
  expect([plan.status, seen.length]).toEqual(['ready', 2]);
  expect(row(card)).not.toHaveProperty('columnId');
});

it('uses a long import in full and keeps its list available to older clients receiving an excerpt', async () => {
  const f = fixture();
  const body = 'Viel Text. '.repeat(1_000) + 'Boje am Nordkai. ' + 'Viel Text. '.repeat(1_000) + '\n\nTrello-Liste: Abnahme';
  const card = f.card('Boje am kai', 'Ideen', undefined, body);
  const legacy = f.data({ action: 'read', includeDescriptions: true }).cards[0]!;
  expect(legacy.descriptionTruncated).toBe(true);
  expect(legacy.description).not.toContain('Boje am Nordkai.');
  expect(legacy.description).toContain('Trello-Liste: Abnahme');
  expect(f.data({ action: 'read', includeDescriptions: true, whole: true }).cards[0]?.description).toBe(body);
  const { row, confirm } = await propose(f, reporter([], [['Boje', 'Review', 'Trello-Liste: Abnahme']]), {}, undefined, true);
  expect(row(card)).not.toHaveProperty('incomplete');
  expect(row(card)).toMatchObject({ kind: 'task', columnId: f.columns.Review, passage: 'Trello-Liste: Abnahme' });
  await confirm([edit(card, { columnId: f.columns.Review, passage: 'Trello-Liste: Abnahme' })]);
  expect(f.order('Review')).toEqual(['Boje am kai']);
});

it('checks the passage again on the team server and never shows it to other members', async () => {
  const f = fixture();
  const card = f.card('Boje am kai', 'Ideen', undefined, 'Intern: Wartet auf die Abnahme durch Mara.');
  const connect = await team(f), admin = connect('admin');
  const passage = 'Wartet auf die Abnahme durch Mara.', { plan, confirm, row } = await propose(f, reporter([], [['Boje', 'Review', passage]]), admin.client, admin.ids, true);
  expect(row(card)).toMatchObject({ columnId: f.columns.Review, passage: 'Intern: Wartet auf die Abnahme durch Mara.' });
  for (const wrong of ['Wurde von Mara geprüft.', '', 'x'.repeat(400)])
    await expect(admin.client.projectPlanning(admin.scope, apply(plan.digest, [edit(card, { columnId: f.columns.Review, passage: wrong })]))).rejects.toThrow(TEAM_ORDER_INVALID);
  await expect(admin.client.projectPlanning(admin.scope, apply(plan.digest, [edit(card, { passage })]))).rejects.toThrow(TEAM_ORDER_INVALID);
  await confirm([edit(card, { columnId: f.columns.Review, passage: row(card).passage })]);
  expect(f.order('Review')).toEqual(['Boje am kai']);
  // The shared record says that a passage was confirmed. Its text belongs to the description.
  const payload = f.store.db.prepare("SELECT payload_json FROM team_card_commands WHERE command='project_planning'").pluck().get() as string;
  expect(JSON.parse(payload)).toMatchObject({ columnId: f.columns.Review, fromText: true });
  expect(payload).not.toContain('Mara');
});

it('does not finish a card with an open required review', () => {
  const f = fixture();
  const card = f.card('Boje am kai', 'Ideen', undefined, 'Ist fertig.');
  f.store.db.prepare(`INSERT INTO board_reviews (id, project_id, card_id, role, instruction, required, content_token) VALUES ('r', ?, ?, 'qa', '', 1, 't')`).run(f.projectId, card);
  const { digest } = f.data();
  expect(() => f.data(apply(digest, [edit(card, { columnId: f.columns.Fertig, passage: 'Ist fertig.' })]))).toThrow('Pflichtprüfung');
  expect(f.order('Ideen')).toEqual(['Boje am kai']);
});

it('accepts a passage from a long imported title exactly as the agent saw it', async () => {
  const f = fixture();
  const title = 'Boje am kai. Wartet auf die Abnahme durch Mara, weil ' + 'der Steg noch gesperrt ist und '.repeat(3) + 'niemand ihn betreten darf';
  expect(title.length).toBeGreaterThan(160);
  const card = f.card(title);
  const { row, confirm } = await propose(f, reporter([], [['Boje', 'Review', 'Wartet auf die Abnahme durch Mara']]), {}, undefined, true);
  const { passage } = row(card);
  expect(passage).toMatch(/^Wartet auf die Abnahme durch Mara, weil /);
  await confirm([edit(card, { columnId: f.columns.Review, passage })]);
  expect(f.order('Review')).toEqual([title]);
});

it('checks the passage again on the team server and never shows it to other members', async () => {
  const f = fixture();
  const card = f.card('Boje am kai', 'Ideen', undefined, 'Intern: Wartet auf die Abnahme durch Mara.');
  const connect = await team(f), admin = connect('admin');
  const passage = 'Wartet auf die Abnahme durch Mara.', { plan, confirm, row } = await propose(f, reporter([], [['Boje', 'Review', passage]]), admin.client, admin.ids, true);
  expect(row(card)).toMatchObject({ columnId: f.columns.Review, passage: 'Intern: Wartet auf die Abnahme durch Mara.' });
  for (const wrong of ['Wurde von Mara geprüft.', '', 'x'.repeat(400)])
    await expect(admin.client.projectPlanning(admin.scope, apply(plan.digest, [edit(card, { columnId: f.columns.Review, passage: wrong })]))).rejects.toThrow(TEAM_ORDER_INVALID);
  await expect(admin.client.projectPlanning(admin.scope, apply(plan.digest, [edit(card, { passage })]))).rejects.toThrow(TEAM_ORDER_INVALID);
  await confirm([edit(card, { columnId: f.columns.Review, passage: row(card).passage })]);
  expect(f.order('Review')).toEqual(['Boje am kai']);
  // The shared record says that a passage was confirmed. Its text belongs to the description.
  const payload = f.store.db.prepare("SELECT payload_json FROM team_card_commands WHERE command='project_planning'").pluck().get() as string;
  expect(JSON.parse(payload)).toMatchObject({ columnId: f.columns.Review, fromText: true });
  expect(payload).not.toContain('Mara');
});

it('does not finish a card with an open required review', () => {
  const f = fixture();
  const card = f.card('Boje am kai', 'Ideen', undefined, 'Ist fertig.');
  f.store.db.prepare(`INSERT INTO board_reviews (id, project_id, card_id, role, instruction, required, content_token) VALUES ('r', ?, ?, 'qa', '', 1, 't')`).run(f.projectId, card);
  const { digest } = f.data();
  expect(() => f.data(apply(digest, [edit(card, { columnId: f.columns.Fertig, passage: 'Ist fertig.' })]))).toThrow('Pflichtprüfung');
  expect(f.order('Ideen')).toEqual(['Boje am kai']);
});
