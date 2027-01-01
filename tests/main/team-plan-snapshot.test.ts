import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { handFinish, saveRelease } from '../../src/main/card-releases';
import { createCardSplit, previewCardSplit } from '../../src/main/card-split';
import { cardWaits, freeCards, releaseCardWaits } from '../../src/main/card-waits';
import { convertIdeaToCard, previewIdeaCardConversion, saveIdea } from '../../src/main/ideas';
import { cardRunGate, setCardRunDependencies } from '../../src/main/parallel-runs';
import { confirmWhiteboardEdgeDependency, createCardFromWhiteboardEdge, createWhiteboardEdge, createWhiteboardNode,
  createWhiteboardSection, deleteWhiteboardEdge, previewWhiteboardEdgeDependency } from '../../src/main/whiteboard';
import { createWhiteboardFreeLine } from '../../src/main/whiteboard-lines';
import { createWhiteboardImage } from '../../src/main/whiteboard-images';
import { snapshotTeamPlan } from '../../src/main/team-plan-snapshot';
import { saveWorkflowPlan, applyWorkflowPlan } from '../../src/main/workflow-plan';
import { directWorkflowLinks } from '../../src/main/workflow-card-link';
import { WorkflowEngine } from '../../src/main/workflows';
import type { SessionRunner } from '../../src/main/cli';

const stores: StudioStore[] = [];
const roots: string[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-plan-'));
  roots.push(root);
  const file = join(root, 'test.sqlite');
  const store = new StudioStore(file);
  stores.push(store);
  const folder = join(root, 'local-only-folder');
  mkdirSync(folder);
  const projectId = store.createProject({ name: 'Festival', path: folder }).id;
  const [first, second] = store.snapshot(projectId).columns;
  const columnId = first!.id;
  const create = (title: string) => store.createCard({ projectId, columnId, title });
  const primary = create('Arrival');
  return { file, root, store, db: store.db, projectId, columnId, otherColumn: second!.id, create, primary,
    read: () => snapshotTeamPlan(store, projectId) };
}

function populated() {
  const f = fixture();
  const { store, db, projectId, columnId, primary, otherColumn } = f;
  const prerequisite = store.createCard({ projectId, columnId: otherColumn, title: 'Post signs', priority: 'urgent',
    description: 'First floor\nCheck the entrance. ', labels: ['Venue', 'Public'] });
  store.updateCard({ id: prerequisite.id, wireframeRequired: true, plannedDueDate: '2028-02-29',
    planningArea: 'Entrance', nextStep: 'Check the route' });
  store.setCardCompleted({ id: prerequisite.id, completed: true });
  const criterion = createCardCriterion(store, { cardId: primary.id, text: 'All exits marked' })[0]!;
  setCardRunDependencies(store, { cardId: primary.id, prerequisiteCardIds: [prerequisite.id] });
  store.setCardArchived({ id: prerequisite.id, archived: true });
  const split = { cardId: primary.id, columnId, items: [
    { title: 'Rent stage', description: 'Check size', dependsOnIndex: null },
    { title: 'Set stage', description: '', dependsOnIndex: 0 },
  ] };
  const { cards: children } = createCardSplit(store, { ...split, token: previewCardSplit(store, split).token, confirm: true });

  const idea = saveIdea(store, { projectId, title: 'Long tables', category: 'backlog', body: 'Keep the entrance clear.', turns: [] });
  const box = createWhiteboardNode(store, { projectId, x: -40, y: 80, title: idea.title,
    reference: { kind: 'idea', ideaId: idea.id }, planState: 'draft' });
  const conversion = { projectId, ideaId: idea.id, columnId };
  const linked = convertIdeaToCard(store, { ...conversion, previewToken: previewIdeaCardConversion(store, conversion).previewToken });
  db.prepare('UPDATE ideas SET turns_json = ? WHERE id = ?').run('[{"body":"local-only-discussion"}]', idea.id);

  const section = createWhiteboardSection(store, { projectId, title: 'Setup', x: -28, y: 28 });
  const source = createWhiteboardNode(store, { projectId, title: 'Entrance', x: 0, y: 0, width: 220, height: 96,
    shape: 'document', reference: { kind: 'card', cardId: primary.id }, sectionId: section.id });
  const target = createWhiteboardNode(store, { projectId, title: linked.title, x: 256.75, y: 180,
    shape: 'decision', reference: { kind: 'card', cardId: linked.id } });
  const edge = createWhiteboardEdge(store, { projectId, sourceId: source.id, targetId: target.id,
    label: 'After setup', lineStyle: 'dashed', endMarker: 'arrow' });
  const preview = previewWhiteboardEdgeDependency(store, { projectId, edgeId: edge.id, direction: 'target-before-source' });
  confirmWhiteboardEdgeDependency(store, preview);
  const edgeTask = createCardFromWhiteboardEdge(store, { projectId, edgeId: edge.id, columnId, title: 'Walk through', description: '' });
  store.updateCard({ id: primary.id, title: 'Arrivals' });
  const list = createWhiteboardNode(store, { projectId, title: 'Final checks', description: 'Complete before opening',
    contentKind: 'checklist', shape: 'note', planState: 'draft', x: 45, y: 72,
    checklistItems: [{ id: 'check-a', text: 'Safety lights', done: true }], materialUrl: 'https://example.invalid/local-only-link' });
  db.prepare('UPDATE whiteboard_nodes SET checklist_json = ? WHERE id = ?')
    .run(JSON.stringify([{ ...list.checklistItems![0], extra: 'local-only-metadata' }]), list.id);
  const image = createWhiteboardImage(store, { projectId, title: 'local-only-file.png', x: 120, y: 160, sectionId: section.id,
    png: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r3sAAAAASUVORK5CYII=', 'base64') });
  const draft = createWhiteboardEdge(store, { projectId, sourceId: image.id, targetId: box.id, planState: 'draft' });
  const line = createWhiteboardFreeLine(store, { projectId, x1: 0, y1: 0, x2: 100, y2: -32, endMarker: 'arrow', label: 'North' });
  const now = new Date().toISOString();
  store.saveNote({ projectId, title: 'local-only-note', body: 'password=local-only-private', tags: [], links: [] });
  db.prepare('INSERT INTO card_attachments (id,card_id,path,name,size,added_at) VALUES (?,?,?,?,?,?)')
    .run(randomUUID(), primary.id, join(f.root, 'local-only-secret'), 'local-only-name', 10, now);
  db.prepare('INSERT INTO card_context_refs (id,card_id,project_id,kind,target,note,added_at) VALUES (?,?,?,?,?,?,?)')
    .run(randomUUID(), primary.id, projectId, 'file', 'local-only-ref', 'local-only-data', now);
  db.prepare('INSERT INTO workflows VALUES (?,?,?,?,?,?,?,?,?)')
    .run(randomUUID(), projectId, 'local-only-run', '[]', '["local-only-command"]', 'draft', 0, now, now);
  db.prepare("UPDATE columns SET auto_start = 1, model='local-only-agent', tint='sand' WHERE id=?").run(columnId);
  db.prepare("INSERT INTO command_terminals (id,project_id,shell,state,started_at,output) VALUES (?,?,'local-only-terminal','exited',?,?)")
    .run(randomUUID(), projectId, now, 'local-only-output');
  return { ...f, prerequisite, children, criterion, idea, box, linked, section, source, target, edge, edgeTask, list, image, draft, line };
}

it('round trips a deterministic graph without reading or transferring private context, activation, evidence or approvals', () => {
  const f = populated();
  const { store, db, projectId } = f;
  db.pragma('query_only = ON');
  const before = db.prepare('SELECT total_changes()').pluck().get();
  const snapshot = db.transaction(f.read)();
  const { plan, excluded } = snapshot;
  expect(snapshot.blocked).toBe(false);
  expect(excluded).toEqual({ notes: 1, attachments: 1, references: 4, automation: 2, images: 1 });
  const json = JSON.stringify(plan);
  expect(JSON.parse(json)).toEqual(plan);
  expect(json).not.toMatch(/local-only|iVBOR|auto_start|autoStart|worktree|reviewToken|agentId|password|folder_path|materialUrl/);
  expect(plan.columns[0]).toEqual({ id: f.columnId, position: 0, name: 'To Do', tint: 'sand' });
  expect(plan.cards).toHaveLength(6);
  expect(plan.cards.find(card => card.id === f.primary.id)?.criteria).toEqual([{ id: f.criterion.id, text: f.criterion.text }]);
  expect(plan.cards.find(card => card.id === f.prerequisite.id)).toMatchObject({
    priority: 'urgent', labels: ['Venue', 'Public'], plannedDueDate: '2028-02-29', planningArea: 'Entrance',
    nextStep: 'Check the route', archivedAt: expect.any(String), completedAt: expect.any(String),
    wireframeRequired: true, description: f.prerequisite.description,
  });
  expect(plan.ideas).toEqual([{ id: f.idea.id, title: f.idea.title, body: f.idea.body, cardId: f.linked.id, category: 'backlog' }]);
  expect(plan.nodes.find(n => n.id === f.box.id)).toMatchObject({ ideaId: f.idea.id, cardId: f.linked.id });
  expect(plan.nodes.find(n => n.id === f.list.id)).toMatchObject({ contentKind: 'checklist', checklistItems: f.list.checklistItems });
  expect(plan.nodes.find(n => n.id === f.image.id)).toMatchObject({ contentKind: 'plain', planState: 'draft', sectionId: f.section.id });
  expect(plan.nodes.find(n => n.id === f.source.id)).toMatchObject({ title: 'Arrivals', width: 220, shape: 'document' });
  expect(plan.sections[0]).toMatchObject({ id: f.section.id, x: -28 });
  expect(plan.lines[0]).toMatchObject({ id: f.line.id, y2: -32, label: 'North' });
  expect(plan.edges.find(e => e.id === f.draft.id)).toMatchObject({ sourceId: f.image.id, targetId: f.box.id, planState: 'draft',
    runDependency: null, cardId: null });
  expect(plan.edges.find(e => e.id === f.edge.id)).toMatchObject({ cardId: f.edgeTask.id, lineStyle: 'dashed', endMarker: 'arrow',
    runDependency: { childCardId: f.primary.id, prerequisiteCardId: f.linked.id } });
  expect(plan.dependencies).toHaveLength(2);
  expect(plan.dependencies).toEqual(expect.arrayContaining([
    { childCardId: f.primary.id, prerequisiteCardId: f.prerequisite.id },
    { childCardId: f.children[1]!.id, prerequisiteCardId: f.children[0]!.id },
  ]));
  expect(db.prepare('SELECT total_changes()').pluck().get()).toBe(before);
  store.close();
  const reopened = new StudioStore(f.file);
  stores.push(reopened);
  expect(JSON.stringify(snapshotTeamPlan(reopened, projectId))).toEqual(JSON.stringify(snapshot));
  reopened.updateCard({ id: f.primary.id, title: 'Revised' });
  expect(JSON.stringify(snapshotTeamPlan(reopened, projectId).plan)).not.toBe(json);
});

function edgeToLastPart() {
  const f = fixture();
  const { store, primary, projectId, columnId } = f;
  const split = { cardId: primary.id, columnId, items: [
    { title: 'Rent stage', description: '', dependsOnIndex: null },
    { title: 'Set stage', description: '', dependsOnIndex: 0 },
  ] };
  const { cards } = createCardSplit(store, { ...split, token: previewCardSplit(store, split).token, confirm: true });
  const node = (cardId: string, x: number) => createWhiteboardNode(store, { projectId, x, y: 0, title: 'Work', reference: { kind: 'card', cardId } });
  const edge = createWhiteboardEdge(store, { projectId, sourceId: node(primary.id, 0).id, targetId: node(cards[1]!.id, 260).id });
  return { ...f, edge, first: cards[0]!, last: cards[1]! };
}

it('rejects a new preview making the original wait for its own last part without writing', () => {
  const { db, store, projectId, edge } = edgeToLastPart();
  db.pragma('query_only = ON');
  const before = db.prepare('SELECT total_changes()').pluck().get();
  expect(() => previewWhiteboardEdgeDependency(store, { projectId, edgeId: edge.id, direction: 'target-before-source' })).toThrow(/Zyklus/);
  expect(db.prepare('SELECT total_changes()').pluck().get()).toBe(before);
  expect(db.prepare('SELECT * FROM whiteboard_edge_dependencies').all()).toEqual([]);
});

it('preserves a legacy Whiteboard link to the last part when reopening and exporting the saved graph', () => {
  const { db, store, file, projectId, primary, edge, first, last } = edgeToLastPart();
  // An older version stored this link before the split changed which inputs the first part inherits.
  db.prepare('INSERT INTO whiteboard_edge_dependencies (edge_id,child_card_id,prerequisite_card_id,created_at) VALUES (?,?,?,?)')
    .run(edge.id, primary.id, last.id, edge.createdAt);
  store.close();
  const reopened = new StudioStore(file);
  stores.push(reopened);
  reopened.db.pragma('query_only = ON');
  const { plan, blocked } = snapshotTeamPlan(reopened, projectId);
  expect(blocked).toBe(false);
  expect(plan.edges.find(item => item.id === edge.id)?.runDependency).toEqual({ childCardId: primary.id, prerequisiteCardId: last.id });
  expect(plan.dependencies).toEqual([{ childCardId: last.id, prerequisiteCardId: first.id }]);
});

it('blocks a legacy split cycle despite a saved release until the Whiteboard link is explicitly removed', () => {
  const { db, store, file, projectId, primary, edge, first, last } = edgeToLastPart();
  db.prepare('INSERT INTO whiteboard_edge_dependencies (edge_id,child_card_id,prerequisite_card_id,created_at) VALUES (?,?,?,?)')
    .run(edge.id, primary.id, last.id, edge.createdAt);
  store.setCardCompleted({ id: last.id, completed: true });
  const revision = db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(last.id) as number;
  // The old release still matches the finished card, but it cannot break the inherited cycle.
  const link = { child_card_id: first.id, prerequisite_id: last.id, content_revision: revision, created_at: edge.createdAt };
  saveRelease(db, link);
  store.close();
  const reopened = new StudioStore(file);
  stores.push(reopened);
  expect(handFinish(reopened, link)?.releasedAt).toBeTypeOf('string');
  expect(cardRunGate(reopened, first.id).canStart).toBe(false);
  const wait = cardWaits(reopened, projectId)[first.id]?.find(item => item.cardId === last.id);
  expect(wait?.state).toBe('open');
  expect(wait?.releasedAt).toBe(handFinish(reopened, link)?.releasedAt);
  expect(wait?.reason).toMatch(/Zyklus/);
  expect(freeCards(reopened).has(first.id)).toBe(false);

  const release = (released: boolean) => releaseCardWaits(reopened, { prerequisiteCardId: last.id, revision, cardIds: [first.id], released });
  expect(release(false)).toEqual({ projectId, free: [] });
  expect(cardWaits(reopened, projectId)[first.id]?.[0]).toMatchObject({ state: 'open', reason: wait!.reason });
  expect(cardWaits(reopened, projectId)[first.id]?.[0]?.releasedAt).toBeUndefined();
  expect(handFinish(reopened, link)?.releasedAt).toBeNull();
  expect(() => release(true)).toThrow(/Zyklus/);
  expect(handFinish(reopened, link)?.releasedAt).toBeNull();
  const remove = { projectId, id: edge.id, expectedUpdatedAt: edge.updatedAt };
  expect(() => deleteWhiteboardEdge(reopened, remove)).toThrow('Bestätigung');
  expect(cardRunGate(reopened, first.id).canStart).toBe(false);
  deleteWhiteboardEdge(reopened, { ...remove, confirmDependencyRemoval: true });
  expect(cardRunGate(reopened, first.id).canStart).toBe(true);
  expect(reopened.latestSession(first.id)).toBeNull();
});

it('returns only counts and a safe position for suspicious plan text, even when other fields contain a second match', () => {
  const { store, primary, read } = fixture();
  for (const unsafe of [
    'password: exampleValue', 'Passwort ist Testbeispiel', 'Das Passwort ist geändert auf Winter99', 'The password is correct-horse-battery-staple', 'Authorization: Basic synthetic', 'username=demo',
    'https://owner:example@example.invalid/Docs', 'https://example.invalid/a?access_token=synthetic',
    'https://example.invalid/a?%61pi%5F%6Bey=synthetic', 'https%253A%252F%252Fperson%2540example.invalid',
    'https://example.invalid/blob?sig=example', 'https://example.invalid/a?X-Amz-Signature=synthetic',
    'https://example.invalid/a?%74o%E2%80%8Bken=synthetic', 'Whiteboard-Importbezug: Box A (file source.ts)',
    'Whiteboard-Bezug: Sample (Datei relative.txt) → Target',
    'ghp_' + 's'.repeat(30), 'BLC1.' + 'x'.repeat(24), 'BLM1.' + 's'.repeat(20), 'Bear\u200ber synthetic',
    '-----BEGIN ' + 'PRIVATE KEY-----', 'Q:\\Projects\\Example', 'P:/private/project', '\\\\server\\shared\\file',
    '/home/' + 'fixture/private', '~/local-only', 'file:///local-only', 'data:image/png;base64,abc',
  ]) {
    store.updateCard({ id: primary.id, description: unsafe });
    const result = read();
    expect(result.blocked, unsafe).toBe(true);
    expect(result.blockedAt).toEqual({ area: 'card', index: 1 });
    expect(result.plan.cards).toHaveLength(1);
    expect(result.plan.cards[0]?.description).toBe('');
    expect(result.plan.cards[0]?.title).toBe('');
    expect(JSON.stringify(result)).not.toContain('exampleValue');
  }
  store.updateCard({ id: primary.id, description: 'Document the /start route at https://example.invalid/start. Keep labels short.' });
  expect(read().blocked).toBe(false);
  store.updateCard({ id: primary.id, nextStep: 'pwd=redacted', labels: ['secret=other'] });
  const result = read();
  expect(result.blocked).toBe(true);
  expect(JSON.stringify(result)).not.toMatch(/redacted|other/);
});

it('screens every free-text source including IDs supplied by checklist clients and does not expose a credential in an error', () => {
  const f = populated();
  const sensitive = 'apiKey=example';
  const cases: Array<[string, string, string, string]> = [
    ['project', 'UPDATE projects SET name=? WHERE id=?', sensitive, f.projectId],
    ['column', 'UPDATE columns SET name=? WHERE id=?', sensitive, f.columnId],
    ['card', 'UPDATE cards SET labels_json=? WHERE id=?', JSON.stringify([sensitive]), f.primary.id],
    ['card', 'UPDATE cards SET planning_area=? WHERE id=?', sensitive, f.primary.id],
    ['card', 'UPDATE cards SET next_step=? WHERE id=?', sensitive, f.primary.id],
    ['criterion', 'UPDATE card_acceptance_criteria SET text=? WHERE id=?', sensitive, f.criterion.id],
    ['idea', 'UPDATE ideas SET body=? WHERE id=?', sensitive, f.idea.id],
    ['section', 'UPDATE whiteboard_sections SET title=? WHERE id=?', sensitive, f.section.id],
    ['node', 'UPDATE whiteboard_nodes SET description=? WHERE id=?', sensitive, f.source.id],
    ['node', 'UPDATE whiteboard_nodes SET checklist_json=? WHERE id=?',
      JSON.stringify([{ id: 'check', text: sensitive, done: true }]), f.list.id],
    ['node', 'UPDATE whiteboard_nodes SET checklist_json=? WHERE id=?',
      JSON.stringify([{ id: 'github_pat_' + 'x'.repeat(32), text: 'Gate', done: true }]), f.list.id],
    ['line', 'UPDATE whiteboard_free_lines SET label=? WHERE id=?', sensitive, f.line.id],
    ['edge', 'UPDATE whiteboard_edges SET label=? WHERE id=?', sensitive, f.edge.id],
  ];
  for (const [area, query, value, id] of cases) {
    f.db.exec('SAVEPOINT sample');
    f.db.prepare(query).run(value, id);
    const result = f.read();
    expect(result.blockedAt?.area, query).toBe(area);
    expect(result.blockedAt?.index).toBeGreaterThan(0);
    expect(JSON.stringify(result)).not.toContain(sensitive);
    expect(JSON.stringify(result)).not.toContain('github_pat_');
    f.db.exec('ROLLBACK TO sample; RELEASE sample');
  }
  f.db.prepare('UPDATE cards SET labels_json=? WHERE id=?').run(sensitive, f.primary.id);
  expect(f.read).toThrowError(/^PLAN_INVALID$/);
});

it('rejects malformed or inconsistent data without discarding inconvenient graph entries', () => {
  const f = populated();
  const alternate = f.store.createProject({ name: 'Unrelated', path: f.root });
  const column = f.store.snapshot(alternate.id).columns[0]!;
  const foreign = f.store.createCard({ projectId: alternate.id, columnId: column.id, title: 'Unrelated', description: 'secret=example' });
  expect(f.read().blocked).toBe(false);
  const cases: [string, ...string[]][] = [
    ['UPDATE whiteboard_nodes SET checklist_json=? WHERE id=?', '[{"id":"a","text":"ok","done":1}]', f.list.id],
    ['UPDATE whiteboard_nodes SET checklist_json=? WHERE id=?', '{bad json}', f.list.id],
    ['UPDATE whiteboard_nodes SET card_id=? WHERE id=?', foreign.id, f.source.id],
    ['UPDATE whiteboard_edges SET plan_state=? WHERE id=?', 'accepted', f.draft.id],
    ['UPDATE whiteboard_edges SET project_id=? WHERE id=?', alternate.id, f.edge.id],
    ['UPDATE whiteboard_edge_cards SET card_id=? WHERE edge_id=?', foreign.id, f.edge.id],
    ['UPDATE whiteboard_edge_dependencies SET prerequisite_card_id=? WHERE edge_id=?', f.edgeTask.id, f.edge.id],
    ['UPDATE whiteboard_free_lines SET x2=x1, y2=y1 WHERE id=?', f.line.id],
    ['UPDATE ideas SET card_id=? WHERE id=?', foreign.id, f.idea.id],
    ['UPDATE cards SET column_id=? WHERE id=?', column.id, f.primary.id],
    ['UPDATE cards SET labels_json=? WHERE id=?', '["foo","FOO"]', f.primary.id],
    ['UPDATE cards SET planned_due_date=? WHERE id=?', '2027-02-29', f.primary.id],
    ['UPDATE cards SET archived_at=? WHERE id=?', 'invalid', f.prerequisite.id],
    ['UPDATE cards SET position=-1 WHERE id=?', f.primary.id],
    ['UPDATE columns SET name=? WHERE id=?', ' TO DO ', f.otherColumn],
    ['UPDATE card_acceptance_criteria SET id=? WHERE id=?', f.primary.id, f.criterion.id],
    ['INSERT INTO card_run_dependencies VALUES (?,?,?)', f.primary.id, foreign.id, f.primary.createdAt],
    ['INSERT INTO card_run_dependencies VALUES (?,?,?)', f.linked.id, f.primary.id, f.primary.createdAt],
    ['INSERT INTO card_run_dependencies VALUES (?,?,?)', f.primary.id, f.linked.id, f.primary.createdAt],
  ];
  for (const [query, ...values] of cases) {
    f.db.exec('SAVEPOINT sample');
    f.db.prepare(query).run(...values);
    expect(f.read, query).toThrowError(/^PLAN_INVALID$/);
    f.db.exec('ROLLBACK TO sample; RELEASE sample');
  }
  expect(() => snapshotTeamPlan(f.store, randomUUID())).toThrowError(/^PLAN_INVALID$/);
});

it('refuses active and outstanding work, isolates other projects and never starts, completes or cancels an operation', () => {
  const { root, store, db, projectId, primary, columnId, read } = fixture();
  const other = store.createProject({ name: 'Independent', path: root });
  const now = new Date().toISOString();
  const flow = randomUUID();
  db.prepare("INSERT INTO command_terminals (id,project_id,shell,state,started_at) VALUES (?,?,'terminal','running',?)")
    .run(randomUUID(), other.id, now);
  db.prepare('INSERT INTO workflows VALUES (?,?,?,?,?,?,?,?,?)').run(flow, projectId, 'Review', '[]', '[]', 'draft', 0, now, now);
  db.prepare("INSERT INTO project_queues (project_id,state,updated_at) VALUES (?,'off',?)").run(projectId, now);
  const agentId = db.prepare('SELECT id FROM agents ORDER BY id LIMIT 1').pluck().get() as string;
  const sessionId = randomUUID();
  db.prepare("INSERT INTO sessions (id,project_id,card_id,agent_id,state,started_at,output) VALUES (?,?,?,?,'exited',?,'secret=private')")
    .run(sessionId, projectId, primary.id, agentId, now);
  expect(read().blocked).toBe(false);
  const actions: [string, ...string[]][] = [
    ["UPDATE sessions SET state='running' WHERE id=?", sessionId],
    ["INSERT INTO command_terminals (id,project_id,shell,state,started_at) VALUES (?,?,'terminal','running',?)", randomUUID(), projectId, now],
    ["UPDATE workflows SET state='running' WHERE id=?", flow],
    ["UPDATE workflows SET state='paused' WHERE id=?", flow],
    ["INSERT INTO workflow_rounds(id,project_id,run_id,started_at,limits_json) VALUES (?,?,?,?,'{}')", randomUUID(), projectId, randomUUID(), now],
    ["UPDATE project_queues SET state='running' WHERE project_id=?", projectId],
    ["UPDATE project_queues SET state='paused',active_workflow_id=? WHERE project_id=?", flow, projectId],
    ["INSERT INTO queue_launch_retries VALUES (?,?,1,?,'error')", projectId, flow, now],
    ['INSERT INTO session_finalizations (session_id) VALUES (?)', sessionId],
    ['INSERT INTO session_auto_review_candidates (session_id,project_id,source_column_id,route_revision,card_updated_at,content_revision) VALUES (?,?,?,1,?,1)', sessionId, projectId, columnId, now],
  ];
  for (const [query, ...values] of actions) {
    db.exec('SAVEPOINT work');
    db.prepare(query).run(...values);
    const before = db.prepare('SELECT total_changes()').pluck().get();
    expect(read, query).toThrowError(/^PLAN_ACTIVE$/);
    expect(db.prepare('SELECT total_changes()').pluck().get()).toBe(before);
    db.exec('ROLLBACK TO work; RELEASE work');
  }
});

function workflowFixture() {
  const f = fixture();
  const { primary, create, projectId, store, columnId } = f;
  const left = create('Left'), right = create('Right'), join = create('Join'), free = create('Independent');
  const step = { columnId, role: null, requireApproval: false, instruction: 'private-local-step' };
  const task = (id: string, after: string[]) => ({ id, title: 'Private task', description: 'Private assignment', steps: [step], after });
  const plan = { name: 'Private route', tasks: [task('join', ['left', 'right']), task('left', ['root']),
    task('right', ['root']), task('root', []), task('free', [])] };
  const saved = saveWorkflowPlan(store, { projectId, plan, previous: null });
  setCardRunDependencies(store, { cardId: left.id, prerequisiteCardIds: [primary.id] });
  const cards = [join, left, right, primary, free];
  const apply = () => applyWorkflowPlan(store, { ...saved, requestId: 'private-activation', confirmReuse: true,
    reuseLinks: directWorkflowLinks(store, projectId, true),
    bindings: plan.tasks.map((item, index) => ({ taskId: item.id, card: store.card(cards[index]!.id) })) });
  return { ...f, left, right, join, free, apply };
}

it('keeps the complete unfinished order, deduplicates a borrowed card link and reads no workflow text or receipts', () => {
  const f = workflowFixture();
  const { db, projectId, store, primary, left, right, join } = f;
  const preview = f.read();
  expect(preview.workflow).toEqual({ templates: 1, order: [] });
  expect(preview.plan.dependencies).toEqual([{ childCardId: left.id, prerequisiteCardId: primary.id }]);
  f.apply();
  const engine = new WorkflowEngine(store, {} as SessionRunner);
  const finish = (cardId: string) => {
    const id = store.snapshot(projectId).workflows.find(item => item.cardIds[0] === cardId)!.id;
    expect(engine.setState({ id, state: 'running' }).pauseReason).toBe('manual');
    expect(engine.setState({ id, state: 'running' }).state).toBe('done');
  };
  finish(primary.id);
  finish(right.id);
  db.prepare("UPDATE workflow_plan_members SET instructions_json='local-only-invalid-json' WHERE run_id=?").run('private-activation');
  db.prepare("UPDATE workflow_plans SET plan_json='secret=local-only-invalid-json' WHERE project_id=?").run(projectId);
  db.pragma('query_only = ON');
  const snapshot = f.read();
  expect(snapshot.plan.dependencies).toHaveLength(4);
  expect(snapshot.plan.dependencies).toEqual(expect.arrayContaining([
    { childCardId: left.id, prerequisiteCardId: primary.id }, { childCardId: right.id, prerequisiteCardId: primary.id },
    { childCardId: join.id, prerequisiteCardId: left.id }, { childCardId: join.id, prerequisiteCardId: right.id },
  ]));
  const order = snapshot.plan.dependencies.map(row => row.childCardId + '/' + row.prerequisiteCardId);
  expect(order).toEqual([...order].sort());
  expect(snapshot.workflow!.order).toHaveLength(4);
  expect(snapshot.workflow!.order).toContainEqual({ first: 'Right · #' + right.id.slice(0, 6), next: 'Join · #' + join.id.slice(0, 6) });
  expect(JSON.stringify(snapshot)).not.toMatch(/local-only|private-activation|Private route|Private task|Private assignment/);
  expect(Object.keys(snapshot.plan)).toEqual(Object.keys(preview.plan));
  expect(snapshot.plan.version).toBe(1);
  db.pragma('query_only = OFF');
  store.updateCard({ id: right.id, title: 'password=local-only' });
  const blocked = f.read();
  expect(blocked.blocked).toBe(true);
  expect(blocked.workflow).toBeUndefined();
  expect(JSON.stringify(blocked)).not.toContain('local-only');
});

it('keeps the existing v1 bytes exactly when a local workflow borrows only existing links', () => {
  const { store, primary, projectId, create, read, columnId } = fixture();
  const next = create('Next');
  setCardRunDependencies(store, { cardId: next.id, prerequisiteCardIds: [primary.id] });
  const before = JSON.stringify(read().plan);
  const step = { role: null, columnId, requireApproval: false, instruction: 'private-local-step' };
  const task = { id: 'one', title: 'Private task', description: '', steps: [step], after: [] };
  const saved = saveWorkflowPlan(store, { projectId, previous: null, plan: { name: 'Private route',
    tasks: [task, { ...task, id: 'two', after: [task.id] }] } });
  applyWorkflowPlan(store, { ...saved, requestId: 'private-activation', confirmReuse: true,
    reuseLinks: directWorkflowLinks(store, projectId, true),
    bindings: [{ taskId: task.id, card: primary }, { taskId: 'two', card: store.card(next.id) }] });
  const snapshot = read();
  expect(snapshot.workflow?.order).toHaveLength(1);
  expect(JSON.stringify(snapshot.plan)).toBe(before);
});

it('keeps a board gate on its own edge when a plan requires the same pair', () => {
  const f = workflowFixture();
  f.apply();
  const { store, primary, right, projectId } = f;
  const node = (cardId: string, x: number) => createWhiteboardNode(store, { projectId, x, y: 1, title: 'Work',
    reference: { kind: 'card', cardId } });
  const source = node(primary.id, 0), target = node(right.id, 100);
  const edge = createWhiteboardEdge(store, { projectId, sourceId: source.id, targetId: target.id });
  f.db.prepare('INSERT INTO whiteboard_edge_dependencies (edge_id,child_card_id,prerequisite_card_id,created_at) VALUES (?,?,?,?)')
    .run(edge.id, right.id, primary.id, primary.createdAt);
  const snapshot = f.read();
  const pair = { childCardId: right.id, prerequisiteCardId: primary.id };
  expect(snapshot.plan.dependencies).not.toContainEqual(pair);
  expect(snapshot.plan.edges[0]?.runDependency).toEqual(pair);
  expect(snapshot.plan.dependencies).toHaveLength(3);
  expect(snapshot.workflow!.order).toHaveLength(4);
});

it('rejects broken, mismatched and cyclic plan inputs and a ninth mixed input instead of losing gates', () => {
  const f = workflowFixture();
  f.apply();
  const { db, read, primary, right, join } = f;
  const flow = (cardId: string) => db.prepare('SELECT workflow_id FROM workflow_plan_members WHERE card_id=?').pluck().get(cardId);
  const id = flow(primary.id);
  const insert = db.prepare('INSERT INTO card_run_dependencies VALUES (?,?,?)');
  const changes = [
    () => db.prepare('UPDATE workflow_plan_members SET after_json=? WHERE card_id=?').run(JSON.stringify([randomUUID()]), right.id),
    () => db.prepare('UPDATE workflow_plan_members SET after_json=? WHERE card_id=?').run(JSON.stringify([id, id]), right.id),
    () => db.prepare("UPDATE workflow_plan_members SET after_json='{}' WHERE card_id=?").run(right.id),
    () => db.prepare("UPDATE workflow_plan_members SET run_id='other' WHERE card_id=?").run(right.id),
    () => db.prepare("UPDATE workflows SET state='cancelled' WHERE id=?").run(id),
    () => db.prepare('UPDATE workflows SET card_ids_json=? WHERE id=?').run(JSON.stringify([right.id]), id),
    () => db.prepare('UPDATE workflow_plan_members SET after_json=? WHERE card_id=?').run(JSON.stringify([flow(join.id)]), primary.id),
    () => insert.run(primary.id, join.id, primary.createdAt),
    () => { for (let i = 0; i < 7; i++) insert.run(join.id, f.create('Another ' + i).id, primary.createdAt); },
  ];
  for (const change of changes) {
    db.exec('SAVEPOINT invalid');
    change();
    expect(read).toThrowError(/^PLAN_INVALID$/);
    db.exec('ROLLBACK TO invalid; RELEASE invalid');
    expect(read().plan.dependencies).toHaveLength(4);
  }
});

it('retains the ninth prerequisite locally and rejects the transfer when the combined dependency limit is exceeded', () => {
  const { db, primary, read, create } = fixture();
  for (let i = 0; i < 8; i++) db.prepare('INSERT INTO card_run_dependencies VALUES (?,?,?)')
    .run(primary.id, create('Earlier ' + i).id, primary.createdAt);
  expect(read().plan.dependencies).toHaveLength(8);
  db.prepare('INSERT INTO card_run_dependencies VALUES (?,?,?)').run(primary.id, create('Extra').id, primary.createdAt);
  expect(read).toThrowError(/^PLAN_INVALID$/);
  expect(db.prepare('SELECT COUNT(*) FROM card_run_dependencies').pluck().get()).toBe(9);
});

it('replaces local file links with a neutral label and never follows the linked path during preview', () => {
  const { store, db, projectId, read } = fixture();
  const item = createWhiteboardNode(store, { projectId, title: 'Source material', x: 1, y: 1 });
  db.prepare("UPDATE whiteboard_nodes SET reference_kind='file', folder_path=? WHERE id=?")
    .run('missing/local-only-folder/secret.md', item.id);
  const result = read();
  expect(result.blocked).toBe(false);
  expect(result.excluded.references).toBe(1);
  expect(result.plan.nodes[0]).toMatchObject({ id: item.id, title: '[Local attachment]', description: '', cardId: null, ideaId: null });
  expect(JSON.stringify(result.plan)).not.toContain('local-only-folder');
});

it('counts UTF-8 bytes including the receipt envelope and rejects oversized plans instead of truncating', () => {
  const { store, create, read, primary } = fixture();
  for (let i = 0; i < 23; i++) store.updateCard({ id: create('Booking ' + i).id, description: '界'.repeat(30_000) });
  const wireSize = () => Buffer.byteLength(JSON.stringify({ requestId: randomUUID(), digest: '0'.repeat(64), plan: read().plan }));
  const remaining = 2 * 1024 * 1024 - wireSize();
  expect(remaining).toBeGreaterThan(0);
  store.updateCard({ id: primary.id, description: 'x'.repeat(remaining) });
  expect(wireSize()).toBe(2 * 1024 * 1024);
  store.updateCard({ id: primary.id, description: 'x'.repeat(remaining + 1) });
  expect(read).toThrowError(/^PLAN_INVALID$/);
});

function boxes() {
  const f = fixture();
  const { store, projectId } = f;
  const box = (title: string, extra: object = {}) => createWhiteboardNode(store, { projectId, title, x: 10, y: 20, planState: 'draft', ...extra });
  const board = (title: string, boardId: string | null = null, extra: object = {}) =>
    createWhiteboardNode(store, { projectId, title, x: 300, y: 20, subBoard: true, boardId, ...extra });
  return { ...f, box, board };
}

/** Machine > Purse holds an approved box. Private sketches > Private corner holds drafts only. */
function nested() {
  const f = boxes();
  const { store, projectId, box, board } = f;
  const place = box('Entrance', { planState: 'accepted' });
  const machine = board('Machine'), purse = board('Purse', machine.id);
  const area = createWhiteboardSection(store, { projectId, title: 'Coins', x: 0, y: 0, boardId: purse.id });
  const slot = box('Coin slot', { planState: 'accepted', boardId: purse.id, sectionId: area.id });
  const sketches = board('Private sketches'), inner = board('Private corner', sketches.id);
  const idea = box('Private lamp', { boardId: inner.id }), other = box('Private lid', { boardId: inner.id });
  const edge = createWhiteboardEdge(store, { projectId, sourceId: idea.id, targetId: other.id, planState: 'draft', label: 'Private cable' });
  const section = createWhiteboardSection(store, { projectId, title: 'Private area', x: 0, y: 0, boardId: sketches.id });
  const line = createWhiteboardFreeLine(store, { projectId, x1: 0, y1: 0, x2: 90, y2: 0, label: 'Private line', boardId: sketches.id });
  const read = (includeIds: string[] = [], recovering = false) => snapshotTeamPlan(store, projectId, { includeIds, recovering }, true);
  return { ...f, place, machine, purse, area, slot, sketches, inner, idea, other, edge, section, line, read };
}

it('refuses sub-boards for a server that does not know levels, and keeps the v1 bytes without them', () => {
  const { store, db, projectId } = nested();
  for (const selection of [undefined, { includeIds: [] }]) expect(() => snapshotTeamPlan(store, projectId, selection)).toThrow('PLAN_SUBBOARDS');
  db.prepare('DELETE FROM whiteboard_nodes WHERE is_board = 1').run();
  for (const selection of [undefined, { includeIds: [] }]) {
    const flat = snapshotTeamPlan(store, projectId, selection), same = snapshotTeamPlan(store, projectId, selection, true);
    expect(JSON.stringify(same)).toBe(JSON.stringify(flat));
    expect(flat.plan.version).toBe(1);
    expect(JSON.stringify(flat)).not.toMatch(/boardId|subBoard/);
  }
});

it('carries every level of the complete plan', () => {
  const { store, projectId, place, machine, purse, area, slot, sketches, inner, idea, other, section, line, edge } = nested();
  const { plan } = snapshotTeamPlan(store, projectId, undefined, true);
  expect(plan.version).toBe(2);
  expect(Object.fromEntries(plan.nodes.map(node => [node.id, [node.boardId, node.subBoard]]))).toEqual({
    [place.id]: [null, false], [machine.id]: [null, true], [purse.id]: [machine.id, true], [slot.id]: [purse.id, false],
    [sketches.id]: [null, true], [inner.id]: [sketches.id, true], [idea.id]: [inner.id, false], [other.id]: [inner.id, false] });
  expect(plan.sections).toMatchObject([{ id: area.id, boardId: purse.id }, { id: section.id, boardId: sketches.id }]);
  expect(plan.lines).toMatchObject([{ id: line.id, boardId: sketches.id }]);
  expect(plan.edges).toMatchObject([{ id: edge.id }]);
});

it('takes a sub-board along for the approved work in it and asks about every other one', () => {
  const f = nested();
  const { plan, choices } = f.read();
  expect(plan.nodes.map(node => node.title)).toEqual(['Entrance', 'Machine', 'Purse', 'Coin slot']);
  expect(plan.sections.map(section => section.title)).toEqual(['Coins']);
  expect([plan.edges, plan.lines]).toEqual([[], []]);
  expect(JSON.stringify(plan)).not.toContain('Private');
  const outer = ['Private sketches'], both = ['Private sketches', 'Private corner'];
  expect(choices).toEqual([
    { id: f.sketches.id, kind: 'board', title: 'Private sketches', selected: false },
    { id: f.inner.id, kind: 'board', title: 'Private corner', selected: false, path: outer, requires: [f.sketches.id] },
    { id: f.section.id, kind: 'section', title: 'Private area', selected: false, path: outer, requires: [f.sketches.id] },
    { id: f.idea.id, kind: 'node', title: 'Private lamp', selected: false, path: both, requires: [f.inner.id] },
    { id: f.other.id, kind: 'node', title: 'Private lid', selected: false, path: both, requires: [f.inner.id] },
    { id: f.edge.id, kind: 'edge', title: 'Private cable', selected: false, path: both, requires: [f.idea.id, f.other.id], endpoints: ['Private lamp', 'Private lid'] },
    { id: f.line.id, kind: 'line', title: 'Private line', selected: false, path: outer, requires: [f.sketches.id] },
  ]);
});

it('lets a draft into the plan only together with the sub-boards above it', () => {
  const f = nested();
  for (const ids of [[f.idea.id], [f.inner.id], [f.inner.id, f.idea.id], [f.sketches.id, f.idea.id], [f.section.id], [f.line.id]])
    expect(() => f.read(ids)).toThrow('PLAN_INVALID');
  const { plan } = f.read([f.sketches.id, f.inner.id, f.idea.id, f.line.id]);
  expect(plan.nodes.map(node => node.title)).toEqual(['Entrance', 'Machine', 'Purse', 'Coin slot', 'Private sketches', 'Private corner', 'Private lamp']);
  expect(plan.lines).toMatchObject([{ boardId: f.sketches.id }]);
  expect(f.read([f.sketches.id]).plan.nodes.at(-1)).toMatchObject({ title: 'Private sketches', boardId: null, subBoard: true });
  // A transfer that is still open must stay readable after the person changed the board.
  expect(f.read([f.inner.id, f.idea.id, f.line.id], true).plan.nodes.map(node => node.title)).toEqual(['Entrance', 'Machine', 'Purse', 'Coin slot']);
});

it('stays a flat v1 plan while every sub-board stays on this device', () => {
  const { store, projectId, box, board } = boxes();
  const place = box('Entrance', { planState: 'accepted' });
  const flat = snapshotTeamPlan(store, projectId, { includeIds: [] }, true).plan;
  const area = createWhiteboardSection(store, { projectId, title: 'Private area', x: 0, y: 0 });
  // An accepted box fixes its area. A sub-board that stays on this device does not.
  board('Private sketches', null, { sectionId: area.id });
  const { plan, choices } = snapshotTeamPlan(store, projectId, { includeIds: [] }, true);
  expect(JSON.stringify(plan)).toBe(JSON.stringify(flat));
  expect(plan.nodes.map(node => node.id)).toEqual([place.id]);
  expect(choices?.map(choice => choice.kind)).toEqual(['board', 'section']);
});

it('counts a connected sub-board as part of the approved plan', () => {
  const { store, projectId, box, board } = boxes();
  const place = box('Entrance', { planState: 'accepted' }), machine = board('Machine');
  const edge = createWhiteboardEdge(store, { projectId, sourceId: place.id, targetId: machine.id });
  const { plan, choices } = snapshotTeamPlan(store, projectId, { includeIds: [] }, true);
  expect(plan.nodes.map(node => node.title)).toEqual(['Entrance', 'Machine']);
  expect(plan.edges.map(item => item.id)).toEqual([edge.id]);
  expect(choices).toEqual([]);
});

it('never names a sensitive sub-board that stays on this device', () => {
  const f = nested();
  f.db.prepare("UPDATE whiteboard_nodes SET title = 'password=synthetic-fixture' WHERE id = ?").run(f.sketches.id);
  const open = f.read();
  expect(open.blocked).toBe(false);
  expect(JSON.stringify(open)).not.toContain('synthetic-fixture');
  expect(open.choices?.slice(0, 2)).toMatchObject([{ id: f.sketches.id, title: '', withheld: true }, { id: f.inner.id, path: [''] }]);
  const chosen = f.read([f.sketches.id]);
  expect(chosen).toMatchObject({ blocked: true, blockedAt: { area: 'node' } });
  expect(JSON.stringify(chosen)).not.toMatch(/synthetic-fixture|Private/);
});

it('refuses levels that do not lead back to the main board or are crossed', () => {
  for (const change of [
    (f: ReturnType<typeof nested>) => f.db.prepare('UPDATE whiteboard_nodes SET board_id = ? WHERE id = ?').run(f.purse.id, f.machine.id),
    (f: ReturnType<typeof nested>) => f.db.prepare('UPDATE whiteboard_nodes SET board_id = ? WHERE id = ?').run(f.slot.id, f.idea.id),
    (f: ReturnType<typeof nested>) => f.db.prepare('UPDATE whiteboard_nodes SET board_id = NULL WHERE id = ?').run(f.idea.id),
    (f: ReturnType<typeof nested>) => f.db.prepare('UPDATE whiteboard_sections SET board_id = NULL WHERE id = ?').run(f.area.id),
    (f: ReturnType<typeof nested>) => f.db.prepare("UPDATE whiteboard_nodes SET shape = 'step', visual_kind = NULL WHERE id = ?").run(f.machine.id),
  ]) {
    const f = nested();
    change(f);
    expect(() => f.read()).toThrow('PLAN_INVALID');
  }
});

it('keeps a sub-board that an app without levels has renamed', () => {
  const f = nested();
  f.db.prepare("UPDATE whiteboard_nodes SET title = title || ' 2', plan_state = 'draft' WHERE is_board = 1").run();
  const { plan, choices } = f.read();
  expect(plan.nodes.map(node => [node.title, node.planState])).toEqual([['Entrance', 'accepted'], ['Machine 2', 'accepted'],
    ['Purse 2', 'accepted'], ['Coin slot', 'accepted']]);
  expect(choices?.filter(choice => choice.kind === 'board').map(choice => choice.title)).toEqual(['Private sketches 2', 'Private corner 2']);
});
