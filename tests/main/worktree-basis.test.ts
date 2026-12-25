import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { SessionRunner } from '../../src/main/cli';
import { assertBasisResume } from '../../src/main/worktree-basis-receipts';
import { recordSessionLaunch } from '../../src/main/session-evidence';
import { reviewProjectConflicts } from '../../src/main/conflict-radar';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { dropLinks, LINK_STAYS } from '../../src/main/linked-folders';
import { LINK_LOCK } from '../../src/main/worktree-extras';
import { advanceCardBasis, reviewCardBasis } from '../../src/main/worktree-basis-update';
import { recordGitCaptureSettled, recordProcessExited, recordStopRequested } from '../../src/main/session-finalization';

const fixtures: Array<{ root: string; store: StudioStore }> = [];
const afterForward = vi.hoisted(() => ({ change: undefined as (() => void) | undefined }));
vi.mock('node:child_process', async original => {
  const actual = await original<typeof import('node:child_process')>();
  return { ...actual, spawnSync(...args: Parameters<typeof actual.spawnSync>) {
    const result = actual.spawnSync(...args);
    if (args[0] === 'git' && args[1]?.includes('--ff-only') && result.status === 0) afterForward.change?.();
    return result;
  } };
});
vi.mock('../../src/main/linked-folders', async original => {
  const real = await original<typeof import('../../src/main/linked-folders')>();
  return { ...real, dropLinks: vi.fn(real.dropLinks) };
});
vi.mock('node-pty', () => ({ spawn: () => { throw new Error('Unexpected spawn'); } }));
afterEach(() => {
  afterForward.change = undefined;
  for (const { root, store } of fixtures.splice(0)) {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test',
    '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', ...args],
    { cwd, windowsHide: true, timeout: 10_000, encoding: 'utf8' }).trim();
}
function commit(path: string, file: string, content: string) {
  writeFileSync(join(path, file), content);
  git(path, 'add', '.');
  git(path, 'commit', '-qm', 'Fixture');
  return git(path, 'rev-parse', 'HEAD');
}
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-basis-'));
  const repo = join(root, 'project');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, '.gitignore'), '*.ignored\nnode_modules/\n');
  const start = commit(repo, 'app.txt', 'before');
  const store = new StudioStore(join(root, 'studio.sqlite'));
  fixtures.push({ root, store });
  const projectId = store.createProject({ name: 'Project', path: repo }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const cardId = store.createCard({ projectId, columnId, title: 'Card' }).id;
  const { path, branch } = ensureCardWorktree(store, cardId);
  const target = { projectId, cardId };
  const end = commit(repo, 'app.txt', 'after');
  const preview = () => reviewCardBasis(store, target);
  const approve = async () => {
    const offer = await preview();
    expect(offer).toMatchObject({ relation: 'behind', sourceHead: start, projectHead: end, blockedBy: null, confirmation: expect.any(String) });
    return { ...target, confirmation: offer!.confirmation!, confirmed: true as const };
  };
  const run = () => store.createSession({ cardId, agentId: store.agents()[0]!.id, worktreePath: path });
  return { root, store, repo, path, branch, start, end, target, preview, approve, run };
}

describe('local worktree basis', { timeout: 60_000 }, () => {
  it('only advances the selected card once to the exact inspected local commit', async () => {
    const { store, path, repo, start, end, approve, preview, branch } = fixture();
    mkdirSync(join(repo, 'node_modules'));
    const cache = join(repo, 'node_modules', 'local.txt');
    writeFileSync(cache, 'keep');
    const input = await approve();
    expect(git(path, 'rev-parse', 'HEAD')).toBe(start);
    expect(await advanceCardBasis(store, input)).toBe('advanced');
    expect(git(path, 'rev-parse', 'HEAD')).toBe(end);
    expect(git(path, 'branch', '--show-current')).toBe(branch);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(end);
    expect(git(repo, 'branch', '--show-current')).toBe('main');
    expect(readFileSync(join(path, 'app.txt'), 'utf8')).toBe('after');
    expect(readFileSync(cache, 'utf8')).toBe('keep');
    expect(await advanceCardBasis(store, input)).toBe('changed');
    expect(await preview()).toMatchObject({ relation: 'current', launchHead: null, confirmation: null });
  });

  it('compares a single live card using edits and scoped references without claiming a conflict', async () => {
    const { store, repo, path, start, target, run } = fixture();
    const session = run();
    store.db.prepare("INSERT INTO session_run_evidence (session_id,agent_name,agent_kind,mode,profile_argument_count,sources_json,prompt_delivery,git_scope,git_head,git_checked_at,version_check,recorded_at) VALUES (?,'Test','custom','interactive',0,'[]','none','card-worktree',?,'now','unchecked','now')").run(session.id, start);
    store.db.prepare("INSERT INTO card_context_refs (id,card_id,project_id,kind,target,added_at) VALUES ('f',?,?,'folder','src','now')").run(target.cardId, target.projectId);
    mkdirSync(join(repo, 'src'));
    writeFileSync(join(repo, 'other.txt'), 'other');
    const projectHead = commit(repo, 'src/tool.txt', 'new');
    writeFileSync(join(path, 'app.txt'), 'own');
    const result = await reviewProjectConflicts(store, target.projectId);
    expect(result).toMatchObject({ state: 'idle', pairCount: 0, basisChanges: [{ launchHead: start, commonHead: start, sourceHead: start,
      projectHead, changedCount: 3, relevantCount: 2, changes: [
        { path: 'app.txt', source: 'edit' }, { path: 'src/tool.txt', source: 'folder', reference: 'src' }, { path: 'other.txt', source: null }] }] });
    expect(readFileSync(join(path, 'app.txt'), 'utf8')).toBe('own');
  });

  it('requires exit, Git capture and a new preview after even a short run or terminal', async () => {
    const { store, path, start, target, approve, preview, run } = fixture();
    const first = await approve();
    const session = run();
    expect((await preview())?.blockedBy).toBe('busy');
    recordStopRequested(store, session.id);
    store.finishSession(session.id, 'stopped', null);
    expect((await preview())?.blockedBy).toBe('busy');
    recordProcessExited(store, session.id, 0);
    expect((await preview())?.blockedBy).toBe('uncertain');
    recordGitCaptureSettled(store, session.id, true);
    expect(await advanceCardBasis(store, first)).toBe('changed');
    const second = await approve();
    const brief = run();
    store.finishSession(brief.id, 'exited', 0);
    recordProcessExited(store, brief.id, 0);
    recordGitCaptureSettled(store, brief.id, true);
    expect(await advanceCardBasis(store, second)).toBe('changed');
    const third = await approve();
    const term = store.createCommandTerminal({ ...target, shell: 'cmd', worktreePath: path });
    expect(await advanceCardBasis(store, third)).toBe('changed');
    store.finishCommandTerminal(term.id, 'stopped', null);
    expect((await preview())?.blockedBy).toBe('uncertain');
    expect(git(path, 'rev-parse', 'HEAD')).toBe(start);
  });

  it('leaves dirty, untracked, ignored and assume-unchanged work untouched', async () => {
    const { store, path, repo, start, approve, preview } = fixture();
    const input = await approve();
    writeFileSync(join(path, 'local.ignored'), 'mine');
    expect(await advanceCardBasis(store, input)).toBe('changed');
    expect((await preview())?.blockedBy).toBe('dirty');
    expect(readFileSync(join(path, 'local.ignored'), 'utf8')).toBe('mine');
    rmSync(join(path, 'local.ignored'));
    writeFileSync(join(repo, 'pending.txt'), 'untracked');
    expect((await preview())?.blockedBy).toBe('dirty');
    rmSync(join(repo, 'pending.txt'));
    writeFileSync(join(path, 'app.txt'), 'mine');
    expect((await preview())?.blockedBy).toBe('dirty');
    git(path, 'update-index', '--assume-unchanged', 'app.txt');
    expect((await preview())?.blockedBy).toBe('manual');
    expect(readFileSync(join(path, 'app.txt'), 'utf8')).toBe('mine');
    expect(git(path, 'rev-parse', 'HEAD')).toBe(start);
  });

  it('refuses stale targets, divergent commits, detached and switched checkouts', async () => {
    const { store, path, repo, start, approve, preview } = fixture();
    const input = await approve();
    commit(repo, 'new.txt', 'next');
    expect(await advanceCardBasis(store, input)).toBe('changed');
    expect(git(path, 'rev-parse', 'HEAD')).toBe(start);
    const own = commit(path, 'app.txt', 'different');
    expect(await preview()).toMatchObject({ relation: 'diverged', relevantCount: 1, confirmation: null });
    git(path, 'switch', '-q', '--detach');
    await expect(preview()).rejects.toThrow();
    git(path, 'switch', '-q', '-c', 'other');
    await expect(preview()).rejects.toThrow();
    expect(git(path, 'rev-parse', 'HEAD')).toBe(own);
  });

  it('updates a folder that Branchloom locked for its links, but none that a person locked', async () => {
    const { store, path, end, approve, preview } = fixture();
    git(path, 'worktree', 'lock', '--reason', 'Mine', path);
    expect((await preview())?.blockedBy).toBe('manual');
    git(path, 'worktree', 'unlock', path);
    git(path, 'worktree', 'lock', '--reason', LINK_LOCK, path);
    expect(await advanceCardBasis(store, await approve())).toBe('advanced');
    expect(git(path, 'rev-parse', 'HEAD')).toBe(end);
    expect(git(path, 'worktree', 'list', '--porcelain')).toContain('locked');
  });

  it('does not execute hooks or filters and refuses gitlinks or in-progress Git operations', async () => {
    const { store, path, repo, start, approve, preview } = fixture();
    const input = await approve();
    const hook = join(repo, '.git', 'hooks', 'post-merge');
    writeFileSync(hook, '#!/bin/sh\necho invoked > invoked\n', { mode: 0o755 });
    expect(await advanceCardBasis(store, input)).toBe('changed');
    expect(existsSync(join(path, 'invoked'))).toBe(false);
    rmSync(hook);
    const mergeHead = join(repo, '.git', 'MERGE_HEAD');
    writeFileSync(mergeHead, start + '\n');
    expect((await preview())?.blockedBy).toBe('manual');
    rmSync(mergeHead);
    git(repo, 'update-index', '--add', '--cacheinfo', '160000,' + start + ',lib');
    git(repo, 'commit', '-qm', 'Gitlink');
    expect((await preview())?.blockedBy).toBe('manual');
    git(repo, 'config', 'filter.fixture.clean', 'echo invoked > invoked');
    writeFileSync(join(path, '.gitattributes'), '*.txt filter=fixture\n');
    writeFileSync(join(path, 'app.txt'), 'uncommitted');
    await expect(preview()).rejects.toThrow();
    expect(existsSync(join(path, 'invoked'))).toBe(false);
    expect(git(path, 'rev-parse', 'HEAD')).toBe(start);
  });

  it('rejects foreign paths, different cards and a team binding added after preview', async () => {
    const { store, root, target, repo, path, start, approve, preview } = fixture();
    const input = await approve();
    const otherId = store.createCard({ projectId: target.projectId, columnId: store.card(target.cardId).columnId, title: 'Other' }).id;
    expect(await advanceCardBasis(store, { ...input, cardId: otherId })).toBe('changed');
    expect(await reviewCardBasis(store, { ...target, cardId: otherId })).toBeNull();
    store.db.prepare("INSERT INTO team_workspaces (id,name,created_at) VALUES ('test','Team','now')").run();
    store.db.prepare("INSERT INTO team_projects (project_id,workspace_id,added_at) VALUES (?,'test','now')").run(target.projectId);
    expect(await advanceCardBasis(store, input)).toBe('changed');
    await expect(preview()).rejects.toThrow();
    store.db.prepare('DELETE FROM team_projects WHERE project_id=?').run(target.projectId);
    store.db.exec('CREATE TABLE project_team_transfers (project_id TEXT PRIMARY KEY, remote_id TEXT)');
    store.db.prepare('INSERT INTO project_team_transfers (project_id) VALUES (?)').run(target.projectId);
    await expect(preview()).rejects.toThrow();
    store.db.prepare("UPDATE project_team_transfers SET remote_id='backup'").run();
    await expect(preview()).rejects.toThrow();
    store.db.prepare('DELETE FROM project_team_transfers').run();
    const foreign = join(root, 'outside');
    mkdirSync(foreign);
    writeFileSync(join(foreign, 'untouched'), 'safe');
    store.db.prepare('UPDATE card_worktrees SET path=? WHERE card_id=?').run(foreign, target.cardId);
    await expect(preview()).rejects.toThrow();
    expect(readFileSync(join(foreign, 'untouched'), 'utf8')).toBe('safe');
    expect(git(path, 'rev-parse', 'HEAD')).toBe(start);
    expect(git(repo, 'branch', '--show-current')).toBe('main');
  });

  it('only invalidates conversations predating this checkout advance, even after reopening an older store', async () => {
    const { store, root, target, path, start, end, approve } = fixture();
    const cx = store.saveAgent({ name: 'Codex test', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
    const close = (id: string) => {
      store.finishSession(id, 'exited', 0);
      recordProcessExited(store, id, 0);
      recordGitCaptureSettled(store, id, true);
    };
    const previous = store.createSession({ cardId: target.cardId, agentId: cx.id, worktreePath: path });
    recordSessionLaunch(store, { sessionId: previous.id, agentName: cx.name, agentKind: cx.kind, mode: 'interactive',
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: [], promptDelivery: 'none',
      git: { scope: 'card-worktree', head: start, dirty: false, checkedAt: new Date().toISOString() } });
    close(previous.id);
    const projectSession = store.createSession({ cardId: target.cardId, agentId: cx.id });
    close(projectSession.id);
    store.db.exec('DROP TABLE worktree_basis_receipts');
    // Simulate an existing profile opened by this version. No inference from its Git history.
    const reopened = new StudioStore(join(root, 'studio.sqlite'));
    try {
      expect(() => assertBasisResume(reopened, previous)).not.toThrow();
      const refused = await approve();
      expect(await advanceCardBasis(store, { ...refused, confirmation: 'invalid' })).toBe('changed');
      expect(() => assertBasisResume(reopened, previous)).not.toThrow();
      expect(await advanceCardBasis(store, refused)).toBe('advanced');
      expect(reopened.db.prepare('SELECT previous_head, next_head FROM worktree_basis_receipts').all())
        .toEqual([{ previous_head: start, next_head: end }]);
      expect(reopened.db.prepare('SELECT git_head FROM session_run_evidence WHERE session_id=?').pluck().get(previous.id)).toBe(start);
      const next = store.createSession({ cardId: target.cardId, agentId: cx.id, worktreePath: path });
      close(next.id);
      expect(() => assertBasisResume(reopened, next)).not.toThrow();
      expect(() => assertBasisResume(reopened, projectSession)).not.toThrow();
    } finally { reopened.close(); }
    const restored = new StudioStore(join(root, 'studio.sqlite'));
    try {
      const runner = new SessionRunner(restored, () => undefined, () => undefined);
      expect(() => runner.resumeCodex({ sessionId: previous.id })).toThrow('neuen Lauf starten');
      expect(() => runner.resumeCodex({ sessionId: previous.id, picker: true })).toThrow('neuen Lauf starten');
    } finally { restored.close(); }
  });

  // Elsewhere Git keeps the link itself and never looks behind it.
  it.runIf(process.platform === 'win32')('takes away only the link an agent made, and never writes to the files behind it', async () => {
    const { root, store, path, repo, branch, target } = fixture();
    const outside = join(root, 'outside'), sounds = join(path, 'sounds');
    mkdirSync(outside); writeFileSync(join(outside, 'tone.txt'), 'tone'); writeFileSync(join(outside, 'voice.txt'), 'voice'); writeFileSync(join(outside, 'same.txt'), 'same');
    symlinkSync(outside, sounds, 'junction');
    git(path, 'add', '.'); git(path, 'commit', '-qm', 'Fixture');
    // The result of the card is in the project, which then goes on with real files.
    git(repo, 'merge', '-q', '--no-edit', branch); git(repo, 'rm', '-q', 'sounds/voice.txt');
    const end = commit(repo, 'sounds/tone.txt', 'another tone');
    const offer = (await reviewCardBasis(store, target))!;
    expect(offer).toMatchObject({ relation: 'behind', blockedBy: null });
    expect(await advanceCardBasis(store, { ...target, confirmation: offer.confirmation!, confirmed: true })).toBe('advanced');
    expect(['tone.txt', 'voice.txt', 'same.txt'].map(name => existsSync(join(outside, name)) && readFileSync(join(outside, name), 'utf8'))).toEqual(['tone', 'voice', 'same']);
    expect([lstatSync(sounds).isSymbolicLink(), readFileSync(join(sounds, 'tone.txt'), 'utf8'), readFileSync(join(sounds, 'same.txt'), 'utf8'), existsSync(join(sounds, 'voice.txt'))])
      .toEqual([false, 'another tone', 'same', false]);
    expect([git(path, 'rev-parse', 'HEAD'), git(path, 'status', '--porcelain')]).toEqual([end, '']);
  });

  it('changes nothing while a linked folder cannot be taken away, and goes on once it can', async () => {
    const { store, path, start, end, approve, run } = fixture();
    const previous = run();
    store.finishSession(previous.id, 'exited', 0); recordProcessExited(store, previous.id, 0); recordGitCaptureSettled(store, previous.id, true);
    vi.mocked(dropLinks).mockImplementationOnce(() => { throw new Error(LINK_STAYS); });
    expect(await advanceCardBasis(store, await approve())).toBe('linked');
    expect([git(path, 'rev-parse', 'HEAD'), git(path, 'status', '--porcelain'), readFileSync(join(path, 'app.txt'), 'utf8')]).toEqual([start, '', 'before']);
    expect(() => assertBasisResume(store, previous)).not.toThrow();
    // A link that could not even be put back leaves an unclear state.
    vi.mocked(dropLinks).mockImplementationOnce(() => { throw new Error('EPERM'); });
    expect(await advanceCardBasis(store, await approve())).toBe('inspect');
    expect(git(path, 'rev-parse', 'HEAD')).toBe(start);
    expect(() => assertBasisResume(store, previous)).toThrow('nicht bestätigt');
    expect(await advanceCardBasis(store, await approve())).toBe('advanced');
    expect(git(path, 'rev-parse', 'HEAD')).toBe(end);
  });

  it.each(['card', 'project'])('never records success when the %s checkout changes immediately after Git', async side => {
    const { store, path, repo, root, end, approve, run } = fixture();
    const previous = run();
    store.finishSession(previous.id, 'exited', 0);
    recordProcessExited(store, previous.id, 0);
    recordGitCaptureSettled(store, previous.id, true);
    const input = await approve();
    const unexpected = side === 'card' ? join(path, 'new.ignored') : join(repo, 'app.txt');
    afterForward.change = () => writeFileSync(unexpected, 'concurrent change');
    expect(await advanceCardBasis(store, input)).toBe('inspect');
    expect(git(path, 'rev-parse', 'HEAD')).toBe(end);
    expect(readFileSync(unexpected, 'utf8')).toBe('concurrent change');
    const reopened = new StudioStore(join(root, 'studio.sqlite'));
    try {
      expect(reopened.db.prepare('SELECT advanced_at FROM worktree_basis_receipts WHERE session_id=?').get(previous.id))
        .toEqual({ advanced_at: null });
      expect(() => assertBasisResume(reopened, previous)).toThrow('nicht bestätigt');
    } finally { reopened.close(); }
  });

  it('keeps an unresolved receipt if the process cannot confirm the completed Git operation', async () => {
    const { store, path, root, end, approve, run } = fixture();
    const previous = run();
    store.finishSession(previous.id, 'exited', 0);
    recordProcessExited(store, previous.id, 0);
    recordGitCaptureSettled(store, previous.id, true);
    const input = await approve();
    store.db.exec("CREATE TRIGGER interrupt_confirmation BEFORE UPDATE OF advanced_at ON worktree_basis_receipts BEGIN SELECT RAISE(ABORT, 'fixture interruption'); END");
    expect(await advanceCardBasis(store, input)).toBe('inspect');
    expect(git(path, 'rev-parse', 'HEAD')).toBe(end);
    const reopened = new StudioStore(join(root, 'studio.sqlite'));
    try {
      expect(reopened.db.prepare('SELECT advanced_at FROM worktree_basis_receipts WHERE session_id=?').get(previous.id))
        .toEqual({ advanced_at: null });
      expect(() => assertBasisResume(reopened, previous)).toThrow('nicht bestätigt');
      expect(await advanceCardBasis(reopened, input)).toBe('changed');
    } finally { reopened.close(); }
  });
});
