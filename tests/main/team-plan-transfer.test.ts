import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { globalInboxItems } from '../../src/main/global-inbox';
import { StudioStore } from '../../src/main/store';
import { saveIdea } from '../../src/main/ideas';
import { createWhiteboardNode, createWhiteboardSection, createWhiteboardEdge } from '../../src/main/whiteboard';
import { createWhiteboardFreeLine } from '../../src/main/whiteboard-lines';
import { TeamPlanTransfer } from '../../src/main/team-plan-transfer';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { checkedSharedPlan } from '../../src/shared/team-workflow-plan';
import { projectTemplates } from '../../src/main/team-transfer-templates';
import { localCardTrash } from '../../src/main/card-trash';
import { snapshotTeamPlan } from '../../src/main/team-plan-snapshot';
import { transferGitStatus } from '../../src/main/team-agent-checkout';
import { CloudAccountClient } from '../../src/main/cloud-account-client';
import { trashRequest } from '../../src/shared/card-trash';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamProjectDirectory } from '../../src/shared/cloud-account';
import type { ImportTeamPlan, TransferReceipt } from '../../src/shared/team-plan-transfer';

const cleanup: Array<() => void> = [];
afterEach(() => { for (const fn of cleanup.splice(0)) fn(); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-plan-'));
  const folder = join(root, 'art');
  mkdirSync(folder);
  const file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  cleanup.push(() => { if (store.db.open) store.close(); rmSync(root, { recursive: true, force: true }); });
  const project = store.createProject({ name: 'Festival', path: folder });
  const scope = { projectId: project.id, workspaceId: randomUUID(), expectedMemberId: randomUUID() };
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const create = (title: string) => store.createCard({ title, projectId: project.id, columnId });
  const primary = create('Plan the stage');
  const remoteId = randomUUID();
  const directory: TeamProjectDirectory = { workspaceId: scope.workspaceId, memberId: scope.expectedMemberId,
    importVersion: 1, limit: 3, projects: [{ id: randomUUID(), name: 'Main', primary: true, access: [] }], members: [] };
  const checkout = { checkout: vi.fn(() => null), setCheckout: vi.fn(() => folder) };
  const replies: TransferReceipt[] = [];
  let drop = false;
  const cloud = {
    cancelImport: vi.fn(async (_scope: unknown, _value: { requestId: string; digest: string }) => {}),
    teamProjectDirectory: vi.fn(async () => directory),
    importPlan: vi.fn(async (_scope: unknown, data: ImportTeamPlan | Omit<ImportTeamPlan, 'plan'>) => {
      if (!('plan' in data)) {
        const receipt = replies.find(receipt => receipt.digest === data.digest);
        if (!receipt) throw Error('CLOUD_UPDATE');
        return receipt;
      }
      expect(data.digest).toBe(createHash('sha256').update(JSON.stringify(data.plan)).digest('hex'));
      const receipt: TransferReceipt = { id: remoteId, name: data.plan.name, digest: data.digest,
        ...(data.plan.workflowTemplates && { workflowTemplateCount: data.plan.workflowTemplates.length }) };
      replies.push(receipt);
      directory.projects.push({ id: remoteId, name: receipt.name, primary: false, access: [] });
      if (drop) throw Error('CLOUD_UNAVAILABLE');
      return receipt;
    }),
  };
  const git = vi.fn(async () => ({ head: 'a'.repeat(40), remote: true, changes: 1, files: ['local-fixture.txt'], ahead: 1 }));
  const transfer = () => new TeamPlanTransfer(store, cloud, checkout, git);
  const manager = transfer();
  return { manager, scope, create, primary, store, folder, directory, replies, git, cloud, checkout, remoteId,
    loseReply: () => { drop = true; }, restart: () => { store.close(); store = new StudioStore(file); return transfer(); } };
}

function templateProject() {
  const f = fixture();
  f.directory.workflowImportVersion = 1;
  const projectId = f.scope.projectId;
  const [a, b] = f.store.snapshot(projectId).columns;
  const agent = f.store.saveAgent({ kind: 'custom', name: 'Local coding profile', command: 'local-command',
    args: ['--local-switch={prompt}'], role: 'coding', enabled: true, model: 'personal-model' });
  const manual = { role: null, columnId: a!.id, instruction: 'Check the title', requireApproval: false };
  const automated = { role: 'coding' as const, columnId: b!.id, instruction: 'Implement the menu',
    agentId: agent.id, useWorktree: true, requireApproval: false };
  const task = { id: 'local-task', title: 'Build menu', description: 'Navigation for desktop', after: [], steps: [automated, manual] };
  const plan = { name: 'Menu', tasks: [{ ...task, id: 'follow', title: 'Review menu', after: [task.id], steps: [manual] }, task] };
  const save = (name: string) => saveWorkflowPlan(f.store, { projectId, plan: { ...plan, name }, previous: null });
  const saved = save(plan.name);
  const ref = { id: saved.id, revision: saved.revision };
  const select = { ...f.scope, includeWorkflowTemplates: [ref] };
  const confirm = (previewId: string) => f.manager.confirm({ ...f.scope, previewId, confirmed: true });
  return { ...f, ref, save, agent, saved, plan, select, confirm };
}

it('keeps inspected template text local until explicit selection and exports only reviewed fields in the current v1 envelope', async () => {
  const f = templateProject();
  const extra = f.save('Stay private');
  const before = await f.manager.preview(f.scope);
  expect(before.templatePreview?.choices).toHaveLength(2);
  expect(before.templatePreview?.selected).toEqual([]);
  expect(JSON.stringify(before)).not.toContain('Implement the menu');
  const inspect = await f.manager.preview({ ...f.scope, inspectWorkflowTemplate: f.ref });
  expect(inspect.templatePreview?.inspecting).toMatchObject({ ...f.ref, plan: { name: 'Menu' } });
  expect(JSON.stringify(inspect.templatePreview?.inspecting)).toContain('Implement the menu');
  expect(inspect.templatePreview?.selected).toEqual([]);
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
  const review = await f.manager.preview(f.select);
  expect(review.workflowTemplateCount).toBe(1);
  expect(review.templatePreview?.selected[0]?.plan).toEqual(
    inspect.templatePreview?.inspecting && 'plan' in inspect.templatePreview.inspecting ? inspect.templatePreview.inspecting.plan : null);
  await expect(f.confirm(before.previewId)).rejects.toThrow('PLAN_CHANGED');
  await expect(f.manager.confirm({ ...f.select, previewId: review.previewId, confirmed: true })).rejects.toThrow('PLAN_CHANGED');
  const receipt = await f.confirm(review.previewId);
  expect(receipt.workflowTemplateCount).toBe(1);
  const sent = f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan;
  expect(Object.keys(sent.plan).at(-1)).toBe('workflowTemplates');
  expect(sent.plan.version).toBe(1);
  expect(sent.plan.workflowTemplates).toHaveLength(1);
  const transferred = sent.plan.workflowTemplates![0]!;
  expect(transferred).toEqual(checkedSharedPlan(transferred));
  expect(transferred).toEqual(review.templatePreview?.selected[0]?.plan);
  const [last, first] = transferred.tasks;
  expect(last!.after).toEqual([first!.id]);
  expect(first!.steps[0]).toEqual({ columnId: f.plan.tasks[1]!.steps[0]!.columnId, role: 'coding',
    requireApproval: true, instruction: 'Implement the menu' });
  expect(first!.steps[1]).toEqual(f.plan.tasks[1]!.steps[1]);
  const json = JSON.stringify(sent);
  for (const hidden of [extra.name, f.agent.id, f.agent.name, f.agent.command, f.agent.model!, f.saved.id, 'local-task',
    'local-switch', 'agentId', 'useWorktree', 'revision', 'templatePreview', 'importedCards']) expect(json).not.toContain(hidden);
  expect(f.store.snapshot(f.scope.projectId)).toMatchObject({ workflows: [], sessions: [] });
});

it('keeps a plain request identical even on a capable server after inspecting a template', async () => {
  const f = templateProject();
  const preview = await f.manager.preview({ ...f.scope, inspectWorkflowTemplate: f.ref });
  await f.confirm(preview.previewId);
  const sent = f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan;
  expect(sent.plan).not.toHaveProperty('workflowTemplates');
  expect(JSON.stringify(sent)).not.toMatch(/Implement the menu|Menu|workflowTemplate/);
});

it('allocates deterministic lowercase task UUIDs across templates, cards, criteria and checklist rows', async () => {
  const f = templateProject();
  const second = f.save('Second');
  const refs = [f.ref, { id: second.id, revision: second.revision }];
  const a = await f.manager.preview({ ...f.scope, includeWorkflowTemplates: refs });
  const b = await f.manager.preview({ ...f.scope, includeWorkflowTemplates: [...refs].reverse() });
  expect(a.templatePreview?.selected).toEqual(b.templatePreview?.selected);
  await f.confirm(b.previewId);
  const { workflowTemplates, ...base } = (f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan).plan;
  const old = workflowTemplates!.flatMap(item => item.tasks.map(task => task.id));
  expect(new Set(old).size).toBe(4);
  base.cards[0]!.id = old[0]!;
  base.cards[0]!.criteria = [{ id: old[1]!, text: 'Ready' }];
  base.nodes = [{ id: old[2]!, checklistItems: [{ id: old[3]!.toUpperCase(), text: 'Ready', done: true }] } as typeof base.nodes[number]];
  const rebuilt = projectTemplates(f.store.db, f.scope.projectId, base, refs, false).plan.workflowTemplates!;
  const ids = rebuilt.flatMap(item => item.tasks.map(task => task.id));
  expect(new Set([...old, ...ids]).size).toBe(8);
  for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  for (const item of rebuilt) expect(item.tasks[0]!.after).toEqual([item.tasks[1]!.id]);
});

it.each(['secret', 'path', 'role', 'column', 'oversize'])('keeps an unavailable template entirely out of the selected plan (%s)', async mode => {
  const f = templateProject();
  const step = f.plan.tasks[1]!.steps[0]!;
  if (mode === 'role') step.role = null;
  if (mode === 'column') step.columnId = randomUUID();
  if (mode === 'secret') step.instruction = 'password=never-show';
  if (mode === 'path') step.instruction = 'C:\\private\\never-show';
  if (mode === 'oversize') {
    step.instruction = '界'.repeat(2_000);
    f.plan.tasks[1]!.steps = Array(30).fill(step);
    f.plan.tasks[0]!.steps = Array(8).fill(step);
  }
  f.store.db.prepare('UPDATE workflow_plans SET plan_json=? WHERE id=?').run(JSON.stringify(f.plan), f.ref.id);
  const preview = await f.manager.preview({ ...f.scope, inspectWorkflowTemplate: f.ref });
  expect(preview.templatePreview?.inspecting).toEqual({ ...f.ref, issue: mode === 'oversize' ? 'limit' : 'unavailable' });
  expect(JSON.stringify(preview)).not.toContain('never-show');
  await expect(f.manager.preview(f.select)).rejects.toThrow(mode === 'oversize' ? 'PLAN_LIMIT' : 'PLAN_CHANGED');
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
});

it('counts templates, Unicode bytes and the request envelope together and keeps a smaller selection usable', async () => {
  const f = templateProject();
  for (let i = 0; i < 23; i++) f.store.updateCard({ id: f.create('Item ' + i).id, description: '界'.repeat(30_000) });
  const base = snapshotTeamPlan(f.store, f.scope.projectId).plan;
  const { plan } = projectTemplates(f.store.db, f.scope.projectId, base, [f.ref], false);
  const bytes = Buffer.byteLength(JSON.stringify({ requestId: randomUUID(), digest: 'a'.repeat(64), plan }));
  const remaining = 2 * 1024 * 1024 - bytes;
  expect(remaining).toBeGreaterThan(0);
  f.store.updateCard({ id: f.primary.id, description: 'x'.repeat(remaining) });
  expect((await f.manager.preview(f.select)).workflowTemplateCount).toBe(1);
  f.store.updateCard({ id: f.primary.id, description: 'x'.repeat(remaining + 1) });
  await expect(f.manager.preview(f.select)).rejects.toThrow('PLAN_LIMIT');
  const smaller = await f.manager.preview({ ...f.scope, inspectWorkflowTemplate: f.ref });
  expect(smaller.templatePreview?.inspecting).toMatchObject({ issue: 'limit' });
  expect(smaller.templatePreview?.selected).toEqual([]);
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
});

it('rejects duplicate and foreign selectors, revision ABA and loss of support at confirmation', async () => {
  const f = templateProject();
  for (const refs of [[f.ref, f.ref], [{ ...f.ref, plan: f.plan }], [{ ...f.ref, id: randomUUID() }],
    Array.from({ length: 101 }, () => ({ id: randomUUID(), revision: 1 }))]) {
    await expect(f.manager.preview({ ...f.scope, includeWorkflowTemplates: refs })).rejects.toThrow();
  }
  let preview = await f.manager.preview(f.select);
  delete f.directory.workflowImportVersion;
  await expect(f.confirm(preview.previewId)).rejects.toThrow('PLAN_TEMPLATES');
  await expect(f.manager.preview(f.select)).rejects.toThrow('PLAN_TEMPLATES');
  const old = await f.manager.preview(f.scope);
  expect(old.templatePreview).toBeUndefined();
  expect(old.templateSupportMissing).toBe(true);
  f.directory.workflowImportVersion = 1;
  preview = await f.manager.preview(f.select);
  saveWorkflowPlan(f.store, { projectId: f.scope.projectId, previous: f.saved, plan: f.plan });
  await expect(f.confirm(preview.previewId)).rejects.toThrow('PLAN_CHANGED');
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
  expect(f.manager.pending()).toEqual([]);
});

it.each(['retry','receipt','deleted','downgrade','bad-receipt'])('keeps selected template recovery bound after restart (%s)', async mode => {
  const f = templateProject();
  const preview = await f.manager.preview(f.select);
  const accepted = mode === 'receipt' || mode === 'bad-receipt';
  if (accepted) f.loseReply();
  else f.cloud.importPlan.mockRejectedValueOnce(Error('CLOUD_UNAVAILABLE'));
  await expect(f.confirm(preview.previewId)).rejects.toThrow('CLOUD_UNAVAILABLE');
  const sent = f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan;
  const journal = f.store.db.prepare('SELECT selection_json FROM project_team_transfer_choices').pluck().get() as string;
  expect(JSON.parse(journal)).toEqual({ v: 2, includeIds: [], workflows: [f.ref] });
  if (mode === 'deleted' || mode === 'receipt') f.store.db.prepare('DELETE FROM workflow_plans WHERE id=?').run(f.ref.id);
  if (mode === 'downgrade' || mode === 'receipt') delete f.directory.workflowImportVersion;
  if (mode === 'bad-receipt') delete f.replies[0]!.workflowTemplateCount;
  const manager = f.restart();
  await expect(manager.preview(f.select)).rejects.toThrow('PLAN_CHANGED');
  if (mode === 'bad-receipt') {
    await expect(manager.preview(f.scope)).rejects.toThrow('CLOUD_UNAVAILABLE');
    expect(manager.pending()).toEqual([f.scope]);
    return;
  }
  const recovered = await manager.preview(f.scope);
  const request = { ...f.scope, previewId: recovered.previewId, confirmed: true as const };
  if (mode === 'deleted' || mode === 'downgrade') {
    expect(recovered.pendingChanges).toBe(true);
    await expect(manager.confirm(request)).rejects.toThrow('PLAN_CHANGED');
    await manager.cancel(request);
    expect(f.cloud.cancelImport).toHaveBeenCalledWith(f.scope, { requestId: sent.requestId, digest: sent.digest });
  } else {
    expect(recovered.localChanged).toBe(accepted);
    await manager.confirm({ ...request, retainLocalChanges: accepted });
    expect(manager.backups()).toHaveLength(1);
  }
  const bodies = f.cloud.importPlan.mock.calls.map(([, body]) => body).filter(row => 'plan' in row);
  expect(bodies).toHaveLength(mode === 'retry' ? 2 : 1);
  expect(bodies.every(row => JSON.stringify(row) === JSON.stringify(sent))).toBe(true);
});

function linkedProject() {
  const f = fixture();
  const projectId = f.scope.projectId;
  const next = f.create('Review the stage');
  const step = { role: null, columnId: f.primary.columnId, instruction: 'secret=local-only', requireApproval: false };
  const task = { id: 'one', title: 'Private task', description: 'Private description', after: [], steps: [step] };
  const saved = saveWorkflowPlan(f.store, { projectId, previous: null, plan: { name: 'Private template',
    tasks: [task, { ...task, id: 'two', after: [task.id] }] } });
  const apply = () => applyWorkflowPlan(f.store, { ...saved, requestId: 'private-run',
    bindings: [{ taskId: task.id, card: f.primary }, { taskId: 'two', card: next }] });
  return { ...f, next, saved, apply };
}

it('requires a new preview for a new plan edge and sends the exact v1 pair once, without private review metadata', async () => {
  const f = linkedProject();
  const before = await f.manager.preview(f.scope);
  expect(before.workflow).toEqual({ templates: 1, order: [] });
  expect(before.dependencies).toBe(0);
  f.apply();
  const confirm = (previewId: string) => f.manager.confirm({ ...f.scope, previewId, confirmed: true });
  await expect(confirm(before.previewId)).rejects.toThrow('PLAN_CHANGED');
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
  const fresh = await f.manager.preview(f.scope);
  expect(fresh.workflow).toEqual({ templates: 1, order: [{
    first: f.primary.title + ' · #' + f.primary.id.slice(0, 6), next: f.next.title + ' · #' + f.next.id.slice(0, 6),
  }] });
  expect(fresh.dependencies).toBe(1);
  expect(JSON.stringify(fresh)).not.toMatch(/Private|local-only|private-run/);
  await confirm(fresh.previewId);
  expect(f.cloud.importPlan).toHaveBeenCalledTimes(1);
  const sent = f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan;
  expect(Object.keys(sent)).toEqual(['requestId', 'digest', 'plan']);
  expect(Object.keys(sent.plan)).toEqual(['version','name','columns','cards','dependencies','ideas','sections','nodes','edges','lines']);
  expect(sent.plan.version).toBe(1);
  expect(sent.plan.dependencies).toEqual([{ childCardId: f.next.id, prerequisiteCardId: f.primary.id }]);
  expect(JSON.stringify(sent)).not.toMatch(/workflow|templates|order|Private|local-only|private-run/);
  expect(JSON.stringify(sent)).not.toContain(f.saved.id);
});

it.each([false, true])('reconciles an older v1 request without a plan edge after restart, prior receipt=%s', async verified => {
  const f = linkedProject();
  const before = await f.manager.preview(f.scope);
  if (verified) f.loseReply();
  else f.cloud.importPlan.mockRejectedValueOnce(Error('CLOUD_UNAVAILABLE'));
  await expect(f.manager.confirm({ ...f.scope, previewId: before.previewId, confirmed: true })).rejects.toThrow('CLOUD_UNAVAILABLE');
  const old = f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan;
  expect(old.plan.dependencies).toEqual([]);
  f.apply();
  const manager = f.restart();
  const fresh = await manager.preview(f.scope);
  const confirm = { ...f.scope, previewId: fresh.previewId, confirmed: true as const };
  expect(fresh.workflow?.order).toHaveLength(1);
  expect(fresh.previouslyImported).toBe(verified);
  if (verified) {
    expect(fresh.localChanged).toBe(true);
    await expect(manager.confirm(confirm)).rejects.toThrow('PLAN_CHANGED');
    const again = await manager.preview(f.scope);
    await manager.confirm({ ...confirm, previewId: again.previewId, retainLocalChanges: true });
    expect(manager.backups()[0]?.remoteId).toBe(f.remoteId);
  } else {
    expect(fresh.pendingChanges).toBe(true);
    await expect(manager.confirm(confirm)).rejects.toThrow('PLAN_CHANGED');
    await manager.cancel(confirm);
    expect(f.cloud.cancelImport).toHaveBeenCalledWith(f.scope, { requestId: old.requestId, digest: old.digest });
  }
  expect(f.cloud.importPlan.mock.calls.map(([, body]) => body).filter(body => 'plan' in body)).toEqual([old]);
});

it('rejects a round opened after preview even when no session or active workflow exists yet', async () => {
  const f = linkedProject();
  f.apply();
  const preview = await f.manager.preview(f.scope);
  f.store.db.prepare("INSERT INTO workflow_rounds(id,project_id,run_id,started_at,limits_json) VALUES (?,?,?,?,'{}')")
    .run(randomUUID(), f.scope.projectId, 'private-run', new Date().toISOString());
  await expect(f.manager.confirm({ ...f.scope, previewId: preview.previewId, confirmed: true })).rejects.toThrow('PLAN_ACTIVE');
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
  expect(f.manager.pending()).toEqual([]);
});

it('keeps new ideas, work-in-progress boxes, lines and unattached areas private by default', async () => {
  const f = fixture();
  const projectId = f.scope.projectId;
  const idea = saveIdea(f.store, { projectId, title: 'Private idea', body: 'Private content', category: 'idea', turns: [] });
  const box = createWhiteboardNode(f.store, { projectId, title: 'Private box', x: 40, y: 30, planState: 'draft',
    reference: { kind: 'idea', ideaId: idea.id } });
  const fixed = createWhiteboardNode(f.store, { projectId, title: 'Accepted', x: 80, y: 30 });
  createWhiteboardEdge(f.store, { projectId, sourceId: fixed.id, targetId: box.id, planState: 'draft', label: 'Private edge' });
  createWhiteboardSection(f.store, { projectId, title: 'Private area', x: 20, y: 40 });
  createWhiteboardFreeLine(f.store, { projectId, x1: 0, y1: 0, x2: 60, y2: 0, label: 'Private line' });
  const preview = await f.manager.preview(f.scope);
  expect(preview).toMatchObject({ ideas: 0, nodes: 1, edges: 0, lines: 0, sections: 0 });
  expect(preview.choices?.map(choice => choice.kind)).toEqual(['idea','section','node','edge','line']);
  expect(preview.choices?.every(choice => !choice.selected)).toBe(true);
  expect(JSON.stringify(preview.review)).not.toContain('Private');
  await f.manager.confirm({ ...f.scope, previewId: preview.previewId, confirmed: true });
  const sent = f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan;
  expect(sent.plan.nodes.map(node => node.id)).toEqual([fixed.id]);
  expect(JSON.stringify(sent)).not.toMatch(/Private|includeIds|choices/);
  expect(f.store.db.prepare('SELECT body FROM ideas WHERE id=?').pluck().get(idea.id)).toBe('Private content');
  expect(f.manager.backups()).toHaveLength(1);
});

it('reviews only explicit choices, drops unselected idea references and never transmits captions or private discussions', async () => {
  const f = fixture();
  const projectId = f.scope.projectId;
  const source = saveIdea(f.store, { projectId, title: 'Unselected source', body: 'Personal notes', category: 'idea', turns: [] });
  const idea = saveIdea(f.store, { projectId, title: 'Reviewed', body: 'Selected content', category: 'idea', turns: [] });
  f.store.db.prepare('UPDATE ideas SET turns_json=? WHERE id=?').run('[{"role":"user","text":"Local conversation"}]',idea.id);
  const a = createWhiteboardNode(f.store, { projectId, title: 'Sketch A', x: 10, y: 10, planState: 'draft',
    reference: { kind: 'idea', ideaId: source.id } });
  const b = createWhiteboardNode(f.store, { projectId, title: 'local-host.example', description: 'Private caption',
    materialUrl: 'https://local-host.example/internal-doc', x: 230, y: 10, planState: 'draft' });
  const edge = createWhiteboardEdge(f.store, { projectId, sourceId: a.id, targetId: b.id, label: 'Depends on', planState: 'draft' });
  for (const includeIds of [[a.id,edge.id],[a.id,a.id],[randomUUID()],[f.primary.id]]) {
    await expect(f.manager.preview({ ...f.scope, includeIds })).rejects.toThrow('PLAN_INVALID');
  }
  const includeIds = [a.id,b.id,edge.id,idea.id];
  const preview = await f.manager.preview({ ...f.scope, includeIds });
  expect(preview).toMatchObject({ ideas: 1, nodes: 2, edges: 1 });
  expect(JSON.stringify(preview)).not.toMatch(/local-host|Private caption|Local conversation|Personal notes/);
  expect(preview.choices?.find(c => c.id === edge.id)?.requires).toEqual([a.id,b.id]);
  const confirm = { ...f.scope, previewId: preview.previewId, confirmed: true as const };
  await expect(f.manager.confirm({ ...confirm, includeIds: [source.id] })).rejects.toThrow('PLAN_CHANGED');
  await f.manager.confirm(confirm);
  const [scope, payload] = f.cloud.importPlan.mock.calls[0]!;
  expect(scope).toEqual(f.scope);
  const sent = (payload as ImportTeamPlan).plan;
  expect(sent.ideas.map(i => i.id)).toEqual([idea.id]);
  expect(sent.nodes.find(n => n.id === a.id)?.ideaId).toBeNull();
  expect(sent.nodes.find(n => n.id === b.id)).toMatchObject({ title: '[Local attachment]', description: '', contentKind: 'plain' });
  expect(sent.edges[0]).toMatchObject({ id: edge.id, sourceId: a.id, targetId: b.id, planState: 'draft' });
  expect(JSON.stringify(payload)).not.toMatch(/includeIds|Unselected|Personal notes|conversation|local-host|Private caption|internal-doc/);
});

it('does not disclose a sensitive private sketch, and refuses stale or unsafe selections', async () => {
  const f = fixture();
  const projectId = f.scope.projectId;
  const secret = 'password=synthetic-fixture';
  const risky = createWhiteboardNode(f.store, { projectId, title: 'Private title', description: secret, x: 15, y: 20, planState: 'draft' });
  const chosen = createWhiteboardNode(f.store, { projectId, title: 'Safe', x: 80, y: 20, planState: 'draft' });
  const initial = await f.manager.preview(f.scope);
  expect(initial.blocked).toBe(false);
  expect(initial.choices?.find(c => c.id === risky.id)).toMatchObject({ title: '', withheld: true });
  const blocked = await f.manager.preview({ ...f.scope, includeIds: [risky.id] });
  expect(blocked.blocked).toBe(true);
  expect(JSON.stringify([blocked,initial])).not.toMatch(/synthetic-fixture|Private title/);
  await expect(f.manager.confirm({ ...f.scope, previewId: blocked.previewId, confirmed: true })).rejects.toThrow();
  const safe = await f.manager.preview({ ...f.scope, includeIds: [chosen.id] });
  f.store.db.prepare("UPDATE whiteboard_nodes SET description='Changed' WHERE id=?").run(chosen.id);
  await expect(f.manager.confirm({ ...f.scope, previewId: safe.previewId, confirmed: true })).rejects.toThrow('PLAN_CHANGED');
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
});

it.each(['lost-receipt','retry','deleted','legacy'])('binds a pending selection to its original request across restart (%s)', async mode => {
  const f = fixture();
  const projectId = f.scope.projectId;
  const selected = saveIdea(f.store, { projectId, title: 'Shared', body: 'Reviewed body', category: 'idea', turns: [] });
  const local = saveIdea(f.store, { projectId, title: 'Stay private', body: 'Only here', category: 'idea', turns: [] });
  const preview = await f.manager.preview({ ...f.scope, includeIds: [selected.id] });
  if (mode === 'lost-receipt') f.loseReply();
  else f.cloud.importPlan.mockRejectedValueOnce(Error('CLOUD_UNAVAILABLE'));
  await expect(f.manager.confirm({ ...f.scope, previewId: preview.previewId, confirmed: true })).rejects.toThrow('CLOUD_UNAVAILABLE');
  const sent = f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan;
  const ids = f.store.db.prepare('SELECT selection_json FROM project_team_transfer_choices').pluck().get();
  expect(ids).toBe(JSON.stringify([selected.id]));
  if (mode === 'deleted') f.store.db.prepare('DELETE FROM ideas WHERE id=?').run(selected.id);
  if (mode === 'legacy') f.store.db.exec('DROP TABLE project_team_transfer_choices');
  const manager = f.restart();
  await expect(manager.preview({ ...f.scope, includeIds: [local.id] })).rejects.toThrow('PLAN_CHANGED');
  const resumed = await manager.preview(f.scope);
  const confirm = { ...f.scope, previewId: resumed.previewId, confirmed: true as const };
  if (mode === 'deleted' || mode === 'legacy') {
    expect(resumed.pendingChanges).toBe(true);
    await expect(manager.confirm(confirm)).rejects.toThrow('PLAN_CHANGED');
    await manager.cancel(confirm);
    expect(f.cloud.cancelImport).toHaveBeenLastCalledWith(f.scope, { requestId: sent.requestId, digest: sent.digest });
    expect(manager.pending()).toHaveLength(0);
  } else {
    expect(resumed.localChanged).toBe(false);
    expect(resumed.previouslyImported).toBe(mode === 'lost-receipt');
    await manager.confirm(confirm);
    expect(manager.backups()).toHaveLength(1);
  }
  const bodies = f.cloud.importPlan.mock.calls.map(([, body]) => body).filter(body => 'plan' in body);
  expect(bodies).toHaveLength(mode === 'retry' ? 2 : 1);
  for (const body of bodies) {
    expect(body).toEqual(sent);
    expect(JSON.stringify(body)).not.toContain('Stay private');
  }
});

it('previews locally and preserves cards, local files and a private backup after a verified receipt', async () => {
  const f = fixture();
  const preview = await f.manager.preview(f.scope);
  expect(preview).toMatchObject({ cards: 1, columns: 6, used: 1, limit: 3, blocked: false, previouslyImported: false });
  expect(preview.review).toContainEqual({ title: f.primary.title, detail: '' });
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
  expect(f.manager.localProjects()).toHaveLength(1);
  const confirm = { ...f.scope, previewId: preview.previewId, confirmed: true as const };
  const [a, b] = await Promise.allSettled([f.manager.confirm(confirm), f.manager.confirm(confirm)]);
  expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
  expect(f.replies).toHaveLength(1);
  const body = f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan;
  expect(body.plan.cards[0]?.id).toBe(f.primary.id);
  expect(JSON.stringify(body)).not.toContain('local-fixture');
  expect(JSON.stringify(body)).not.toContain(f.folder.split(/[\\/]/).at(-2));
  expect(f.checkout.setCheckout).toHaveBeenCalledExactlyOnceWith(f.scope.workspaceId, f.remoteId, f.scope.expectedMemberId, f.folder);
  expect(f.manager.localProjects()).toHaveLength(0);
  expect(f.store.snapshot(f.scope.projectId).cards[0]!.title).toBe(f.primary.title);
  const reopened = f.restart();
  expect(reopened.backups()[0]).toMatchObject({ remoteId: f.remoteId, projectId: f.scope.projectId, path: f.folder });
  expect(reopened.localProjects()).toHaveLength(0);
  await expect(reopened.preview(f.scope)).rejects.toThrow('PLAN_LINKED');
});

it('refuses stale previews and scope switches and never trusts renderer-provided plan content', async () => {
  const f = fixture();
  let preview = await f.manager.preview(f.scope);
  const confirm = () => ({ ...f.scope, previewId: preview.previewId, confirmed: true as const });
  await expect(f.manager.confirm({ ...confirm(), expectedMemberId: randomUUID() })).rejects.toThrow('PLAN_CHANGED');
  await expect(f.manager.confirm({ ...confirm(), workspaceId: randomUUID() })).rejects.toThrow('PLAN_CHANGED');
  f.create('Changed');
  await expect(f.manager.confirm(confirm())).rejects.toThrow('PLAN_CHANGED');
  preview = await f.manager.preview(f.scope);
  f.git.mockResolvedValueOnce({ ...preview.git, head: 'b'.repeat(40), changes: 1, ahead: 1 });
  await expect(f.manager.confirm(confirm())).rejects.toThrow('PLAN_CHANGED');
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
  expect(f.manager.localProjects()).toHaveLength(1);
});

it('requires support and free capacity before sending and rechecks access after acknowledgement', async () => {
  const f = fixture();
  delete f.directory.importVersion;
  await expect(f.manager.preview(f.scope)).rejects.toThrow('CLOUD_UPDATE');
  f.directory.importVersion = 1;
  f.directory.limit = 1;
  const preview = await f.manager.preview(f.scope);
  expect(preview.used).toBe(preview.limit);
  await expect(f.manager.confirm({ ...f.scope, previewId: preview.previewId, confirmed: true })).rejects.toThrow();
  f.directory.limit = 2;
  const next = await f.manager.preview(f.scope);
  f.directory.limit = 1;
  await expect(f.manager.confirm({ ...f.scope, previewId: next.previewId, confirmed: true })).rejects.toThrow('CLOUD_FULL');
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
  f.directory.limit = 3;
  const valid = await f.manager.preview(f.scope);
  f.cloud.teamProjectDirectory.mockResolvedValueOnce(f.directory).mockRejectedValueOnce(Error('CLOUD_LOCKED'));
  await expect(f.manager.confirm({ ...f.scope, previewId: valid.previewId, confirmed: true })).rejects.toThrow('CLOUD_LOCKED');
  expect(f.manager.localProjects()).toHaveLength(1);
  expect(f.manager.backups()).toEqual([]);
  expect(f.checkout.setCheckout).not.toHaveBeenCalled();
});

it('never sends suspected secrets and never returns matched text in the preview', async () => {
  const f = fixture();
  const unsafe = 'https://user:fixture@example.test/private';
  f.create(unsafe);
  const preview = await f.manager.preview(f.scope);
  expect(preview.blocked).toBe(true);
  expect(preview.review).toEqual([]);
  expect(JSON.stringify(preview)).not.toContain(unsafe);
  await expect(f.manager.confirm({ ...f.scope, previewId: preview.previewId, confirmed: true })).rejects.toThrow();
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
});

it.each([false,true])('resumes a lost response after restart without a second upload, local changes=%s', async changed => {
  const f = fixture();
  f.loseReply();
  const preview = await f.manager.preview(f.scope);
  await expect(f.manager.confirm({ ...f.scope, previewId: preview.previewId, confirmed: true })).rejects.toThrow('CLOUD_UNAVAILABLE');
  if (changed) f.create('Only in the local copy');
  expect(f.manager.localProjects()).toHaveLength(1);
  const reopened = f.restart();
  await expect(reopened.preview({ ...f.scope, workspaceId: randomUUID() })).rejects.toThrow('PLAN_PENDING');
  f.directory.limit = 2;
  let after = await reopened.preview(f.scope);
  expect(after.previouslyImported).toBe(true);
  expect(after.localChanged).toBe(changed);
  if (changed) {
    await expect(reopened.confirm({ ...f.scope, previewId: after.previewId, confirmed: true })).rejects.toThrow('PLAN_CHANGED');
    after = await reopened.preview(f.scope);
  }
  await reopened.confirm({ ...f.scope, previewId: after.previewId, confirmed: true, retainLocalChanges: changed });
  expect(f.replies).toHaveLength(1);
  expect(reopened.localProjects()).toHaveLength(0);
  expect(reopened.backups()).toHaveLength(1);
});

it('retains the original id after a successful POST and an intervening local session change', async () => {
  const f = fixture();
  const origin = 'https://accounts.example.test';
  const user = { workspaceId: f.scope.workspaceId, memberId: f.scope.expectedMemberId, role: 'owner',
    credential: randomUUID(), coordinatorUrl: origin + '/cloud' };
  const lookup = vi.fn(async () => ({ ...user }));
  const client = new CloudAccountClient({ get: lookup } as unknown as TeamConnectionStore, origin,
    async (_url, init) => {
      const data = JSON.parse(String(init?.body)) as ImportTeamPlan;
      const receipt = await f.cloud.importPlan(f.scope, data);
      user.credential = randomUUID();
      return Response.json(receipt, { status: 201 });
    });
  const manager = new TeamPlanTransfer(f.store, { ...f.cloud, importPlan: client.importPlan.bind(client) }, f.checkout, f.git);
  const review = await manager.preview(f.scope);
  await expect(manager.confirm({ ...f.scope, previewId: review.previewId, confirmed: true })).rejects.toThrow('CLOUD_UNAVAILABLE');
  const sent = f.cloud.importPlan.mock.calls[0]![1];
  expect(manager.pending()).toEqual([f.scope]);
  const reopened = f.restart();
  const previous = await reopened.preview(f.scope);
  expect(previous.previouslyImported).toBe(true);
  expect(previous.canCancel).toBeFalsy();
  await expect(reopened.cancel({ ...f.scope, previewId: previous.previewId, confirmed: true })).rejects.toThrow('PLAN_CHANGED');
  await reopened.confirm({ ...f.scope, previewId: previous.previewId, confirmed: true });
  expect(f.cloud.importPlan.mock.calls[1]![1]).toEqual({ requestId: sent.requestId, digest: sent.digest });
  expect(f.replies).toHaveLength(1);
  expect(reopened.pending()).toEqual([]);
});

it.each(['full', 'edited', 'unchanged'])('releases a %s interrupted transfer only after verified cancellation', async mode => {
  const f = fixture();
  const initial = await f.manager.preview(f.scope);
  f.cloud.importPlan.mockRejectedValueOnce(Error('CLOUD_UNAVAILABLE'));
  await expect(f.manager.confirm({ ...f.scope, previewId: initial.previewId, confirmed: true })).rejects.toThrow();
  const pending = f.cloud.importPlan.mock.calls[0]![1];
  if (mode === 'edited') f.create('A newer local version');
  if (mode === 'full') f.directory.limit = 1;
  const manager = f.restart();
  const secondTeam = { ...f.scope, workspaceId: randomUUID(), expectedMemberId: randomUUID() };
  const review = await manager.preview(f.scope);
  expect(review).toMatchObject({ canCancel: true, pendingChanges: mode === 'edited' });
  const cancel = { ...f.scope, previewId: review.previewId, confirmed: true as const };
  await expect(manager.cancel({ ...cancel, ...secondTeam })).rejects.toThrow('PLAN_CHANGED');
  if (mode !== 'unchanged') await expect(manager.confirm(cancel)).rejects.toThrow('PLAN_CHANGED');
  expect(f.cloud.cancelImport).not.toHaveBeenCalled();
  f.cloud.cancelImport.mockRejectedValueOnce(Error('CLOUD_UNAVAILABLE'));
  await expect(manager.cancel(cancel)).rejects.toThrow('CLOUD_UNAVAILABLE');
  expect(manager.pending()).toEqual([f.scope]);
  await expect(manager.preview(secondTeam)).rejects.toThrow('PLAN_PENDING');
  const updated = await manager.preview(f.scope);
  await manager.cancel({ ...cancel, previewId: updated.previewId });
  expect(f.cloud.cancelImport).toHaveBeenLastCalledWith(f.scope, { requestId: pending.requestId, digest: pending.digest });
  expect(manager.pending()).toEqual([]);
  expect(manager.localProjects()).toHaveLength(1);
  expect(manager.backups()).toEqual([]);
  expect(f.cloud.importPlan.mock.calls.filter(([,body]) => 'plan' in body)).toHaveLength(1);
  f.directory.workspaceId = secondTeam.workspaceId;
  f.directory.memberId = secondTeam.expectedMemberId;
  f.directory.limit = 3;
  const next = await manager.preview(secondTeam);
  await manager.confirm({ ...secondTeam, previewId: next.previewId, confirmed: true });
  expect(f.cloud.importPlan.mock.calls.at(-1)![1].requestId).not.toBe(pending.requestId);
});

it('cancels just the previous id and digest and requires an exact authenticated acknowledgement', async () => {
  const f = fixture();
  const origin = 'https://accounts.example.test';
  const connection = { workspaceId: f.scope.workspaceId, memberId: f.scope.expectedMemberId,
    credential: randomUUID(), role:'owner', coordinatorUrl:origin + '/cloud' };
  const input = { requestId: randomUUID(), digest: 'c'.repeat(64) };
  const ack = { ...input, cancelled: true };
  const clientFetch = vi.fn(async (url: string, opts: RequestInit) => {
    expect(url).toBe(origin + '/cloud/projects/import');
    expect(new Headers(opts.headers).get('X-Branchloom-Workspace')).toBe(f.scope.workspaceId);
    expect(JSON.parse(String(opts.body))).toEqual({ ...input, cancel: true });
    return Response.json(ack);
  });
  const client = new CloudAccountClient({ get: async () => connection } as unknown as TeamConnectionStore, origin,
    clientFetch as unknown as typeof fetch);
  for (const bad of [{ ...ack, requestId: randomUUID() }, { ...ack, cancelled: false }, { ...ack, digest: 'x' }, { ...ack, id: 'a' }]) {
    clientFetch.mockResolvedValueOnce(Response.json(bad));
    await expect(client.cancelImport(f.scope, input)).rejects.toThrow('CLOUD_UNAVAILABLE');
  }
  await client.cancelImport(f.scope, input);
  expect(clientFetch).toHaveBeenCalledTimes(5);
});

it('observes uncommitted changes and local upstream evidence without exposing the remote', async () => {
  const f = fixture();
  expect((await transferGitStatus(f.folder)).head).toBeNull();
  const git = (...args: string[]) => execFileSync('git', args, { cwd: f.folder,
    env: { ...process.env, GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: '' }, windowsHide: true });
  git('init','-q');
  writeFileSync(join(f.folder, 'fixture.txt'), 'Hello');
  git('add', '--', 'fixture.txt');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'sample');
  git('remote', 'add', 'origin', 'https://example.test/never-send-this.git');
  writeFileSync(join(f.folder, 'new.txt'), 'Only local');
  const status = await transferGitStatus(f.folder);
  expect(status).toMatchObject({ remote: true, ahead: null, files: ['new.txt'], changes: 1 });
  expect(status.head).toMatch(/^[a-f0-9]+$/);
  expect(JSON.stringify(status)).not.toContain('never-send-this');
});

it('binds the transfer to the configured site and sends the target workspace on both calls', async () => {
  const f = fixture();
  const { workspaceId, expectedMemberId: memberId } = f.scope;
  const origin = 'https://accounts.example.test';
  const store = { get: async () => ({ workspaceId, memberId, credential: randomUUID(), role:'owner', coordinatorUrl:origin + '/cloud' }) };
  const connection = await store.get();
  const call = vi.fn(async (url: string, opts: RequestInit) => {
    expect(url).toBe(origin + '/cloud/projects/import');
    expect(new Headers(opts.headers).get('X-Branchloom-Workspace')).toBe(workspaceId);
    expect(opts.redirect).toBe('error');
    return Response.json({ id: f.remoteId, name: 'Festival', digest: 'c'.repeat(64) }, { status: 201 });
  });
  const client = new CloudAccountClient({ get: async () => connection } as unknown as TeamConnectionStore,
    origin, call as unknown as typeof fetch);
  const input = { requestId: randomUUID(), digest: 'c'.repeat(64) };
  await client.importPlan(f.scope, input);
  call.mockResolvedValueOnce(Response.json({}, { status: 413 }));
  await expect(client.importPlan(f.scope, input)).rejects.toThrow('CLOUD_INVALID');
  expect(call).toHaveBeenCalledTimes(2);
});

it('hides retained local review messages once the shared plan is active', async () => {
  const f = fixture();
  const stamp = new Date().toISOString();
  f.store.db.prepare(`INSERT INTO card_qa_reports (id,card_id,project_id,requested_url,final_url,started_at,ended_at,status,diagnostics_json,note)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(randomUUID(), f.primary.id, f.scope.projectId, 'http://127.0.0.1/', null,
      stamp, stamp, 'failed', JSON.stringify([{ message: 'Test failure' }]), null);
  expect(globalInboxItems(f.store).items).toHaveLength(1);
  const preview = await f.manager.preview(f.scope);
  await f.manager.confirm({ ...f.scope, previewId: preview.previewId, confirmed: true });
  expect(globalInboxItems(f.store).items).toEqual([]);
  expect(f.store.db.prepare('SELECT count(*) FROM card_qa_reports').pluck().get()).toBe(1);
});

it('does not pin a local project to a full team after a definitive allocation conflict', async () => {
  const f = fixture();
  f.cloud.importPlan.mockRejectedValueOnce(Error('CLOUD_CONFLICT'));
  const preview = await f.manager.preview(f.scope);
  await expect(f.manager.confirm({ ...f.scope, previewId: preview.previewId, confirmed: true })).rejects.toThrow('CLOUD_CONFLICT');
  expect(f.manager.localProjects()).toHaveLength(1);
  expect(f.store.db.prepare('SELECT count(*) FROM project_team_transfers').pluck().get()).toBe(0);
});

/** Machine holds an approved box. Private sketches holds a draft. */
function levels(version?: 1) {
  const f = fixture();
  if (version) f.directory.levelImportVersion = version;
  const { projectId } = f.scope;
  const machine = createWhiteboardNode(f.store, { projectId, title: 'Machine', x: 0, y: 0, subBoard: true });
  createWhiteboardNode(f.store, { projectId, title: 'Coin slot', x: 0, y: 0, boardId: machine.id });
  const sketches = createWhiteboardNode(f.store, { projectId, title: 'Private sketches', x: 300, y: 0, subBoard: true });
  const lamp = createWhiteboardNode(f.store, { projectId, title: 'Private lamp', x: 0, y: 0, boardId: sketches.id, planState: 'draft' });
  const ready = (previewId: string) => ({ ...f.scope, previewId, confirmed: true as const });
  return { ...f, machine, sketches, lamp, ready };
}

it('keeps a project with sub-boards on this device until the server declares levels', async () => {
  const f = levels();
  await expect(f.manager.preview(f.scope)).rejects.toThrow('PLAN_SUBBOARDS');
  f.directory.levelImportVersion = 1;
  const preview = await f.manager.preview(f.scope);
  expect(preview).toMatchObject({ nodes: 2, boards: 1, blocked: false });
  expect(preview.choices?.map(choice => choice.kind)).toEqual(['board', 'node']);
  delete f.directory.levelImportVersion;
  await expect(f.manager.confirm(f.ready(preview.previewId))).rejects.toThrow('PLAN_SUBBOARDS');
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
  expect(f.manager.pending()).toEqual([]);
});

it('sends approved levels and a private one only after it was chosen', async () => {
  const f = levels(1);
  const { choices, review } = await f.manager.preview(f.scope);
  expect(JSON.stringify(review)).not.toContain('Private');
  expect(choices).toMatchObject([{ id: f.sketches.id }, { id: f.lamp.id, requires: [f.sketches.id] }]);
  await expect(f.manager.preview({ ...f.scope, includeIds: [f.lamp.id] })).rejects.toThrow('PLAN_INVALID');
  const chosen = await f.manager.preview({ ...f.scope, includeIds: [f.sketches.id] });
  expect(chosen).toMatchObject({ nodes: 3, boards: 2 });
  await f.manager.confirm(f.ready(chosen.previewId));
  const { plan } = f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan;
  expect(plan.version).toBe(2);
  expect(plan.nodes.map(node => [node.title, node.boardId, node.subBoard])).toEqual([
    ['Machine', null, true], ['Coin slot', f.machine.id, false], ['Private sketches', null, true]]);
  expect(JSON.stringify(plan)).not.toContain('Private lamp');
});

it('sends the same request to a server with levels while a project has no sub-board', async () => {
  const f = fixture();
  createWhiteboardNode(f.store, { projectId: f.scope.projectId, title: 'Entrance', x: 0, y: 0 });
  await f.manager.preview(f.scope);
  const before = JSON.stringify(snapshotTeamPlan(f.store, f.scope.projectId, { includeIds: [] }).plan);
  f.directory.levelImportVersion = 1;
  const preview = await f.manager.preview(f.scope);
  expect(preview).not.toHaveProperty('boards');
  await f.manager.confirm({ ...f.scope, previewId: preview.previewId, confirmed: true });
  expect(JSON.stringify((f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan).plan)).toBe(before);
});

it.each(['server without levels', 'first sub-board'])('can still release an interrupted transfer after a change (%s)', async change => {
  const f = change === 'first sub-board' ? fixture() : levels(1);
  f.cloud.importPlan.mockRejectedValueOnce(Error('CLOUD_UNAVAILABLE'));
  const first = await f.manager.preview(f.scope);
  const ready = (previewId: string) => ({ ...f.scope, previewId, confirmed: true as const });
  await expect(f.manager.confirm(ready(first.previewId))).rejects.toThrow('CLOUD_UNAVAILABLE');
  if (change === 'first sub-board') createWhiteboardNode(f.store, { projectId: f.scope.projectId, title: 'Machine', x: 0, y: 0, subBoard: true });
  else delete f.directory.levelImportVersion;
  const manager = f.restart();
  const again = await manager.preview(f.scope);
  // An empty sub-board stays on this device, so the earlier plan is unchanged and can be sent again.
  expect(again).toMatchObject({ canCancel: true, pendingChanges: change !== 'first sub-board' });
  await manager.cancel(ready(again.previewId));
  expect(manager.pending()).toEqual([]);
});

/** Coins explains a word for the primary task and is released as project knowledge. Rules lies in the archive, Draft in the trash. */
function references(version?: 1) {
  const f = fixture();
  if (version) f.directory.referenceImportVersion = version;
  const mark = (id: string) => f.store.db.prepare('INSERT INTO card_references(id,stamp,created_at) VALUES(?,?,?)').run(id, randomUUID(), '2026-12-23T09:00:00.000Z');
  const coins = f.create('Coins'), rules = f.create('Rules'), draft = f.create('Draft');
  for (const card of [coins, rules, draft]) mark(card.id);
  f.store.db.prepare('INSERT INTO card_knowledge(id,text_hash,stamp,created_at) VALUES(?,?,?,?)').run(coins.id, 'a'.repeat(64), randomUUID(), '2026-12-23T09:00:00.000Z');
  f.store.db.prepare('UPDATE cards SET archived_at=? WHERE id=?').run('2026-12-23T09:00:00.000Z', rules.id);
  localCardTrash(f.store, trashRequest(f.store.card(draft.id)));
  const ready = (previewId: string) => ({ ...f.scope, previewId, confirmed: true as const });
  return { ...f, mark, coins, rules, ready };
}

it('keeps a project with references on this device until the server declares them', async () => {
  const f = references();
  await expect(f.manager.preview(f.scope)).rejects.toThrow('PLAN_REFERENCES');
  f.directory.referenceImportVersion = 1;
  const preview = await f.manager.preview(f.scope);
  expect(preview).toMatchObject({ cards: 3, archived: 1, references: 2, blocked: false, excluded: { releases: 1 } });
  delete f.directory.referenceImportVersion;
  await expect(f.manager.confirm(f.ready(preview.previewId))).rejects.toThrow('PLAN_REFERENCES');
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
  expect(f.manager.pending()).toEqual([]);
});

it('names the references of a plan and nothing about their releases', async () => {
  const f = references(1);
  const { previewId } = await f.manager.preview(f.scope);
  await f.manager.confirm(f.ready(previewId));
  const { plan } = f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan;
  expect(plan.version).toBe(1);
  expect(plan.references).toEqual([f.coins.id, f.rules.id].sort());
  expect(plan.cards.map(card => card.title).sort()).toEqual(['Coins', 'Plan the stage', 'Rules']);
  expect(JSON.stringify(plan)).not.toMatch(/Draft|knowledge|stamp|aaaaaaaa/);
  // The project on this device stays as it was.
  expect(f.store.db.prepare('SELECT count(*) FROM card_references').pluck().get()).toBe(3);
});

it('sends the same request to a server with references while a project has none', async () => {
  const f = fixture();
  const before = JSON.stringify(snapshotTeamPlan(f.store, f.scope.projectId, { includeIds: [] }).plan);
  f.directory.referenceImportVersion = 1;
  const preview = await f.manager.preview(f.scope);
  expect(preview).not.toHaveProperty('references');
  expect(preview.excluded).not.toHaveProperty('releases');
  await f.manager.confirm({ ...f.scope, previewId: preview.previewId, confirmed: true });
  expect(JSON.stringify((f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan).plan)).toBe(before);
});

it.each(['server without references', 'first reference'])('can release an interrupted transfer after a change (%s)', async change => {
  const f = change === 'first reference' ? fixture() : references(1);
  f.cloud.importPlan.mockRejectedValueOnce(Error('CLOUD_UNAVAILABLE'));
  const first = await f.manager.preview(f.scope);
  const ready = (previewId: string) => ({ ...f.scope, previewId, confirmed: true as const });
  await expect(f.manager.confirm(ready(first.previewId))).rejects.toThrow('CLOUD_UNAVAILABLE');
  if (change === 'first reference') f.store.db.prepare('INSERT INTO card_references(id,stamp,created_at) VALUES(?,?,?)')
    .run(f.primary.id, randomUUID(), '2026-12-23T09:00:00.000Z');
  else delete f.directory.referenceImportVersion;
  const manager = f.restart();
  const again = await manager.preview(f.scope);
  expect(again).toMatchObject({ canCancel: true, pendingChanges: true });
  await manager.cancel(ready(again.previewId));
  expect(manager.pending()).toEqual([]);
});

/** Two labels hang on cards, only the first has a color. The last one hangs nowhere. */
function labelled() {
  const f = fixture(), { projectId } = f.scope;
  f.store.updateCard({ id: f.primary.id, labels: ['Stage', 'Food'] });
  for (const [name, color] of [['Stage', 'red'], ['Unused', 'blue']] as const) {
    const known = f.store.snapshot(projectId).projectLabels!.find(label => label.name === name);
    f.store.saveProjectLabel({ projectId, id: known?.id ?? null, name, color, revision: known?.revision ?? null });
  }
  const plans = () => f.cloud.importPlan.mock.calls.flatMap(([, data]) => 'plan' in data ? [data] : []);
  const ready = (previewId: string) => ({ ...f.scope, previewId, confirmed: true as const });
  return { ...f, plans, ready };
}

it('sends the colors of labels that hang on cards, and only to a server that takes them', async () => {
  for (const version of [undefined, 1] as const) {
    const f = labelled(), plain = snapshotTeamPlan(f.store, f.scope.projectId, { includeIds: [] }).plan;
    expect(plain.cards[0]!.labels).toEqual(['Stage', 'Food']);
    expect(plain).not.toHaveProperty('labels');
    if (version) f.directory.labelImportVersion = version;
    await f.manager.confirm(f.ready((await f.manager.preview(f.scope)).previewId));
    const [{ plan }] = f.plans() as [ImportTeamPlan];
    expect(JSON.stringify(plan)).toBe(JSON.stringify({ ...plain, ...(version && { labels: [{ name: 'Stage', color: 'red' }] }) }));
  }
});

it('keeps the request the same while no label has a color', async () => {
  const f = fixture();
  f.store.updateCard({ id: f.primary.id, labels: ['Food'] });
  const plain = JSON.stringify(snapshotTeamPlan(f.store, f.scope.projectId, { includeIds: [] }).plan);
  f.directory.labelImportVersion = 1;
  await f.manager.confirm({ ...f.scope, previewId: (await f.manager.preview(f.scope)).previewId, confirmed: true });
  expect(JSON.stringify((f.cloud.importPlan.mock.calls[0]![1] as ImportTeamPlan).plan)).toBe(plain);
});

it('goes on with a request that an earlier version sent without colors', async () => {
  const f = labelled();
  f.cloud.importPlan.mockRejectedValueOnce(Error('CLOUD_UNAVAILABLE'));
  await expect(f.manager.confirm(f.ready((await f.manager.preview(f.scope)).previewId))).rejects.toThrow('CLOUD_UNAVAILABLE');
  f.directory.labelImportVersion = 1;
  const manager = f.restart(), again = await manager.preview(f.scope);
  expect(again).toMatchObject({ canCancel: true, pendingChanges: false });
  await manager.confirm(f.ready(again.previewId));
  expect(f.plans()[1]).toEqual(f.plans()[0]);
});

it('can release an interrupted transfer when the server no longer takes the colors', async () => {
  const f = labelled();
  f.directory.labelImportVersion = 1;
  f.cloud.importPlan.mockRejectedValueOnce(Error('CLOUD_UNAVAILABLE'));
  await expect(f.manager.confirm(f.ready((await f.manager.preview(f.scope)).previewId))).rejects.toThrow('CLOUD_UNAVAILABLE');
  delete f.directory.labelImportVersion;
  const manager = f.restart(), again = await manager.preview(f.scope);
  expect(again).toMatchObject({ canCancel: true, pendingChanges: true });
  await manager.cancel(f.ready(again.previewId));
  expect(manager.pending()).toEqual([]);
});

it('asks for a new look when the server changes its mind about colors in between', async () => {
  const f = labelled();
  f.directory.labelImportVersion = 1;
  const { previewId } = await f.manager.preview(f.scope);
  delete f.directory.labelImportVersion;
  await expect(f.manager.confirm(f.ready(previewId))).rejects.toThrow('PLAN_CHANGED');
  expect(f.plans()).toEqual([]);
  expect(f.manager.pending()).toEqual([]);
});
