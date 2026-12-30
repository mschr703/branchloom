import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cardLinks } from '../../src/main/card-links';
import { cardWorkspaceView, setCardWorkspace } from '../../src/main/card-workspace-view';
import { reviewCardWorktreeConflicts } from '../../src/main/conflict-radar';
import { previewCardDiff } from '../../src/main/diff-review';
import { cardBase, gitDefaults, saveGitDefaults, startsInOwnFolder } from '../../src/main/git-defaults';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { setProjectRunCapacity } from '../../src/main/parallel-runs';
import { ProjectQueueEngine } from '../../src/main/queue';
import { queueStartPreview } from '../../src/main/queue-start-review';
import { StudioStore } from '../../src/main/store';
import { reviewCardBasis } from '../../src/main/worktree-basis-update';
import { WorkflowEngine } from '../../src/main/workflows';
import type { SessionRunner } from '../../src/main/cli';
import type { CardWorkspaceChoice } from '../../src/shared/card-workspace';
import type { GitDefaults } from '../../src/shared/git-defaults';
import type { WorkflowStep } from '../../src/shared/types';

vi.mock('node:child_process', { spy: true });

const roots: string[] = [], stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
    catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    }
  }
});

function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', ['-c', 'user.name=Studio Test', '-c', 'user.email=studio-test@example.invalid', '-c', 'core.autocrlf=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}

/** The project folder is on main. develop and release exist next to it, each one commit ahead. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-workspace-'));
  roots.push(root);
  mkdirSync(join(root, 'app-data')); mkdirSync(join(root, 'plain'));
  const path = join(root, 'shop'); mkdirSync(path);
  git(path, 'init', '-q', '-b', 'main');
  writeFileSync(join(path, 'app.txt'), 'main\n'); git(path, 'add', '-A'); git(path, 'commit', '-qm', 'Initial');
  for (const branch of ['develop', 'release']) {
    git(path, 'checkout', '-qb', branch, 'main'); writeFileSync(join(path, `${branch}.txt`), `${branch}\n`); git(path, 'add', '-A'); git(path, 'commit', '-qm', branch);
  }
  git(path, 'checkout', '-q', 'main');
  const file = join(root, 'app-data', 'studio.sqlite');
  const store = new StudioStore(file); stores.push(store);
  const project = store.createProject({ name: 'Synthetic', path });
  const card = (projectId = project.id) => store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Task' });
  const defaults = (change: Partial<GitDefaults>) => {
    const view = gitDefaults(store, project.id);
    return saveGitDefaults(store, { projectId: project.id, repositoryId: view.repositoryId, defaults: { ...view.defaults, ...change } });
  };
  const choose = (cardId: string, choice: Partial<CardWorkspaceChoice>) =>
    setCardWorkspace(store, { projectId: project.id, cardId, choice: { folder: null, baseRef: null, ...choice } });
  const commit = (ref: string) => git(path, 'rev-parse', ref);
  const plain = () => store.createProject({ name: 'Plain', path: join(root, 'plain') });
  return { root, path, file, store, project, card, defaults, choose, commit, plain };
}

describe('folder of a card', () => {
  it('reads the repository and current branch once per view, including after a checkout', () => {
    const { store, path, card, commit } = fixture();
    const { id } = card();
    for (const name of ['main', 'develop']) {
      git(path, 'checkout', '-q', name);
      const head = commit('HEAD');
      vi.mocked(spawnSync).mockClear();
      expect(cardWorkspaceView(store, id)).toMatchObject({ checkedOut: name, base: { name, commit: head } });
      const calls = vi.mocked(spawnSync).mock.calls.filter(([cmd]) => cmd === 'git');
      expect(calls).toHaveLength(2);
      expect(calls[0]?.[1]).toContain('--git-common-dir');
      expect(calls[1]?.[1]).toContain('for-each-ref');
    }
    git(path, 'checkout', '-q', '--detach', 'release');
    expect(cardWorkspaceView(store, id)).toMatchObject({ checkedOut: null, base: { name: 'HEAD', commit: commit('release') } });
    git(path, 'checkout', '-qb', 'jarvis/card-hidden');
    expect(cardWorkspaceView(store, id)).toMatchObject({ checkedOut: 'jarvis/card-hidden', base: { name: 'jarvis/card-hidden', commit: commit('HEAD') } });
  });

  it('keeps the branch name before the first commit and refreshes the base afterwards', () => {
    const { store, plain, card, root } = fixture();
    const path = join(root, 'plain'), { id } = card(plain().id);
    expect(cardWorkspaceView(store, id)).toMatchObject({ repository: false, own: false, base: null });
    git(path, 'init', '-q', '-b', 'main');
    expect(cardWorkspaceView(store, id)).toMatchObject({ repository: true, checkedOut: 'main', base: null, baseMissing: 'main' });
    git(path, 'commit', '--allow-empty', '-qm', 'Initial');
    expect(cardWorkspaceView(store, id)).toMatchObject({ base: { name: 'main', commit: git(path, 'rev-parse', 'HEAD') }, baseMissing: null });
  });

  it('follows the repository until the card decides, and again after taking it back', () => {
    const { store, card, defaults, choose } = fixture();
    const { id } = card();
    expect(cardWorkspaceView(store, id)).toMatchObject({ repository: true, own: false, standardOwn: false, choice: { folder: null, baseRef: null }, base: { name: 'main' }, existing: false });
    expect(choose(id, { folder: 'own' })).toMatchObject({ own: true, standardOwn: false, choice: { folder: 'own' } });
    expect(startsInOwnFolder(store, id)).toBe(true);
    defaults({ ownFolder: true });
    choose(id, { folder: 'project' });
    expect(startsInOwnFolder(store, id)).toBe(false);
    expect(choose(id, {})).toMatchObject({ own: true, standardOwn: true, choice: { folder: null } });
    expect(store.snapshot(store.card(id).projectId).cardWorkspaces).toBeUndefined();
  });

  it('survives a restart and starts nothing by itself', () => {
    const { file, store, project, card, choose } = fixture();
    const { id } = card();
    choose(id, { folder: 'own', baseRef: 'refs/heads/develop' });
    store.updateCard({ id, title: 'Renamed' });
    store.close();
    const again = new StudioStore(file); stores.push(again);
    expect(again.snapshot(project.id).cardWorkspaces).toEqual({ [id]: { folder: 'own', baseRef: 'refs/heads/develop' } });
    expect(again.snapshot(project.id).sessions).toEqual([]);
    expect(again.cardWorktree(id)).toBeNull();
  });

  it('does not count as work that keeps a card in the trash', () => {
    const { store, project, card, choose } = fixture();
    const { id } = card();
    const before = cardLinks(store.db, project.id, id, true);
    choose(id, { folder: 'own' });
    expect(cardLinks(store.db, project.id, id, true)).toEqual(before);
    expect(before.other).toBe(false);
  });

  it('refuses an own folder without Git and says so', () => {
    const { store, card, plain } = fixture();
    const project = plain(), { id } = card(project.id);
    expect(cardWorkspaceView(store, id)).toMatchObject({ repository: false, own: false, base: null });
    expect(() => setCardWorkspace(store, { projectId: project.id, cardId: id, choice: { folder: 'own', baseRef: null } })).toThrow('Git-Repository');
  });

  it('refuses another project, an archived card and an unknown value', () => {
    const { store, project, card, plain, choose } = fixture();
    const { id } = card();
    expect(() => setCardWorkspace(store, { projectId: plain().id, cardId: id, choice: { folder: 'own', baseRef: null } })).toThrow('gehört nicht');
    expect(() => choose(id, { folder: 'elsewhere' as never })).toThrow('ungültig');
    store.setCardArchived({ id, archived: true });
    expect(() => setCardWorkspace(store, { projectId: project.id, cardId: id, choice: { folder: 'own', baseRef: null } })).toThrow('Archivierte');
  });
});

describe('base branch of a card', () => {
  it('starts the folder at the branch of the card and compares with it', async () => {
    const { store, project, card, defaults, choose, commit } = fixture();
    defaults({ baseRef: 'refs/heads/develop' });
    const own = card(), other = card();
    expect(choose(own.id, { folder: 'own', baseRef: 'refs/heads/release' })).toMatchObject({ base: { name: 'release', commit: commit('release') }, standardBase: 'develop' });
    const folder = ensureCardWorktree(store, own.id), neighbour = ensureCardWorktree(store, other.id);
    expect(git(folder.path, 'rev-parse', 'HEAD')).toBe(commit('release'));
    expect(git(neighbour.path, 'rev-parse', 'HEAD')).toBe(commit('develop'));
    expect(cardBase(store, project.id, own.id)).toMatchObject({ name: 'release' });
    expect(cardBase(store, project.id, other.id)).toMatchObject({ name: 'develop' });
    writeFileSync(join(folder.path, 'app.txt'), 'own\n');
    expect(previewCardDiff(store, own.id)).toMatchObject({ targetBranch: 'release', baseHead: commit('release'), files: [{ path: 'app.txt' }] });
    expect(await reviewCardBasis(store, { projectId: project.id, cardId: own.id })).toMatchObject({ relation: 'current' });
    // Each card is measured from its own base. The files of develop and release are no change of either card.
    expect(await reviewCardWorktreeConflicts(store, own.id)).toMatchObject({ state: 'clear', ownChangedCount: 1, peers: [{ changedCount: 0 }] });
  });

  it('keeps the base of a folder that exists, also after the choice of the folder changes', () => {
    const { store, card, choose, commit } = fixture();
    const { id } = card();
    choose(id, { folder: 'own', baseRef: 'refs/heads/develop' });
    ensureCardWorktree(store, id);
    expect(() => choose(id, { folder: 'own', baseRef: 'refs/heads/release' })).toThrow('Basis bleibt');
    expect(() => choose(id, { folder: 'own', baseRef: null })).toThrow('Basis bleibt');
    expect(choose(id, { folder: 'project', baseRef: 'refs/heads/develop' })).toMatchObject({ own: false, existing: true, base: { name: 'develop', commit: commit('develop') } });
  });

  it('lets a folder get another base once its own is gone', () => {
    const { path, store, card, choose } = fixture();
    const { id } = card();
    choose(id, { folder: 'own', baseRef: 'refs/heads/release' });
    ensureCardWorktree(store, id);
    git(path, 'branch', '-qD', 'release');
    expect(cardWorkspaceView(store, id)).toMatchObject({ existing: true, baseMissing: 'release' });
    expect(ensureCardWorktree(store, id).branch).toBe(`jarvis/card-${id}`);
    expect(choose(id, { folder: 'own', baseRef: 'refs/heads/develop' })).toMatchObject({ base: { name: 'develop' }, baseMissing: null });
  });

  it('refuses a branch that is missing, and names it when it disappears later', () => {
    const { path, store, card, choose } = fixture();
    const { id } = card();
    expect(() => choose(id, { folder: 'own', baseRef: 'refs/heads/nowhere' })).toThrow('gibt es nicht');
    expect(() => choose(id, { folder: 'own', baseRef: '--upload-pack=x' })).toThrow('ungültig');
    choose(id, { folder: 'own', baseRef: 'refs/heads/release' });
    git(path, 'branch', '-qD', 'release');
    expect(cardWorkspaceView(store, id)).toMatchObject({ own: true, base: null, baseMissing: 'release' });
    expect(() => ensureCardWorktree(store, id)).toThrow('an der Karte');
    expect(store.cardWorktree(id)).toBeNull();
  });
});

describe('workflow and queue', () => {
  const step = (columnId: string, agentId: string | null, more: Partial<WorkflowStep> = {}): WorkflowStep => ({ id: crypto.randomUUID(), columnId, agentId, requireApproval: false, ...more });
  function flowFixture() {
    const base = fixture(), columns = base.store.snapshot(base.project.id).columns;
    const agent = base.store.saveAgent({ name: 'Builder', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
    const starts: Array<boolean | undefined> = [];
    const runner = { start: (input: Parameters<SessionRunner['start']>[0]) => {
      starts.push(input.useWorktree);
      return base.store.createSession({ cardId: input.cardId, agentId: input.agentId! });
    }, hasLiveProcess: () => true, stop: () => undefined } as unknown as SessionRunner;
    const engine = new WorkflowEngine(base.store, runner);
    return { ...base, columns, agent, starts, engine, runner };
  }

  it('works in the own folder of the card where a step does not ask for one', () => {
    const { store, project, card, columns, agent, starts, engine, choose } = flowFixture();
    const own = card(), plain = card();
    choose(own.id, { folder: 'own' });
    for (const item of [plain, own]) {
      const flow = store.createWorkflow({ projectId: project.id, name: 'Route', cardIds: [item.id], steps: [step(columns[2]!.id, agent.id)] });
      engine.setState({ id: flow.id, state: 'running' });
      store.finishSession(store.latestSession(item.id)!.id, 'exited', 0);
    }
    expect(starts).toEqual([false, true]);
  });

  it('never takes the own folder away from a step that asks for it', () => {
    const { store, project, card, columns, agent, starts, engine, choose } = flowFixture();
    const { id } = card();
    choose(id, { folder: 'project' });
    const flow = store.createWorkflow({ projectId: project.id, name: 'Route', cardIds: [id], steps: [step(columns[2]!.id, agent.id, { useWorktree: true })] });
    engine.setState({ id: flow.id, state: 'running' });
    expect(starts).toEqual([true]);
  });

  it('names the own folder before the queue starts and asks again after a change', () => {
    const { store, project, card, columns, agent, engine, runner, choose } = flowFixture();
    // With several cards at once every card gets its own folder. Then there is nothing to name.
    setProjectRunCapacity(store, { projectId: project.id, capacity: 1 });
    const template = store.createWorkflow({ projectId: project.id, name: 'Queue', cardIds: [card().id], steps: [step(columns[2]!.id, agent.id)] });
    const queued = store.createCard({ projectId: project.id, columnId: columns.find(item => item.name === 'To Do')!.id, title: 'Queued' });
    new ProjectQueueEngine(store, engine, undefined, undefined, undefined, runner);
    const preview = () => queueStartPreview(store, { projectId: project.id, templateWorkflowId: template.id, durationHours: 1 });
    const before = preview();
    expect(before.candidates.find(item => item.id === queued.id)).not.toHaveProperty('ownFolder');
    choose(queued.id, { folder: 'own' });
    expect(preview().candidates.find(item => item.id === queued.id)).toMatchObject({ ownFolder: true });
    expect(preview().token).not.toBe(before.token);
  });
});
