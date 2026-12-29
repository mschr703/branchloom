import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sessionFinalization } from '../../src/main/session-finalization';
import { SessionRunner } from '../../src/main/cli';
import { captureRunGit, recordSessionGitResult, linkSessionQa, recordSessionLaunch, recordSessionVersion, sessionRunEvidence, unlinkSessionQa } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 200));
  for (const root of roots.splice(0)) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
    catch (error) {
      // ConPTY can retain the working directory handle briefly after kill on Windows.
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(code ?? '')) throw error;
    }
  }
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-evidence-'));
  roots.push(root);
  const dbPath = join(root, 'studio.sqlite');
  const store = new StudioStore(dbPath);
  const project = store.createProject({ name: 'Synthetic', path: root });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Safe run' });
  const otherCard = store.createCard({ projectId: project.id, columnId: card.columnId, title: 'Other card' });
  const agent = store.saveAgent({ name: 'Local node', kind: 'custom', command: process.execPath,
    args: ['-e', 'process.stdin.resume(); setInterval(() => {}, 1000)'], model: 'configured-fixture', enabled: true });
  return { root, dbPath, store, project, card, otherCard, agent };
}

function insertQa(store: StudioStore, projectId: string, cardId: string, startedAt: string, status: string) {
  const id = randomUUID();
  store.db.prepare(`INSERT INTO card_qa_reports (id, card_id, project_id, requested_url, final_url, started_at, ended_at, status, diagnostics_json,
    viewport_width, viewport_height) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', 390, 844)`)
    .run(id, cardId, projectId, 'http://127.0.0.1:3000/', null, startedAt, new Date(Date.parse(startedAt) + 1000).toISOString(), status);
  return id;
}

describe('per-session launch and QA evidence', () => {
  it('keeps only ordered project knowledge metadata across restart even with every compatible input source', () => {
    const { store, dbPath, project, card, otherCard, agent } = fixture();
    try {
      const note = store.saveNote({ projectId: project.id, title: 'Private title', body: 'Private body', tags: [], links: [] });
      const run = store.createSession({ cardId: card.id, agentId: agent.id });
      const memory = [
        { id: otherCard.id, kind: 'dependency' as const, fingerprint: 'b'.repeat(64), characters: 550 },
        { id: note.id, kind: 'note' as const, fingerprint: 'a'.repeat(64), characters: 1,
          git: { commit: 'a'.repeat(40), state: 'changed' as const } },
      ];
      const supplied = memory.map((item) => ({ ...item, title: note.title, excerpt: note.body }));
      const launch: Parameters<typeof recordSessionLaunch>[1] = {
        sessionId: run.id, agentName: agent.name, agentKind: agent.kind, mode: 'interactive',
        configuredModel: null, configuredEffort: null, profileArgumentCount: 0, promptDelivery: 'pty-delayed',
        sources: ['card-text', 'saved-card-plan', 'task-revision', 'approved-wireframe', 'linked-whiteboard',
          'approved-design', 'api-contract', 'component-reference', 'card-memory', 'team-coordination'],
        memory: supplied, git: { scope: 'project', head: 'b'.repeat(40), dirty: false, checkedAt: run.startedAt },
      };
      recordSessionLaunch(store, launch);
      expect(JSON.stringify(store.db.prepare('SELECT * FROM session_run_memory').all())).not.toContain('Private');
      store.deleteNote(note.id);
      store.close();
      const reopened = new StudioStore(dbPath);
      try {
        const saved = sessionRunEvidence(reopened, { projectId: project.id, sessionId: run.id }).launch;
        expect(saved?.memory).toEqual(memory);
        expect(saved?.sources).toEqual(launch.sources);
        expect(JSON.stringify(saved)).not.toContain('Private');
        expect(() => sessionRunEvidence(reopened, { projectId: 'other', sessionId: run.id })).toThrow();
        reopened.db.prepare('DELETE FROM sessions WHERE id = ?').run(run.id);
        expect(reopened.db.prepare('SELECT * FROM session_run_memory').all()).toEqual([]);
      } finally { reopened.close(); }
    } finally { if (store.db.open) store.close(); }
  });

  it('upgrades the old memory table without inventing a Git citation for a previous launch', () => {
    const { store, dbPath, project, card, agent } = fixture();
    try {
      const session = store.createSession({ cardId: card.id, agentId: agent.id });
      recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: 'interactive',
        configuredModel: null, configuredEffort: null, profileArgumentCount: 0, promptDelivery: 'argv',
        sources: ['card-text', 'card-memory'], git: { scope: 'project', head: null, dirty: null, checkedAt: session.startedAt },
        memory: [{ id: randomUUID(), kind: 'note', fingerprint: 'b'.repeat(64), characters: 24 }] });
      const input = { projectId: project.id, sessionId: session.id };
      const before = sessionRunEvidence(store, input);
      store.db.exec('ALTER TABLE session_run_memory DROP COLUMN git_commit; ALTER TABLE session_run_memory DROP COLUMN git_state');
      store.close();
      const reopened = new StudioStore(dbPath);
      try { expect(sessionRunEvidence(reopened, input)).toEqual(before); }
      finally { reopened.close(); }
    } finally { if (store.db.open) store.close(); }
  });

  it('rejects invalid project knowledge before storing a partial launch and leaves legacy launches unchanged', () => {
    const { store, dbPath, project, card, agent } = fixture();
    try {
      const run = store.createSession({ cardId: card.id, agentId: agent.id });
      const base: Parameters<typeof recordSessionLaunch>[1] = {
        sessionId: run.id, agentName: agent.name, agentKind: agent.kind, mode: 'interactive',
        configuredModel: null, configuredEffort: null, profileArgumentCount: 0, promptDelivery: 'argv',
        sources: ['card-text', 'card-memory'], git: { scope: 'project', head: null, dirty: null, checkedAt: run.startedAt },
      };
      const item = { id: randomUUID(), kind: 'note' as const, fingerprint: 'a'.repeat(64), characters: 12 };
      for (const memory of [undefined, [], [item, item], [1, 2, 3, 4].map(() => ({ ...item, id: randomUUID() })),
        [{ ...item, id: 'note:' + item.id }], [{ ...item, fingerprint: 'z'.repeat(64) }], [{ ...item, fingerprint: 'a'.repeat(63) }],
        ...[0, 1.5, 551].map((characters) => [{ ...item, characters }])]) {
        expect(() => recordSessionLaunch(store, { ...base, memory })).toThrow('Ungültiger Laufbeleg');
      }
      expect(() => recordSessionLaunch(store, { ...base, sources: ['card-text'], memory: [item] })).toThrow('Ungültiger Laufbeleg');
      expect(() => recordSessionLaunch(store, { ...base, sources: Array(7).fill('card-text') })).toThrow('Ungültiger Laufbeleg');
      expect(() => recordSessionLaunch(store, { ...base, memory: [item], sources: [...base.sources, 'invented' as never] })).toThrow('Ungültiger Laufbeleg');
      expect(() => recordSessionLaunch(store, { ...base, memory: [{ ...item, git: { commit: 'HEAD', state: 'changed' } }] })).toThrow('Ungültiger Laufbeleg');
      expect(() => recordSessionLaunch(store, { ...base, memory: [{ ...item, git: { commit: 'a'.repeat(40), state: 'forged' as never } }] })).toThrow('Ungültiger Laufbeleg');
      const query = { projectId: project.id, sessionId: run.id };
      expect(sessionRunEvidence(store, query).launch).toBeNull();
      store.db.exec('DROP TABLE session_run_memory');
      recordSessionLaunch(store, { ...base, sources: ['card-text'] });
      store.close();
      const reopened = new StudioStore(dbPath);
      try {
        const legacy = sessionRunEvidence(reopened, query).launch;
        expect(legacy?.sources).toEqual(['card-text']);
        expect(legacy).not.toHaveProperty('memory');
      } finally { reopened.close(); }
    } finally { if (store.db.open) store.close(); }
  });

  it('records only observed local launch fields, keeps prompt text out and survives restart', async () => {
    const { store, dbPath, project, card, agent } = fixture();
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    try {
      const run = runner.start({ cardId: card.id, agentId: agent.id, prompt: 'PRIVATE_SYNTHETIC_PROMPT', mode: 'interactive' });
      const evidence = sessionRunEvidence(store, { projectId: project.id, sessionId: run.id });
      expect(evidence.launch).toMatchObject({ agentName: agent.name, agentKind: 'custom', mode: 'interactive',
        configuredModel: 'configured-fixture', configuredEffort: null, sources: ['manual-prompt'], promptDelivery: 'pty-delayed',
        versionCheck: 'unchecked', git: { scope: 'project', head: null, dirty: null } });
      expect(JSON.stringify(evidence)).not.toContain('PRIVATE_SYNTHETIC_PROMPT');
      for (let attempt = 0; attempt < 30 && sessionRunEvidence(store, { projectId: project.id, sessionId: run.id }).launch?.promptDelivery !== 'pty-written'; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(sessionRunEvidence(store, { projectId: project.id, sessionId: run.id }).launch?.promptDelivery).toBe('pty-written');
      recordSessionVersion(store, run.id, 'ready', 'synthetic-cli 1.0');
      expect(sessionRunEvidence(store, { projectId: project.id, sessionId: run.id }).launch?.version).toBe('synthetic-cli 1.0');
      runner.stop(run.id);
      store.saveAgent({ ...agent, model: 'changed-later' });
      expect(sessionRunEvidence(store, { projectId: project.id, sessionId: run.id }).launch?.configuredModel).toBe('configured-fixture');
      // A stop request reserves the checkout until both ConPTY and the Git capture finish.
      await vi.waitFor(() => {
        expect(sessionFinalization(store, run.id)).toMatchObject({
          processExitedAt: expect.any(String), gitCaptureFinishedAt: expect.any(String),
        });
        expect(runner.hasLiveProcess(run.id)).toBe(false);
      }, { timeout: 5_000, interval: 25 });
      const emptyRun = runner.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'interactive' });
      expect(sessionRunEvidence(store, { projectId: project.id, sessionId: emptyRun.id }).launch).toMatchObject({ sources: [], promptDelivery: 'none', configuredModel: 'changed-later' });
      runner.stop(emptyRun.id);
      runner.dispose(); store.close();
      const reopened = new StudioStore(dbPath);
      try { expect(sessionRunEvidence(reopened, { projectId: project.id, sessionId: run.id }).launch?.sources).toEqual(['manual-prompt']); }
      finally { reopened.close(); }
    } finally { runner.dispose(); if (store.db.open) store.close(); }
  }, 15_000);

  it('bounds QA links to the same card and after run start, without interpreting failed reports as success', () => {
    const { store, dbPath, project, card, otherCard, agent } = fixture();
    try {
      const run = store.createSession({ cardId: card.id, agentId: agent.id });
      expect(sessionRunEvidence(store, { projectId: project.id, sessionId: run.id }).launch).toBeNull();
      const before = insertQa(store, project.id, card.id, new Date(Date.parse(run.startedAt) - 1000).toISOString(), 'passed');
      const other = insertQa(store, project.id, otherCard.id, new Date(Date.parse(run.startedAt) + 1000).toISOString(), 'passed');
      const failed = insertQa(store, project.id, card.id, new Date(Date.parse(run.startedAt) + 1000).toISOString(), 'failed');
      expect(() => linkSessionQa(store, { projectId: project.id, sessionId: run.id, reportId: before })).toThrow('vor dem Agentenlauf');
      expect(() => linkSessionQa(store, { projectId: project.id, sessionId: run.id, reportId: other })).toThrow('nicht zu diesem Kartenlauf');
      const linked = linkSessionQa(store, { projectId: project.id, sessionId: run.id, reportId: failed });
      expect(linked.linkedQa).toMatchObject([{ reportId: failed, status: 'failed', viewportWidth: 390 }]);
      const reopened = new StudioStore(dbPath);
      try { expect(sessionRunEvidence(reopened, { projectId: project.id, sessionId: run.id }).linkedQa).toMatchObject([{ reportId: failed, status: 'failed' }]); }
      finally { reopened.close(); }
      expect(() => linkSessionQa(store, { projectId: project.id, sessionId: run.id, reportId: failed })).toThrow('bereits zugeordnet');
      expect(() => sessionRunEvidence(store, { projectId: 'wrong-project', sessionId: run.id })).toThrow();
      store.setCardArchived({ id: card.id, archived: true });
      expect(() => unlinkSessionQa(store, { projectId: project.id, sessionId: run.id, reportId: failed })).toThrow('Archivierte Karte');
      store.setCardArchived({ id: card.id, archived: false });
      expect(unlinkSessionQa(store, { projectId: project.id, sessionId: run.id, reportId: failed }).linkedQa).toEqual([]);
      expect(() => unlinkSessionQa(store, { projectId: project.id, sessionId: run.id, reportId: failed })).toThrow('nicht zugeordnet');
    } finally { store.close(); }
  });

  it.each(['--assume-unchanged', '--skip-worktree'])('refuses a clean receipt when %s hides a manual edit', async flag => {
    const { root, store, card, agent } = fixture();
    try {
      const git = (...args: string[]) => {
        const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 10_000, windowsHide: true });
        if (result.status !== 0) throw new Error(result.stderr);
        return result.stdout.trim();
      };
      git('init', '-q');
      writeFileSync(join(root, '.git', 'info', 'exclude'), '/studio.sqlite*\n');
      writeFileSync(join(root, 'tracked.txt'), 'original');
      git('add', 'tracked.txt');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
      const launch = captureRunGit(root, 'project');
      expect(launch.dirty).toBe(false);
      const session = store.createSession({ cardId: card.id, agentId: agent.id });
      recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind,
        mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
        sources: ['card-text'], promptDelivery: 'argv', git: launch });
      git('update-index', flag, 'tracked.txt');
      writeFileSync(join(root, 'tracked.txt'), 'human work');
      expect(git('status', '--porcelain')).toBe('');
      expect(captureRunGit(root, 'card-worktree')).toMatchObject({ head: launch.head, dirty: null });
      expect(await recordSessionGitResult(store, session.id, root)).toBe(false);
      expect(git('ls-files', '-v')).toMatch(/^[Sh] tracked\.txt$/);
      writeFileSync(join(root, 'visible.txt'), 'unrelated change');
      expect(git('status', '--porcelain')).toBe('?? visible.txt');
      expect(captureRunGit(root, 'card-worktree')).toMatchObject({ head: launch.head, dirty: null });
      expect(await recordSessionGitResult(store, session.id, root)).toBe(false);
    } finally { store.close(); }
  }, 30_000);

  it('captures a bounded Git point before launch without reading files or inventing a HEAD', () => {
    const { root, store } = fixture();
    try {
      expect(captureRunGit(root, 'project')).toMatchObject({ head: null, dirty: null });
      const git = (...args: string[]) => { const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 10_000, windowsHide: true }); if (result.status !== 0) throw new Error(result.stderr); return result.stdout.trim(); };
      git('init', '-q');
      expect(captureRunGit(root, 'project')).toMatchObject({ head: null, dirty: null });
      writeFileSync(join(root, 'tracked.txt'), 'one'); git('add', 'tracked.txt');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'first');
      expect(captureRunGit(root, 'project')).toMatchObject({ head: git('rev-parse', 'HEAD'), dirty: true }); // Local SQLite is untracked.
      writeFileSync(join(root, 'tracked.txt'), 'two');
      expect(captureRunGit(root, 'project').dirty).toBe(true);
      git('restore', 'tracked.txt');
      git('checkout', '--detach', '--quiet');
      git('config', 'status.showUntrackedFiles', 'no');
      const head = git('rev-parse', 'HEAD');
      writeFileSync(join(root, '.git', 'info', 'exclude'), '/studio.sqlite*\n');
      expect(captureRunGit(root, 'project')).toMatchObject({ head, dirty: false });
      writeFileSync(join(root, '# branch.oid fake.txt'), 'not a header');
      vi.stubEnv('GIT_DIR', join(root, 'unrelated'));
      vi.stubEnv('GIT_INDEX_FILE', join(root, 'unused-index'));
      try { expect(captureRunGit(root, 'project')).toMatchObject({ head, dirty: true }); }
      finally { vi.unstubAllEnvs(); }
    } finally { store.close(); }
  });
});
