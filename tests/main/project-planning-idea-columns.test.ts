import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { projectChangelog } from '../../src/main/changelog';
import { ideaTransfer } from '../../src/main/idea-transfer';
import { listIdeas, saveIdea } from '../../src/main/ideas';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { PLANNING_CHANGED, projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { readTeamTransfer, undoTeamTransfer } from '../../src/main/team-idea-transfer';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { teamIdeaList, teamTrelloIdeas } from '../../src/main/team-trello-ideas';
import { applyTeamWhiteboardMutation } from '../../src/main/team-whiteboard';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { acceptTrelloIdeas, previewTrelloIdeas } from '../../src/main/trello-ideas';
import type { PlanningEdit, PlanningPlace, ProjectPlanningState } from '../../src/shared/project-planning';
import { TEAM_ORDER_INVALID } from '../../src/shared/team-run-order';

type Entry = { title: string; list: string; text?: string };
const edit = (id: string, more: Partial<PlanningEdit> = {}): PlanningEdit => ({ id, priority: 'none', after: [], ...more });
const names = ['Ideen', 'Fehler', 'In Arbeit', 'Automatik', 'Review', 'Fertig'];

/** A board with topics and states of work. Nothing has been taken from the ideas yet. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-idea-columns-')), file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Synthetic harbour', path: root }).id;
  const columns = Object.fromEntries(store.snapshot(projectId).columns.map((column, i) => {
    store.db.prepare('UPDATE columns SET name=?, auto_start=? WHERE id=?').run(names[i], Number(names[i] === 'Automatik'), column.id);
    return [names[i]!, column.id];
  }));
  const agentId = store.saveAgent({ kind: 'codex', name: 'Planung', enabled: true, command: 'codex', args: [], model: null }).id;
  /** Imports the entries as a real Trello export and returns their ideas in the same order. */
  const collect = (entries: Entry[]) => {
    const lists = [...new Set(entries.map(entry => entry.list))];
    const json = JSON.stringify({ name: 'Synthetic', lists: lists.map((name, i) => ({ id: String(i).padStart(24, 'c'), name })),
      cards: entries.map(({ title, list, text = '' }, i) => ({ id: String(i).padStart(24, 'a'), idList: String(lists.indexOf(list)).padStart(24, 'c'), name: title, desc: text, closed: false })) });
    const sourceIds = entries.map((_, i) => String(i).padStart(24, 'a'));
    acceptTrelloIdeas(store, { projectId, json, sourceIds, category: 'backlog', fingerprint: previewTrelloIdeas(store, { projectId, json }).fingerprint });
    return entries.map(({ title }) => listIdeas(store, projectId).find(idea => idea.title === title)!.id);
  };
  const read = () => projectPlanningData(store, projectId, { action: 'read', source: 'ideas' });
  const transfer = (edits: PlanningEdit[], place: PlanningPlace = 'end', columnId = columns.Ideen!) => projectPlanningData(store, projectId,
    { action: 'apply', source: 'ideas', confirmed: true, reorder: true, digest: read().digest, columnId, place, edits });
  const order = (column: string) => store.snapshot(projectId).cards.filter(item => item.columnId === columns[column]).sort((a, b) => a.position - b.position).map(item => item.title);
  return { get store() { return store; }, projectId, columns, agentId, collect, read, transfer, order,
    restart: () => { store.close(); store = new StudioStore(file); } };
}
type Fixture = ReturnType<typeof fixture>;

it('puts single ideas into their own column and the rest into the chosen one', async () => {
  const f = fixture();
  for (const column of ['Ideen', 'Fehler', 'Review']) f.store.createCard({ projectId: f.projectId, columnId: f.columns[column]!, title: 'Alt ' + column });
  const [plain, bug, waiting, rule, second] = f.collect([{ title: 'Steg bauen', list: 'Roadmap' }, { title: 'Tür klemmt', list: 'Roadmap' }, { title: 'Boje streichen', list: 'Abnahme', text: 'Farbe Rot.' },
    { title: 'Münzen', list: 'Regeln' }, { title: 'Netz reißt', list: 'Roadmap' }]) as [string, string, string, string, string];
  const before = f.read();
  // The whole selection never goes to a finished column. A single card may, so the plan has to know it.
  expect([before.ideaColumns, before.boardColumns].map(list => list!.map(column => column.name))).toEqual([['Ideen', 'Fehler', 'In Arbeit', 'Review'], ['Ideen', 'Fehler', 'In Arbeit', 'Review', 'Fertig']]);
  const saved = f.transfer([edit(second, { columnId: f.columns.Fehler }), edit(plain, { priority: 'high' }), edit(bug, { columnId: f.columns.Fehler, area: 'Kai', after: [second] }),
    edit(waiting, { columnId: f.columns.Review, passage: 'Trello-Liste: Abnahme' }), edit(rule, { reference: true, columnId: f.columns.Fehler })], 'start');
  expect(saved.created).toBe(5);
  expect(['Ideen', 'Fehler', 'Review'].map(f.order)).toEqual([['Steg bauen', 'Alt Ideen'], ['Netz reißt', 'Tür klemmt', 'Münzen', 'Alt Fehler'], ['Boje streichen', 'Alt Review']]);
  f.restart();
  const snapshot = f.store.snapshot(f.projectId), id = saved.cardIds![3]!;
  // Only the confirmed passage is on record. It is neither a run nor a check, and nothing counts as moved or completed.
  expect(snapshot.stateSources).toEqual({ [id]: { passage: 'Trello-Liste: Abnahme', at: expect.any(String) } });
  expect([snapshot.sessions, snapshot.cards.filter(card => card.completedAt)]).toEqual([[], []]);
  const history = await projectChangelog(f.store, f.projectId, 'day');
  expect(history.cardEvents!.map(event => [event.cardId, event.fromColumnName, event.toColumnName, event.passage])).toEqual([[id, 'Review', 'Review', 'Trello-Liste: Abnahme']]);
  expect([history.agentRunTotal, history.qaTotal, history.reviewTotal]).toEqual([0, 0, 0]);
});

it('takes ideas back out of their own columns as long as nobody touched the card', () => {
  const f = fixture(), old = f.store.createCard({ projectId: f.projectId, columnId: f.columns.Review!, title: 'Alt' });
  const [plain, bug, waiting, done] = f.collect([{ title: 'Steg bauen', list: 'Roadmap' }, { title: 'Tür klemmt', list: 'Roadmap' }, { title: 'Boje streichen', list: 'Abnahme' }, { title: 'Kran', list: 'Fertig' }]) as [string, string, string, string];
  const edits = [edit(plain), edit(bug, { columnId: f.columns.Fehler }), edit(waiting, { columnId: f.columns.Review, passage: 'Trello-Liste: Abnahme' }),
    edit(done, { columnId: f.columns.Fertig, passage: 'Trello-Liste: Fertig' })];
  const undo = () => ideaTransfer(f.store, { projectId: f.projectId, action: 'undo', confirmed: true, stamp: ideaTransfer(f.store, { projectId: f.projectId, action: 'read' })!.stamp });
  f.transfer(edits, 'start');
  f.restart();
  expect(ideaTransfer(f.store, { projectId: f.projectId, action: 'read' })).toMatchObject({ stay: [], back: [{ ideaId: plain }, { ideaId: bug }, { ideaId: waiting }, { ideaId: done }] });
  undo();
  expect(f.store.snapshot(f.projectId).cards).toEqual([{ ...old, position: expect.any(Number) }]);
  expect(f.store.db.prepare('SELECT count(*) FROM card_column_events').pluck().get()).toBe(0);
  // Moved away and back again is still a decision of somebody.
  const cards = f.transfer(edits).cardIds!;
  for (const column of ['Ideen', 'Review']) f.store.moveCard({ id: cards[2]!, columnId: f.columns[column]! });
  expect(ideaTransfer(f.store, { projectId: f.projectId, action: 'read' })).toMatchObject({ stay: [{ cardId: cards[2], reason: 'edited' }], back: [{ ideaId: plain }, { ideaId: bug }, { ideaId: done }] });
});

it('refuses a wrong column or an invented passage and creates no card at all', () => {
  const f = fixture();
  const [a, b] = f.collect([{ title: 'Boje streichen', list: 'Abnahme', text: 'Farbe Rot. Wartet auf Mara.' }, { title: 'Steg bauen', list: 'Roadmap' }]) as [string, string];
  const other = f.store.createProject({ name: 'Other', path: mkdtempSync(join(tmpdir(), 'branchloom-other-')) }).id, foreign = f.store.snapshot(other).columns[0]!.id;
  const digest = f.read().digest, review = f.columns.Review;
  for (const wrong of [{ columnId: f.columns.Automatik }, { columnId: foreign }, { columnId: 'Review' }, { columnId: null as never }, { passage: 'Trello-Liste: Abnahme' },
    ...['', 'Abnahme', 'Wartet auf Mara', 'Trello-Liste: Fertig', 'Steg bauen', 5 as never].map(passage => ({ columnId: review, passage }))])
    expect(() => f.transfer([edit(b), edit(a, wrong)]), JSON.stringify(wrong)).toThrow(TEAM_ORDER_INVALID);
  // The whole selection still never goes to a finished column.
  expect(() => f.transfer([edit(b)], 'end', f.columns.Fertig)).toThrow(TEAM_ORDER_INVALID);
  expect([f.read().digest, f.store.snapshot(f.projectId).cards]).toEqual([digest, []]);
  f.transfer([edit(b), edit(a, { columnId: review, passage: 'Wartet auf Mara.' })]);
  expect(f.order('Review')).toEqual(['Boje streichen']);
});

type Item = { n: number; title: string; topic?: string; column: string };
type Prompt = { goal: string; items: Item[]; columns?: { c: number; name: string; purpose?: string }[]; states?: { s: number; name: string; purpose?: string }[]; areas?: string[] };
type Report = { kind?: string; move?: string; state?: string; quote?: string };
/** Answers for the entries by the first word of their title. Everything else is an ordinary task for now. */
const planner = (seen: { input: Prompt; prompt: string; schema: string }[], reports: Record<string, Report> = {}): PlannerRunner => async (_agent, _signal, schema, prompt, parse) => {
  const input = JSON.parse(prompt.split('\n').find(line => line.startsWith('{"goal"'))!) as Prompt;
  seen.push({ input, prompt, schema: JSON.stringify(schema) });
  const all = input.items.map(item => item.n), report = (item: Item) => reports[item.title.split(' ')[0]!] ?? {};
  const kinds = Object.fromEntries(['task', 'concept', 'reference', 'mixed', 'unclear'].map(kind => [kind, input.items.filter(item => (report(item).kind ?? 'task') === kind).map(item => item.n)]));
  return parse({ groups: [{ name: 'Erste Fassung', items: all, reason: 'Synthetic', priority: 'high', role: 'code', reviewer: 'none' }], links: [], duplicates: [],
    ...(!input.items[0]!.topic && { triage: { ...kinds, now: kinds.task!.slice(0, 80) } }),
    ...(input.columns && { moves: input.columns.map(({ c, name }) => ({ column: c, items: input.items.filter(item => report(item).move === name).map(item => item.n) })) }),
    ...(input.states && { states: input.items.flatMap(item => report(item).state ? [{ item: item.n, state: input.states!.find(row => row.name === report(item).state)!.s, quote: report(item).quote! }] : []) }) });
};
async function propose(f: Fixture, run: PlannerRunner, remote: object = {}, team?: { workspaceId: string; expectedMemberId: string }, includeDescriptions = true) {
  const service = new ProjectPlanningService(f.store, remote as never, undefined, run);
  onTestFinished(() => service.dispose());
  const scope = { projectId: f.projectId, source: 'ideas' as const, ...(team && { team }) };
  const before = await service.handle({ ...scope, action: 'read' });
  let plan: ProjectPlanningState = await service.handle({ ...scope, action: 'start', agentId: f.agentId, goal: '', digest: before.digest, confirmed: true, ideaIds: before.cards.map(card => card.id), ...(includeDescriptions && { includeDescriptions }) });
  while (plan.status === 'running') {
    await new Promise(resolve => setTimeout(resolve, 10));
    plan = await service.handle({ ...scope, action: 'status', jobId: plan.jobId! });
  }
  const confirm = (edits: PlanningEdit[]) => service.handle({ ...scope, action: 'apply', jobId: plan.jobId!, digest: plan.digest, edits, reorder: true, confirmed: true, columnId: f.columns.Ideen!,
    choices: plan.suggestions.map(({ id, kind, timing, priority }) => ({ id, kind: kind!, timing: timing!, priority: edits.find(row => row.id === id)?.priority ?? priority })) });
  return { plan, confirm, row: (title: string) => plan.suggestions.find(item => item.id === plan.cards.find(card => card.title === title)!.id)! };
}

it('proposes a column for each idea from its list, its text or its topic', async () => {
  const f = fixture(), seen: Parameters<typeof planner>[0] = [];
  f.collect([{ title: 'Steg bauen', list: 'Roadmap' }, { title: 'Tür klemmt', list: 'Roadmap' }, { title: 'Boje streichen', list: 'Zur Abnahme' }, { title: 'Kran drehen', list: 'fertig' },
    { title: 'Netz flicken', list: 'Roadmap', text: 'Vorarbeit liegt bereit. Wird gerade geflickt.' }, { title: 'Seil knoten', list: 'Fehler' }, { title: 'Regel Münzen', list: 'Review', text: 'Ist fertig beschrieben.' },
    { title: 'Anker werfen', list: 'Review', text: 'Ist fertig.' }, { title: 'Lampe hängen', list: 'Roadmap', text: 'Bitte aufhängen.' }, { title: 'Tabelle Preise', list: 'Review' }]);
  const { plan, row, confirm } = await propose(f, planner(seen, { Tür: { move: 'Fehler' }, Boje: { state: 'Review', quote: 'Zur Abnahme' }, Netz: { state: 'In Arbeit', quote: 'wird gerade geflickt' },
    Regel: { kind: 'concept', state: 'Fertig', quote: 'Ist fertig beschrieben', move: 'Fehler' }, Anker: { state: 'Fertig', quote: 'Ist fertig' }, Lampe: { state: 'Fertig', quote: 'hängt schon' }, Tabelle: { kind: 'reference' } }));
  expect(plan.status).toBe('ready');
  expect(plan.boardColumns?.map(column => column.name)).toEqual(['Ideen', 'Fehler', 'In Arbeit', 'Review', 'Fertig']);
  expect([seen[0]!.input.columns, seen[0]!.input.states].map(list => list!.map(column => column.name))).toEqual([['Ideen', 'Fehler'], ['In Arbeit', 'Review', 'Fertig']]);
  const { Fehler, Review, Fertig, 'In Arbeit': busy } = f.columns, place = (title: string) => { const { columnId, passage } = row(title); return [columnId, passage]; };
  expect(place('Tür klemmt')).toEqual([Fehler, undefined]);
  expect(place('Boje streichen')).toEqual([Review, 'Trello-Liste: Zur Abnahme']);
  expect(place('Netz flicken')).toEqual([busy, 'Wird gerade geflickt.']);
  // A list with the name of a column needs no judgement. What the entry itself says is newer.
  expect(place('Kran drehen')).toEqual([Fertig, 'Trello-Liste: fertig']);
  expect(place('Seil knoten')).toEqual([Fehler, undefined]);
  expect(place('Anker werfen')).toEqual([Fertig, 'Ist fertig.']);
  // An explanation has no state of work, and an invented one is dropped.
  expect(place('Regel Münzen')).toEqual([Fehler, undefined]);
  for (const title of ['Steg bauen', 'Lampe hängen', 'Tabelle Preise']) expect(place(title)).toEqual([undefined, undefined]);
  // Finished work is no first task and gets no urgency from the plan.
  expect(row('Kran drehen')).toMatchObject({ timing: 'later', priority: 'none' });
  expect(row('Steg bauen')).toMatchObject({ timing: 'now', priority: 'high' });
  // The area of a new card stays the name of its work package.
  expect(row('Steg bauen').area).toBe('Erste Fassung');
  expect(seen[0]!.input).not.toHaveProperty('areas');
  expect(seen[0]!.schema).not.toContain('"areas"');
  expect(seen[0]!.prompt).not.toContain('areas:');
  // Naming the entry column would only repeat the common destination. The list counts as a statement of the entry.
  expect(seen[0]!.prompt).toContain('Eingangsspalten wie To Do nie nennen');
  expect(seen[0]!.prompt).toContain('column die bisherige Trello-Liste');

  const boat = row('Boje streichen');
  for (const change of [{ columnId: Review, passage: 'Trello-Liste: Review' }, { columnId: Fertig, passage: 'Trello-Liste: Zur Abnahme' }, { columnId: f.columns.Automatik }, { passage: 'Trello-Liste: Zur Abnahme' }])
    await expect(confirm([edit(boat.id, change)])).rejects.toThrow('Invalid project planning request');
  const result = await confirm([edit(boat.id, { columnId: Review, passage: boat.passage }), edit(row('Tür klemmt').id, { columnId: Fehler }), edit(row('Steg bauen').id), edit(row('Lampe hängen').id, { columnId: busy })]);
  expect(result).toMatchObject({ status: 'applied', created: 4 });
  expect(['Ideen', 'Fehler', 'In Arbeit', 'Review', 'Fertig'].map(f.order)).toEqual([['Steg bauen'], ['Tür klemmt'], ['Lampe hängen'], ['Boje streichen'], []]);
});

it('reads the list of an entry even if no descriptions are sent', async () => {
  const f = fixture();
  f.collect([{ title: 'Boje streichen', list: 'Zur Abnahme', text: 'Ist fertig.' }, { title: 'Netz flicken', list: 'Roadmap', text: 'Ist fertig.' }]);
  const { row, confirm } = await propose(f, planner([], { Boje: { state: 'Review', quote: 'Zur Abnahme' }, Netz: { state: 'Fertig', quote: 'Ist fertig' } }), {}, undefined, false);
  expect(row('Netz flicken')).not.toHaveProperty('columnId');
  const { id, columnId, passage } = row('Boje streichen');
  await confirm([edit(id, { columnId, passage })]);
  expect(f.order('Review')).toEqual(['Boje streichen']);
});

it('confirms the passage of the longest title that an idea can have', async () => {
  const f = fixture(), title = ('Steg wartet auf die Abnahme durch Mara und danach ' + 'x'.repeat(160)).slice(0, 160);
  // Every way into the ideas stops at the length that an agent sees, so both sides compare the same text.
  expect(() => saveIdea(f.store, { projectId: f.projectId, title: title + 'x', body: '', category: 'idea', turns: [] })).toThrow();
  saveIdea(f.store, { projectId: f.projectId, title, body: '', category: 'idea', turns: [] });
  const { row, confirm } = await propose(f, planner([], { Steg: { state: 'Review', quote: 'wartet auf die Abnahme' } }));
  await confirm([edit(row(title).id, { columnId: f.columns.Review, passage: row(title).passage })]);
  expect(f.order('Review')).toEqual([title]);
});

it('never takes the name of the ideas space for a list', async () => {
  const f = fixture();
  f.store.db.prepare("UPDATE columns SET name='Ideenraum' WHERE id=?").run(f.columns.Fehler);
  saveIdea(f.store, { projectId: f.projectId, title: 'Steg bauen', body: '', category: 'idea', turns: [] });
  const { row } = await propose(f, planner([], { Steg: { state: 'Review', quote: 'Ideenraum' } }));
  for (const key of ['columnId', 'passage']) expect(row('Steg bauen')).not.toHaveProperty(key);
});

async function team(f: Fixture) {
  const owner = createTeamWorkspace(f.store.db, { projectId: f.projectId, workspaceName: 'Synthetic team', ownerName: 'Owner' });
  const server = new TeamCoordinatorHttp(f.store);
  const coordinatorUrl = await server.start();
  onTestFinished(() => server.close());
  teamTrelloIdeas(f.store, f.projectId, { action: 'collect', confirmed: true, items: [['Boje streichen', 'Zur Abnahme', 'Farbe Rot.'], ['Tür klemmt', 'Roadmap', ''], ['Kran drehen', 'Fertig', '']]
    .map(([title, listName, description], i) => ({ title: title!, listName: listName!, description: description!, sourceId: String(i).padStart(24, 'a') })) }, owner.credential);
  const box = applyTeamWhiteboardMutation(f.store, { projectId: f.projectId, credential: owner.credential, mutationId: randomUUID(),
    operation: { kind: 'create-node', title: 'Steg bauen', description: 'Wird gerade gebaut.', x: 0, y: 0, shape: 'card' } }).node!.id;
  const connect = (request?: typeof fetch) => {
    const user = acceptTeamMemberInvite(f.store.db, createTeamMemberInvite(f.store.db, owner.credential, owner.workspaceId, 'admin').secret, 'admin');
    const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl, memberId: user.member.id, credential: user.credential }) } as never, {} as never, request);
    const ids = { workspaceId: owner.workspaceId, expectedMemberId: user.member.id };
    return { client, ids, scope: { ...ids, projectId: f.projectId }, credential: user.credential };
  };
  return { owner, box, connect };
}

it('needs no judgement for a list with the name of a column, also if only the purpose reports the state of work', async () => {
  const f = fixture();
  f.store.db.prepare('UPDATE columns SET purpose=? WHERE id=?').run('Wartet auf Ersatzteile', f.columns.Fehler);
  f.collect([{ title: 'Tür klemmt', list: 'Fehler' }, { title: 'Seil reißt', list: 'Roadmap' }]);
  const { row } = await propose(f, planner([], { Seil: { state: 'Fehler', quote: 'wartet auf ein Seil' } }));
  expect(row('Tür klemmt')).toMatchObject({ columnId: f.columns.Fehler, passage: 'Trello-Liste: Fehler' });
  expect(row('Seil reißt')).not.toHaveProperty('columnId');
});

it.each([false, true])('sends what a column is for along with the ideas, on a team server: %s', async shared => {
  const f = fixture(), purpose = 'Defekte Dinge im Hafen', seen: Parameters<typeof planner>[0] = [];
  const describe = (column: string, text: string) => f.store.db.prepare('UPDATE columns SET purpose=? WHERE id=?').run(text, f.columns[column]);
  describe('Fehler', purpose);
  describe('Review', 'Key sk-' + 'x'.repeat(28));
  const admin = shared ? (await team(f)).connect() : undefined;
  if (!shared) f.collect([{ title: 'Tür klemmt', list: 'Roadmap' }]);
  const { plan, row, confirm } = await propose(f, planner(seen, { Tür: { move: 'Fehler' } }), admin?.client, admin?.ids);
  expect(seen[0]!.input.columns).toEqual([{ c: 1, name: 'Ideen' }, { c: 2, name: 'Fehler', purpose }]);
  expect(JSON.stringify([seen, plan])).not.toContain('sk-x');
  // The list of common destinations keeps the form that an older app checks.
  expect(plan.ideaColumns?.map(column => Object.keys(column))).toEqual(Array(4).fill(['id', 'name']));
  const { id, columnId } = row('Tür klemmt');
  expect(columnId).toBe(f.columns.Fehler);
  describe('Fehler', 'Alles, was kaputt ist');
  await confirm([edit(id, { columnId })]);
  expect(f.order('Fehler')).toEqual(['Tür klemmt']);
});

it('gives shared ideas their own columns and takes them back on the team server', async () => {
  const f = fixture(), { box, connect } = await team(f), admin = connect();
  const { plan, row, confirm } = await propose(f, planner([], { Boje: { state: 'Review', quote: 'Zur Abnahme' }, Tür: { move: 'Fehler' }, Steg: { state: 'In Arbeit', quote: 'Wird gerade gebaut' } }), admin.client, admin.ids);
  expect(plan.boardColumns?.map(column => column.name)).toEqual(['Ideen', 'Fehler', 'In Arbeit', 'Review', 'Fertig']);
  const rows = ['Boje streichen', 'Tür klemmt', 'Steg bauen', 'Kran drehen'].map(row);
  expect(rows.map(item => [item.columnId, item.passage])).toEqual([[f.columns.Review, 'Trello-Liste: Zur Abnahme'], [f.columns.Fehler, undefined], [f.columns['In Arbeit'], 'Wird gerade gebaut.'], [f.columns.Fertig, 'Trello-Liste: Fertig']]);
  for (const change of [{ columnId: f.columns.Review, passage: 'Trello-Liste: Roadmap' }, { columnId: f.columns.Automatik }])
    await expect(admin.client.projectPlanning(admin.scope, { action: 'apply', source: 'ideas', confirmed: true, reorder: true, digest: plan.digest, columnId: f.columns.Ideen!, edits: [edit(rows[1]!.id), edit(box, change)] })).rejects.toThrow(TEAM_ORDER_INVALID);
  expect(f.store.snapshot(f.projectId).cards).toEqual([]);
  await confirm(rows.map(({ id, columnId, passage }) => edit(id, { columnId, ...(passage && { passage }) })));
  expect(['Ideen', 'Fehler', 'In Arbeit', 'Review', 'Fertig'].map(f.order)).toEqual([[], ['Tür klemmt'], ['Steg bauen'], ['Boje streichen'], ['Kran drehen']]);
  expect(Object.values(f.store.snapshot(f.projectId).stateSources!).map(source => source.passage).sort()).toEqual(['Trello-Liste: Fertig', 'Trello-Liste: Zur Abnahme', 'Wird gerade gebaut.']);
  const { transfer } = readTeamTransfer(f.store, f.projectId, admin.credential);
  expect(transfer).toMatchObject({ stay: [] });
  expect(transfer!.back.map(item => item.ideaId)).toEqual(rows.map(item => item.id));
  undoTeamTransfer(f.store, f.projectId, { action: 'undo', stamp: transfer!.stamp, confirmed: true }, admin.credential);
  expect(f.store.snapshot(f.projectId).cards).toEqual([]);
  expect(teamIdeaList(f.store, f.projectId, admin.credential).ideas.filter(idea => !idea.taken)).toHaveLength(3);
});

it('keeps the answers for older apps unchanged and asks an older team server for no own column', async () => {
  const f = fixture(), { connect } = await team(f), current = connect(), bodies: string[] = [];
  const plain = projectPlanningData(f.store, f.projectId, { action: 'read', source: 'ideas' }, current.credential);
  expect(Object.keys(plain).sort()).toEqual(['canApply', 'canPlan', 'cards', 'digest', 'excluded', 'ideaColumns']);
  const old = connect(async (target, init) => {
    if (String(target).endsWith('/project-planning')) bodies.push(String(init?.body ?? ''));
    const response = await fetch(target, init);
    if (!String(target).endsWith('/v1/workspace')) return response;
    const payload = await response.json() as { protocolCapabilities: Record<string, unknown> };
    delete payload.protocolCapabilities.ideaSorting;
    return Response.json(payload, { status: response.status });
  });
  const seen: Parameters<typeof planner>[0] = [], { plan, row, confirm } = await propose(f, planner(seen), old.client, old.ids);
  expect([plan.status, plan.boardColumns]).toEqual(['ready', undefined]);
  for (const key of ['columns', 'states']) expect(seen[0]!.input).not.toHaveProperty(key);
  const { id } = row('Kran drehen');
  expect(row('Kran drehen')).not.toHaveProperty('columnId');
  await expect(confirm([edit(id, { columnId: f.columns.Fehler })])).rejects.toThrow('Invalid project planning request');
  await expect(old.client.projectPlanning(old.scope, { action: 'apply', source: 'ideas', confirmed: true, reorder: true, digest: plan.digest, columnId: f.columns.Ideen!, edits: [edit(id, { columnId: f.columns.Fehler })] })).rejects.toThrow(PLANNING_CHANGED);
  expect(bodies.join()).not.toMatch(/sorting|"apply"/);
  await confirm([edit(id)]);
  expect(f.order('Ideen')).toEqual(['Kran drehen']);
  // The answer of a newer server is checked like every other list of columns.
  for (const boardColumns of [undefined, [{ id: 'Review', name: 'Review' }], [{ id: f.columns.Review, name: '' }],
    ...['', 5, 'x'.repeat(161), 'a\nb'].map(purpose => [{ id: f.columns.Review, name: 'Review', purpose }]), [{ id: f.columns.Review, name: 'Review', symbol: 'bug' }]]) {
    const broken = connect(async (target, init) => {
      const response = await fetch(target, init);
      return String(target).endsWith('/project-planning') ? Response.json({ ...await response.json() as object, boardColumns }) : response;
    });
    await expect(broken.client.projectPlanning(broken.scope, { action: 'read', source: 'ideas' })).rejects.toThrow(TEAM_ORDER_INVALID);
  }
  const described = connect(async (target, init) => {
    const response = await fetch(target, init);
    if (!String(target).endsWith('/project-planning')) return response;
    const payload = await response.json() as { ideaColumns: object[] };
    return Response.json({ ...payload, ideaColumns: payload.ideaColumns.map(column => ({ ...column, purpose: 'Defekte Dinge' })) });
  });
  await expect(described.client.projectPlanning(described.scope, { action: 'read', source: 'ideas' })).rejects.toThrow(TEAM_ORDER_INVALID);
});
