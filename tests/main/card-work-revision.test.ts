import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { cardMetadataFingerprint, setAgentCardMetadataEnabled, updateAgentCardMetadata } from '../../src/main/agent-card-metadata';
import { apiContractOverview, bindCardApiContract, previewApiContract, saveApiContract } from '../../src/main/api-contract';
import { createCardCriterion, deleteCardCriterion, updateCardCriterion } from '../../src/main/card-acceptance';
import { releaseCardWaits } from '../../src/main/card-waits';
import { fitsCard } from '../../src/main/card-work-revision';
import { assignDevAccount, createDevAccount, devAccountOverview } from '../../src/main/dev-account';
import { approveCardDependency, cardRunGate, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { changeTeamRunOrder } from '../../src/main/team-run-order';
import { teamWorkflowPlans } from '../../src/main/team-workflow-plan';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { confirmWhiteboardEdgeDependency, createWhiteboardEdge, createWhiteboardNode, deleteWhiteboardEdge,
  previewWhiteboardEdgeDependency } from '../../src/main/whiteboard';
import { linkWorkflowCards } from '../../src/main/workflow-card-link';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';

/** What lets the next card start: a finished route, a check somebody accepted, or the word of a person. */
type Proof = 'workflow' | 'approved' | 'released';

/** No agent starts here, its runs are only written down. */
function railway() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-work-revision-')), file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const projectId = store.createProject({ name: 'Railway', path: root }).id;
  const column = (name: string) => store.snapshot(projectId).columns.find(item => item.name === name)!.id;
  const agentId = store.saveAgent({ name: 'Fake', kind: 'custom', command: process.execPath, args: ['{prompt}'], role: 'coding', model: null, enabled: true }).id;
  /** Every change starts from the same finished card. */
  const outcomes = (changes: Record<string, () => unknown>, read: () => unknown) => Object.fromEntries(Object.entries(changes).map(([name, change]) => {
    store.db.exec('BEGIN');
    try { change(); return [name, read()]; } finally { store.db.exec('ROLLBACK'); }
  }));
  return { get store() { return store; }, projectId, column, agentId, outcomes,
    reopen: (earlier: string) => { store.db.exec(earlier); store.close(); store = new StudioStore(file); } };
}

/** A finished card and one that waits for it. The finished one had to wait for two others itself before it ran. */
function waiting(proof: Proof, during?: (store: StudioStore, cardId: string, sessionId: string) => void) {
  const base = railway(), { store, projectId, column, agentId, outcomes } = base;
  const card = (title: string, stage: string) => store.createCard({ projectId, columnId: column(stage), title, description: 'One stop' }).id;
  const revision = (id: string) => store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(id) as number;
  const release = (id: string, waits: string) => releaseCardWaits(store, { prerequisiteCardId: id, revision: revision(id), cardIds: [waits], released: true });
  const stage = proof === 'released' ? 'Done' : 'Executing';
  const plan = card('Plan', 'Done'), signal = card('Signal', 'Done'), bridge = card('Bridge', stage), first = card('Track', stage), next = card('Train', 'To Do');
  const criterionId = createCardCriterion(store, { cardId: first, text: 'The train stops once' })[0]!.id;
  const boxes = new Map<string, string>();
  const box = (cardId: string) => {
    if (!boxes.has(cardId)) boxes.set(cardId, createWhiteboardNode(store, { projectId, title: 'Box', x: boxes.size * 260, y: 0, reference: { kind: 'card', cardId } }).id);
    return boxes.get(cardId)!;
  };
  /** A line on the whiteboard that a person turned into a start condition. */
  const draw = (before: string, cardId: string) => {
    const line = createWhiteboardEdge(store, { projectId, sourceId: box(before), targetId: box(cardId), label: '' });
    const choice = { projectId, edgeId: line.id, direction: 'source-before-target' as const };
    confirmWhiteboardEdgeDependency(store, { ...choice, previewToken: previewWhiteboardEdgeDependency(store, choice).previewToken });
    return line;
  };
  setCardRunDependencies(store, { cardId: first, prerequisiteCardIds: [plan] });
  const line = draw(signal, first);
  for (const id of [plan, signal]) release(id, first);
  setCardRunDependencies(store, { cardId: next, prerequisiteCardIds: [first] });
  const status = () => cardRunGate(base.store, next).dependencies[0]!.status;
  expect(status()).toBe('blocked');
  if (proof === 'released') release(first, next);
  else {
    const flow = proof === 'workflow' ? store.createWorkflow({ projectId, name: 'Route', cardIds: [first],
      steps: [{ id: 'step', columnId: column(stage), agentId, requireApproval: false }] }) : null;
    if (flow) { store.setWorkflowState(flow.id, 'running'); store.ensureWorkflowProgress(flow.id, 0, [first]); }
    const run = reserveCardSession(store, { cardId: first, agentId });
    if (flow) store.beginWorkflowCard(flow.id, 0, first, run.id);
    during?.(store, first, run.id);
    store.finishSession(run.id, 'exited', 0);
    if (flow) { store.finishWorkflowCard(run.id, true); store.advanceWorkflow(flow.id); }
    else {
      const qaReportId = randomUUID(), at = '2099-01-01T00:00:00.000Z';
      store.db.prepare(`INSERT INTO card_qa_reports (id, card_id, project_id, requested_url, final_url, started_at, ended_at, status, diagnostics_json, content_revision)
        VALUES (?, ?, ?, 'http://127.0.0.1:5181', 'http://127.0.0.1:5181', ?, ?, 'passed', '[]', ?)`).run(qaReportId, first, projectId, at, at, revision(first));
      approveCardDependency(store, { cardId: next, qaReportId, note: 'The track is usable.' });
    }
  }
  const after = (changes: Record<string, () => unknown>, read: () => unknown = status) => outcomes({ nothing: () => undefined, ...changes }, read);
  /** The result itself. The next card can also wait for another reason. */
  const fits = () => !!store.db.prepare(`SELECT ${fitsCard('run')} FROM session_card_revisions run WHERE card_id = ?`).pluck().get(first);
  const seen = (id: string) => ({ id, updatedAt: store.card(id).updatedAt });
  return { get store() { return base.store; }, projectId, plan, bridge, first, line, draw, seen, criterionId, revision, status, fits, after, reopen: base.reopen };
}

/** The same project with a team on this device. The owner orders its cards. */
function crew(store: StudioStore, projectId: string, revision: (id: string) => number) {
  const { workspaceId, owner, credential } = createTeamWorkspace(store.db, { workspaceName: 'Crew', ownerName: 'Owner', projectId });
  const scope = { workspaceId, projectId, expectedMemberId: owner.id }, once = () => ({ mutationId: randomUUID(), confirmed: true as const });
  return {
    order: (action: 'add' | 'remove', cardId: string, before: string) => changeTeamRunOrder(store, credential, { ...scope, ...once(), action,
      childCardId: cardId, prerequisiteCardId: before, expectedChildRevision: revision(cardId), expectedPrerequisiteRevision: revision(before) }),
    plan: (columnId: string, ...cardIds: string[]) => {
      const run = (operation: object) => teamWorkflowPlans(store, credential, { ...scope, operation: { ...once(), ...operation } }).selected!;
      const ids = cardIds.map(() => randomUUID());
      const source = run({ action: 'save', previous: null, plan: { name: 'Line', tasks: ids.map((id, i) => ({ id, title: 'Part', description: '', after: ids.slice(0, i),
        steps: [{ columnId, role: 'design', requireApproval: true, instruction: 'Check the part' }] })) } });
      run({ action: 'apply', source, columnId, bindings: cardIds.map(cardId => ({ cardId, revision: revision(cardId) })) });
    },
  };
}

it.each<Proof>(['workflow', 'approved', 'released'])('lets the next card start after the finished one was only sorted (%s)', proof => {
  const { store, projectId, line, first: id, after } = waiting(proof);
  expect(after({
    label: () => store.updateCard({ id, labels: ['checked'] }),
    priority: () => store.updateCard({ id, priority: 'high' }),
    area: () => store.updateCard({ id, planningArea: 'Timetable' }),
    date: () => store.updateCard({ id, plannedDueDate: '2027-01-08' }),
    place: () => store.reorderCard({ id, direction: 'up' }),
    archive: () => { store.setCardArchived({ id, archived: true }); store.setCardArchived({ id, archived: false }); },
    unchosen: () => setCardRunDependencies(store, { cardId: id, prerequisiteCardIds: [] }),
    undrawn: () => deleteWhiteboardEdge(store, { projectId, id: line.id, expectedUpdatedAt: line.updatedAt, confirmDependencyRemoval: true }),
  })).toEqual({ nothing: proof, label: proof, priority: proof, area: proof, date: proof, place: proof, archive: proof, unchosen: proof, undrawn: proof });
});

it('keeps the result of an agent that sorted its own card during the run', () => {
  const sorted = waiting('workflow', (store, cardId, sessionId) => {
    setAgentCardMetadataEnabled(store, { projectId: store.card(cardId).projectId, enabled: true });
    updateAgentCardMetadata(store, { sessionId, requestId: randomUUID(), expectedFingerprint: cardMetadataFingerprint(store.card(cardId)),
      priority: 'high', labels: ['on time'], reason: 'The train leaves today.' });
  });
  expect(sorted.store.card(sorted.first)).toMatchObject({ priority: 'high', labels: ['on time'] });
  expect(sorted.status()).toBe('workflow');
});

it('does not take the result for a task that changed while its agent worked', () => {
  expect(waiting('workflow', (store, id) => store.updateCard({ id, description: 'Two stops' })).status()).toBe('blocked');
});

it('waits again whichever way the finished card was made to wait for another one', () => {
  const { store, projectId, plan, bridge, first, draw, seen, revision, fits, after } = waiting('workflow');
  expect(after({
    chosen: () => setCardRunDependencies(store, { cardId: first, prerequisiteCardIds: [plan, bridge] }),
    drawn: () => draw(bridge, first),
    linked: () => linkWorkflowCards(store, { projectId, first: seen(bridge), next: seen(first), confirmed: true }),
    arranged: () => projectPlanningData(store, projectId, { action: 'apply', confirmed: true, reorder: false,
      digest: projectPlanningData(store, projectId, { action: 'read' }).digest, edits: [{ id: first, priority: 'none', after: [bridge] }] }),
    arrangedWithPriority: () => projectPlanningData(store, projectId, { action: 'apply', confirmed: true, reorder: false,
      digest: projectPlanningData(store, projectId, { action: 'read' }).digest, edits: [{ id: first, priority: 'high', after: [bridge] }] }),
    onlyPriority: () => projectPlanningData(store, projectId, { action: 'apply', confirmed: true, reorder: false,
      digest: projectPlanningData(store, projectId, { action: 'read' }).digest, edits: [{ id: first, priority: 'high', after: [] }] }),
    unlinked: () => linkWorkflowCards(store, { projectId, first: seen(plan), next: seen(first), confirmed: true, remove: { revision: revision(first) } }),
  })).toEqual({ nothing: 'workflow', chosen: 'blocked', drawn: 'blocked', linked: 'blocked', arranged: 'blocked', arrangedWithPriority: 'blocked',
    onlyPriority: 'workflow', unlinked: 'workflow' });
  const team = crew(store, projectId, revision), { columnId } = store.card(first);
  expect(after({
    ordered: () => team.order('add', first, bridge),
    planned: () => team.plan(columnId, bridge, first),
    plannedWithoutLink: () => team.plan(columnId, first),
    unordered: () => team.order('remove', first, plan),
  }, fits)).toEqual({ nothing: true, ordered: false, planned: false, plannedWithoutLink: true, unordered: true });
});

it.each<Proof>(['workflow', 'approved', 'released'])('waits again when the finished card asks for something else (%s)', proof => {
  const { store, projectId, first: id, criterionId, after } = waiting(proof), cardId = id;
  const draft = { method: 'GET' as const, path: '/api/stops', response: 'array' as const, fields: [{ name: 'id', type: 'string' as const, required: true }],
    error: { status: 404, code: 'NOT_FOUND', message: 'No stop' } };
  const { fingerprint, expectedLatestRevision } = previewApiContract(store, { projectId, draft });
  saveApiContract(store, { projectId, draft, fingerprint, expectedLatestRevision });
  const account = createDevAccount(store, { projectId, service: 'Railway', environment: 'local', role: 'admin', subject: 'synthetic', probePath: '/api/me' });
  const changes = {
    title: () => store.updateCard({ id, title: 'Track with two stops' }),
    description: () => store.updateCard({ id, description: 'Two stops' }),
    step: () => store.updateCard({ id, nextStep: 'Add the second stop' }),
    wireframe: () => store.updateCard({ id, wireframeRequired: true }),
    criterion: () => createCardCriterion(store, { cardId, text: 'The train stops twice' }),
    otherCriterion: () => updateCardCriterion(store, { cardId, criterionId, text: 'The train stops twice' }),
    lessCriteria: () => deleteCardCriterion(store, { cardId, criterionId }),
    contract: () => bindCardApiContract(store, { projectId, cardId, revision: 1, expectedContentRevision: apiContractOverview(store, projectId).cardRevisions[cardId]! }),
    account: () => assignDevAccount(store, { projectId, cardId, accountId: account.id, expectedCardRevision: devAccountOverview(store, { projectId, cardId }).cardRevision }),
    // Sorting the card afterwards does not make the old result fit again.
    sortedAfterwards: () => { store.updateCard({ id, title: 'Track with two stops' }); store.updateCard({ id, labels: ['checked'] }); },
  };
  expect(after(changes)).toEqual({ nothing: proof, ...Object.fromEntries(Object.keys(changes).map(name => [name, 'blocked'])) });
});

it('starts the next task of a plan after the finished one was only sorted, and not after its work changed', () => {
  const { store, projectId, column, agentId, outcomes } = railway();
  const steps = [{ columnId: column('Executing'), agentId, role: 'coding' as const, instruction: 'Build the part', requireApproval: false }];
  const plan = saveWorkflowPlan(store, { projectId, previous: null, plan: { name: 'Line', tasks: [
    { id: 'track', title: 'Track', description: 'One stop', after: [], steps }, { id: 'train', title: 'Train', description: '', after: ['track'], steps }] } });
  applyWorkflowPlan(store, { ...plan, requestId: 'line', bindings: ['track', 'train'].map(taskId => ({ taskId, card: null })) });
  const flow = (task: string) => store.snapshot(projectId).workflows.find(item => item.plan?.task === task)!;
  const id = flow('Track').cardIds[0]!, next = flow('Train').cardIds[0]!;
  const start = () => {
    try { reserveCardSession(store, { cardId: next, agentId }); return 'starts'; } catch (error) { return (error as Error).message; }
  };
  store.setWorkflowState(flow('Track').id, 'running');
  store.ensureWorkflowProgress(flow('Track').id, 0, [id]);
  const run = reserveCardSession(store, { cardId: id, agentId });
  store.beginWorkflowCard(flow('Track').id, 0, id, run.id);
  store.finishSession(run.id, 'exited', 0);
  store.finishWorkflowCard(run.id, true);
  expect(store.advanceWorkflow(flow('Track').id).state).toBe('done');
  const reason = expect.stringContaining('Prüfe den aktuellen Abschluss');
  expect(outcomes({
    nothing: () => undefined,
    label: () => store.updateCard({ id, labels: ['checked'] }),
    priority: () => store.updateCard({ id, priority: 'high' }),
    description: () => store.updateCard({ id, description: 'Two stops' }),
    criterion: () => createCardCriterion(store, { cardId: id, text: 'The train stops twice' }),
  }, start)).toEqual({ nothing: 'starts', label: 'starts', priority: 'starts', description: reason, criterion: reason });
});

/** How the version before this one counted: every edit alike. */
const EARLIER = `DROP TRIGGER card_content_revision_update; DROP TRIGGER card_criterion_revision_insert;
  DROP TRIGGER card_criterion_revision_update; DROP TRIGGER card_criterion_revision_delete;
  CREATE TRIGGER card_content_revision_update AFTER UPDATE OF title, description, priority, labels_json, wireframe_required, planning_area, next_step ON cards
    WHEN OLD.title <> NEW.title OR OLD.description <> NEW.description OR OLD.priority <> NEW.priority
      OR OLD.labels_json <> NEW.labels_json OR OLD.wireframe_required <> NEW.wireframe_required
      OR OLD.planning_area IS NOT NEW.planning_area OR OLD.next_step IS NOT NEW.next_step
    BEGIN UPDATE cards SET content_revision = OLD.content_revision + 1 WHERE id = NEW.id; END;`;

it.each([
  ['never knew the difference', EARLIER + 'ALTER TABLE cards DROP COLUMN work_revision;'],
  ['went back to an earlier version for a while', EARLIER],
])('takes nothing as finished on its own in a database that %s', (_name, earlier) => {
  const edited = waiting('workflow'), untouched = waiting('workflow');
  edited.reopen(`${earlier} UPDATE cards SET title = 'Track with two stops' WHERE id = '${edited.first}';`);
  expect(edited.status()).toBe('blocked');
  edited.store.updateCard({ id: edited.first, labels: ['checked'] });
  expect(edited.status()).toBe('blocked');
  untouched.reopen(earlier);
  expect(untouched.status()).toBe('workflow');
  untouched.store.updateCard({ id: untouched.first, labels: ['checked'] });
  expect(untouched.status()).toBe('workflow');
  untouched.store.updateCard({ id: untouched.first, description: 'Two stops' });
  expect(untouched.status()).toBe('blocked');
});
