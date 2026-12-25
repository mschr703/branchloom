import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { enqueueIntegration, integrationQueue } from '../../src/main/integration-queue';
import { integrationResultFolder } from '../../src/main/integration-results';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { setProjectRunPause } from '../../src/main/project-pause';
import { integrateResultBatch, previewResultBatch, resultBatchCandidates, resultBatchHistory } from '../../src/main/result-batch';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { openWork } from './open-work';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' }).trim();
const fixtures: Array<{ root: string; store: StudioStore }> = [];
afterEach(() => {
  for (const { root, store } of fixtures.splice(0)) {
    if (store.db.open) store.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 });
  }
});
function commit(path: string, file: string, body: string) {
  writeFileSync(join(path, file), body);
  git(path, 'add', '--', file);
  git(path, '-c', 'user.name=Batch test', '-c', 'user.email=batch@example.invalid', 'commit', '-qm', 'Synthetic change');
  return git(path, 'rev-parse', 'HEAD');
}
async function fixture(conflict = false, script = 'node verify.js') {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-batch-test-'));
  const repo = join(root, 'project');
  mkdirSync(repo);
  git(repo, 'init', '-q', '--initial-branch=main');
  git(repo, 'config', 'core.autocrlf', 'false');
  commit(repo, 'package.json', JSON.stringify({ private: true, scripts: { verify: script } }));
  const base = commit(repo, 'verify.js',
    "const fs = require('node:fs'); if (!fs.existsSync('a.txt') || !fs.existsSync('b.txt')) process.exit(1);\n");
  const dbPath = join(root, 'data.sqlite');
  const store = new StudioStore(dbPath);
  fixtures.push({ root, store });
  const projectId = store.createProject({ name: 'Synthetic batch', path: repo }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const agent = store.agents()[0]!;
  const finish = async (title: string, file: string, body: string) => {
    const card = store.createCard({ title, projectId, columnId });
    const tree = ensureCardWorktree(store, card.id);
    const session = reserveCardSession(store, { cardId: card.id, agentId: agent.id, worktreePath: tree.path });
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot',
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['manual-prompt'],
      promptDelivery: 'argv', git: captureRunGit(tree.path, 'card-worktree') });
    const head = commit(tree.path, file, body);
    store.finishSession(session.id, 'exited', 0);
    expect(await recordSessionGitResult(store, session.id, tree.path)).toBe(true);
    return { card, path: tree.path, head, session };
  };
  const a = await finish('A', 'a.txt', 'first\n');
  const b = await finish('B', conflict ? 'a.txt' : 'b.txt', 'second\n');
  const selection = { projectId, cardIds: [a.card.id, b.card.id] };
  setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
  return { dbPath, store, repo, projectId, selection, a, b, base, finish,
    preview: () => previewResultBatch(store, selection),
    apply: (previewToken: string) => integrateResultBatch(store, { ...selection, previewToken, confirm: true }) };
}

describe('joint local results', () => {
  it('previews without touching refs, tests the combined tree and records a single fast-forward for both cards', async () => {
    const f = await fixture();
    const before = git(f.repo, 'show-ref');
    expect(resultBatchCandidates(f.store, f.projectId)).toHaveLength(2);
    enqueueIntegration(f.store, f.a.card.id);
    const preview = f.preview();
    expect(preview.diff).toContain('+first');
    expect(preview.diff).toContain('+second');
    expect(preview.script).toEqual({ name: 'verify', body: 'node verify.js', pre: null, post: null });
    expect(git(f.repo, 'show-ref')).toBe(before);
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(f.base);
    const done = await f.apply(preview.previewToken);
    expect(done.integratedHead).toBe(preview.resultHead);
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(preview.resultHead);
    for (const card of [f.a, f.b]) {
      git(f.repo, 'merge-base', '--is-ancestor', card.head, 'HEAD');
      expect(git(card.path, 'rev-parse', 'HEAD')).toBe(card.head);
    }
    expect(git(f.repo, 'status', '--porcelain')).toBe('');
    // Both are in the project now, so both cards are finished.
    const board = f.store.snapshot(f.projectId);
    expect([f.a, f.b].map(({ card }) => board.columns.find(column => column.id === f.store.card(card.id).columnId)!.name)).toEqual(['Done', 'Done']);
    f.store.close();
    const db = new StudioStore(f.dbPath);
    try {
      expect(resultBatchHistory(db, f.projectId)).toEqual([done]);
      const folder = integrationResultFolder(db, f.projectId);
      expect(folder.entries).toHaveLength(2);
      for (const entry of folder.entries) expect(entry).toMatchObject({ state: 'integrated', gitPresence: 'present',
        integratedHead: preview.resultHead, review: { matchesSavedSnapshot: true }, test: { matchesSavedSnapshot: true, state: 'passed' } });
      // Simulate the durable reservation after Git succeeded and before the database acknowledged it.
      db.db.prepare("UPDATE integration_batches SET integrated_at=NULL").run();
      db.db.prepare(`UPDATE integration_items SET integrated_head=NULL, state=CASE
        WHEN id=(SELECT first_item_id FROM integration_batches) THEN 'integrating' ELSE 'blocked' END`).run();
      expect(integrationQueue(db, f.projectId).map(row => row.state)).toEqual(['integrated', 'integrated']);
      expect(resultBatchHistory(db, f.projectId)[0]?.integratedHead).toBe(preview.resultHead);
    } finally { db.close(); }
  });

  it('offers the standard test only for an unconfigured project without changing its queue policy', async () => {
    const { store, projectId, preview, repo } = await fixture();
    setIntegrationTestScript(store, { projectId, scriptName: '' });
    expect(() => preview()).toThrow('no npm script named test');
    commit(repo, 'package.json', JSON.stringify({ private: true, scripts: { test: 'node verify.js' } }));
    expect(preview().script).toMatchObject({ name: 'test', body: 'node verify.js' });
    expect(store.db.prepare('SELECT 1 FROM integration_test_config WHERE project_id=?').get(projectId)).toBeUndefined();
  });

  it('preserves both divergent sources and the original target when file changes conflict', async () => {
    const f = await fixture(true);
    expect(f.preview).toThrow('Konflikt');
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(f.base);
    expect(readFileSync(join(f.a.path, 'a.txt'), 'utf8')).toBe('first\n');
    expect(readFileSync(join(f.b.path, 'a.txt'), 'utf8')).toBe('second\n');
    expect(integrationQueue(f.store, f.projectId)).toHaveLength(0);
  });

  it('rejects a stale selection, missing consent, a paused project, team work, failed QA and dirty sources', async () => {
    const f = await fixture();
    const p = f.preview();
    await expect(integrateResultBatch(f.store, { ...f.selection, previewToken: p.previewToken, confirm: false })).rejects.toThrow('Bestätige');
    await expect(integrateResultBatch(f.store, { ...f.selection, cardIds: [...p.cardIds].reverse(),
      previewToken: p.previewToken, confirm: true })).rejects.toThrow('geändert');
    setProjectRunPause(f.store, { projectId: f.projectId, paused: true });
    await expect(f.apply(p.previewToken)).rejects.toThrow('angehalten');
    setProjectRunPause(f.store, { projectId: f.projectId, paused: false });
    writeFileSync(join(f.b.path, 'notes.txt'), 'keep my changes');
    await expect(f.apply(p.previewToken)).rejects.toThrow('Worktree');
    expect(readFileSync(join(f.b.path, 'notes.txt'), 'utf8')).toBe('keep my changes');
    const now = new Date().toISOString();
    f.store.db.prepare(`INSERT INTO card_qa_reports
      (id, card_id, project_id, requested_url, started_at, ended_at, status, diagnostics_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run('failed-qa', f.a.card.id, f.projectId, 'http://127.0.0.1:3000', now, now, 'failed', '[]');
    expect(f.preview).toThrow('aktuelles');
    createTeamWorkspace(f.store.db, { workspaceName: 'Synthetic', projectId: f.projectId, ownerName: 'Owner' });
    expect(f.preview).toThrow('lokale Projekte');
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(f.base);
    expect(integrationQueue(f.store, f.projectId)).toHaveLength(0);
  });

  it('blocks on a failing combined test without writing the first result to the project', async () => {
    const f = await fixture(false, 'node -e "process.exit(8)"');
    await expect(f.apply(f.preview().previewToken)).rejects.toThrow('fehlgeschlagen');
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(f.base);
    expect(existsSync(join(f.repo, 'a.txt'))).toBe(false);
    expect(integrationQueue(f.store, f.projectId).map(i => i.state)).toEqual(['blocked', 'blocked']);
    expect(resultBatchHistory(f.store, f.projectId)).toEqual([]);
    expect(f.preview().targetHead).toBe(f.base);
  });

  it('leaves open files in the project alone and tests without them', async () => {
    // The test would fail if it saw the new files of the person.
    const f = await fixture(false, `node -e "if (require('node:fs').existsSync('Entwürfe')) process.exit(1)"`);
    commit(f.repo, 'mine.txt', 'later\n');
    const work = openWork(f.repo, 'mine.txt'), before = work();
    expect(resultBatchCandidates(f.store, f.projectId)).toHaveLength(2);
    const preview = f.preview(), done = await f.apply(preview.previewToken);
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(done.integratedHead);
    expect(readFileSync(join(f.repo, 'b.txt'), 'utf8')).toBe('second\n');
    expect(work()).toEqual(before);
  }, 60_000);

  it('names the open files that the cards would overwrite, before and after the look', async () => {
    const f = await fixture(), reason = 'Das Ergebnis würde eigene Änderungen im Projektordner überschreiben: B.TXT.';
    const { previewToken } = f.preview();
    writeFileSync(join(f.repo, 'B.TXT'), 'mine\n');
    expect(() => f.preview()).toThrow(reason);
    await expect(f.apply(previewToken)).rejects.toThrow(reason);
    expect([git(f.repo, 'rev-parse', 'HEAD'), readFileSync(join(f.repo, 'B.TXT'), 'utf8'), existsSync(join(f.repo, 'a.txt'))]).toEqual([f.base, 'mine\n', false]);
  }, 60_000);

  it('keeps new work in the target when the checkout changes during the approved test', async () => {
    const f = await fixture();
    const pending = f.apply(f.preview().previewToken);
    expect(integrationQueue(f.store, f.projectId)[0]?.state).toBe('integrating');
    writeFileSync(join(f.repo, 'a.txt'), 'local edit');
    await expect(pending).rejects.toThrow();
    expect(readFileSync(join(f.repo, 'a.txt'), 'utf8')).toBe('local edit');
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(f.base);
    expect(integrationQueue(f.store, f.projectId).map(i => i.state)).toEqual(['blocked', 'blocked']);
    expect(resultBatchHistory(f.store, f.projectId)).toEqual([]);
  });

  it('waits only for a card that is going in right now, and respects revised card content and work added after the Git result receipt', async () => {
    const f = await fixture();
    const other = await f.finish('Earlier', 'c.txt', 'third\n');
    enqueueIntegration(f.store, other.card.id);
    expect(f.preview).not.toThrow();
    const set = f.store.db.prepare('UPDATE integration_items SET state = ?, owner_pid = ? WHERE card_id = ?');
    set.run('integrating', process.pid, other.card.id);
    expect(f.preview).toThrow('Integrationswarteschlange');
    set.run('queued', null, other.card.id);
    f.store.db.prepare('UPDATE cards SET content_revision=content_revision+1 WHERE id=?').run(f.a.card.id);
    commit(f.b.path, 'later.txt', 'unrelated\n');
    expect(resultBatchCandidates(f.store, f.projectId).map(c => c.cardId)).toEqual([other.card.id]);
    expect(f.preview).toThrow('aktuelles');
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(f.base);
  });
});
