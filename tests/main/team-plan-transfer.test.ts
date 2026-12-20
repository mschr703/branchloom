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
import { transferGitStatus } from '../../src/main/team-agent-checkout';
import { CloudAccountClient } from '../../src/main/cloud-account-client';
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
      const receipt = { id: remoteId, name: data.plan.name, digest: data.digest };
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
