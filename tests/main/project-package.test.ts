import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyWorkflowPlan, deleteWorkflowPlan, saveWorkflowPlan, workflowPlans } from '../../src/main/workflow-plan';
import { directWorkflowLinks } from '../../src/main/workflow-card-link';
import { WorkflowEngine } from '../../src/main/workflows';
import { DONE_MARKER, type SessionRunner } from '../../src/main/cli';
import { cardRunGate, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import type { WorkflowPlanStep } from '../../src/shared/workflow-plan';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localCardTrash } from '../../src/main/card-trash';
import { trashRequest } from '../../src/shared/card-trash';
import { StudioStore } from '../../src/main/store';
import { cardCriteria, createCardCriterion } from '../../src/main/card-acceptance';
import { parseProjectPackage, PROJECT_PACKAGE_LIMIT } from '../../src/main/project-package';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'jarvis-studio-package-'));
  const source = mkdtempSync(join(tmpdir(), 'jarvis-studio-package-source-'));
  const target = mkdtempSync(join(tmpdir(), 'jarvis-studio-package-target-'));
  roots.push(root, source, target);
  const dbPath = join(root, 'studio.sqlite');
  const store = new StudioStore(dbPath);
  const project = store.createProject({ name: 'Synthetic', path: source });
  return { store, dbPath, project, target };
}

describe('project package', () => {
  it('round-trips board, notes and workflow structure as a new, inert project', () => {
    const { store, dbPath, project, target } = fixture();
    const columns = store.snapshot(project.id).columns;
    const codex = store.agents().find((item) => item.kind === 'codex')!;
    store.updateColumn({ id: columns[1]!.id, autoStart: true, agentId: codex.id, model: 'gpt-6.1', effort: 'high', tint: 'lilac' });
    const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Synthetic task', description: 'Keep details', priority: 'urgent', labels: ['release'] });
    createCardCriterion(store, { cardId: card.id, text: 'Keyboard path works' });
    createCardCriterion(store, { cardId: card.id, text: 'Error state is visible' });
    const privateFile = join(project.path, 'private-attachment-sentinel.txt');
    writeFileSync(privateFile, 'private fixture content');
    store.addCardAttachments(card.id, [privateFile]);
    const second = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Archive me' });
    store.setCardArchived({ id: second.id, archived: true });
    store.saveNote({ projectId: project.id, title: 'Decision', body: 'Keep this note', tags: ['design'], links: ['Later'] });
    store.createWorkflow({ projectId: project.id, name: 'Route', cardIds: [card.id], steps: [{ id: 'step', columnId: columns[1]!.id, agentId: codex.id, requireApproval: false }] });
    const original = store.snapshot(project.id);
    const json = JSON.stringify(store.exportProjectPackage(project.id));
    const parsed = parseProjectPackage(json);
    expect(parsed.version).toBe(3);
    expect(parsed).toMatchObject({ name: 'Synthetic', columns: expect.any(Array), cards: expect.any(Array), notes: expect.any(Array), workflows: expect.any(Array) });
    expect(parsed.cards.find((item) => item.id === card.id)?.criteria).toEqual(['Keyboard path works', 'Error state is visible']);
    expect(json).not.toContain(sourcePath(original.project.path));
    expect(json).not.toContain('private-attachment-sentinel');
    expect(json).not.toContain('private fixture content');
    expect(json).not.toContain('gpt-6.1');
    const imported = store.importProjectPackage({ name: 'Imported', path: target, json });
    expect(imported.id).not.toBe(project.id);
    const restored = store.snapshot(imported.id);
    expect(restored.columns).toHaveLength(columns.length);
    expect(restored.columns.every((item) => !item.autoStart && item.agentId === null && item.model === null && item.effort === null)).toBe(true);
    expect(restored.columns.find((item) => item.name === columns[1]!.name)?.tint).toBe('lilac');
    expect(restored.cards.map((item) => [item.title, item.description, item.priority, item.labels, Boolean(item.archivedAt)])).toEqual(original.cards.map((item) => [item.title, item.description, item.priority, item.labels, Boolean(item.archivedAt)]));
    expect(restored.cards.every((item) => item.projectId === imported.id && !original.cards.some((old) => old.id === item.id))).toBe(true);
    expect(cardCriteria(store, restored.cards.find((item) => item.title === card.title)!.id).map((item) => [item.text, item.evidence.length]))
      .toEqual([['Keyboard path works', 0], ['Error state is visible', 0]]);
    expect(restored.notes.map((item) => [item.title, item.body, item.tags, item.links])).toEqual(original.notes.map((item) => [item.title, item.body, item.tags, item.links]));
    expect(restored.workflows).toHaveLength(1);
    expect(restored.workflows[0]).toMatchObject({ name: 'Route', state: 'draft', currentStep: 0 });
    expect(restored.workflows[0]?.steps[0]).toMatchObject({ agentId: null, requireApproval: true });
    expect(restored.workflows[0]?.cardIds).toEqual([restored.cards.find((item) => item.title === card.title)?.id]);
    expect(restored.queue.state).toBe('off');
    expect(restored.sessions).toEqual([]);
    store.close();
    const reopened = new StudioStore(dbPath);
    expect(reopened.snapshot(imported.id).cards).toHaveLength(2);
    expect(cardCriteria(reopened, restored.cards.find((item) => item.title === card.title)!.id).map((item) => item.text))
      .toEqual(['Keyboard path works', 'Error state is visible']);
    expect(reopened.snapshot(project.id).cards).toHaveLength(2);
    reopened.close();
  });

  it('restores a fork and join as one unassigned template and real gates until explicit profile and link review', () => {
    const { store, dbPath, project, target } = fixture();
    let db = store;
    try {
      const [todo, active] = db.snapshot(project.id).columns;
      const agent = db.saveAgent({ kind: 'custom', name: 'Private profile', model: 'private-model', role: 'coding',
        enabled: true, command: 'private-launcher', args: ['--private={prompt}'] });
      const manual: WorkflowPlanStep = { columnId: todo!.id, role: null, requireApproval: false, instruction: 'Sign off' };
      const build: WorkflowPlanStep = { columnId: active!.id, role: 'coding', agentId: agent.id, requireApproval: false,
        instruction: 'Build the sample page', useWorktree: true };
      const task = (id: string, after: string[], steps = [manual]) => ({ id: 'local-' + id, title: id, description: '',
        steps, after: after.map(name => 'local-' + name) });
      const plan = { name: 'Page review', tasks: [task('Join', ['Left', 'Right']), task('Start', [], [build, manual]),
        task('Left', ['Start']), task('Right', ['Start']), task('Independent', [])] };
      const saved = saveWorkflowPlan(db, { projectId: project.id, plan, previous: null });
      const requestId = 'private-run';
      applyWorkflowPlan(db, { ...saved, requestId, bindings: saved.tasks.map(item => ({ taskId: item.id, card: null })) });
      const source = db.snapshot(project.id);
      const exported = db.exportProjectPackage(project.id);
      const json = JSON.stringify(exported);
      expect(exported).toMatchObject({ version: 3, workflows: [], templates: [{ plan: { name: plan.name } }] });
      expect(exported.links).toHaveLength(4);
      expect(exported.templates[0]?.plan.tasks[1]?.steps[0]).toMatchObject({ unassigned: true, role: 'coding', instruction: build.instruction });
      for (const secret of [saved.id, requestId, project.id, sourcePath(project.path), agent.id, agent.name, agent.command,
        agent.model!, 'agentId', 'useWorktree', 'local-Join', 'private=', ...source.workflows.map(row => row.id)])
        expect(json).not.toContain(secret);
      const projectId = db.importProjectPackage({ name: 'Copy', path: target, json }).id;
      db.close();
      db = new StudioStore(dbPath);
      const snapshot = db.snapshot(projectId);
      expect(snapshot).toMatchObject({ sessions: [], workflows: [], queue: { state: 'off' } });
      expect(snapshot.cards).toHaveLength(5);
      const card = (title: string) => snapshot.cards.find(item => item.title === title)!;
      const [draft] = workflowPlans(db, projectId);
      expect(draft!.profileReviewRequired).toBe(true);
      expect(draft!.tasks[1]!.steps[0]!.columnId).toBe(snapshot.columns[1]!.id);
      expect(draft!.tasks[1]!.id).not.toBe('local-Start');
      expect(draft!.importedCards).toEqual(draft!.tasks.map(item => ({ taskId: item.id, cardId: card(item.title).id })));
      expect(db.exportProjectPackage(projectId).templates[0]?.cards).toEqual(draft!.tasks.map(item => card(item.title).id));
      const bindings = draft!.tasks.map(item => ({ taskId: item.id, card: card(item.title) }));
      const reuseLinks = directWorkflowLinks(db, projectId, true);
      expect(reuseLinks).toHaveLength(4);
      expect(cardRunGate(db, card('Join').id)).toMatchObject({ canStart: false, dependencies: [
        { status: 'blocked' }, { status: 'blocked' }] });
      expect(() => reserveCardSession(db, { cardId: card('Left').id, agentId: agent.id })).toThrow();
      const request = { ...draft!, requestId: 'approved', bindings, reuseLinks, confirmReuse: true as const };
      expect(() => applyWorkflowPlan(db, request)).toThrow();
      expect(() => saveWorkflowPlan(db, { projectId, previous: draft!, plan: draft! })).toThrow();
      const firstStep = draft!.tasks[1]!.steps[0]!;
      delete firstStep.unassigned;
      firstStep.agentId = agent.id;
      firstStep.requireApproval = true;
      const rebound = saveWorkflowPlan(db, { projectId, previous: draft!, plan: draft! });
      expect(rebound.importedCards).toEqual(draft!.importedCards);
      expect(() => applyWorkflowPlan(db, { ...request, ...rebound, confirmReuse: undefined })).toThrow();
      expect(db.snapshot(projectId).workflows).toHaveLength(0);
      applyWorkflowPlan(db, { ...request, ...rebound });
      const copy = db.snapshot(projectId);
      expect(copy.cards).toHaveLength(5);
      expect(copy.workflows).toHaveLength(5);
      expect(copy.workflows.every(item => item.state === 'draft' && item.currentStep === 0)).toBe(true);
      const flow = (name: string) => copy.workflows.find(item => item.plan?.task === name)!;
      expect(flow('Join').plan!.after).toEqual([flow('Left').id, flow('Right').id]);
      expect(flow('Start').plan!.instructions).toEqual([build.instruction, manual.instruction]);
      expect(flow('Start').steps[0]?.useWorktree).toBe(false);
      const start = vi.fn(({ cardId, agentId }: { cardId: string; agentId: string }) => reserveCardSession(db, { cardId, agentId }));
      const engine = new WorkflowEngine(db, { start } as unknown as SessionRunner);
      const run = (name: string) => engine.setState({ id: flow(name).id, state: 'running' });
      expect(() => run('Join')).toThrow();
      expect(run('Start').pauseReason).toBe('approval');
      expect(start).not.toHaveBeenCalled();
      expect(run('Start').state).toBe('running');
      expect(start).toHaveBeenCalledWith(expect.objectContaining({ stage: expect.objectContaining({ instruction: build.instruction }) }));
      const session = db.latestSession(card('Start').id)!;
      db.appendOutput(session.id, DONE_MARKER);
      engine.onSessionFinished(db.finishSession(session.id, 'exited', 0));
      expect(() => run('Left')).toThrow();
      expect(run('Start').state).toBe('done');
      expect(run('Left').pauseReason).toBe('manual');
      expect(run('Left').state).toBe('done');
      expect(() => run('Join')).toThrow('Right');
      expect(run('Right').pauseReason).toBe('manual');
      expect(run('Right').state).toBe('done');
      expect(run('Join').pauseReason).toBe('manual');
      expect(start).toHaveBeenCalledTimes(1);
    } finally { db.close(); }
  });

  it('keeps frozen instructions after template deletion and never imports old manual receipts', () => {
    const { store, project, target } = fixture();
    try {
      const projectId = project.id;
      const columnId = store.snapshot(projectId).columns[0]!.id;
      const create = (title: string) => store.createCard({ projectId, title, columnId });
      const first = create('Earlier'), second = create('Later'), third = create('Another');
      setCardRunDependencies(store, { cardId: second.id, prerequisiteCardIds: [first.id] });
      store.db.prepare(`INSERT INTO card_splits (id,parent_card_id,child_card_id,depends_on_card_id,position,created_at)
        VALUES ('split-private',?,?,?,?,?)`).run(first.id, third.id, second.id, 0, new Date().toISOString());
      const step = { role: null, columnId, requireApproval: false, instruction: 'Check the release notes' };
      const a = { id: 'a', title: 'First task', description: '', steps: [step], after: [] };
      const b = { ...a, id: 'b', title: 'Next task', after: [a.id] };
      const saved = saveWorkflowPlan(store, { projectId, previous: null, plan: { name: 'Frozen plan', tasks: [a, b] } });
      applyWorkflowPlan(store, { ...saved, requestId: 'original-approval',
        bindings: [{ taskId: a.id, card: store.card(first.id) }, { taskId: b.id, card: store.card(second.id) }],
        reuseLinks: directWorkflowLinks(store, projectId, true), confirmReuse: true });
      deleteWorkflowPlan(store, saved);
      const id = store.snapshot(projectId).workflows.find(item => item.cardIds[0] === first.id)!.id;
      const engine = new WorkflowEngine(store, {} as SessionRunner);
      engine.setState({ id, state: 'running' });
      expect(engine.setState({ id, state: 'running' }).state).toBe('done');
      const data = store.exportProjectPackage(projectId);
      expect(data.templates).toHaveLength(1);
      expect(data.links).toHaveLength(2);
      expect(data.workflows).toEqual([]);
      const json = JSON.stringify(data);
      expect(json).not.toContain('split-private');
      expect(json).not.toContain('original-approval');
      const copy = store.importProjectPackage({ name: 'Copy', path: target, json });
      const [draft] = workflowPlans(store, copy.id);
      expect(draft!.tasks[0]!.steps[0]!.instruction).toBe(step.instruction);
      const restored = store.snapshot(copy.id);
      const later = restored.cards.find(item => item.title === second.title)!;
      const another = restored.cards.find(item => item.title === third.title)!;
      expect(cardRunGate(store, later.id).canStart).toBe(false);
      expect(cardRunGate(store, another.id)).toMatchObject({ canStart: false, dependencies: [
        { source: 'manual', prerequisiteCardId: later.id, status: 'blocked' }] });
      expect(store.db.prepare('SELECT count(*) FROM workflow_plan_manual_results').pluck().get()).toBe(1);
      expect(restored.workflows).toEqual([]);
    } finally { store.close(); }
  });

  it('keeps every input needed by a pending join even after its intermediate step completed on the source', () => {
    const { store, project, target } = fixture();
    try {
      const projectId = project.id;
      const columnId = store.snapshot(projectId).columns[0]!.id;
      const step = { role: null, columnId, requireApproval: false, instruction: 'Inspect the text' };
      const tasks = ['First', 'Middle', 'Last'].map((title, index) => ({ id: 'step-' + index, title, description: '',
        steps: [step], after: index ? ['step-' + (index - 1)] : [] }));
      const saved = saveWorkflowPlan(store, { projectId, previous: null, plan: { name: 'Chain', tasks } });
      applyWorkflowPlan(store, { ...saved, requestId: 'earlier', bindings: tasks.map(task => ({ taskId: task.id, card: null })) });
      const engine = new WorkflowEngine(store, {} as SessionRunner);
      const finish = (title: string) => {
        const id = store.snapshot(projectId).workflows.find(item => item.plan?.task === title)!.id;
        expect(engine.setState({ id, state: 'running' }).pauseReason).toBe('manual');
        expect(engine.setState({ id, state: 'running' }).state).toBe('done');
      };
      finish('First');
      finish('Middle');
      const data = store.exportProjectPackage(projectId);
      expect(data.links).toHaveLength(2);
      const imported = store.importProjectPackage({ name: 'Copy', path: target, json: JSON.stringify(data) });
      const snapshot = store.snapshot(imported.id);
      for (const title of ['Middle', 'Last']) {
        const card = snapshot.cards.find(row => row.title === title)!;
        expect(cardRunGate(store, card.id).canStart).toBe(false);
      }
      finish('Last');
      // A completed historical route must not override a newer direct ordering of those cards.
      const current = store.snapshot(projectId);
      const id = (title: string) => current.cards.find(row => row.title === title)!.id;
      setCardRunDependencies(store, { cardId: id('First'), prerequisiteCardIds: [id('Last')] });
      expect(store.exportProjectPackage(projectId).links).toEqual([{ firstId: id('Last'), nextId: id('First') }]);
    } finally { store.close(); }
  });

  it('keeps an applied workflow portable while one of its cards is in the trash', () => {
    const { store, project, target } = fixture();
    try {
      const projectId = project.id;
      const columnId = store.snapshot(projectId).columns[0]!.id;
      const step = { role: null, columnId, requireApproval: false, instruction: 'Inspect the text' };
      const tasks = ['First', 'Middle', 'Last'].map((title, index) => ({ id: 'step-' + index, title, description: '',
        steps: [step], after: index ? ['step-' + (index - 1)] : [] }));
      const saved = saveWorkflowPlan(store, { projectId, previous: null, plan: { name: 'Chain', tasks } });
      applyWorkflowPlan(store, { ...saved, requestId: 'earlier', bindings: tasks.map(task => ({ taskId: task.id, card: null })) });
      const middle = store.snapshot(projectId).cards.find(card => card.title === 'Middle')!;
      localCardTrash(store, trashRequest(middle));
      const data = store.exportProjectPackage(projectId);
      expect(data.cards.map(card => card.title)).toEqual(['First', 'Last']);
      expect(data).toMatchObject({ links: [], templates: [{ plan: { name: 'Chain', tasks: [{ title: 'First' }, { title: 'Middle' }, { title: 'Last' }] },
        cards: [expect.any(String), null, expect.any(String)] }] });
      const imported = store.importProjectPackage({ name: 'Copy', path: target, json: JSON.stringify(data) });
      expect(store.snapshot(imported.id).cards).toHaveLength(2);
    } finally { store.close(); }
  });

  it('leaves deleted columns and presets without a role unassigned until a deliberate edit', () => {
    const { store, project, target } = fixture();
    try {
      const projectId = project.id;
      const columnId = store.snapshot(projectId).columns[3]!.id;
      const agent = store.saveAgent({ kind: 'custom', name: 'Local only', model: null, role: null, enabled: true,
        command: 'missing-profile', args: ['{prompt}'] });
      const step = { role: null, agentId: agent.id, columnId, requireApproval: false, instruction: 'Inspect the text' };
      const task = { id: 'one', title: 'Check', description: 'Read once', steps: [step], after: [] };
      saveWorkflowPlan(store, { projectId, previous: null, plan: { name: 'Saved only', tasks: [task] } });
      store.deleteColumn(columnId);
      const json = JSON.stringify(store.exportProjectPackage(projectId));
      expect(json).not.toContain(columnId);
      expect(json).not.toContain(agent.id);
      const copy = store.importProjectPackage({ name: 'Copy', path: target, json });
      const [draft] = workflowPlans(store, copy.id);
      expect(draft).toMatchObject({ profileReviewRequired: true, tasks: [
        { steps: [{ role: null, unassigned: true, instruction: step.instruction }] }] });
      const imported = draft!.tasks[0]!.steps[0]!;
      imported.columnId = store.snapshot(copy.id).columns[0]!.id;
      expect(() => saveWorkflowPlan(store, { projectId: copy.id, previous: draft!, plan: draft! })).toThrow();
      delete imported.unassigned;
      const updated = saveWorkflowPlan(store, { projectId: copy.id, previous: draft!, plan: draft! });
      expect(workflowPlans(store, copy.id)).toEqual([updated]);
      expect(store.snapshot(copy.id).workflows).toHaveLength(0);
    } finally { store.close(); }
  });

  it.each([1, 2])('imports a v%i route only as a manual draft with fresh approval', version => {
    const { store, target } = fixture();
    try {
      const data = { format: 'jarvis-studio-project', version, name: 'Legacy', notes: [],
        columns: [{ id: 'c', name: 'To Do', position: 0, autoStart: true, agentId: 'local' }],
        cards: [{ id: 'k', title: 'One', columnId: 'c', description: '', priority: 'none', archived: false,
          labels: [], position: 0, ...(version === 2 ? { criteria: ['Check'] } : {}) }],
        workflows: [{ name: 'Job', cardIds: ['k'], state: 'running', steps: [
          { columnId: 'c', requireApproval: false, agentId: 'local', useWorktree: true }] }] };
      const imported = store.importProjectPackage({ name: 'Copy', path: target, json: JSON.stringify(data) });
      const snapshot = store.snapshot(imported.id);
      expect(snapshot).toMatchObject({ queue: { state: 'off' }, sessions: [], columns: [{ autoStart: false, agentId: null }],
        workflows: [{ state: 'draft', currentStep: 0, steps: [{ agentId: null, requireApproval: true }] }] });
      expect(workflowPlans(store, imported.id)).toEqual([]);
      expect(directWorkflowLinks(store, imported.id)).toEqual([]);
    } finally { store.close(); }
  });

  it('rejects missing references, duplicate bindings, cycles, ninth inputs and executable settings before writing', () => {
    const { store, project, target } = fixture();
    try {
      const columnId = store.snapshot(project.id).columns[0]!.id;
      const ids = Array.from({ length: 10 }, (_, i) =>
        store.createCard({ projectId: project.id, title: 'Card ' + i, columnId }).id);
      const data = store.exportProjectPackage(project.id);
      const row = { firstId: ids[0]!, nextId: ids[1]! };
      const step = { role: null, columnId, requireApproval: false, instruction: '' };
      const task = { id: 'one', title: 'Task', description: '', after: [], steps: [step] };
      const template = { cards: ids.slice(0, 2), plan: { name: 'Flow', tasks: [task, { ...task, id: 'two', after: [task.id] }] } };
      const invalid = (change: object) => expect(() => store.importProjectPackage({
        name: 'Invalid', path: target, json: JSON.stringify({ ...data, ...change }) })).toThrow();
      invalid({ templates: undefined });
      invalid({ links: undefined });
      invalid({ version: 2, templates: [template] });
      invalid({ links: [row, row] });
      invalid({ links: [{ ...row, nextId: 'other-project' }] });
      invalid({ links: [row, { firstId: ids[1], nextId: ids[0] }] });
      invalid({ links: ids.slice(1).map(firstId => ({ firstId, nextId: ids[0] })) });
      for (const cards of [[ids[0]], [ids[0], ids[0]], [ids[0], 'other-project']]) invalid({ templates: [{ ...template, cards }] });
      for (const patch of [{ after: ['two'] }, { after: ['absent'] }, ...[
        { agentId: 'local-agent' }, { useWorktree: true }, { columnId: 'unknown' }, { unassigned: false },
        { instruction: 'x'.repeat(2_001) },
      ].map(value => ({ steps: [{ ...step, ...value }] }))])
        invalid({ templates: [{ ...template, plan: { name: 'Flow', tasks: [{ ...task, ...patch }, template.plan.tasks[1]] } }] });
      expect(store.projects()).toHaveLength(1);
      expect(store.snapshot(project.id).cards).toHaveLength(10);
    } finally { store.close(); }
  });

  it('rejects a duplicate destination without modifying the existing project', () => {
    const { store, project } = fixture();
    const json = JSON.stringify(store.exportProjectPackage(project.id));
    expect(() => store.importProjectPackage({ name: 'Duplicate', path: project.path, json })).toThrow();
    expect(store.projects()).toHaveLength(1);
    expect(store.snapshot(project.id).columns).toHaveLength(6);
    store.close();
  });

  it('rejects malformed references, duplicate IDs and excessive package size before writes', () => {
    const { store, project, target } = fixture();
    store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Valid card' });
    const baseline = store.exportProjectPackage(project.id);
    expect(() => parseProjectPackage('{')).toThrow('JSON');
    expect(() => parseProjectPackage(JSON.stringify({ ...baseline, version: 4 }))).toThrow('Version');
    expect(() => parseProjectPackage(JSON.stringify({ ...baseline, columns: [...baseline.columns, baseline.columns[0]] }))).toThrow('doppelte');
    expect(() => parseProjectPackage(JSON.stringify({ ...baseline, columns: [{ ...baseline.columns[0], tint: 'neon' }, ...baseline.columns.slice(1)] }))).toThrow('Spaltenfarbe');
    expect(() => parseProjectPackage(JSON.stringify({ ...baseline, cards: [{ id: 'x', columnId: 'missing', title: 'Bad', description: '', priority: 'none', labels: [], position: 0, archived: false }] }))).toThrow('fehlende Spalte');
    const { criteria: _criteria, ...oldCard } = baseline.cards[0]!;
    expect(parseProjectPackage(JSON.stringify({ ...baseline, version: 1, cards: [oldCard] })).cards[0]?.criteria).toEqual([]);
    expect(() => parseProjectPackage(JSON.stringify({ ...baseline, cards: [oldCard] }))).toThrow('Abnahmekriterien');
    const badCriteriaCard = { ...baseline.cards[0]!, criteria: ['Valid', ''] };
    expect(() => store.importProjectPackage({ name: 'Bad criteria', path: target, json: JSON.stringify({ ...baseline, cards: [badCriteriaCard] }) })).toThrow('Abnahmekriterium');
    expect(() => parseProjectPackage(JSON.stringify({ ...baseline, cards: [{ ...baseline.cards[0]!, criteria: Array(31).fill('Too many') }] }))).toThrow('Abnahmekriterien');
    expect(() => parseProjectPackage(' '.repeat(PROJECT_PACKAGE_LIMIT + 1))).toThrow('8 MiB');
    expect(() => store.importProjectPackage({ name: 'Bad', path: target, json: JSON.stringify({ ...baseline, notes: [{ title: 'x', body: 'x', tags: [42], links: [] }] }) })).toThrow('Tag');
    expect(store.projects()).toHaveLength(1);
    store.close();
  });
});

function sourcePath(value: string): string { return value.replaceAll('\\', '\\\\'); }
