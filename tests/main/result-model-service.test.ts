import Database from 'better-sqlite3';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { readDraftModel, readProjectModels } from '../../src/main/result-model-files';
import { ResultModelService } from '../../src/main/result-model-service';
import { git, verifiedCardWorktree } from '../../src/main/worktree-inspection';
import type { ModelResults } from '../../src/shared/result-models';

vi.mock('../../src/main/result-model-files', () => ({ readProjectModels: vi.fn(), readDraftModel: vi.fn() }));
vi.mock('../../src/main/worktree-inspection', () => ({ git: vi.fn(), verifiedCardWorktree: vi.fn() }));

const scope = { projectId: 'project' };
const team = { ...scope, remote: { ...scope, workspaceId: 'workspace', expectedMemberId: 'member' } };
const target = { file: 'Harbor.rbxl', id: 'studio-one' };
const selected = { studioId: target.id, studioPath: 'Workspace/Dock/Crane' };
const local = { checkoutPath: 'team-checkout', actor: { memberId: 'member' } };
const live: ModelResults = {
  models: [{ id: 'studio:harbor', name: 'Harbor', source: 'studio', revision: 'v1', skipped: 0, data: { kind: 'parts', parts: [] } }],
  missingTextures: 2, rejected: 1,
};
const files: ModelResults = {
  models: [{ id: 'project:Knot.glb', name: 'Knot', source: 'project', revision: 'v2', skipped: 0, data: { kind: 'glb', bytes: new Uint8Array() } }],
  rejected: 3,
};

function fixture() {
  const store = {
    db: new Database(':memory:'),
    project: vi.fn().mockReturnValue({ path: 'project-root' }), worktreeBase: 'owned',
    card: vi.fn().mockReturnValue({ id: 'card', ...scope, archivedAt: null }), cardWorktree: vi.fn().mockReturnValue({ ...scope, cardId: 'card' }),
  };
  onTestFinished(() => store.db.close());
  const setup = { localCheckout: vi.fn().mockResolvedValue(local), ownedWorktree: vi.fn().mockResolvedValue('team-draft') };
  const discover = vi.fn(async () => [target]);
  const capture = vi.fn(async () => live);
  const enabled = vi.fn(() => true);
  const board = vi.fn().mockResolvedValue({ cards: [{ id: 'card' }] });
  const service = new ResultModelService(store, setup, discover, capture, enabled, { board });
  vi.mocked(readProjectModels).mockResolvedValue(files);
  return { service, store, setup, discover, capture, enabled, board };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it('requires an explicit, single-use offer for the same project and never uses renderer paths or code', async () => {
  const { service, capture, discover } = fixture();
  const request = { ...scope, ...selected, code: 'untrusted', path: 'untrusted' };
  await expect(service.read(request)).rejects.toThrow('Select Studio again');
  expect(discover).not.toHaveBeenCalled();
  expect(await service.list(scope)).toEqual([target]);
  expect(await service.read(scope)).toMatchObject(files);
  await expect(service.read({ ...request, projectId: 'other' })).rejects.toThrow();
  await expect(service.read({ ...request, studioId: 'invented' })).rejects.toThrow();
  await expect(service.read({ ...team, studioId: target.id })).rejects.toThrow();
  expect(capture).not.toHaveBeenCalled();
  expect(await service.read(request)).toMatchObject({
    models: [...live.models, ...files.models], rejected: 4, missingTextures: 2, studio: target,
  });
  expect(capture).toHaveBeenCalledWith({ ...target, objectPath: selected.studioPath }, expect.any(AbortSignal));
  expect(readProjectModels).toHaveBeenLastCalledWith('project-root');
  await expect(service.read(request)).rejects.toThrow('Select Studio again');
  expect(await service.read({ projectId: 'other' })).toMatchObject(files);
  expect(await service.read({ ...scope, studioId: null })).toMatchObject(files);
  expect(await service.read(scope)).toMatchObject(files);
  expect(capture).toHaveBeenCalledOnce();
});

it('expires offers after a minute and keeps project files usable if the selected Studio closes', async () => {
  const { service, capture } = fixture();
  const now = vi.spyOn(Date, 'now').mockReturnValue(10_000);
  await service.list(scope);
  now.mockReturnValue(70_001);
  await expect(service.read({ ...scope, ...selected })).rejects.toThrow('Select Studio again');
  expect(capture).not.toHaveBeenCalled();
  await service.list(scope);
  capture.mockRejectedValueOnce(Error('Closed'));
  expect(await service.read({ ...scope, ...selected })).toMatchObject({ ...files, studio: target, issue: 'offline' });
});

it('requires matching project, workspace and account, and never falls back to private files for a missing team checkout', async () => {
  const { service, setup, store, discover, capture } = fixture();
  for (const change of [{ projectId: 'elsewhere' }, { workspaceId: '' }, { expectedMemberId: undefined }]) {
    const invalid = { ...scope, remote: { ...team.remote, ...change } };
    await expect(service.list(invalid)).rejects.toThrow('Project mismatch');
    await expect(service.read(invalid)).rejects.toThrow('Project mismatch');
  }
  expect(setup.localCheckout).not.toHaveBeenCalled();
  expect(discover).not.toHaveBeenCalled();
  await service.list(team);
  await expect(service.read({ ...scope, remote: { ...team.remote, workspaceId: 'other' }, studioId: target.id })).rejects.toThrow();
  setup.localCheckout.mockResolvedValue({ ...local, actor: { memberId: 'other' } });
  await expect(service.read({ ...team, studioId: target.id })).rejects.toThrow('Account changed');
  await expect(service.read({ ...scope, remote: { ...team.remote, expectedMemberId: 'other' }, studioId: target.id })).rejects.toThrow();
  expect(capture).not.toHaveBeenCalled();
  setup.localCheckout.mockResolvedValue({ ...local, checkoutPath: null });
  await expect(service.read({ ...team, ...selected })).rejects.toThrow('Select Studio again');
  await service.list(team);
  expect(await service.read({ ...team, ...selected })).toMatchObject({ ...live, studio: target, noCheckout: true });
  expect(store.project).not.toHaveBeenCalled();
  expect(readProjectModels).not.toHaveBeenCalled();
});

it('rechecks identity after discovery and checkout ownership after a read', async () => {
  const { service, setup, capture } = fixture();
  setup.localCheckout.mockResolvedValueOnce(local).mockResolvedValueOnce({ ...local, actor: { memberId: 'other' } });
  await expect(service.list(team)).rejects.toThrow('Account changed');
  await expect(service.read({ ...team, studioId: target.id })).rejects.toThrow('Select Studio again');
  expect(capture).not.toHaveBeenCalled();
  setup.localCheckout.mockResolvedValueOnce(local).mockResolvedValueOnce({ ...local, checkoutPath: 'different' });
  await expect(service.read(team)).rejects.toThrow('Source changed');
  expect(readProjectModels).toHaveBeenCalledWith('team-checkout');
});

it('cannot bind Studio indirectly by adding an offered id to a draft request', async () => {
  const { service, capture } = fixture();
  await service.list(scope);
  await expect(service.read({ ...scope, studioId: target.id, draft: { cardId: 'invalid' } })).rejects.toThrow();
  expect(await service.read(scope)).toMatchObject(files);
  expect(capture).not.toHaveBeenCalled();
});

it('binds selected draft data to the last completed run, listed file and checkout on both reads', async () => {
  const { service, store, capture } = fixture();
  const file = 'folder/object.html';
  const request = { ...scope, draft: { cardId: 'card', runId: 'run', file } };
  const db = store.db;
  db.exec(`CREATE TABLE sessions (id, project_id, card_id, worktree_path, state, exit_code, started_at, ended_at);
    CREATE TABLE session_run_git_result (session_id, git_scope, git_head, files_json);
    CREATE TABLE queue_review_launches (session_id, source_head);
    INSERT INTO sessions VALUES ('run','project','card','folder-root','exited',0,1,2);
    INSERT INTO session_run_git_result VALUES ('run','card-worktree','revision','["folder/object.html"]');`);
  vi.mocked(git).mockImplementation(async (_root, args) => args.includes('HEAD') ? 'revision\n' : 'base\ncommon\nfolder/\n');
  vi.mocked(verifiedCardWorktree).mockResolvedValue('folder-root');
  vi.mocked(readDraftModel).mockResolvedValue(files.models);
  for (const draft of [{ file }, { runId: 'other', file }, { runId: 'run', file: 'folder/unknown.html' },
    { runId: 'run', file: 'object.html' }, { runId: 'run', file: 'folder/private.txt' }]) {
    await expect(service.read({ ...scope, draft: { cardId: 'card', ...draft } })).rejects.toThrow();
  }
  expect(readDraftModel).not.toHaveBeenCalled();
  await expect(service.read(request)).resolves.toMatchObject({ models: files.models });
  expect(readDraftModel).toHaveBeenCalledWith('folder-root', file);
  db.exec(`INSERT INTO sessions VALUES ('review','project','card',NULL,'exited',0,2,3);
    INSERT INTO queue_review_launches VALUES ('review','revision')`);
  await expect(service.read(request)).resolves.toMatchObject({ models: files.models });
  db.exec("UPDATE queue_review_launches SET source_head = 'elsewhere'");
  await expect(service.read(request)).rejects.toThrow();
  db.exec("UPDATE queue_review_launches SET source_head = 'revision'; UPDATE sessions SET state='running' WHERE id='review'");
  await expect(service.read(request)).rejects.toThrow();
  db.exec("UPDATE sessions SET state='exited' WHERE id='review'");
  vi.mocked(readDraftModel).mockImplementationOnce(async () => {
    db.exec("INSERT INTO sessions VALUES ('new','project','card','folder-root','running',NULL,3,NULL)");
    return files.models;
  });
  await expect(service.read(request)).rejects.toThrow();
  db.exec("DELETE FROM sessions WHERE id = 'new'; UPDATE session_run_git_result SET git_head = 'changed'");
  await expect(service.read(request)).rejects.toThrow();
  expect(readDraftModel).toHaveBeenCalledTimes(3);
  expect(readProjectModels).not.toHaveBeenCalled();
  expect(capture).not.toHaveBeenCalled();
});

it('confirms team file permission again after reading and drops a revoked request', async () => {
  const { service, setup } = fixture();
  const draft = { cardId: 'card', runId: 'run', file: 'object.json' };
  const { file, ...target } = draft;
  setup.ownedWorktree.mockResolvedValueOnce('folder').mockResolvedValueOnce(null);
  vi.mocked(readDraftModel).mockResolvedValueOnce(files.models);
  await expect(service.read({ ...team, draft })).rejects.toThrow('Run unavailable');
  expect(setup.ownedWorktree).toHaveBeenCalledTimes(2);
  expect(setup.ownedWorktree).toHaveBeenCalledWith({ ...team.remote, ...target }, 'owned', file);
  expect(readDraftModel).toHaveBeenCalledWith('folder', file);
});

it('only reads a verified, non-archived private card worktree with its original project prefix', async () => {
  const { service, store, capture } = fixture();
  const request = { ...scope, draft: { cardId: 'card' } };
  await service.list(scope);
  await service.read({ ...scope, ...selected });
  store.cardWorktree.mockReturnValueOnce({ projectId: 'elsewhere' });
  await expect(service.read(request)).rejects.toThrow('Invalid draft');
  store.card.mockReturnValueOnce({ archivedAt: 'archived' });
  await expect(service.read(request)).rejects.toThrow('Invalid draft');
  expect(git).not.toHaveBeenCalled();
  vi.mocked(git).mockResolvedValue('base\ncommon\nsubproject/\n');
  vi.mocked(verifiedCardWorktree).mockResolvedValue('verified');
  expect(await service.read(request)).toMatchObject(files);
  expect(readProjectModels).toHaveBeenLastCalledWith(join('verified', 'subproject/'));
  expect(verifiedCardWorktree).toHaveBeenCalledTimes(2);
  expect(capture).toHaveBeenCalledOnce();
});

it('reads only a team draft owned by this member, card and run, and rechecks it before returning', async () => {
  const { service, setup, capture } = fixture();
  const draft = { cardId: 'card', runId: 'run' };
  await expect(service.read({ ...team, draft: { cardId: 'card' } })).rejects.toThrow('Missing run');
  setup.ownedWorktree.mockResolvedValueOnce(null);
  await expect(service.read({ ...team, draft })).rejects.toThrow('Run unavailable');
  expect(readProjectModels).not.toHaveBeenCalled();
  expect(await service.read({ ...team, draft })).toMatchObject(files);
  expect(setup.ownedWorktree).toHaveBeenCalledWith({ ...team.remote, ...draft }, 'owned');
  expect(readProjectModels).toHaveBeenCalledWith('team-draft');
  setup.ownedWorktree.mockResolvedValueOnce('team-draft').mockResolvedValueOnce('different');
  await expect(service.read({ ...team, draft })).rejects.toThrow('Source changed');
  expect(capture).not.toHaveBeenCalled();
});

it('shares an in-flight capture and discards both responses if disconnected before completion', async () => {
  const { service, capture } = fixture();
  let release!: (result: ModelResults) => void;
  const gate = new Promise<ModelResults>(resolve => { release = resolve; });
  capture.mockReturnValue(gate);
  await service.list(scope);
  const requests = Promise.allSettled([service.read({ ...scope, ...selected }), service.read(scope)]);
  await vi.waitFor(() => expect(capture).toHaveBeenCalledOnce());
  await service.read({ ...scope, studioId: null });
  release(live);
  expect(await requests).toMatchObject([
    { status: 'rejected', reason: Error('Source changed') },
    { status: 'rejected', reason: Error('Source changed') },
  ]);
  expect(capture).toHaveBeenCalledOnce();
});

it('denies access by default, invalidates the discovery on disable and preserves local files', async () => {
  const { service, store, setup, discover, capture, enabled } = fixture();
  const fresh = new ResultModelService(store, setup, discover, capture);
  await expect(fresh.list(scope)).rejects.toThrow('extension');
  expect(discover).not.toHaveBeenCalled();
  await service.list(scope);
  enabled.mockReturnValue(false);
  await expect(service.read({ ...scope, ...selected })).rejects.toThrow('extension');
  enabled.mockReturnValue(true);
  await expect(service.read({ ...scope, ...selected })).rejects.toThrow('Select Studio again');
  await service.list(scope);
  await service.read({ ...scope, ...selected });
  enabled.mockReturnValue(false);
  expect(await service.read(scope)).toMatchObject(files);
  enabled.mockReturnValue(true);
  expect(await service.read(scope)).toMatchObject(files);
  expect(capture).toHaveBeenCalledOnce();
});

it('requires a new offer for a changed path and withdraws a binding after a local card is archived', async () => {
  const { service, capture, store } = fixture();
  await service.list(scope);
  for (const studioPath of [undefined, 'Workspace', 'Workspace/../Other']) {
    await expect(service.read({ ...scope, ...selected, studioPath })).rejects.toThrow();
  }
  const request = { ...scope, ...selected, studioCardId: 'card' };
  store.card.mockReturnValueOnce({ id: 'card', projectId: 'other' });
  await expect(service.read(request)).rejects.toThrow('Card unavailable');
  expect(capture).not.toHaveBeenCalled();
  await service.list(scope);
  expect((await service.read(request)).studio).toEqual({ ...target, cardId: 'card', objectPath: selected.studioPath });
  await expect(service.read({ ...scope, studioPath: 'Workspace/Other' })).rejects.toThrow();
  store.card.mockReturnValueOnce({ id: 'card', ...scope, archivedAt: 'now' });
  await expect(service.read(scope)).rejects.toThrow('Card unavailable');
  expect(await service.read(scope)).toMatchObject(files);
  expect(capture).toHaveBeenCalledOnce();
});

it('rechecks shared card visibility before and after the read without disclosing any Studio information', async () => {
  const { service, board, capture } = fixture();
  await service.list(team);
  const request = { ...team, ...selected, studioCardId: 'card' };
  board.mockResolvedValueOnce({ cards: [{ id: 'card' }] }).mockResolvedValueOnce({ cards: [] });
  await expect(service.read(request)).rejects.toThrow('Card unavailable');
  expect(board.mock.calls).toEqual(Array(2).fill([{ ...team.remote, focusCardId: 'card' }]));
  expect(await service.read(team)).toMatchObject(files);
  expect(capture).toHaveBeenCalledOnce();
});
