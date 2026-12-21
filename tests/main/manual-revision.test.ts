import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureCardWorktree, reviewCardWorktree } from '../../src/main/git-worktree';
import { applyManualRevision, captureManualRevision, manualRevisionFiles, manualRevisions, previewManualRevision, setManualRevisionConflictChoice } from '../../src/main/manual-revision';
import { StudioStore } from '../../src/main/store';
import { boardReviewData } from '../../src/main/board-reviews';
import { CustomRoles } from '../../src/main/custom-roles';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';

const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) {
    if (dirname(realpathSync(root)) !== realpathSync(tmpdir()) || !basename(root).startsWith('branchloom-manual-revision-'))
      throw new Error('Unexpected test cleanup target.');
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manual-revision-')); roots.push(root);
  const repo = join(root, 'repo'); const data = join(root, 'data'); mkdirSync(repo); mkdirSync(data);
  git(repo, 'init', '-q');
  const base = 'title=Old\nspacing=8\nlabel=Name\nhelper=Enter a name\nwidth=320\ncolor=neutral\nfocus=visible\naria=required\nvalidation=none\n';
  writeFileSync(join(repo, 'form.txt'), base);
  git(repo, 'add', 'form.txt');
  git(repo, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', 'base');
  const dbPath = join(data, 'studio.sqlite');
  const store = new StudioStore(dbPath); stores.push(store);
  const project = store.createProject({ name: 'Synthetic form', path: repo });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const card = store.createCard({ projectId: project.id, columnId, title: 'Improve form' });
  const worktree = ensureCardWorktree(store, card.id);
  return { root, repo, dbPath, store, project, card, worktree, base };
}

function commitAgent(worktree: string, content: string) {
  writeFileSync(join(worktree, 'form.txt'), content);
  git(worktree, 'add', 'form.txt');
  git(worktree, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', 'agent change');
}

describe('manual file revisions', () => {
  it.each([false, true])('requires the approved worktree result before writing a changed file (new commit=%s)', async newer => {
    const { store, card, project, repo, worktree, base } = fixture();
    const profile = store.agents().find(a => a.enabled)!;
    const session = store.createSession({ cardId: card.id, agentId: profile.id, worktreePath: worktree.path });
    recordSessionLaunch(store, { sessionId: session.id, agentName: profile.name, agentKind: profile.kind, mode: 'one-shot',
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['manual-prompt'],
      promptDelivery: 'argv', git: captureRunGit(worktree.path, 'card-worktree') });
    commitAgent(worktree.path, base.replace('validation=none', 'validation=required'));
    store.finishSession(session.id, 'exited', 0);
    expect(await recordSessionGitResult(store, session.id, worktree.path)).toBe(true);
    const manual = base.replace('title=Old', 'title=Clear');
    writeFileSync(join(repo, 'form.txt'), manual);
    const revision = captureManualRevision(store, { cardId: card.id, path: 'form.txt' });
    const check = boardReviewData(store.db, project.id, {
      action: 'assign', revision: 0, role: 'qa', cardIds: [card.id], required: true,
    }, true, null).reviews[0]!;
    const initial = previewManualRevision(store, revision.id);
    const apply = (preview = initial) => applyManualRevision(store, { revisionId: revision.id,
      confirm: true, previewToken: preview.previewToken });
    expect(() => apply()).toThrow('Pflichtprüfung');
    expect(readFileSync(join(repo, 'form.txt'), 'utf8')).toBe(manual);
    expect(manualRevisions(store, card.id)[0]?.appliedAt).toBeNull();
    boardReviewData(store.db, project.id, {
      action: 'sign', revision: 1, id: check.id, version: check.version, confirmed: true,
    }, true, null);
    if (newer) {
      // The new preview is fresh, but the approval belongs to a different commit.
      commitAgent(worktree.path, base.replace('validation=none', 'validation=strict'));
      const fresh = previewManualRevision(store, revision.id);
      expect(fresh.sourceHead).not.toBe(initial.sourceHead);
      expect(() => apply(fresh)).toThrow('Pflichtprüfung');
      expect(readFileSync(join(repo, 'form.txt'), 'utf8')).toBe(manual);
      expect(manualRevisions(store, card.id)[0]?.appliedAt).toBeNull();
    } else {
      expect(apply().appliedAt).toBeTruthy();
      expect(readFileSync(join(repo, 'form.txt'), 'utf8')).toBe(manual.replace('validation=none', 'validation=required'));
    }
  });

  it('enforces project role checks for agent edits while keeping an unchanged manual resolution available', async () => {
    const { store, card, project, repo, worktree, base } = fixture();
    const roles = new CustomRoles(store, {} as never);
    await roles.handle({ projectId: project.id, action: 'save', revision: 0, role: {
      agentId: store.agents().find(a => a.enabled)!.id, name: 'Reviewer', mission: 'Check the form.',
      mode: 'required', advisor: null, tools: [], skills: [],
    } });
    commitAgent(worktree.path, base.replace('title=Old', 'title=Agent'));
    const manual = base.replace('title=Old', 'title=Manual');
    writeFileSync(join(repo, 'form.txt'), manual);
    const revision = captureManualRevision(store, { cardId: card.id, path: 'form.txt' });
    const preview = previewManualRevision(store, revision.id);
    const choose = (choice: 'manual' | 'agent') => {
      const result = setManualRevisionConflictChoice(store, { revisionId: revision.id, previewToken: preview.previewToken,
        conflictId: preview.conflicts[0]!.id, choice });
      return applyManualRevision(store, { revisionId: revision.id, previewToken: preview.previewToken,
        resolutionToken: result.resolutionToken, confirm: true });
    };
    expect(() => choose('agent')).toThrow('integration test');
    expect(readFileSync(join(repo, 'form.txt'), 'utf8')).toBe(manual);
    expect(choose('manual').appliedAt).toBeTruthy();
    expect(readFileSync(join(repo, 'form.txt'), 'utf8')).toBe(manual);
  });

  it('captures an explicit target revision and applies non-overlapping agent edits to one file', () => {
    const { store, card, repo, worktree, base } = fixture();
    commitAgent(worktree.path, base.replace('validation=none', 'validation=required'));
    writeFileSync(join(repo, 'form.txt'), base.replace('title=Old', 'title=Clear').replace('spacing=8', 'spacing=12'));
    expect(manualRevisionFiles(store, card.id)).toEqual(['form.txt']);
    const revision = captureManualRevision(store, { cardId: card.id, path: 'form.txt' });
    const preview = previewManualRevision(store, revision.id);
    expect(preview.hasConflicts).toBe(false);
    expect(preview.combined).toBe(base.replace('title=Old', 'title=Clear').replace('spacing=8', 'spacing=12').replace('validation=none', 'validation=required'));
    expect(preview.staleReason).toBeNull();
    expect(() => applyManualRevision(store, { revisionId: revision.id, previewToken: preview.previewToken, confirm: false })).toThrow('Explicit');
    expect(applyManualRevision(store, { revisionId: revision.id, previewToken: preview.previewToken, confirm: true }).appliedAt).toBeTruthy();
    expect(readFileSync(join(repo, 'form.txt'), 'utf8')).toBe(preview.combined);
    expect(reviewCardWorktree(store, card.id)?.targetStatus).toContain(' M form.txt');
    expect(() => applyManualRevision(store, { revisionId: revision.id, previewToken: preview.previewToken, confirm: true })).toThrow('stale');
  });

  it('detects a target edit between preview and click without writing the older result', () => {
    const { store, card, repo, worktree, base } = fixture();
    commitAgent(worktree.path, base.replace('validation=none', 'validation=required'));
    writeFileSync(join(repo, 'form.txt'), base.replace('title=Old', 'title=Clear'));
    const revision = captureManualRevision(store, { cardId: card.id, path: 'form.txt' });
    const preview = previewManualRevision(store, revision.id);
    const newer = base.replace('title=Old', 'title=Clearer');
    writeFileSync(join(repo, 'form.txt'), newer);
    expect(previewManualRevision(store, revision.id).staleReason).toContain('Target file changed');
    expect(() => applyManualRevision(store, { revisionId: revision.id, previewToken: preview.previewToken, confirm: true })).toThrow('stale');
    expect(readFileSync(join(repo, 'form.txt'), 'utf8')).toBe(newer);
  });

  it('shows base and both variants for an overlap and refuses to write', () => {
    const { store, card, repo, worktree, base } = fixture();
    commitAgent(worktree.path, base.replace('title=Old', 'title=Agent'));
    const manual = base.replace('title=Old', 'title=Maxim');
    writeFileSync(join(repo, 'form.txt'), manual);
    const revision = captureManualRevision(store, { cardId: card.id, path: 'form.txt' });
    const preview = previewManualRevision(store, revision.id);
    expect(preview).toMatchObject({ base, manual, agent: base.replace('title=Old', 'title=Agent'), hasConflicts: true });
    expect(preview.combined).toContain('<<<<<<< Manual');
    expect(() => applyManualRevision(store, { revisionId: revision.id, previewToken: preview.previewToken, confirm: true })).toThrow('Overlapping');
    expect(readFileSync(join(repo, 'form.txt'), 'utf8')).toBe(manual);
  });

  it('persists a conflict choice across restart and keeps non-overlapping edits', () => {
    const { store, card, repo, worktree, dbPath, base } = fixture();
    const agent = base.replace('title=Old', 'title=Agent').replace('validation=none', 'validation=required');
    commitAgent(worktree.path, agent);
    const manual = base.replace('title=Old', 'title=Maxim');
    writeFileSync(join(repo, 'form.txt'), manual);
    const revision = captureManualRevision(store, { cardId: card.id, path: 'form.txt' });
    const initial = previewManualRevision(store, revision.id);
    expect(initial.conflicts).toHaveLength(1);
    expect(initial.conflicts[0]).toMatchObject({ base: 'title=Old\n', manual: 'title=Maxim\n', agent: 'title=Agent\n', choice: null });
    const selected = setManualRevisionConflictChoice(store, { revisionId: revision.id, previewToken: initial.previewToken,
      conflictId: initial.conflicts[0]!.id, choice: 'manual' });
    expect(selected.conflicts[0]?.choice).toBe('manual');
    expect(selected.resolvedCombined).toBe(manual.replace('validation=none', 'validation=required'));
    expect(() => applyManualRevision(store, { revisionId: revision.id, previewToken: selected.previewToken,
      resolutionToken: initial.resolutionToken, confirm: true })).toThrow('choices changed');
    const selectedAgain = setManualRevisionConflictChoice(store, { revisionId: revision.id, previewToken: selected.previewToken,
      conflictId: selected.conflicts[0]!.id, choice: 'manual' });
    expect(selectedAgain.resolutionToken).not.toBe(selected.resolutionToken);
    store.close(); stores.splice(stores.indexOf(store), 1);
    const reopened = new StudioStore(dbPath); stores.push(reopened);
    const afterRestart = previewManualRevision(reopened, revision.id);
    expect(afterRestart.conflicts[0]?.choice).toBe('manual');
    expect(afterRestart.resolutionToken).toBe(selectedAgain.resolutionToken);
    expect(() => applyManualRevision(reopened, { revisionId: revision.id, previewToken: afterRestart.previewToken,
      resolutionToken: selected.resolutionToken, confirm: true })).toThrow('choices changed');
    const oldHead = git(repo, 'rev-parse', 'HEAD');
    const applied = applyManualRevision(reopened, { revisionId: revision.id, previewToken: afterRestart.previewToken,
      resolutionToken: afterRestart.resolutionToken, confirm: true });
    expect(readFileSync(join(repo, 'form.txt'), 'utf8')).toBe(selected.resolvedCombined);
    expect(applied.appliedHash).toBeTruthy();
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(oldHead);
    expect(reviewCardWorktree(reopened, card.id)?.targetStatus).toContain(' M form.txt');
  });

  it('persists an edited conflict block and preserves the agent edit outside it', () => {
    const { store, card, repo, worktree, dbPath, base } = fixture();
    commitAgent(worktree.path, base.replace('title=Old', 'title=Agent').replace('validation=none', 'validation=required'));
    const manual = base.replace('title=Old', 'title=Maxim');
    writeFileSync(join(repo, 'form.txt'), manual);
    const revision = captureManualRevision(store, { cardId: card.id, path: 'form.txt' });
    const original = previewManualRevision(store, revision.id);
    const edited = 'title=Maxim + Agent\n';
    const chosen = setManualRevisionConflictChoice(store, { revisionId: revision.id, previewToken: original.previewToken,
      conflictId: original.conflicts[0]!.id, choice: 'custom', customText: edited });
    expect(chosen.conflicts[0]).toMatchObject({ choice: 'custom', customText: edited });
    expect(chosen.resolvedCombined).toBe(base.replace('title=Old\n', edited).replace('validation=none', 'validation=required'));
    expect(() => applyManualRevision(store, { revisionId: revision.id, previewToken: chosen.previewToken,
      resolutionToken: original.resolutionToken, confirm: true })).toThrow('choices changed');
    store.close(); stores.splice(stores.indexOf(store), 1);
    const reopened = new StudioStore(dbPath); stores.push(reopened);
    const restored = previewManualRevision(reopened, revision.id);
    expect(restored.conflicts[0]).toMatchObject({ choice: 'custom', customText: edited });
    expect(restored.resolutionToken).toBe(chosen.resolutionToken);
    applyManualRevision(reopened, { revisionId: revision.id, previewToken: restored.previewToken,
      resolutionToken: restored.resolutionToken, confirm: true });
    expect(readFileSync(join(repo, 'form.txt'), 'utf8')).toBe(chosen.resolvedCombined);
  });

  it('rejects invalid or stale edited conflict text without changing the stored choice or target', () => {
    const { store, card, repo, worktree, base } = fixture();
    commitAgent(worktree.path, base.replace('title=Old', 'title=Agent'));
    const manual = base.replace('title=Old', 'title=Maxim');
    writeFileSync(join(repo, 'form.txt'), manual);
    const revision = captureManualRevision(store, { cardId: card.id, path: 'form.txt' });
    const original = previewManualRevision(store, revision.id);
    const input = { revisionId: revision.id, previewToken: original.previewToken, conflictId: original.conflicts[0]!.id };
    expect(() => setManualRevisionConflictChoice(store, { ...input, choice: 'custom' })).toThrow('Enter');
    expect(() => setManualRevisionConflictChoice(store, { ...input, choice: 'custom', customText: 'a'.repeat(33 * 1024) })).toThrow('32 KiB');
    expect(() => setManualRevisionConflictChoice(store, { ...input, choice: 'custom', customText: 'bad\0text' })).toThrow('UTF-8');
    expect(() => setManualRevisionConflictChoice(store, { ...input, choice: 'custom', customText: '\ud800' })).toThrow('32 KiB');
    expect(previewManualRevision(store, revision.id).conflicts[0]?.choice).toBeNull();
    const chosen = setManualRevisionConflictChoice(store, { ...input, choice: 'custom', customText: 'title=Both\n' });
    const newer = manual.replace('spacing=8', 'spacing=10');
    writeFileSync(join(repo, 'form.txt'), newer);
    expect(() => setManualRevisionConflictChoice(store, { ...input, choice: 'custom', customText: 'title=Different\n' })).toThrow('stale');
    expect(() => applyManualRevision(store, { revisionId: revision.id, previewToken: chosen.previewToken,
      resolutionToken: chosen.resolutionToken, confirm: true })).toThrow('stale');
    expect(readFileSync(join(repo, 'form.txt'), 'utf8')).toBe(newer);
  });

  it('requires a choice for each separate overlap and rejects stale selections', () => {
    const { store, card, repo, worktree, base } = fixture();
    commitAgent(worktree.path, base.replace('title=Old', 'title=Agent').replace('validation=none', 'validation=agent'));
    const manual = base.replace('title=Old', 'title=Maxim').replace('validation=none', 'validation=manual');
    writeFileSync(join(repo, 'form.txt'), manual);
    const revision = captureManualRevision(store, { cardId: card.id, path: 'form.txt' });
    const initial = previewManualRevision(store, revision.id);
    expect(initial.conflicts).toHaveLength(2);
    expect(() => setManualRevisionConflictChoice(store, { revisionId: revision.id, previewToken: initial.previewToken,
      conflictId: 'invalid', choice: 'manual' })).toThrow('no longer belongs');
    const first = setManualRevisionConflictChoice(store, { revisionId: revision.id, previewToken: initial.previewToken,
      conflictId: initial.conflicts[0]!.id, choice: 'manual' });
    expect(first.resolvedCombined).toBeNull();
    expect(() => applyManualRevision(store, { revisionId: revision.id, previewToken: first.previewToken,
      resolutionToken: first.resolutionToken, confirm: true })).toThrow('Overlapping');
    const second = setManualRevisionConflictChoice(store, { revisionId: revision.id, previewToken: first.previewToken,
      conflictId: first.conflicts[1]!.id, choice: 'agent' });
    expect(second.resolvedCombined).toBe(base.replace('title=Old', 'title=Maxim').replace('validation=none', 'validation=agent'));
    const newer = manual.replace('spacing=8', 'spacing=10');
    writeFileSync(join(repo, 'form.txt'), newer);
    expect(() => setManualRevisionConflictChoice(store, { revisionId: revision.id, previewToken: second.previewToken,
      conflictId: second.conflicts[0]!.id, choice: 'agent' })).toThrow('stale');
    expect(() => applyManualRevision(store, { revisionId: revision.id, previewToken: second.previewToken,
      resolutionToken: second.resolutionToken, confirm: true })).toThrow('stale');
    expect(readFileSync(join(repo, 'form.txt'), 'utf8')).toBe(newer);
  });

  it('keeps the captured revision after restart and refuses non-text or untracked files', () => {
    const { store, card, repo, worktree, dbPath, base } = fixture();
    commitAgent(worktree.path, base.replace('validation=none', 'validation=required'));
    writeFileSync(join(repo, 'form.txt'), base.replace('title=Old', 'title=Clear'));
    writeFileSync(join(repo, 'other.txt'), 'untracked');
    expect(() => captureManualRevision(store, { cardId: card.id, path: 'other.txt' })).toThrow('modified tracked');
    writeFileSync(join(repo, 'form.txt'), Buffer.from([0, 1, 2]));
    expect(() => captureManualRevision(store, { cardId: card.id, path: 'form.txt' })).toThrow('UTF-8');
    writeFileSync(join(repo, 'form.txt'), base.replace('title=Old', 'title=Clear'));
    const revision = captureManualRevision(store, { cardId: card.id, path: 'form.txt' });
    store.close(); stores.splice(stores.indexOf(store), 1);
    const reopened = new StudioStore(dbPath); stores.push(reopened);
    expect(manualRevisions(reopened, card.id)[0]?.id).toBe(revision.id);
    expect(previewManualRevision(reopened, revision.id).manual).toContain('title=Clear');
  });

  it('refuses an old preview after the agent commit changes', () => {
    const { store, card, repo, worktree, base } = fixture();
    commitAgent(worktree.path, base.replace('validation=none', 'validation=required'));
    const manual = base.replace('title=Old', 'title=Clear');
    writeFileSync(join(repo, 'form.txt'), manual);
    const revision = captureManualRevision(store, { cardId: card.id, path: 'form.txt' });
    const preview = previewManualRevision(store, revision.id);
    commitAgent(worktree.path, base.replace('validation=none', 'validation=strict'));
    expect(() => applyManualRevision(store, { revisionId: revision.id, previewToken: preview.previewToken, confirm: true })).toThrow('stale');
    expect(readFileSync(join(repo, 'form.txt'), 'utf8')).toBe(manual);
  });
});
