import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boardReviewData } from '../../src/main/board-reviews';
import { BoardReviewService } from '../../src/main/board-review-service';
import { cardLinks } from '../../src/main/card-links';
import { DesignChecks } from '../../src/main/design-check';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { StudioStore } from '../../src/main/store';
import type { CardDesignCheck, DesignCheckSettings, DesignCheckSettingsView } from '../../src/shared/design-check';

describe('deciding about a design review from the real change', () => {
  let root: string, repo: string, file: string, store: StudioStore, checks: DesignChecks, projectId: string, cardId: string, folder: string;
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', '-c', 'core.autocrlf=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true }).trim();
  const put = (name: string, lines: number) => { mkdirSync(join(folder, name, '..'), { recursive: true }); writeFileSync(join(folder, name), 'line\n'.repeat(lines)); };
  const card = async (id = cardId) => (await checks.handle({ action: 'card', projectId, cardId: id })) as CardDesignCheck;
  const settings = async () => (await checks.handle({ action: 'settings', projectId })) as DesignCheckSettingsView;
  const save = async (change: Partial<DesignCheckSettings>) => {
    const { revision, settings: old } = await settings();
    return (await checks.handle({ action: 'save', projectId, revision, settings: { ...old, ...change } })) as DesignCheckSettingsView;
  };
  const larger = () => { put('a.css', 50); put('b.css', 50); put('view/c.tsx', 50); };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'branchloom-design-check-'));
    repo = join(root, 'repo'); file = join(root, 'data', 'studio.sqlite');
    mkdirSync(repo); mkdirSync(join(root, 'data'));
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'core.autocrlf', 'false');
    writeFileSync(join(repo, 'start.txt'), 'start\n');
    git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'base');
    store = new StudioStore(file);
    checks = new DesignChecks(store);
    projectId = store.createProject({ name: 'Synthetic', path: repo }).id;
    cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Shop page' }).id;
    folder = ensureCardWorktree(store, cardId).path;
  });
  afterEach(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

  it('only suggests a review of larger work until somebody is chosen to do it', async () => {
    larger();
    expect(await card()).toMatchObject({ cardId, declined: false, mixed: false, decision: { action: 'suggest', reason: 'larger' },
      surface: { size: 'larger', files: 3, lines: 150, paths: ['a.css', 'b.css', 'view/c.tsx'] } });
    expect(await settings()).toMatchObject({ settings: { mode: null }, mode: 'suggest', reviewer: null });
  });

  it('wants the review itself once a design reviewer is chosen on this device', async () => {
    larger();
    const reviews = new BoardReviewService(store, {} as never);
    const agent = store.agents().find(item => item.kind === 'codex')!;
    await reviews.handle({ projectId, action: 'profile', role: 'design', agentId: agent.id });
    expect(await settings()).toMatchObject({ settings: { mode: null }, mode: 'larger', reviewer: { id: agent.id, name: agent.name } });
    expect((await card()).decision).toEqual({ action: 'review', reason: 'larger' });
    await save({ mode: 'suggest' });
    expect((await card()).decision.action).toBe('suggest');
    reviews.dispose();
  });

  it('asks for nothing when no design file changed, whatever the title says', async () => {
    const title = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Design der Schnittstelle' }).id;
    folder = ensureCardWorktree(store, title).path;
    put('src/server.ts', 900);
    expect(await card(title)).toMatchObject({ decision: { action: 'none', reason: 'no-surface' }, surface: { size: 'none' } });
  });

  it('follows a reviewer put on the card and a design label', async () => {
    put('a.css', 2);
    expect((await card()).decision).toEqual({ action: 'image', reason: 'small' });
    store.updateCard({ id: cardId, labels: ['Shop', ' design '] });
    expect((await card()).decision).toEqual({ action: 'review', reason: 'label' });
    const { revision } = boardReviewData(store.db, projectId, { action: 'list' }, true, null);
    boardReviewData(store.db, projectId, { action: 'assign', role: 'design', cardIds: [cardId], required: false, revision }, true, null);
    expect((await card()).decision).toEqual({ action: 'review', reason: 'assigned' });
  });

  it('remembers that a person wants no design review for this card, also after a restart', async () => {
    larger();
    expect(await checks.handle({ action: 'decline', projectId, cardId, declined: true })).toMatchObject({ declined: true, decision: { action: 'none', reason: 'declined' } });
    store.close();
    store = new StudioStore(file); checks = new DesignChecks(store);
    expect(await card()).toMatchObject({ declined: true, decision: { reason: 'declined' } });
    expect(await checks.handle({ action: 'decline', projectId, cardId, declined: false })).toMatchObject({ declined: false, decision: { reason: 'larger' } });
  });

  it('uses the folders and limits of the project', async () => {
    put('src/client/shop.luau', 30); put('page.stories.tsx', 90);
    await save({ rules: { also: ['src/client/'], except: ['*.stories.tsx'] }, limits: { files: 1, lines: 30 } });
    expect(await card()).toMatchObject({ surface: { size: 'larger', files: 1, lines: 30, paths: ['src/client/shop.luau'] } });
  });

  it('saves settings only over the version that was shown and only sensible values', async () => {
    const before = await settings();
    const next = await save({ mode: 'off' });
    expect(next).toMatchObject({ revision: before.revision + 1, mode: 'off' });
    await expect(checks.handle({ action: 'save', projectId, revision: before.revision, settings: { ...before.settings, mode: 'any' } })).rejects.toThrow('geändert');
    for (const wrong of [{ mode: 'sometimes' }, { limits: { files: 0, lines: 10 } }, { limits: { files: 2.5, lines: 10 } }, { limits: { files: 3, lines: 100_001 } }, { perDay: 0 }, { perDay: 51 }, { rework: 'always' }, { rules: { also: ['../'], except: [] } }])
      await expect(save(wrong as never)).rejects.toThrow();
    expect(await settings()).toEqual(next);
  });

  it('fills in what a setting from an earlier version does not know yet', async () => {
    store.db.prepare('INSERT INTO project_design_checks (project_id, revision, settings_json) VALUES (?, 4, ?)')
      .run(projectId, JSON.stringify({ mode: 'suggest', rules: { also: ['src/gui/'], except: [] }, limits: { files: 5, lines: 50 } }));
    expect(await settings()).toMatchObject({ revision: 4, mode: 'suggest', settings: { limits: { files: 5, lines: 50 }, rework: 'once', perDay: 10 } });
  });

  it('keeps the settings of two projects apart', async () => {
    await save({ mode: 'off' });
    const other = store.createProject({ name: 'Other', path: root }).id;
    expect(await checks.handle({ action: 'settings', projectId: other })).toMatchObject({ mode: 'suggest', revision: 0 });
    await expect(checks.handle({ action: 'card', projectId: other, cardId })).rejects.toThrow('anderen Projekt');
    await expect(checks.handle({ action: 'decline', projectId: other, cardId, declined: true })).rejects.toThrow('anderen Projekt');
  });

  it('says why it cannot decide', async () => {
    const idle = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Idle' }).id;
    expect(await card(idle)).toMatchObject({ missing: 'no-run', surface: null, decision: { action: 'none', reason: 'unreadable' } });
    store.createSession({ cardId, agentId: store.agents()[0]!.id, worktreePath: folder });
    expect(await card()).toMatchObject({ missing: 'running', surface: null });
  });

  it('names only a few files and never a full path of this device', async () => {
    for (let index = 0; index < 20; index++) put(`styles/part-${index}.css`, 10);
    const answer = await card();
    expect(answer.surface).toMatchObject({ files: 20, lines: 200 });
    expect(answer.surface!.paths).toHaveLength(8);
    expect(JSON.stringify(answer)).not.toContain(root.replaceAll('\\', '\\\\'));
  });

  it('leaves no trace of a deleted card', async () => {
    const idle = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Idle' }).id;
    await checks.handle({ action: 'decline', projectId, cardId: idle, declined: true });
    // The choice alone must not count as linked work, or the card could never be deleted for good.
    expect(cardLinks(store.db, projectId, idle, true).other).toBe(false);
    store.db.prepare('DELETE FROM cards WHERE id = ?').run(idle);
    expect(store.db.prepare('SELECT count(*) FROM card_design_choices').pluck().get()).toBe(0);
  });
});
