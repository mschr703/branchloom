import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveCardWork } from '../../src/main/card-work-commit';
import { keepDecision } from '../../src/main/decisions';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { enqueueIntegration, integrationQueue, prepareIntegration, withdrawIntegration } from '../../src/main/integration-queue';
import { integrationResultFolder } from '../../src/main/integration-results';
import { batchTerminalBoundary, holdTerminalUntilExit, observeWorkerTerminals, recordTerminalObservation, releaseExitedTerminal, terminalOccupied } from '../../src/main/local-launch-observations';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { setProjectRunPause } from '../../src/main/project-pause';
import { addStarterRules, listReviewRules, updateReviewRule } from '../../src/main/review-rules';
import { exportTrialApp, scratch as trialScratch, integrateResultBatch, previewResultBatch, resultBatchCandidates, resultBatchHistory, testResultBatch } from '../../src/main/result-batch';
import { beginTrial, collectTrialSite, lastResultTrial, resultTrialPage } from '../../src/main/result-trial';
import { TrialFeedback } from '../../src/main/result-trial-feedback';
import { attachTrialPicture, cardPictureBytes, cardPictures, startPictures } from '../../src/main/card-feedback';
import { taskRevisionHistory } from '../../src/main/task-revisions';
import { StaticSite } from '../../src/main/team-joint-project';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { openWork } from './open-work';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' }).trim();
const fixtures: Array<{ root: string; store: StudioStore }> = [];
afterEach(() => {
  vi.restoreAllMocks();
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

describe('local trial before integration', () => {
  it('exports the exact tested tree without Git metadata or unrelated files and rejects later input', async () => {
    const f = await fixture();
    const trial = await testResultBatch(f.store, { ...f.selection, testOnly: true, previewToken: f.preview().previewToken });
    writeFileSync(join(f.repo, 'not-part-of-the-trial.txt'), 'local only');
    const copy = trialScratch(), next = trialScratch();
    try {
      expect(exportTrialApp(f.store, trial, copy.path).id).toBe(trial.id);
      expect(readFileSync(join(copy.path, 'a.txt'), 'utf8')).toBe('first\n');
      expect(readFileSync(join(copy.path, 'b.txt'), 'utf8')).toBe('second\n');
      expect(existsSync(join(copy.path, '.git'))).toBe(false);
      expect(existsSync(join(copy.path, 'not-part-of-the-trial.txt'))).toBe(false);
      expect(() => exportTrialApp(f.store, trial, copy.path)).toThrow();
      expect(() => exportTrialApp(f.store, { ...trial, id: 'other' }, next.path)).toThrow();
      commit(f.a.path, 'a.txt', 'revised\n');
      expect(() => exportTrialApp(f.store, trial, next.path)).toThrow();
      expect(existsSync(join(next.path, 'a.txt'))).toBe(false);
      expect(lastResultTrial(f.store, trial.projectId)?.id).toBe(trial.id);
    } finally { copy.remove(); next.remove(); }
  }, 90_000);

  it('refuses a committed environment file before exporting any application bytes', async () => {
    const f = await fixture();
    const extra = await f.finish('Private configuration', '.env.local', 'PLACEHOLDER=fixture\n');
    const target = { ...f.selection, cardIds: [...f.selection.cardIds, extra.card.id] };
    const trial = await testResultBatch(f.store, { ...target, testOnly: true, previewToken: previewResultBatch(f.store, target).previewToken });
    const copy = trialScratch();
    try {
      expect(() => exportTrialApp(f.store, trial, copy.path)).toThrow('private Dateien');
      expect(existsSync(join(copy.path, 'a.txt'))).toBe(false);
      expect(existsSync(join(copy.path, '.env.local'))).toBe(false);
    } finally { copy.remove(); }
  }, 90_000);

  it('hides a local trial photo from stale card and start requests once project transfer begins', () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-trial-picture-'));
    const store = new StudioStore(join(root, 'test.sqlite'));
    fixtures.push({ root, store });
    const projectId = store.createProject({ name: 'Synthetic transfer', path: root }).id;
    const card = store.createCard({ projectId, title: 'Page', columnId: store.snapshot(projectId).columns[0]!.id });
    const key = { cardId: card.id };
    const source = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id });
    store.db.transaction(() => attachTrialPicture(store, card.id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      Buffer.from('local'), 'Local trial', '2026-04-04T10:00:00Z', [source.id]))();
    const picture = cardPictures(store, key)[0]!;
    expect(cardPictureBytes(store, key, picture.id).toString()).toBe('local');
    store.db.exec('CREATE TABLE project_team_transfers (project_id TEXT)');
    store.db.prepare('INSERT INTO project_team_transfers VALUES (?)').run(projectId);
    expect(cardPictures(store, key)).toEqual([]);
    expect(() => cardPictureBytes(store, key, picture.id)).toThrow();
    expect(startPictures(store, key, 'claude')).toEqual({ part: null, args: [] });
  });

  it('records report feedback once on a completed card without a page, picture, or automatic restart', async () => {
    const f = await fixture(), { store, projectId, selection, a, b } = f;
    const finished = store.setCardCompleted({ id: b.card.id, completed: true });
    store.db.prepare('INSERT INTO run_reference_access(run_id,member,source_id) VALUES (?,0,?)').run(a.session.id, 'contributor');
    const trial = await testResultBatch(store, { ...selection, previewToken: f.preview().previewToken, testOnly: true });
    expect(trial.pages).toEqual([]);
    const png = vi.fn((bytes: Buffer) => bytes), feedback = new TrialFeedback(store, png);
    const read = () => feedback.requestReport(projectId)()!.reportFeedbackId!;
    const early = read(), late = feedback.requestReport(projectId);
    expect(read()).toBe(early);
    const path = f.dbPath + '.other';
    mkdirSync(path);
    expect(feedback.requestReport(store.createProject({ name: 'Other', path }).id)()).toBeNull();
    const feedbackId = read();
    expect(feedbackId).toBeTruthy();
    expect(feedbackId).not.toBe(early);
    expect(late()?.reportFeedbackId).toBeUndefined();
    expect(read()).toBe(feedbackId);
    const input = { projectId, id: trial.id, source: 'report', feedbackId, cardId: b.card.id, text: 'Change the second label.',
      withPicture: false, language: 'en', confirm: true } as const;
    const history = () => taskRevisionHistory(store, input);
    for (const invalid of [{ feedbackId: early }, { id: 'foreign' }, { cardId: 'foreign' }, { confirm: false }, { source: 'unknown' },
      { withPicture: true }, { page: 'index.html' }, { viewport: 'mobile' }, { viewedAt: trial.testedAt }, { recordedAt: trial.testedAt }])
      expect(() => feedback.save({ ...input, ...invalid } as typeof input)).toThrow('TRIAL_FEEDBACK_CHANGED');
    expect(() => feedback.save({ ...input, text: '  ' })).toThrow('TRIAL_FEEDBACK_TEXT');

    // Each refusal rolls back the intervening change so the very same grant can be retried.
    const rejected = (change: () => void) => {
      expect(() => store.db.transaction(() => { change(); feedback.save(input); })()).toThrow('TRIAL_FEEDBACK_CHANGED');
      expect(history().total).toBe(0);
    };
    rejected(() => store.setCardArchived({ id: b.card.id, archived: true }));
    rejected(() => store.createSession({ cardId: b.card.id, agentId: store.agents()[0]!.id }));
    rejected(() => {
      store.db.exec('CREATE TABLE project_team_transfers (project_id TEXT)');
      store.db.prepare('INSERT INTO project_team_transfers VALUES (?)').run(projectId);
    });
    rejected(() => store.db.prepare('UPDATE run_reference_access SET withdrawn=1 WHERE run_id=?').run(a.session.id));
    rejected(() => store.db.exec("CREATE TEMP TRIGGER no_receipt BEFORE INSERT ON task_revision_trials BEGIN SELECT RAISE(ABORT,'full'); END;"));

    const result = feedback.save(input);
    const saved = history().revisions[0]!;
    expect(result).toEqual({ projectId, cardId: b.card.id, id: trial.id, source: 'report', sourceHead: b.head,
      resultHead: trial.resultHead, testedAt: trial.testedAt, withPicture: false, recordedAt: saved.createdAt, revision: 1 });
    expect(saved).toMatchObject({ trial: result, delivery: 'prepared', sourceSessionId: null, targetSessionId: null });
    expect(store.card(b.card.id)).toMatchObject({ completedAt: finished.completedAt, columnId: b.card.columnId,
      description: expect.stringContaining(input.text) });
    expect(store.latestSession(b.card.id)?.id).toBe(b.session.id);
    expect(integrationQueue(store, projectId)).toEqual([]);
    expect(cardPictures(store, input)).toEqual([]);
    expect(png).not.toHaveBeenCalled();
    // A remains current. B's changed task alone would not prove single use.
    expect(() => feedback.save({ ...input, cardId: a.card.id })).toThrow('TRIAL_FEEDBACK_CHANGED');
    expect(taskRevisionHistory(store, { projectId, cardId: a.card.id }).total).toBe(0);
    const next = read();
    expect(next).not.toBe(feedbackId);
    expect(feedback.save({ ...input, feedbackId: next, cardId: a.card.id })).toMatchObject({ cardId: a.card.id, sourceHead: a.head });
    expect(lastResultTrial(store, projectId)).toEqual(trial);
    expect(JSON.stringify(saved)).not.toContain(feedbackId);
    store.db.prepare('DELETE FROM result_trials WHERE project_id=?').run(projectId);
    store.close();
    const reopened = new StudioStore(f.dbPath);
    try { expect(taskRevisionHistory(reopened, input).revisions[0]?.trial).toEqual(result); }
    finally { reopened.close(); }
  }, 120_000);

  it('attaches only the viewed trial to the chosen existing card, atomically and once, with a durable local receipt', async () => {
    const f = await fixture(), { store, repo, projectId, selection, a, b } = f;
    commit(repo, 'index.html', '<p>Checked</p>');
    const trial = await testResultBatch(store, { ...selection, previewToken: f.preview().previewToken, testOnly: true });
    const page = { projectId, id: trial.id, page: 'index.html', viewport: 'mobile' } as const;
    const render = vi.spyOn(StaticSite.prototype, 'frame').mockResolvedValue({ kind: 'image', image: 'data:image/png;base64,QQ==',
      width: 390, height: 800, clipped: false, incomplete: false, links: [] });
    const png = vi.fn((bytes: Buffer) => bytes).mockImplementationOnce(() => { throw Error('image failed'); });
    const feedback = new TrialFeedback(store, png), frame = await resultTrialPage(store, page);
    const first = feedback.opened(frame);
    const input = { ...page, feedbackId: first.feedbackId!, cardId: b.card.id, text: 'Move the second label.', withPicture: true,
      confirm: true, language: 'en' } as const;
    const history = () => taskRevisionHistory(store, input);
    expect(() => feedback.save({ ...input, confirm: false as true })).toThrow();
    expect(() => feedback.save({ ...input, viewport: 'desktop' })).toThrow();
    expect(() => feedback.save({ ...input, id: 'foreign' })).toThrow();
    expect(() => feedback.save({ ...input, cardId: 'foreign' })).toThrow();
    const newer = { ...input, feedbackId: feedback.opened(frame).feedbackId! };
    const reportId = feedback.requestReport(projectId)()!.reportFeedbackId!;
    expect(() => feedback.save({ ...newer, feedbackId: reportId })).toThrow('TRIAL_FEEDBACK_CHANGED');
    expect(() => feedback.save({ projectId, id: trial.id, cardId: b.card.id, source: 'report', feedbackId: newer.feedbackId,
      withPicture: false, confirm: true, text: input.text, language: 'en' })).toThrow('TRIAL_FEEDBACK_CHANGED');
    expect(() => feedback.save(input)).toThrow();
    expect(() => feedback.save(newer)).toThrow('TRIAL_FEEDBACK_IMAGE');
    expect(history().total).toBe(0);
    expect(store.card(b.card.id).description).toBe(b.card.description);
    expect(cardPictures(store, input)).toEqual([]);
    const result = feedback.save(newer);
    expect(render).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ ...page, sourceHead: b.head, resultHead: trial.resultHead, testedAt: trial.testedAt, withPicture: true, revision: 1 });
    expect(() => feedback.save(newer)).toThrow();
    expect(history().revisions[0]).toMatchObject({ delivery: 'prepared', trial: result });
    expect(store.card(a.card.id).description).toBe(a.card.description);
    expect(cardPictures(store, { cardId: a.card.id })).toEqual([]);
    expect(cardPictureBytes(store, input, cardPictures(store, input)[0]!.id).toString()).toBe('A');
    const pictures = startPictures(store, input, 'codex').part!.text;
    expect(pictures).toContain('Static preview without project scripts · mobile · index.html');
    expect(pictures).not.toContain('running app');
    const { description } = store.card(b.card.id);
    expect(description).toContain(input.text);
    expect(description).toContain(trial.resultHead.slice(0, 12));
    expect(description).not.toContain('data:image');
    expect(description).not.toContain(repo);
    expect(store.latestSession(b.card.id)?.id).toBe(b.session.id);
    expect(integrationQueue(store, projectId)).toEqual([]);
    store.db.prepare('DELETE FROM result_trials WHERE project_id=?').run(projectId);
    store.close();
    const reopened = new StudioStore(f.dbPath);
    try { expect(taskRevisionHistory(reopened, input).revisions[0]?.trial).toEqual(result); }
    finally { reopened.close(); }
  }, 120_000);

  it('keeps feedback on B when a new trial replaces A+B but hides its picture once A loses access', async () => {
    const f = await fixture(false, 'node --check verify.js');
    const { store, projectId, b } = f;
    const source = await f.finish('Page A', 'index.html', '<p>First page</p>');
    store.db.prepare('INSERT INTO run_reference_access(run_id,member,source_id) VALUES (?,0,?)')
      .run(source.session.id, 'page-source');
    const testPair = (cardIds: string[]) => {
      const pair = { projectId, cardIds };
      const { previewToken } = previewResultBatch(store, pair);
      return testResultBatch(store, { ...pair, previewToken, testOnly: true });
    };
    const first = await testPair([source.card.id, b.card.id]);
    const page = { projectId, id: first.id, page: 'index.html', viewport: 'mobile' } as const;
    vi.spyOn(StaticSite.prototype, 'frame').mockResolvedValue({ kind: 'image', image: 'data:image/png;base64,QQ==',
      width: 390, height: 800, clipped: false, incomplete: false, links: [] });
    const feedback = new TrialFeedback(store, bytes => bytes);
    const viewed = feedback.opened(await resultTrialPage(store, page));
    const key = { projectId, cardId: b.card.id };
    const receipt = feedback.save({ ...page, cardId: key.cardId, feedbackId: viewed.feedbackId!, text: 'Move the label.',
      withPicture: true, confirm: true, language: 'en' });
    const picture = cardPictures(store, key)[0]!;
    expect(cardPictureBytes(store, key, picture.id).toString()).toBe('A');

    // Neither card from the first report participates in the replacement.
    const other = await f.finish('Another page', 'index.html', '<p>Second page</p>');
    const second = await testPair([other.card.id, f.a.card.id]);
    expect(second.id).not.toBe(first.id);
    store.close();
    const reopened = new StudioStore(f.dbPath);
    try {
      expect(lastResultTrial(reopened, projectId)?.id).toBe(second.id);
      expect(taskRevisionHistory(reopened, key).revisions[0]?.trial).toEqual(receipt);
      expect(cardPictureBytes(reopened, key, picture.id).toString()).toBe('A');
      const pending = startPictures(reopened, key, 'codex');
      expect(pending.part?.text).toContain('mobile · index.html');
      expect(pending.part?.reports).toContain(source.session.id);
      expect(() => pending.assertCurrent!()).not.toThrow();
      expect(reopened.db.prepare('UPDATE run_reference_access SET withdrawn=1 WHERE member=0 AND run_id=?')
        .run(source.session.id).changes).toBe(1);
      expect(lastResultTrial(reopened, projectId)?.id).toBe(second.id);
      expect(() => pending.assertCurrent!()).toThrow();
      expect(cardPictures(reopened, key)).toEqual([]);
      expect(() => cardPictureBytes(reopened, key, picture.id)).toThrow();
      for (const kind of ['codex', 'claude'] as const)
        expect(startPictures(reopened, key, kind)).toEqual({ part: null, args: [] });
    } finally { reopened.close(); }
  }, 180_000);

  it('rejects changed source, task, trial and access after opening a page, with no silent fallback to a different target', async () => {
    const f = await fixture(), { store, repo, projectId, selection, a, b } = f;
    commit(repo, 'index.html', '<p>Checked</p>');
    const trial = await testResultBatch(store, { ...selection, previewToken: f.preview().previewToken, testOnly: true });
    const page = { projectId, id: trial.id, page: 'index.html', viewport: 'desktop' } as const;
    vi.spyOn(StaticSite.prototype, 'frame').mockResolvedValue({ kind: 'image', image: 'data:image/png;base64,QQ==',
      width: 1280, height: 800, clipped: false, incomplete: false, links: [] });
    const feedback = new TrialFeedback(store, () => { throw Error('no photo'); });
    const view = feedback.opened(await resultTrialPage(store, page));
    const input = { ...page, feedbackId: view.feedbackId!, cardId: a.card.id, text: 'Private note', withPicture: false,
      confirm: true, language: 'en' } as const;
    writeFileSync(join(a.path, 'a.txt'), 'edited');
    expect(() => feedback.save(input)).toThrow();
    writeFileSync(join(a.path, 'a.txt'), 'first\n');
    store.updateCard({ id: a.card.id, title: 'Reworded', description: 'New goal' });
    expect(() => feedback.save(input)).toThrow();
    const other = { ...input, cardId: b.card.id };
    store.db.exec('CREATE TABLE project_team_transfers (project_id TEXT)');
    store.db.prepare('INSERT INTO project_team_transfers VALUES (?)').run(projectId);
    expect(() => feedback.save(other)).toThrow();
    store.db.exec('DELETE FROM project_team_transfers');
    expect(taskRevisionHistory(store, other).total).toBe(0);
    expect(feedback.save(other)).toMatchObject({ cardId: b.card.id, withPicture: false });
    expect(cardPictures(store, other)).toEqual([]);
    expect(store.card(b.card.id).description).toContain(input.text);
    expect(store.card(a.card.id).description).toBe('New goal');
    const stale = feedback.opened(await resultTrialPage(store, page));
    store.db.prepare('DELETE FROM result_trials WHERE project_id=?').run(projectId);
    expect(() => feedback.save({ ...other, feedbackId: stale.feedbackId! })).toThrow();
    expect(taskRevisionHistory(store, other).total).toBe(1);
  }, 120_000);

  it('pins local assets to their Git source, rejects unsafe pages and handles superseded saves or deleted cards', async () => {
    const f = await fixture();
    const { store, repo, projectId } = f;
    const head = commit(repo, 'index.html', '<p>Local</p>');
    vi.stubEnv('GIT_DIR', join(repo, 'elsewhere'));
    const site = await collectTrialSite(repo, head).finally(() => vi.unstubAllEnvs());
    expect(site.files.get('index.html')?.bytes.toString()).toBe('<p>Local</p>');
    const blocked = commit(repo, 'index.html', '<p>password=synthetic</p>');
    await expect(collectTrialSite(repo, blocked)).rejects.toThrow('nicht sicher');
    const details = { projectId, cards: resultBatchCandidates(store, projectId), targetBranch: 'main', targetHead: f.base,
      resultHead: head, testedAt: new Date().toISOString(), scriptName: 'verify', changes: [] };
    const sessions = details.cards.map(card => card.cardId === f.a.card.id ? f.a.session.id : f.b.session.id);
    const early = beginTrial(store, projectId, sessions);
    const saved = beginTrial(store, projectId, sessions)(details, site, () => undefined);
    expect(() => early(details, site, () => undefined)).toThrow('geändert');
    expect(lastResultTrial(store, projectId)).toEqual(saved);
    const page = { projectId, id: saved.id, page: 'index.html', viewport: 'desktop' as const };
    store.db.prepare('DELETE FROM result_trial_sources WHERE session_id=?').run(sessions[0]);
    expect(() => lastResultTrial(store, projectId)).toThrow('geändert');
    await expect(resultTrialPage(store, page)).rejects.toThrow('geändert');
    store.db.exec('DELETE FROM result_trial_sources');
    expect(lastResultTrial(store, projectId)).toBeNull();
    await expect(resultTrialPage(store, page)).rejects.toThrow('geändert');
    store.db.exec('DROP TABLE result_trial_sources');
    expect(lastResultTrial(store, projectId)).toBeNull();
    await expect(resultTrialPage(store, page)).rejects.toThrow('geändert');
    beginTrial(store, projectId, sessions)(details, site, () => undefined);
    expect(lastResultTrial(store, projectId)).toEqual(saved);
    store.db.prepare('DELETE FROM cards WHERE id=?').run(f.a.card.id);
    expect(lastResultTrial(store, projectId)).toBeNull();
    expect(store.db.prepare('SELECT 1 FROM result_trial_files').get()).toBeUndefined();
  }, 60_000);

  it('tests a detached copy, keeps committed static bytes after restart and never reserves or applies the cards', async () => {
    const f = await fixture();
    const { store, repo, projectId, selection } = f;
    commit(repo, 'more.html', '<p>More</p>');
    commit(repo, 'secrets.html', '<p>Private</p>');
    const start = '<a href="more.html">Read on</a>';
    const pageCard = await f.finish('Page', 'index.html', start);
    const picks = { ...selection, cardIds: [...selection.cardIds, pageCard.card.id] };
    writeFileSync(join(repo, 'draft.txt'), 'my work');
    const before = git(repo, 'show-ref');
    const plan = previewResultBatch(store, picks);
    expect(lastResultTrial(store, projectId)).toBeNull();
    const trial = await testResultBatch(store, { ...picks, previewToken: plan.previewToken, testOnly: true });
    expect(trial).toMatchObject({ projectId, targetHead: plan.targetHead, resultHead: plan.resultHead,
      cards: plan.cards, openFiles: true, scriptName: 'verify', pages: ['index.html', 'more.html'],
      changes: ['a.txt', 'b.txt', 'index.html'].map(path => ({ path, kind: 'added' })) });
    expect(git(repo, 'show-ref')).toBe(before);
    expect(git(repo, 'status', '--porcelain')).toBe('?? draft.txt');
    expect(store.card(f.a.card.id).columnId).toBe(f.a.card.columnId);
    expect(integrationQueue(store, projectId)).toEqual([]);
    expect(resultBatchHistory(store, projectId)).toEqual([]);
    for (const table of ['integration_batches', 'integration_reviews', 'integration_test_runs'])
      expect(store.db.prepare('SELECT 1 FROM ' + table).get()).toBeUndefined();
    store.close();
    const db = new StudioStore(f.dbPath);
    try {
      expect(lastResultTrial(db, projectId)).toEqual(trial);
      writeFileSync(join(pageCard.path, 'index.html'), 'unapproved');
      const view = vi.spyOn(StaticSite.prototype, 'frame').mockImplementation(async function (this: StaticSite, page) {
        expect(this.files.get(page)?.bytes.toString()).toBe(start);
        expect(this.files.has('secrets.html')).toBe(false);
        return { kind: 'script-shell' };
      });
      const request = { projectId, id: trial.id, page: 'index.html', viewport: 'mobile' } as const;
      expect(await resultTrialPage(db, request)).toEqual({ ...request, frame: { kind: 'script-shell' } });
      await expect(resultTrialPage(db, { ...request, id: 'foreign' })).rejects.toThrow();
      await expect(resultTrialPage(db, { ...request, page: '../index.html' })).rejects.toThrow();
      await expect(resultTrialPage(db, { ...request, page: 'secrets.html' })).rejects.toThrow();
      expect(view).toHaveBeenCalledOnce();
      db.db.prepare("UPDATE result_trial_files SET content=? WHERE path='index.html'").run(Buffer.from('replaced'));
      await expect(resultTrialPage(db, request)).rejects.toThrow();
      expect(view).toHaveBeenCalledOnce();
    } finally { db.close(); }
  }, 120_000);

  it.each(['commit', 'save', 'later-save', 'missing-exit'])('withdraws a page after its writer loses access despite a later unchanged run (%s)', async mode => {
    const f = await fixture();
    const { store, projectId, selection, a } = f;
    const agent = store.agents()[0]!;
    const start = (reference?: string) => {
      const session = reserveCardSession(store, { cardId: a.card.id, agentId: agent.id, worktreePath: a.path });
      recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot',
        configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['manual-prompt'],
        promptDelivery: 'argv', git: captureRunGit(a.path, 'card-worktree') });
      if (reference) store.db.prepare('INSERT INTO run_reference_access(run_id,member,source_id) VALUES (?,0,?)')
        .run(session.id, reference);
      return session.id;
    };
    const finish = async (id: string) => {
      store.finishSession(id, 'exited', 0);
      expect(await recordSessionGitResult(store, id, a.path)).toBe(true);
    };
    const writer = start('page-source');
    const page = '<p>Reviewed text</p>\n';
    if (mode === 'commit') commit(a.path, 'index.html', page);
    else writeFileSync(join(a.path, 'index.html'), page);
    if (mode === 'missing-exit') store.finishSession(writer, 'exited', 0);
    else await finish(writer);
    // The writer left the page open. A different commit precedes its explicit save.
    if (mode === 'later-save') commit(a.path, 'other.txt', 'Independent change\n');
    if (mode !== 'commit') {
      const saved = saveCardWork(store, { cardId: a.card.id });
      expect(saved.saved).toBe(true);
      expect(store.db.prepare('SELECT follows_run FROM session_run_saves WHERE session_id=? AND head=?')
        .pluck().get(writer, saved.head)).toBe(mode === 'save' ? 1 : 0);
      expect(git(a.path, 'show', saved.head + ':index.html')).toBe(page.trim());
    }
    const head = git(a.path, 'rev-parse', 'HEAD');
    // An intervening observer has a different private reference and contributes no changes.
    const observer = start('unrelated');
    await finish(observer);
    const latest = start();
    await finish(latest);
    expect(git(a.path, 'rev-parse', 'HEAD')).toBe(head);
    expect(store.db.prepare('SELECT 1 FROM run_reference_access WHERE run_id=?').get(latest)).toBeUndefined();
    const trial = await testResultBatch(store, { ...selection, previewToken: f.preview().previewToken, testOnly: true });
    expect(trial.cards).toHaveLength(2);
    expect(trial.cards[0]!.sourceHead).toBe(head);
    const bound = store.db.prepare('SELECT session_id FROM result_trial_sources WHERE project_id=?').pluck().all(projectId);
    expect(new Set(bound)).toEqual(new Set([latest, f.b.session.id, writer, a.session.id]));
    const view = vi.spyOn(StaticSite.prototype, 'frame').mockResolvedValue({ kind: 'script-shell' });
    const input = { projectId, id: trial.id, page: 'index.html', viewport: 'desktop' } as const;
    const revoke = store.db.prepare('UPDATE run_reference_access SET withdrawn=1 WHERE member=0 AND run_id=?');
    expect(revoke.run(observer).changes).toBe(1);
    expect(await resultTrialPage(store, input)).toMatchObject({ id: trial.id });
    expect(revoke.run(writer).changes).toBe(1);
    expect(lastResultTrial(store, projectId)).toBeNull();
    await expect(resultTrialPage(store, input)).rejects.toThrow();
    expect(view).toHaveBeenCalledOnce();
    expect(store.db.prepare('SELECT 1 FROM result_trial_files WHERE project_id=?').get(projectId)).toBeUndefined();
  }, 120_000);

  it('preserves the last pass on failed, stale and mixed-consent retries and never promotes it', async () => {
    const f = await fixture();
    const { store, repo, projectId, selection } = f;
    const plan = f.preview();
    const start = { ...selection, previewToken: plan.previewToken, testOnly: true } as const;
    const mixed = { ...start, confirm: true };
    await expect(testResultBatch(store, mixed)).rejects.toThrow('Bestätige');
    await expect(integrateResultBatch(store, mixed)).rejects.toThrow('Bestätige');
    await expect(testResultBatch(store, { ...start, cardIds: [...start.cardIds].reverse() })).rejects.toThrow('geändert');
    const passed = await testResultBatch(store, start);
    expect(passed.pages).toEqual([]);
    commit(repo, 'package.json', JSON.stringify({ private: true, scripts: { verify: 'node -e "process.exit(8)"' } }));
    await expect(testResultBatch(store, start)).rejects.toThrow('geändert');
    await expect(testResultBatch(store, { ...start, previewToken: f.preview().previewToken })).rejects.toThrow('fehlgeschlagen');
    expect(lastResultTrial(store, projectId)).toEqual(passed);
    expect(integrationQueue(store, projectId)).toEqual([]);
    expect(existsSync(join(repo, 'a.txt'))).toBe(false);
    store.db.exec('CREATE TABLE project_team_transfers (project_id TEXT)');
    store.db.prepare('INSERT INTO project_team_transfers VALUES (?)').run(projectId);
    expect(() => lastResultTrial(store, projectId)).toThrow();
    expect(f.preview).toThrow('lokale Projekte');
  }, 120_000);

  it('rejects source changes while testing and a conversion to a team project during capture', async () => {
    const f = await fixture();
    const { store, projectId, selection, repo } = f;
    const pending = testResultBatch(store, { ...selection, previewToken: f.preview().previewToken, testOnly: true });
    writeFileSync(join(f.a.path, 'a.txt'), 'edited');
    await expect(pending).rejects.toThrow();
    expect(lastResultTrial(store, projectId)).toBeNull();
    writeFileSync(join(f.a.path, 'a.txt'), 'first\n');
    commit(repo, 'index.html', '<p>Checked</p>');
    const saved = await testResultBatch(store, { ...selection, previewToken: f.preview().previewToken, testOnly: true });
    const request = { projectId, id: saved.id, page: 'index.html', viewport: 'desktop' } as const;
    const capture = vi.spyOn(StaticSite.prototype, 'frame').mockResolvedValue({ kind: 'missing' });
    const inFlight = resultTrialPage(store, request);
    createTeamWorkspace(store.db, { workspaceName: 'Synthetic', projectId, ownerName: 'Owner' });
    await expect(inFlight).rejects.toThrow();
    await expect(resultTrialPage(store, request)).rejects.toThrow();
    expect(capture).toHaveBeenCalledOnce();
    expect(() => lastResultTrial(store, projectId)).toThrow();
  }, 120_000);
});

describe('joint local results', () => {
  it('shows a decision that may concern a card before all go on, and keeps apart what changed requirements hold back', async () => {
    const f = await fixture(), camera = await f.finish('Kamera am Fenster', 'c.txt', 'third\n');
    const selection = { projectId: f.projectId, cardIds: [f.a.card.id, f.b.card.id, camera.card.id] };
    const requirements = (cards = resultBatchCandidates(f.store, f.projectId)) => cards.map(card => card.requirements);
    const decide = (what: string) => keepDecision(f.store, { projectId: f.projectId, what, why: '', replaces: [], language: 'de' });
    const nearby = (text: string) => ({ kind: 'decision', change: 'new', text, via: 'possible', words: ['Fenster'] });
    expect(requirements()).toEqual([undefined, undefined, undefined]);
    decide('Die Lampen am Fenster sind gelb.');
    const seen = [undefined, undefined, { changed: [], nearby: [nearby('Die Lampen am Fenster sind gelb.')] }];
    expect(requirements()).toEqual(seen);
    const preview = previewResultBatch(f.store, selection);
    expect(requirements(preview.cards)).toEqual(seen);

    // The person confirmed what was on screen, and this was not.
    decide('Der Vorhang am Fenster ist rot.');
    await expect(integrateResultBatch(f.store, { ...selection, previewToken: preview.previewToken, confirm: true })).rejects.toThrow('Der Stand hat sich geändert');
    expect(requirements(previewResultBatch(f.store, selection).cards)[2]!.nearby).toHaveLength(2);

    // A rule counts for every card. They stay in sight, but none goes on like this.
    addStarterRules(f.store, { projectId: f.projectId, rules: ['Antworte auf Deutsch.'] });
    expect(requirements().map(item => item?.changed)).toEqual(Array(3).fill([{ kind: 'rule', change: 'new', text: 'Antworte auf Deutsch.' }]));
    expect(() => previewResultBatch(f.store, selection)).toThrow('decision, rule or source permission changed');
    // Once the person says that it is only about the talk, they go on together, and it is named at each of them.
    updateReviewRule(f.store, { projectId: f.projectId, id: listReviewRules(f.store, f.projectId)[0]!.id, talkOnly: true });
    expect(requirements(previewResultBatch(f.store, selection).cards).map(item => [item!.changed, item!.nearby.at(-1)]))
      .toEqual(Array(3).fill([[], { kind: 'rule', change: 'new', text: 'Antworte auf Deutsch.', talkOnly: true }]));
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(f.base);
  }, 90_000);

  it.each(['before', 'during'])('rejects withdrawal of an earlier writer %s the joint integration test', async timing => {
    const f = await fixture();
    const { store, a, repo, projectId } = f;
    store.db.prepare('INSERT INTO run_reference_access(run_id,member,source_id) VALUES (?,0,?)')
      .run(a.session.id, 'earlier-writer');
    // A later successful run observes the same commit with no references of its own.
    const agent = store.agents()[0]!;
    const later = reserveCardSession(store, { cardId: a.card.id, agentId: agent.id, worktreePath: a.path });
    recordSessionLaunch(store, { sessionId: later.id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot',
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['manual-prompt'],
      promptDelivery: 'argv', git: captureRunGit(a.path, 'card-worktree') });
    store.finishSession(later.id, 'exited', 0);
    expect(await recordSessionGitResult(store, later.id, a.path)).toBe(true);
    const plan = f.preview();
    const revoke = () => store.db.prepare('UPDATE run_reference_access SET withdrawn=1 WHERE member=0 AND run_id=?')
      .run(a.session.id).changes;
    if (timing === 'before') expect(revoke()).toBe(1);
    // apply reserves both cards synchronously and then awaits the actual npm child.
    const pending = f.apply(plan.previewToken);
    const tests = store.db.prepare('SELECT state FROM integration_test_runs').pluck();
    const running = tests.all();
    if (timing === 'during') expect(revoke()).toBe(1);
    await expect(pending).rejects.toThrow('geändert');
    expect(running).toEqual(timing === 'before' ? [] : ['running', 'running']);
    expect(tests.all()).toEqual(timing === 'before' ? [] : ['stale', 'stale']);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(f.base);
    expect(existsSync(join(repo, 'a.txt'))).toBe(false);
    expect(resultBatchHistory(store, projectId)).toEqual([]);
    expect(integrationQueue(store, projectId).map(item => item.state)).toEqual(timing === 'before' ? [] : ['blocked', 'blocked']);
    expect(f.preview).toThrow('geändert');
  }, 120_000);

  it('identifies only the card with a separate review and keeps that review until explicitly withdrawn', async () => {
    const f = await fixture(), { store, projectId, b } = f;
    const pending = () => resultBatchCandidates(store, projectId).filter(card => card.individualPending).map(card => card.cardId);
    enqueueIntegration(store, b.card.id);
    expect(prepareIntegration(store, b.card.id).state).toBe('ready');
    expect(pending()).toEqual([]);
    attestIntegrationReview(store, { cardId: b.card.id, confirm: true });
    expect(pending()).toEqual([b.card.id]);
    expect(f.preview).toThrow('Integrationswarteschlange');
    expect(integrationQueue(store, projectId).map(row => row.cardId)).toEqual([b.card.id]);
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(f.base);
    withdrawIntegration(store, b.card.id);
    expect(pending()).toEqual([]);
    expect(f.preview().cardIds).toEqual(f.selection.cardIds);
  }, 90_000);

  it('binds a card already queued to the newly previewed target for its combined test and review', async () => {
    const f = await fixture(), { store, projectId, a, repo } = f;
    const queued = enqueueIntegration(store, a.card.id);
    const old = f.preview(), target = commit(repo, 'earlier.txt', 'earlier\n');
    await expect(f.apply(old.previewToken)).rejects.toThrow('geändert');
    const current = f.preview();
    expect(current.targetHead).toBe(target);
    expect(integrationQueue(store, projectId)).toEqual([queued]);
    const done = await f.apply(current.previewToken);
    expect(done.targetHead).toBe(target);
    expect(integrationQueue(store, projectId).find(row => row.cardId === a.card.id))
      .toMatchObject({ id: queued.id, state: 'integrated', targetHead: target, integratedHead: done.integratedHead });
    const entry = integrationResultFolder(store, projectId).entries.find(row => row.cardId === a.card.id);
    expect(entry).toMatchObject({ review: { matchesSavedSnapshot: true }, test: { matchesSavedSnapshot: true, state: 'passed' } });
    expect(readFileSync(join(repo, 'earlier.txt'), 'utf8')).toBe('earlier\n');
  }, 90_000);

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
    // Other scripts are no test. The cards then go in one after another.
    expect(preview().script).toBeNull();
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

  it('holds saves per card and trials per project until closing terminals actually exit', async () => {
    const f = await fixture(), { store, projectId, a, b } = f;
    const { previewToken } = f.preview();
    const cardShell = store.createCommandTerminal({ projectId, shell: 'cmd', cardId: a.card.id, worktreePath: a.path });
    store.finishCommandTerminal(cardShell.id, 'stopped', null);
    holdTerminalUntilExit(cardShell.id);
    try {
      expect(batchTerminalBoundary(store.db, projectId)).toBeUndefined();
      expect(f.preview).toThrow('laufenden Arbeiten');
      await expect(testResultBatch(store, { ...f.selection, previewToken, testOnly: true })).rejects.toThrow('laufenden Arbeiten');
      expect(lastResultTrial(store, projectId)).toBeNull();
      writeFileSync(join(a.path, 'a.txt'), 'pending A\n');
      writeFileSync(join(b.path, 'b.txt'), 'independent B\n');
      expect(() => saveCardWork(store, { cardId: a.card.id })).toThrow('Prozessende');
      expect(git(a.path, 'rev-parse', 'HEAD')).toBe(a.head);
      expect(saveCardWork(store, { cardId: b.card.id }).saved).toBe(true);
      const projectShell = store.createCommandTerminal({ projectId, shell: 'cmd' });
      store.finishCommandTerminal(projectShell.id, 'stopped', null);
      holdTerminalUntilExit(projectShell.id);
      try {
        releaseExitedTerminal(cardShell.id);
        expect(saveCardWork(store, { cardId: a.card.id }).saved).toBe(true);
        expect(f.preview).toThrow('laufenden Arbeiten');
      } finally { releaseExitedTerminal(projectShell.id); }
      // The fixture can run on the main thread. A separate SQLite connection
      // observes the same later commits as a worker at the dispatch boundary.
      const worker = new Database(f.dbPath, { fileMustExist: true, readonly: true });
      try {
        const since = batchTerminalBoundary(store.db, projectId);
        expect(since).toBeDefined();
        observeWorkerTerminals(worker, since!);
        expect(terminalOccupied(worker, projectId)).toBe(false);
        const later = store.createCommandTerminal({ projectId, shell: 'cmd' });
        store.finishCommandTerminal(later.id, 'stopped', null);
        expect(terminalOccupied(worker, projectId)).toBe(true);
        recordTerminalObservation(store, later.id, 'exited', null);
        expect(terminalOccupied(worker, projectId)).toBe(false);
        expect(f.preview().targetHead).toBe(f.base);
      } finally { worker.close(); }
      expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(f.base);
    } finally { releaseExitedTerminal(cardShell.id); }
  }, 90_000);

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
