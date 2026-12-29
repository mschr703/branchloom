import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { brainstormIdeas } from '../../src/main/brainstorm';
import { SessionRunner } from '../../src/main/cli';
import { discussDesign } from '../../src/main/design-discussion';
import { DevEnvironmentRunner } from '../../src/main/dev-environment';
import { GuidedDevEnvironment } from '../../src/main/guided-dev-environment';
import { discussIdea } from '../../src/main/ideas';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { StudioStore } from '../../src/main/store';
import { discussTaskDraft } from '../../src/main/task-draft';
import { createCoordinatorDatabaseBackup, restoreCoordinatorDatabaseBackup } from '../../src/main/team-coordinator-backup';
import { createOfflineHostedBundle, restoreOfflineHostedBundle } from '../../src/main/team-coordinator-full-backup';
import { bootstrapHostedWorkspace } from '../../src/main/team-hosted-accounts';
import { importTeamMemberResultForReview } from '../../src/main/team-member-review-import';
import type { TeamMemberTransferStore } from '../../src/main/team-member-transfer-store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { discussWhiteboardSelection } from '../../src/main/whiteboard-discussion';
import { discussWhiteboardLevel } from '../../src/main/whiteboard-level-talk';
import { createWhiteboardNode } from '../../src/main/whiteboard';
import { proposeCardWireframe } from '../../src/main/wireframe-proposal';
import { proposeWorkflow, type PlannerExecutor } from '../../src/main/workflow-planner';

vi.mock('node:fs', async original => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, rmSync: vi.fn(fs.rmSync), renameSync: vi.fn(fs.renameSync), mkdtempSync: vi.fn(fs.mkdtempSync) };
});
const real = await vi.importActual<typeof import('node:fs')>('node:fs');

/** Node 24.11 under Windows: the recursive form reports success and leaves a folder with an umlaut in its path as it is. */
beforeEach(() => {
  vi.mocked(rmSync).mockImplementation((path, options) => { if (!options?.recursive) real.rmSync(path, options); });
  return () => { vi.mocked(rmSync).mockReset(); vi.mocked(renameSync).mockReset(); vi.unstubAllEnvs(); };
});

function folder(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-temporary-ü-')));
  if (process.platform !== 'win32') chmodSync(root, 0o700);
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  return root;
}
const inside = (root: string, name: string) => { const path = join(root, name); mkdirSync(path, { mode: 0o700 }); return path; };

function fixture() {
  const root = folder(), temporary = inside(root, 'Übergabe für Jürgen'), path = inside(root, 'project');
  writeFileSync(join(path, 'package.json'), JSON.stringify({ name: 'synthetic', scripts: { dev: 'vite' } }));
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', 'base']])
    expect(spawnSync('git', args, { cwd: path, windowsHide: true }).status).toBe(0);
  for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, temporary);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); });
  const projectId = store.createProject({ name: 'Synthetic', path }).id;
  const cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Menü bauen' }).id;
  const codex = { name: 'Synthetic Codex', kind: 'codex' as const, command: process.execPath, args: [], model: null, enabled: true };
  store.saveWorkflowAgentSettings({ agentId: store.saveAgent(codex).id, model: 'test-model', effort: 'low' });
  return { root, path, temporary, store, projectId, cardId, codex };
}
const turns = [{ role: 'user' as const, text: 'Was fehlt noch?' }];
const calls: Record<string, (f: ReturnType<typeof fixture>, execute: PlannerExecutor) => Promise<unknown>> = {
  'an idea': ({ store, projectId }, execute) => discussIdea(store, { projectId, title: '', body: '', category: 'idea', turns }, execute),
  'a brainstorm': ({ store, projectId }, execute) => brainstormIdeas(store, { projectId, includeProject: false, turns }, undefined, execute),
  'a task draft': ({ store, projectId }, execute) => discussTaskDraft(store, { projectId, turns }, execute),
  'a planned workflow': ({ store, projectId }, execute) => proposeWorkflow(store, { projectId, request: 'Plane das Menü.' }, execute),
  'selected whiteboard boxes': ({ store, projectId }, execute) => discussWhiteboardSelection(store, { projectId, question: 'Was fehlt?',
    recipientKey: projectChatSettings(store).recipient!.key,
    nodeIds: [createWhiteboardNode(store, { projectId, x: 0, y: 0, title: 'Menü', description: '', planState: 'draft' }).id] }, execute),
  'a whole whiteboard': ({ store, projectId }, execute) => discussWhiteboardLevel(store, { projectId, boardId: null, question: '', plan: true, recipientKey: projectChatSettings(store).recipient!.key }, execute),
  'a wireframe': ({ store, projectId, cardId }, execute) => proposeCardWireframe(store, { projectId, cardId }, execute),
  'the design': ({ store, projectId }, execute) => discussDesign(store, { projectId, expectedRevision: 0, workspaceId: null, draft: { text: 'Hell.', requestScreenshot: false }, question: 'Was passt?' }, execute),
  'the preview setup': ({ store, projectId, cardId }, execute) => new GuidedDevEnvironment(store, new DevEnvironmentRunner(store), execute).advise({ projectId, cardId }),
};

it.each(Object.keys(calls))('leaves nothing about %s in the temporary folder', async kind => {
  const f = fixture();
  let written = '';
  await expect(calls[kind]!(f, async ({ outputPath }) => {
    writeFileSync(outputPath, 'Vertraulich');
    written = outputPath;
    throw Error('Synthetic stop');
  })).rejects.toThrow();
  expect(written.startsWith(f.temporary)).toBe(true);
  expect(readdirSync(f.temporary)).toEqual([]);
});

it('leaves nothing of a run that could not start', () => {
  const f = fixture();
  const { id: agentId } = f.store.saveAgent({ ...f.codex, args: ['--sandbox', 'read-only'] });
  expect(() => new SessionRunner(f.store, () => {}, () => {}).start({ cardId: f.cardId, agentId, mode: 'one-shot', prompt: 'Baue das Menü.' })).toThrow('workspace-write');
  expect(readdirSync(f.temporary)).toEqual([]);
});

const interrupted = () => vi.mocked(renameSync).mockImplementationOnce(() => { throw Error('Synthetic stop'); });

it('leaves no half restored team database behind', async () => {
  const root = folder(), dataDirectory = inside(root, 'data'), backupDirectory = inside(root, 'backups'), out = inside(root, 'out');
  const store = new StudioStore(join(dataDirectory, 'team.sqlite'));
  const projectId = store.createProject({ name: 'Synthetic', path: inside(root, 'project') }).id;
  createTeamWorkspace(store.db, { workspaceName: 'Synthetic', projectId, ownerName: 'Owner' });
  store.close();
  if (process.platform !== 'win32') chmodSync(join(dataDirectory, 'team.sqlite'), 0o600);
  const { file } = await createCoordinatorDatabaseBackup({ dataDirectory, backupDirectory });
  interrupted();
  await expect(restoreCoordinatorDatabaseBackup({ backupFile: file, targetDirectory: join(out, 'restored') })).rejects.toThrow('Synthetic stop');
  expect(readdirSync(out)).toEqual([]);
});

function hosted() {
  const root = folder(), dataDirectory = inside(root, 'data'), backupDirectory = inside(root, 'backups');
  const store = new StudioStore(join(dataDirectory, 'team.sqlite'));
  bootstrapHostedWorkspace(store, { dataDirectory, workspaceName: 'Synthetic', projectName: 'Synthetic', ownerName: 'Owner' });
  store.close();
  if (process.platform !== 'win32') chmodSync(join(dataDirectory, 'team.sqlite'), 0o600);
  return { root, dataDirectory, backupDirectory };
}

it('leaves no half written team bundle behind', async () => {
  const f = hosted();
  interrupted();
  await expect(createOfflineHostedBundle(f)).rejects.toThrow('Synthetic stop');
  expect(readdirSync(f.backupDirectory)).toEqual([]);
});

it('leaves no half restored team bundle behind', async () => {
  const f = hosted(), out = inside(f.root, 'out');
  const { directory } = await createOfflineHostedBundle(f);
  interrupted();
  await expect(restoreOfflineHostedBundle({ bundleDirectory: directory, targetDirectory: join(out, 'restored') })).rejects.toThrow('Synthetic stop');
  expect(readdirSync(out)).toEqual([]);
});

it('leaves no checkout of a member result that is not a readable bundle', () => {
  const { root, path } = fixture(), appDataDirectory = inside(root, 'app'), bundle = join(root, 'result.bundle'), text = 'Not a bundle';
  writeFileSync(bundle, text);
  const manifest = { transferId: randomUUID(), bundleBytes: text.length, bundleSha256: createHash('sha256').update(text).digest('hex'),
    baseCommit: spawnSync('git', ['rev-parse', 'HEAD'], { cwd: path, encoding: 'utf8', windowsHide: true }).stdout.trim() };
  const transferStore = { bundleForImport: () => ({ path: bundle, receipt: { state: 'quarantined', manifest } }) } as unknown as TeamMemberTransferStore;
  expect(() => importTeamMemberResultForReview({ transferStore, transferId: manifest.transferId, hostCheckoutPath: path, appDataDirectory })).toThrow();
  const left = (readdirSync(appDataDirectory, { recursive: true }) as string[]).filter(name => name.includes(manifest.transferId));
  expect(vi.mocked(mkdtempSync).mock.calls.at(-1)![0]).toContain(manifest.transferId);
  expect(left).toEqual([]);
});
