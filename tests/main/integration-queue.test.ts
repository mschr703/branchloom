import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureCardWorktree, mergeCardWorktree, reviewCardWorktree } from '../../src/main/git-worktree';
import { approveIntegration, enqueueIntegration, installIntegrationQueue, integrationQueue, prepareIntegration, releaseIntegration, withdrawIntegration } from '../../src/main/integration-queue';
import { joinDivergentIntegration } from '../../src/main/divergent-integration';
import { attestIntegrationReview, integrationEvidence } from '../../src/main/integration-evidence';
import { StudioStore } from '../../src/main/store';
import { createCardCriterion } from '../../src/main/card-acceptance';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}
function commit(cwd: string, file: string, content: string): string {
  writeFileSync(join(cwd, file), content);
  git(cwd, ['add', '--', file]);
  git(cwd, ['-c', 'user.name=Branchloom Test', '-c', 'user.email=branchloom-test@example.invalid', 'commit', '-qm', 'Synthetic change']);
  return git(cwd, ['rev-parse', 'HEAD']);
}
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-integration-'));
  roots.push(root);
  const repo = join(root, 'repo'); const data = join(root, 'data');
  mkdirSync(repo); mkdirSync(data);
  git(repo, ['init', '-q']); commit(repo, 'base.txt', 'base');
  const dbPath = join(data, 'studio.sqlite');
  const store = new StudioStore(dbPath);
  const project = store.createProject({ name: 'Synthetic', path: repo });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const card = (title: string) => store.createCard({ projectId: project.id, columnId, title });
  const finish = (cardId: string, file: string) => {
    const worktree = ensureCardWorktree(store, cardId);
    const session = store.createSession({ cardId, agentId: store.agents()[0]!.id, worktreePath: worktree.path });
    const head = commit(worktree.path, file, file);
    store.finishSession(session.id, 'exited', 0);
    return { worktree, head };
  };
  return { store, project, card, finish, repo, dbPath };
}

describe('persistent integration queue', () => {
  it('migrates a saved local queue and review without changing their provenance', () => {
    const { store, project, card, finish, dbPath } = fixture();
    const task = card('Legacy local result');
    finish(task.id, 'legacy.txt');
    enqueueIntegration(store, task.id);
    prepareIntegration(store, task.id);
    attestIntegrationReview(store, { cardId: task.id, confirm: true });
    expect(integrationEvidence(store, task.id).review?.current).toBe(true);
    // Build the legacy file offline. The live connection has temporary views and triggers for the new schema.
    store.close();
    const legacy = new Database(dbPath, { fileMustExist: true });
    try {
      legacy.exec(`ALTER TABLE integration_items DROP COLUMN source_kind;
      ALTER TABLE integration_items DROP COLUMN transfer_id;
      ALTER TABLE integration_items DROP COLUMN manifest_sha256;
      ALTER TABLE integration_reviews DROP COLUMN transfer_id;
      ALTER TABLE integration_reviews DROP COLUMN manifest_sha256;
      ALTER TABLE integration_test_runs DROP COLUMN transfer_id;
      ALTER TABLE integration_test_runs DROP COLUMN manifest_sha256;`);
      expect(legacy.prepare('PRAGMA table_info(integration_items)').all()).not.toContainEqual(
        expect.objectContaining({ name: 'source_kind' }));
    } finally { legacy.close(); }
    const reopened = new StudioStore(dbPath);
    try {
      expect(integrationQueue(reopened, project.id)[0]).toMatchObject({ sourceKind: 'local-run',
        transferId: null, manifestSha256: null, state: 'ready' });
      expect(integrationEvidence(reopened, task.id).review?.current).toBe(true);
    } finally { reopened.close(); }
  });

  it('migrates an existing integration table before reserving an owner', () => {
    const { store } = fixture();
    try {
      store.db.exec(`DROP TABLE integration_items;
        CREATE TABLE integration_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, card_id TEXT NOT NULL UNIQUE,
          repository_key TEXT NOT NULL, target_branch TEXT NOT NULL, source_head TEXT NOT NULL,
          target_head TEXT NOT NULL, card_fingerprint TEXT NOT NULL, preview_token TEXT,
          state TEXT NOT NULL, reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
          integrated_head TEXT);`);
      installIntegrationQueue(store);
      const columns = store.db.prepare('PRAGMA table_info(integration_items)').all() as Array<{ name: string }>;
      expect(columns.some((column) => column.name === 'owner_pid')).toBe(true);
      expect(columns.some((column) => column.name === 'source_kind')).toBe(true);
      expect(columns.some((column) => column.name === 'transfer_id')).toBe(true);
      expect(columns.some((column) => column.name === 'manifest_sha256')).toBe(true);
    } finally { store.close(); }
  });

  it('lets a card that was only looked at leave the queue', () => {
    const { store, project, card, finish, repo } = fixture();
    try {
      const first = card('Only looked at'), second = card('Adopted');
      finish(first.id, 'first.txt');
      const adopted = finish(second.id, 'second.txt');
      for (const { id } of [first, second]) { enqueueIntegration(store, id); prepareIntegration(store, id); }
      attestIntegrationReview(store, { cardId: second.id, confirm: true });
      // An answer was given for this one, so it is not only looked at.
      expect(releaseIntegration(store, second.id)).toBe(false);
      expect(releaseIntegration(store, first.id)).toBe(true);
      expect(approveIntegration(store, { cardId: second.id, confirm: true })).toMatchObject({ state: 'integrated', integratedHead: adopted.head });
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(adopted.head);

      // Neither an adopted card nor one without a place loses anything, and a released card may come back.
      expect([second, first].map(({ id }) => releaseIntegration(store, id))).toEqual([false, false]);
      expect(integrationQueue(store, project.id).map(({ cardId, state }) => [cardId, state])).toEqual([[second.id, 'integrated']]);
      expect(enqueueIntegration(store, first.id).state).toBe('queued');
    } finally { store.close(); }
  });

  it('keeps the place of a card with a test or a merge of its own', () => {
    const { store, card, finish } = fixture();
    try {
      const first = card('Adopted'), second = card('Merged separately');
      finish(first.id, 'first.txt'); finish(second.id, 'second.txt');
      enqueueIntegration(store, first.id); prepareIntegration(store, first.id);
      attestIntegrationReview(store, { cardId: first.id, confirm: true });
      approveIntegration(store, { cardId: first.id, confirm: true });
      const place = enqueueIntegration(store, second.id);
      expect(prepareIntegration(store, second.id).state).toBe('blocked');
      const test = store.db.prepare(`INSERT INTO integration_test_runs (item_id, card_id, source_head, target_head, card_fingerprint, script_name, script_hash,
        state, output_tail, started_at, owner_pid) VALUES (?, ?, ?, ?, ?, 'test', 'hash', 'running', '', ?, ?)`)
        .run(place.id, second.id, place.sourceHead, place.targetHead, place.cardFingerprint, new Date().toISOString(), process.pid);
      expect(releaseIntegration(store, second.id)).toBe(false);
      store.db.prepare('DELETE FROM integration_test_runs WHERE id = ?').run(test.lastInsertRowid);

      expect(joinDivergentIntegration(store, second.id)?.state).toBe('ready');
      expect(releaseIntegration(store, second.id)).toBe(false);
      expect(store.db.prepare('SELECT id FROM integration_items WHERE card_id = ?').get(second.id)).toEqual({ id: place.id });
    } finally { store.close(); }
  });

  it('serializes two finished cards against the same target and blocks the stale second base', () => {
    const { store, project, card, finish, repo } = fixture();
    try {
      const first = card('Login'); const second = card('Navigation');
      const a = finish(first.id, 'login.txt'); const b = finish(second.id, 'navigation.txt');
      const independent = card('Independent work');
      const independentTree = ensureCardWorktree(store, independent.id);
      const running = store.createSession({ cardId: independent.id, agentId: store.agents()[0]!.id, worktreePath: independentTree.path });
      expect(enqueueIntegration(store, first.id).state).toBe('queued');
      expect(enqueueIntegration(store, second.id).state).toBe('queued');
      expect(integrationQueue(store, project.id).map((item) => item.cardId)).toEqual([first.id, second.id]);
      expect(prepareIntegration(store, second.id).state).toBe('ready');
      expect(prepareIntegration(store, first.id).state).toBe('ready');
      expect(() => approveIntegration(store, { cardId: first.id, confirm: false })).toThrow('approval');
      expect(() => approveIntegration(store, { cardId: first.id, confirm: true })).toThrow('Review');
      attestIntegrationReview(store, { cardId: first.id, confirm: true });
      expect(approveIntegration(store, { cardId: first.id, confirm: true })).toMatchObject({ state: 'integrated', integratedHead: a.head });
      expect(store.session(running.id).state).toBe('running');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(a.head);
      expect(prepareIntegration(store, second.id)).toMatchObject({ state: 'blocked' });
      expect(() => approveIntegration(store, { cardId: second.id, confirm: true })).toThrow('Prepare');
      expect(git(b.worktree.path, ['rev-parse', 'HEAD'])).toBe(b.head);
      expect(readFileSync(join(b.worktree.path, 'navigation.txt'), 'utf8')).toBe('navigation.txt');
      expect(existsSync(join(repo, 'navigation.txt'))).toBe(false);
      git(b.worktree.path, ['-c', 'user.name=Branchloom Test', '-c', 'user.email=branchloom-test@example.invalid', 'rebase', a.head]);
      expect(prepareIntegration(store, second.id).state).toBe('ready');
      attestIntegrationReview(store, { cardId: second.id, confirm: true });
      expect(approveIntegration(store, { cardId: second.id, confirm: true }).state).toBe('integrated');
      expect(readFileSync(join(repo, 'login.txt'), 'utf8')).toBe('login.txt');
      expect(readFileSync(join(repo, 'navigation.txt'), 'utf8')).toBe('navigation.txt');
      store.finishSession(running.id, 'stopped', null);
    } finally { store.close(); }
  });

  it('takes a card out of the line, and leaves Git and what was adopted alone', () => {
    const { store, project, card, finish, repo } = fixture();
    try {
      const first = card('First'); const second = card('Second');
      const a = finish(first.id, 'first.txt'); const b = finish(second.id, 'second.txt');
      const before = git(repo, ['rev-parse', 'HEAD']);
      withdrawIntegration(store, first.id);
      enqueueIntegration(store, first.id); enqueueIntegration(store, second.id);
      prepareIntegration(store, first.id); prepareIntegration(store, second.id);
      attestIntegrationReview(store, { cardId: first.id, confirm: true });
      attestIntegrationReview(store, { cardId: second.id, confirm: true });
      withdrawIntegration(store, first.id);
      expect(integrationQueue(store, project.id).map((item) => item.cardId)).toEqual([second.id]);
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(before);
      expect(git(a.worktree.path, ['rev-parse', 'HEAD'])).toBe(a.head);
      expect(() => approveIntegration(store, { cardId: first.id, confirm: true })).toThrow();
      expect(approveIntegration(store, { cardId: second.id, confirm: true })).toMatchObject({ state: 'integrated', integratedHead: b.head });
      withdrawIntegration(store, second.id);
      expect(integrationQueue(store, project.id)).toMatchObject([{ cardId: second.id, state: 'integrated' }]);
      // An earlier review does not count for a card that comes back.
      enqueueIntegration(store, first.id);
      expect(integrationEvidence(store, first.id).review).toBeNull();
    } finally { store.close(); }
  });

  it('lets go of a result of a colleague that an earlier version had put in the line', () => {
    const { store, project, card, finish } = fixture();
    try {
      const task = card('Task'); finish(task.id, 'task.txt'); enqueueIntegration(store, task.id);
      const before = (state: string) => store.db.prepare("UPDATE integration_items SET source_kind = 'member-transfer', state = ? WHERE card_id = ?").run(state, task.id);
      // Where it waits now is the card. Nothing of the own work may stay behind it.
      for (const state of ['queued', 'ready', 'blocked']) {
        before(state); expect(enqueueIntegration(store, task.id)).toMatchObject({ sourceKind: 'local-run', state: 'queued' });
        before(state); withdrawIntegration(store, task.id); expect(integrationQueue(store, project.id)).toEqual([]); enqueueIntegration(store, task.id);
      }
      expect(() => enqueueIntegration(store, task.id)).toThrow('already in the integration queue');
    } finally { store.close(); }
  });

  it('keeps a card in line while something still decides about it', () => {
    const { store, project, card, finish } = fixture();
    try {
      const task = card('Task'); finish(task.id, 'task.txt');
      const { id } = enqueueIntegration(store, task.id);
      const row = (change: string) => store.db.prepare(`UPDATE integration_items SET ${change} WHERE id = ?`).run(id);
      const refused = (reason: string) => {
        expect(() => withdrawIntegration(store, task.id)).toThrow(reason);
        expect(store.db.prepare('SELECT count(*) AS n FROM integration_items').get()).toEqual({ n: 1 });
      };
      row("state = 'integrating'"); refused('being reconciled'); row("state = 'queued'");
      expect(() => withdrawIntegration(store, 'missing')).toThrow();
      withdrawIntegration(store, task.id);
      expect(integrationQueue(store, project.id)).toEqual([]);
    } finally { store.close(); }
  });

  it('rejects changed card revision and target head before a Git write', () => {
    const { store, card, finish, repo } = fixture();
    try {
      const task = card('First'); finish(task.id, 'feature.txt');
      enqueueIntegration(store, task.id);
      prepareIntegration(store, task.id);
      createCardCriterion(store, { cardId: task.id, text: 'The result handles an error.' });
      expect(() => approveIntegration(store, { cardId: task.id, confirm: true })).toThrow('Card changed');
      prepareIntegration(store, task.id);
      const newTarget = commit(repo, 'other.txt', 'other');
      expect(() => approveIntegration(store, { cardId: task.id, confirm: true })).toThrow('Git base');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(newTarget);
      expect(prepareIntegration(store, task.id).state).toBe('blocked');
    } finally { store.close(); }
  });

  it('blocks a card when its latest saved browser QA failed', () => {
    const { store, card, finish, project } = fixture();
    try {
      const task = card('QA'); finish(task.id, 'qa.txt');
      enqueueIntegration(store, task.id);
      const now = new Date().toISOString();
      store.db.prepare(`INSERT INTO card_qa_reports
        (id, card_id, project_id, requested_url, started_at, ended_at, status, diagnostics_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run('failed-qa', task.id, project.id, 'http://127.0.0.1:3000', now, now, 'failed', '[]');
      expect(prepareIntegration(store, task.id)).toMatchObject({ state: 'blocked', reason: 'The latest saved browser QA report failed. Review it before integration.' });
      expect(() => approveIntegration(store, { cardId: task.id, confirm: true })).toThrow('Prepare');
    } finally { store.close(); }
  });

  it('reconciles a Git success after restart instead of repeating the merge', () => {
    const { store, dbPath, project, card, finish, repo } = fixture();
    const task = card('Interrupted'); const source = finish(task.id, 'recovered.txt');
    enqueueIntegration(store, task.id); prepareIntegration(store, task.id);
    const preview = reviewCardWorktree(store, task.id)!;
    store.db.prepare("UPDATE integration_items SET state = 'integrating' WHERE card_id = ?").run(task.id);
    mergeCardWorktree(store, { cardId: task.id, previewToken: preview.previewToken, confirm: true });
    mkdirSync(join(repo, 'nested'));
    const otherProject = store.createProject({ name: 'Nested project', path: join(repo, 'nested') });
    store.close();
    const reopened = new StudioStore(dbPath);
    try {
      expect(integrationQueue(reopened, otherProject.id)).toEqual([]);
      const item = integrationQueue(reopened, project.id)[0]!;
      expect(item).toMatchObject({ state: 'integrated', sourceHead: source.head, integratedHead: source.head });
      expect(() => approveIntegration(reopened, { cardId: task.id, confirm: true })).toThrow('Prepare');
      expect(git(repo, ['rev-parse', 'HEAD'])).toBe(source.head);
    } finally { reopened.close(); }
  });

  it('persists a target lock across a second database connection', () => {
    const { store, dbPath, card, finish } = fixture();
    const a = card('A'); const b = card('B'); finish(a.id, 'a.txt'); finish(b.id, 'b.txt');
    enqueueIntegration(store, a.id); enqueueIntegration(store, b.id);
    prepareIntegration(store, a.id); prepareIntegration(store, b.id);
    store.db.prepare("UPDATE integration_items SET state = 'integrating' WHERE card_id = ?").run(a.id);
    const second = new StudioStore(dbPath);
    try {
      // Startup does not replay a pending write. The unique lock belongs to the repository/branch, not a workflow.
      expect(() => second.db.prepare("UPDATE integration_items SET state = 'integrating' WHERE card_id = ?").run(b.id)).toThrow();
      expect(integrationQueue(second, second.card(a.id).projectId)[0]!.state).toBe('blocked');
    } finally { second.close(); store.close(); }
  });

  it('does not release a live process lock when another app connection reads the queue', () => {
    const { store, dbPath, card, finish } = fixture();
    const first = card('First'); const secondCard = card('Second');
    finish(first.id, 'first.txt'); finish(secondCard.id, 'second.txt');
    enqueueIntegration(store, first.id); enqueueIntegration(store, secondCard.id);
    prepareIntegration(store, first.id); prepareIntegration(store, secondCard.id);
    store.db.prepare("UPDATE integration_items SET state = 'integrating', owner_pid = ? WHERE card_id = ?")
      .run(process.pid, first.id);
    const other = new StudioStore(dbPath);
    try {
      expect(integrationQueue(other, other.card(first.id).projectId)[0]!.state).toBe('integrating');
      expect(() => approveIntegration(other, { cardId: secondCard.id, confirm: true })).toThrow('Another card is going into this target branch right now.');
      expect(other.db.prepare('SELECT owner_pid FROM integration_items WHERE card_id = ?').get(first.id))
        .toMatchObject({ owner_pid: process.pid });
    } finally { other.close(); store.close(); }
  });

  it('recovers a completed merge from the saved target branch after the card worktree is missing', () => {
    const { store, dbPath, card, finish, repo } = fixture();
    const task = card('Completed'); const source = finish(task.id, 'feature.txt');
    enqueueIntegration(store, task.id); prepareIntegration(store, task.id);
    const preview = reviewCardWorktree(store, task.id)!;
    store.db.prepare("UPDATE integration_items SET state = 'integrating' WHERE card_id = ?").run(task.id);
    mergeCardWorktree(store, { cardId: task.id, previewToken: preview.previewToken, confirm: true });
    git(repo, ['switch', '-q', '-c', 'another-branch']);
    rmSync(source.worktree.path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    store.close();
    const reopened = new StudioStore(dbPath);
    try {
      expect(integrationQueue(reopened, reopened.card(task.id).projectId)[0]).toMatchObject({
        state: 'integrated', integratedHead: source.head,
      });
    } finally { reopened.close(); }
  });
});
