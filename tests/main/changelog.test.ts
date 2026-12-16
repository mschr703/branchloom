import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { limitChangelogCommits, parseChangelogLog, projectChangelog } from '../../src/main/changelog';
import { changelogGitDetails } from '../../src/main/changelog-git';
import { ensureCardWorktree, worktreeRepositoryKey } from '../../src/main/git-worktree';
import { CodexJsonlOutput } from '../../src/main/codex-jsonl';
import { recordCodexObservedEvents } from '../../src/main/codex-observed-events';
import { recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); });

function git(cwd: string, args: string[], date?: string): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, GIT_ALLOW_PROTOCOL: 'file', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}

function fixture(withGit = true) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-changelog-'));
  roots.push(root);
  const repository = join(root, 'repository');
  mkdirSync(repository);
  if (withGit) git(repository, ['init', '-q']);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic changelog', path: repository });
  return { repository, store, project };
}

function commit(repository: string, index: number, subject: string, date: string) {
  writeFileSync(join(repository, 'tracked.txt'), `revision ${index}\n`);
  git(repository, ['add', 'tracked.txt']);
  git(repository, ['-c', 'user.name=Studio Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', subject], date);
  return git(repository, ['rev-parse', 'HEAD']);
}

describe('project changelog', () => {
  it('uses persisted card completion and column-move events without inferring completion from a move', async () => {
    const { store, project } = fixture(false);
    try {
      const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Visible card' });
      const otherPath = join(project.path, 'other-project'); mkdirSync(otherPath);
      const other = store.createProject({ name: 'Other project', path: otherPath });
      const otherCard = store.createCard({ projectId: other.id, columnId: store.snapshot(other.id).columns[0]!.id, title: 'Other card' });
      store.db.exec(`CREATE TABLE IF NOT EXISTS card_column_events (id TEXT PRIMARY KEY, card_id TEXT NOT NULL,
        from_column_id TEXT NOT NULL, to_column_id TEXT NOT NULL, from_column_name TEXT NOT NULL,
        to_column_name TEXT NOT NULL, recorded_at TEXT NOT NULL)`);
      const completion = store.db.prepare(`INSERT INTO card_schedule_events
        (id, card_id, kind, before_value, after_value, recorded_at) VALUES (?, ?, 'completion', ?, ?, ?)`);
      completion.run('complete', card.id, null, '2026-01-03T10:00:00.000Z', '2026-01-03T10:00:00.000Z');
      completion.run('reopen', card.id, '2026-01-03T10:00:00.000Z', null, '2026-01-03T11:00:00.000Z');
      completion.run('outside', card.id, null, '2025-12-01T10:00:00.000Z', '2025-12-01T10:00:00.000Z');
      completion.run('other', otherCard.id, null, '2026-01-03T10:30:00.000Z', '2026-01-03T10:30:00.000Z');
      const move = store.db.prepare(`INSERT INTO card_column_events
        (id, card_id, from_column_id, to_column_id, from_column_name, to_column_name, recorded_at)
        VALUES (?, ?, 'a', 'b', ?, ?, ?)`);
      move.run('move', card.id, 'Planning', 'Review', '2026-01-03T10:30:00.000Z');
      move.run('other-move', otherCard.id, 'Planning', 'Review', '2026-01-03T10:30:00.000Z');
      const result = await projectChangelog(store, project.id, 'day', new Date('2026-01-03T12:00:00.000Z'));
      expect(result.cardEventTotal).toBe(3);
      expect(result.cardEvents).toEqual([
        { id: 'reopen', cardId: card.id, cardTitle: 'Visible card', kind: 'reopened', occurredAt: '2026-01-03T11:00:00.000Z' },
        { id: 'move', cardId: card.id, cardTitle: 'Visible card', kind: 'moved', occurredAt: '2026-01-03T10:30:00.000Z', fromColumnName: 'Planning', toColumnName: 'Review' },
        { id: 'complete', cardId: card.id, cardTitle: 'Visible card', kind: 'completed', occurredAt: '2026-01-03T10:00:00.000Z' },
      ]);
    } finally { store.close(); }
  });
  it('shows recorded card sessions in the right project and period without treating exit as integration', async () => {
    const { repository, store, project } = fixture();
    try {
      commit(repository, 1, 'Initial code', '2026-01-03T09:00:00+00:00');
      const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Visible work' });
      const otherRoot = join(repository, 'other-sessions'); mkdirSync(otherRoot);
      const other = store.createProject({ name: 'Other', path: otherRoot });
      const otherCard = store.createCard({ projectId: other.id, columnId: store.snapshot(other.id).columns[0]!.id, title: 'Private other work' });
      const agent = store.saveAgent({ name: 'Synthetic CLI', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
      const current = store.createSession({ cardId: card.id, agentId: agent.id });
      recordSessionLaunch(store, { sessionId: current.id, agentName: agent.name, agentKind: agent.kind,
        mode: 'interactive', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
        sources: ['card-text'], promptDelivery: 'argv',
        git: { scope: 'project', head: null, dirty: null, checkedAt: '2026-01-03T09:30:00.000Z' } });
      store.saveAgent({ ...agent, name: 'Renamed CLI' });
      store.db.prepare("UPDATE sessions SET state = 'exited', started_at = ?, ended_at = ?, exit_code = 0 WHERE id = ?")
        .run('2026-01-03T09:30:00.000Z', '2026-01-03T10:30:00.000Z', current.id);
      const older = store.createSession({ cardId: card.id, agentId: agent.id });
      store.db.prepare("UPDATE sessions SET state = 'failed', started_at = ?, ended_at = ?, exit_code = 1 WHERE id = ?")
        .run('2025-12-01T09:30:00.000Z', '2025-12-01T10:30:00.000Z', older.id);
      const stillRunning = store.createSession({ cardId: card.id, agentId: agent.id });
      store.db.prepare('UPDATE sessions SET started_at = ? WHERE id = ?')
        .run('2025-12-01T08:00:00.000Z', stillRunning.id);
      const outside = store.createSession({ cardId: otherCard.id, agentId: agent.id });
      store.db.prepare("UPDATE sessions SET state = 'exited', started_at = ?, ended_at = ?, exit_code = 0 WHERE id = ?")
        .run('2026-01-03T09:30:00.000Z', '2026-01-03T10:30:00.000Z', outside.id);
      const result = await projectChangelog(store, project.id, 'day', new Date('2026-01-03T12:00:00Z'));
      expect(result.agentRunTotal).toBe(2);
      expect(result.agentRuns).toEqual([
        { id: stillRunning.id, cardId: card.id, cardTitle: 'Visible work', agentId: agent.id, agentName: 'Renamed CLI',
          origin: 'direct', state: 'running', exitCode: null, startedAt: '2025-12-01T08:00:00.000Z', endedAt: null },
        { id: current.id, cardId: card.id, cardTitle: 'Visible work', agentId: agent.id, agentName: 'Synthetic CLI',
          origin: 'direct', state: 'exited', exitCode: 0, startedAt: '2026-01-03T09:30:00.000Z', endedAt: '2026-01-03T10:30:00.000Z' },
      ]);
      expect(result.integrationReceipts).toEqual([]);
    } finally { store.close(); }
  });
  it('reads only reachable HEAD commits in the selected rolling period with exact Git evidence', async () => {
    const { repository, store, project } = fixture();
    try {
      commit(repository, 1, 'Older work', '2026-01-01T10:00:00+00:00');
      const branch = git(repository, ['branch', '--show-current']);
      git(repository, ['checkout', '-qb', 'other-work']);
      const otherHash = commit(repository, 2, 'Unmerged private branch', '2026-01-03T10:00:00+00:00');
      git(repository, ['checkout', '-q', branch]);
      const recentHash = commit(repository, 3, 'Add visible card flow', '2026-01-03T11:00:00+00:00');
      writeFileSync(join(repository, 'untracked.txt'), 'not committed');
      const now = new Date('2026-01-03T12:00:00.000Z');
      const day = await projectChangelog(store, project.id, 'day', now);
      expect(day).toMatchObject({ state: 'ready', period: 'day', scope: 'head', head: recentHash, since: '2026-01-02T12:00:00.000Z', until: now.toISOString(), moreAvailable: false, checkedWorktrees: 0, issues: [] });
      expect(day.commits.map((item) => [item.hash, item.subject])).toEqual([[recentHash, 'Add visible card flow']]);
      expect(day.commits[0]?.authorName).toBe('Studio Test');
      expect(day.commits[0]?.files).toEqual([{ path: 'tracked.txt', additions: 1, deletions: 1 }]);
      expect(day.pushReceipts).toEqual([]);
      const week = await projectChangelog(store, project.id, 'week', now);
      expect(week.commits).toHaveLength(2);
      expect(week.commits[1]?.files).toEqual([{ path: 'tracked.txt', additions: 1, deletions: 0 }]);
      expect(week.commits.some((item) => item.hash === otherHash)).toBe(false);
      expect(week.commits.some((item) => item.subject.includes('untracked'))).toBe(false);
    } finally { store.close(); }
  });

  it('dates pushes by remote-tracking reflog, ignores fetches and excludes other periods even with no visible commits', async () => {
    const { repository, store, project } = fixture();
    try {
      const hash = commit(repository, 1, 'Old commit', '2025-12-01T10:00:00Z');
      const remote = join(repository, '..', 'remote.git');
      git(repository, ['init', '-q', '--bare', remote]);
      git(repository, ['remote', 'add', 'origin', remote]);
      git(repository, ['push', '-q', 'origin', 'HEAD:refs/heads/old'], '2026-01-01T10:00:00Z');
      git(remote, ['update-ref', 'refs/heads/from-fetch', hash]);
      git(repository, ['fetch', '-q', 'origin'], '2026-01-03T10:00:00Z');
      const now = new Date('2026-01-03T12:00:00Z');
      expect((await projectChangelog(store, project.id, 'day', now)).pushReceipts).toEqual([]);
      git(repository, ['push', '-q', 'origin', 'HEAD:refs/heads/feature/example'], '2026-01-03T11:00:00Z');
      git(repository, ['push', '-q', 'origin', 'HEAD:refs/heads/future'], '2026-01-03T13:00:00Z');
      const result = await projectChangelog(store, project.id, 'day', now);
      expect(result.commits).toEqual([]);
      expect(result.pushReceipts).toEqual([{ hash, targetRef: 'origin/feature/example', pushedAt: '2026-01-03T11:00:00.000Z' }]);
      expect(result.morePushesAvailable).toBe(false);
    } finally { store.close(); }
  });

  it('distinguishes a recorded main push from the Git author and from other card runs in the range', async () => {
    const { repository, store, project } = fixture();
    try {
      const first = commit(repository, 1, 'Base', '2026-01-02T09:00:00Z');
      const remote = join(repository, '..', 'remote.git');
      git(repository, ['init', '-q', '--bare', remote]);
      git(repository, ['remote', 'add', 'origin', remote]);
      const push = ['push', '-q', 'origin', 'HEAD:refs/heads/main'];
      git(repository, push, '2026-01-02T09:01:00Z');
      const intermediate = commit(repository, 2, 'Menu', '2026-01-03T08:30:00Z');
      const tip = commit(repository, 3, 'Layout', '2026-01-03T08:48:00Z');
      git(repository, push, '2026-01-03T09:00:00Z');
      const columnId = store.snapshot(project.id).columns[0]!.id;
      function run(name: string, before: string, after: string) {
        const card = store.createCard({ projectId: project.id, columnId, title: 'Card ' + name });
        const agent = store.saveAgent({ name, kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
        const session = store.createSession({ cardId: card.id, agentId: agent.id });
        recordSessionLaunch(store, { sessionId: session.id, agentName: name, agentKind: 'codex',
          mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
          sources: ['card-text'], promptDelivery: 'argv',
          git: { scope: 'project', head: before, dirty: false, checkedAt: '2026-01-03T08:00:00.000Z' } });
        store.db.prepare("UPDATE sessions SET state='exited', started_at=?, ended_at=?, exit_code=0 WHERE id=?")
          .run('2026-01-03T08:00:00.000Z', '2026-01-03T09:00:12.000Z', session.id);
        store.db.prepare("INSERT INTO session_run_git_result VALUES (?, 'project', ?, 0, ?, '[]', 0, 0, 0)")
          .run(session.id, after, '2026-01-03T09:00:13.000Z');
        return { sessionId: session.id, agentId: agent.id, agentName: name, cardId: card.id, cardTitle: card.title };
      }
      const menu = run('Atlas', first, intermediate);
      const layout = run('Brook', intermediate, tip);
      const noChange = run('Check', tip, tip);
      const decode = new CodexJsonlOutput();
      decode.feed(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution',
        status: 'completed', exit_code: 0, command: 'git push origin HEAD:refs/heads/main',
        aggregated_output: 'To example.invalid\n   ' + first.slice(0, 9) + '..' + tip.slice(0, 9) + '  HEAD -> main\n' } }) + '\n');
      const events = decode.drainEvents();
      recordCodexObservedEvents(store, layout.sessionId, events);
      const stamp = (id: string, at: string) => store.db.prepare('UPDATE codex_observed_events SET observed_at=? WHERE session_id=?').run(at, id);
      stamp(layout.sessionId, '2026-01-03T09:00:02.000Z');
      const read = () => projectChangelog(store, project.id, 'day', new Date('2026-01-03T10:00:00Z'));
      const result = await read();
      const update = result.pushReceipts?.[0]?.mainUpdate;
      expect(update?.baseHash).toBe(first);
      expect(update?.commits.map(c => c.hash)).toEqual([tip, intermediate]);
      expect(update?.commits.map(c => c.linkedRuns)).toEqual([[layout], [menu]]);
      expect(update?.pushedBy).toEqual(layout);
      expect(result.commits[0]?.authorName).toBe('Studio Test');
      expect(JSON.stringify(update)).not.toContain('example.invalid');
      // Duplicate observations and a stale, unrelated session are not enough to name a pusher.
      recordCodexObservedEvents(store, noChange.sessionId, events);
      stamp(noChange.sessionId, '2026-01-03T09:00:03.000Z');
      expect((await read()).pushReceipts?.[0]?.mainUpdate?.pushedBy).toBeUndefined();
      stamp(layout.sessionId, '2026-01-03T09:02:00.000Z');
      stamp(noChange.sessionId, '2026-01-03T08:59:59.000Z');
      expect((await read()).pushReceipts?.[0]?.mainUpdate?.pushedBy).toBeUndefined();
    } finally { store.close(); }
  }, 45_000);

  it('retains only the revision pair from a direct successful default branch push', () => {
    const read = (command: string, output: string, exit = 0) => {
      const decoder = new CodexJsonlOutput();
      decoder.feed(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command,
        status: 'completed', exit_code: exit, aggregated_output: output } }) + '\n');
      return decoder.drainEvents()[0]!;
    };
    const output = 'To example.invalid\n  abc1234..1234abc  main -> main\n';
    const command = 'git push origin main';
    const result = read('/bin/bash -lc \'' + command + '\'', output);
    expect(result.mainUpdate).toEqual({ before: 'abc1234', after: '1234abc' });
    expect(JSON.stringify(result)).not.toContain('git push');
    for (const other of ['echo ' + command, 'git push --dry-run origin main', 'git push elsewhere main',
      command + ' && echo done', 'git push origin feature', 'git push origin main --force']) {
      expect(read(other, output).mainUpdate).toBeUndefined();
    }
    expect(read(command, output, 1).mainUpdate).toBeUndefined();
    expect(read(command, output + output).mainUpdate).toBeUndefined();
    expect(read(command, output.replace('-> main', '-> other')).mainUpdate).toBeUndefined();
    expect(read(command, 'Everything up-to-date')).toEqual({ kind: 'command-finished', result: 'completed', exitCode: 0 });
  });

  it('bounds displayed paths and retains binary, empty and first-parent merge statistics', async () => {
    const { repository, store, project } = fixture();
    try {
      commit(repository, 1, 'Base', '2026-01-03T08:00:00Z');
      const branch = git(repository, ['branch', '--show-current']);
      git(repository, ['checkout', '-qb', 'files']);
      writeFileSync(join(repository, 'a binary.bin'), Buffer.from([0, 1, 2]));
      for (let i = 0; i < 20; i++) writeFileSync(join(repository, `b-${i}.txt`), 'one\ntwo\n');
      git(repository, ['add', '--all']);
      const feature = commit(repository, 2, 'Files', '2026-01-03T09:00:00Z');
      git(repository, ['checkout', '-q', branch]);
      const identity = ['-c', 'user.name=Studio Test', '-c', 'user.email=test@example.invalid'];
      git(repository, [...identity, 'merge', '--no-ff', '-qm', 'Merge files', 'files'], '2026-01-03T10:00:00Z');
      git(repository, [...identity, 'commit', '--allow-empty', '-qm', 'Empty'], '2026-01-03T11:00:00Z');
      const { commits } = await projectChangelog(store, project.id, 'day', new Date('2026-01-03T12:00:00Z'));
      expect(commits[0]).toMatchObject({ subject: 'Empty', fileCount: 0, files: [] });
      expect(commits[1]).toMatchObject({ subject: 'Merge files', fileCount: 22 });
      expect(commits[1]?.files).toHaveLength(20);
      expect(commits[1]?.files?.[0]).toEqual({ path: 'a binary.bin', additions: null, deletions: null });
      expect(commits[1]?.files?.[1]).toMatchObject({ additions: 2, deletions: 0 });
      expect(commits.find((item) => item.hash === feature)?.files).toEqual(commits[1]?.files);
    } finally { store.close(); }
  });

  it('keeps the commit without invented file counts when a blob is unavailable locally', async () => {
    const { repository, store, project } = fixture();
    try {
      const hash = commit(repository, 1, 'Visible', '2026-01-03T09:00:00Z');
      const blob = git(repository, ['rev-parse', 'HEAD:tracked.txt']);
      renameSync(join(repository, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), join(repository, 'missing-blob'));
      const result = await projectChangelog(store, project.id, 'day', new Date('2026-01-03T12:00:00Z'));
      expect(result.commits[0]?.hash).toBe(hash);
      expect(result.commits[0]?.files).toBeUndefined();
      expect(result.commits[0]?.fileCount).toBeUndefined();
      expect(result.pushReceipts).toEqual([]);
    } finally { store.close(); }
  });

  it('reuses one bounded file batch across refreshes but reads fresh push receipts and tolerates a failed reflog', async () => {
    const commits = ['a', 'b'].map((letter) => ({ hash: letter.repeat(40), subject: letter, committedAt: '2026-01-03T09:00:00Z' }));
    let fileReads = 0;
    let pushReads = 0;
    const read = () => changelogGitDetails('synthetic', commits, '2026-01-03T00:00:00Z', '2026-01-03T12:00:00Z',
      async (_path, args) => {
        if (args.includes('--numstat')) {
          fileReads++;
          return { failed: false, stdout: commits.map(({ hash }) => `${hash}\0\n1\t2\t${'x'.repeat(300)}\0`).join('') };
        }
        if (++pushReads === 1) throw new Error('Unavailable');
        const stdout = Array.from({ length: 101 }, (_, i) =>
          `${commits[0]!.hash}\trefs/remotes/origin/feature-${i}@{1767438000}\0`).join('');
        return { failed: false, stdout };
      });
    const first = await read();
    expect(first.pushReceipts).toBeUndefined();
    expect(first.commits[1]?.files?.[0]?.path).toHaveLength(240);
    const next = await read();
    expect(next.pushReceipts).toHaveLength(100);
    expect(next.morePushesAvailable).toBe(true);
    expect(fileReads).toBe(1);
    expect(pushReads).toBe(2);
  });

  it('includes only verified saved card worktrees on request, deduplicates history and attributes each source', async () => {
    const { repository, store, project } = fixture();
    try {
      const shared = commit(repository, 1, 'Shared foundation', '2026-01-02T09:00:00+00:00');
      const column = store.snapshot(project.id).columns[0]!;
      const first = store.createCard({ projectId: project.id, columnId: column.id, title: 'First card' });
      const second = store.createCard({ projectId: project.id, columnId: column.id, title: 'Second card' });
      const firstWorktree = ensureCardWorktree(store, first.id);
      const secondWorktree = ensureCardWorktree(store, second.id);
      const firstHash = commit(firstWorktree.path, 2, 'First branch work', '2026-01-03T10:00:00+00:00');
      const secondHash = commit(secondWorktree.path, 3, 'Second branch work', '2026-01-03T11:00:00+00:00');
      const unrelated = git(repository, ['branch', '--show-current']);
      git(repository, ['checkout', '-qb', 'unrelated']);
      const unrelatedHash = commit(repository, 4, 'Unregistered branch', '2026-01-03T11:30:00+00:00');
      git(repository, ['checkout', '-q', unrelated]);
      const now = new Date('2026-01-03T12:00:00.000Z');
      const defaultView = await projectChangelog(store, project.id, 'week', now);
      expect(defaultView.commits.map((item) => item.hash)).toEqual([shared]);
      const expanded = await projectChangelog(store, project.id, 'week', now, 'saved-worktrees');
      expect(expanded).toMatchObject({ scope: 'saved-worktrees', checkedWorktrees: 2, issues: [], moreAvailable: false });
      expect(expanded.commits.map((item) => item.hash)).toEqual([secondHash, firstHash, shared]);
      expect(expanded.commits[0]?.files).toEqual([{ path: 'tracked.txt', additions: 1, deletions: 1 }]);
      expect(expanded.commits.some((item) => item.hash === unrelatedHash)).toBe(false);
      expect(expanded.commits.find((item) => item.hash === firstHash)?.sources).toEqual([{ kind: 'card-worktree', cardId: first.id, cardTitle: first.title, branch: firstWorktree.branch }]);
      expect(expanded.commits.find((item) => item.hash === shared)?.sources).toEqual([
        { kind: 'project-head' },
        { kind: 'card-worktree', cardId: first.id, cardTitle: first.title, branch: firstWorktree.branch },
        { kind: 'card-worktree', cardId: second.id, cardTitle: second.title, branch: secondWorktree.branch },
      ]);
    } finally { store.close(); }
  });

  it('keeps valid commits visible and marks a missing saved worktree as a partial result', async () => {
    const { repository, store, project } = fixture();
    try {
      const shared = commit(repository, 1, 'Shared foundation', '2026-01-02T09:00:00+00:00');
      const column = store.snapshot(project.id).columns[0]!;
      const card = store.createCard({ projectId: project.id, columnId: column.id, title: 'Lost checkout' });
      const worktree = ensureCardWorktree(store, card.id);
      rmSync(worktree.path, { recursive: true, force: true });
      const result = await projectChangelog(store, project.id, 'week', new Date('2026-01-03T12:00:00Z'), 'saved-worktrees');
      expect(result.commits.map((item) => item.hash)).toEqual([shared]);
      expect(result).toMatchObject({ checkedWorktrees: 0, moreAvailable: false });
      expect(result.issues).toEqual([{ cardId: card.id, cardTitle: 'Lost checkout', reason: expect.stringContaining('fehlt') }]);
    } finally { store.close(); }
  });

  it('reads bounded QA and diff-review activity from the selected project and period without attributing it to a commit', async () => {
    const { repository, store, project } = fixture();
    try {
      const head = commit(repository, 1, 'Project work', '2026-01-03T08:00:00+00:00');
      const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Synthetic preview' });
      const otherRoot = join(repository, 'other-project');
      mkdirSync(otherRoot);
      const otherProject = store.createProject({ name: 'Other project', path: otherRoot });
      const otherCard = store.createCard({ projectId: otherProject.id, columnId: store.snapshot(otherProject.id).columns[0]!.id, title: 'Other card' });
        const insertQa = store.db.prepare(`INSERT INTO card_qa_reports
          (id,card_id,project_id,requested_url,started_at,ended_at,status,diagnostics_json,note,viewport_width,viewport_height,page_check,page_observations_json,git_evidence_json)
          VALUES (?,?,?,'http://127.0.0.1:5181/','2026-01-03T09:00:00.000Z',?,?,'[]',NULL,1280,800,'complete','[]',?)`);
        insertQa.run('qa-current', card.id, project.id, '2026-01-03T10:00:00.000Z', 'failed', JSON.stringify({ scope: 'card-worktree', state: 'clean', startHead: head, endHead: head, dirtyAtStart: false, dirtyAtEnd: false }));
        insertQa.run('qa-old', card.id, project.id, '2025-12-20T10:00:00.000Z', 'passed', 'null');
        insertQa.run('qa-other', otherCard.id, otherProject.id, '2026-01-03T10:00:00.000Z', 'passed', 'null');
        store.db.prepare(`INSERT INTO review_comments (id,card_id,fingerprint,file_path,side,line,body,created_at)
          VALUES ('review-current',?,'fingerprint','src/app.ts','new',1,'Check focus','2026-01-03T10:30:00.000Z')`).run(card.id);
        store.db.prepare(`INSERT INTO review_comments (id,card_id,fingerprint,file_path,side,line,body,created_at)
          VALUES ('review-old',?,'fingerprint','src/app.ts','new',1,'Older note','2025-12-20T10:30:00.000Z')`).run(card.id);
        store.db.prepare(`INSERT INTO review_comments (id,card_id,fingerprint,file_path,side,line,body,created_at)
          VALUES ('review-other',?,'fingerprint','src/app.ts','new',1,'Other note','2026-01-03T10:30:00.000Z')`).run(otherCard.id);
        const result = await projectChangelog(store, project.id, 'week', new Date('2026-01-03T12:00:00Z'));
        expect(result.qaTotal).toBe(1);
        expect(result.qaObservations).toEqual([{ id: 'qa-current', cardId: card.id, cardTitle: 'Synthetic preview', endedAt: '2026-01-03T10:00:00.000Z', status: 'failed', checkoutState: 'clean', checkoutHead: head }]);
        expect(result.reviewTotal).toBe(1);
        expect(result.reviewActivity).toEqual([{ cardId: card.id, cardTitle: 'Synthetic preview', count: 1, lastAt: '2026-01-03T10:30:00.000Z' }]);
        expect(result.commits.map((item) => item.hash)).toEqual([head]);
    } finally { store.close(); }
  });

  it('checks a saved integration receipt against the current HEAD and keeps review/test evidence bound to its snapshot', async () => {
    const { repository, store, project } = fixture();
    try {
      const base = commit(repository, 1, 'Base', '2026-01-02T09:00:00+00:00');
      const landed = commit(repository, 2, 'Add synthetic flow', '2026-01-03T10:00:00+00:00');
      const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Visible flow' });
      const fingerprint = 'f'.repeat(64);
      const row = store.db.prepare(`INSERT INTO integration_items
        (project_id,card_id,repository_key,target_branch,source_head,target_head,card_fingerprint,preview_token,state,reason,created_at,updated_at,integrated_head,approval_mode)
        VALUES (?,?,?,?,?,?,?,NULL,'integrated',NULL,?,?,?,'manual')`)
        .run(project.id, card.id, worktreeRepositoryKey(repository), git(repository, ['branch', '--show-current']),
          landed, base, fingerprint, '2026-01-03T09:00:00.000Z', '2026-01-03T11:00:00.000Z', landed);
      store.db.prepare(`INSERT INTO integration_reviews (item_id,card_id,source_head,target_head,card_fingerprint,reviewed_at)
        VALUES (?,?,?,?,?,'2026-01-03T10:15:00.000Z')`).run(row.lastInsertRowid, card.id, landed, base, fingerprint);
      store.db.prepare(`INSERT INTO integration_test_runs
        (item_id,card_id,source_head,target_head,card_fingerprint,script_name,script_hash,state,exit_code,output_tail,started_at,ended_at)
        VALUES (?,?,?,?,?,'test:integration','script-hash','passed',0,'synthetic','2026-01-03T10:20:00.000Z','2026-01-03T10:21:00.000Z')`)
        .run(row.lastInsertRowid, card.id, landed, base, fingerprint);
      const now = new Date('2026-01-03T12:00:00.000Z');
      const present = await projectChangelog(store, project.id, 'week', now);
      expect(present.integrationTotal).toBe(1);
      expect(present.integrationReceipts).toEqual([{ cardId: card.id, cardTitle: 'Visible flow', integratedAt: '2026-01-03T11:00:00.000Z',
        integratedHead: landed, targetBranch: expect.any(String), approvalMode: 'manual', headPresence: 'present',
        review: { reviewedAt: '2026-01-03T10:15:00.000Z', matchesSnapshot: true },
        test: { scriptName: 'test:integration', state: 'passed', exitCode: 0, matchesSnapshot: true } }]);
      git(repository, ['reset', '--hard', base]);
      store.db.prepare('UPDATE integration_test_runs SET card_fingerprint = ? WHERE item_id = ?').run('e'.repeat(64), row.lastInsertRowid);
      const missing = await projectChangelog(store, project.id, 'week', now);
      expect(missing.integrationReceipts[0]).toMatchObject({ headPresence: 'missing', test: { matchesSnapshot: false } });
    } finally { store.close(); }
  });

  it('does not trust a saved card checkout after its Git branch changes', async () => {
    const { repository, store, project } = fixture();
    try {
      const shared = commit(repository, 1, 'Shared foundation', '2026-01-02T09:00:00+00:00');
      const column = store.snapshot(project.id).columns[0]!;
      const card = store.createCard({ projectId: project.id, columnId: column.id, title: 'Moved branch' });
      const worktree = ensureCardWorktree(store, card.id);
      git(worktree.path, ['checkout', '-qb', 'different-branch']);
      const movedHash = commit(worktree.path, 2, 'Unverified change', '2026-01-03T10:00:00+00:00');
      const result = await projectChangelog(store, project.id, 'week', new Date('2026-01-03T12:00:00Z'), 'saved-worktrees');
      expect(result.commits.map((item) => item.hash)).toEqual([shared]);
      expect(result.commits.some((item) => item.hash === movedHash)).toBe(false);
      expect(result.issues).toHaveLength(1);
      expect(result.checkedWorktrees).toBe(0);
    } finally { store.close(); }
  });

  it('limits saved worktree checks and reports that additional card sources were not examined', async () => {
    const { repository, store, project } = fixture();
    try {
      commit(repository, 1, 'Shared foundation', '2026-01-02T09:00:00+00:00');
      const column = store.snapshot(project.id).columns[0]!;
      for (let index = 0; index < 13; index++) {
        const card = store.createCard({ projectId: project.id, columnId: column.id, title: `Saved card ${index}` });
        store.saveCardWorktree({ cardId: card.id, projectId: project.id, sourceRoot: repository,
          path: join(store.worktreeBase, project.id, card.id), branch: `jarvis/card-${card.id}` });
      }
      const result = await projectChangelog(store, project.id, 'week', new Date('2026-01-03T12:00:00Z'), 'saved-worktrees');
      expect(result.checkedWorktrees).toBe(0);
      expect(result.issues).toHaveLength(13);
      expect(result.issues[0]?.reason).toContain('Nur 12 von 13');
      expect(result.moreAvailable).toBe(false);
    } finally { store.close(); }
  });

  it('distinguishes non-Git projects and unborn repositories, and rejects bad periods', async () => {
    const without = fixture(false);
    try { expect((await projectChangelog(without.store, without.project.id, 'week')).state).toBe('no-repository'); }
    finally { without.store.close(); }
    const unborn = fixture();
    try {
      expect((await projectChangelog(unborn.store, unborn.project.id, 'week')).state).toBe('no-commits');
      await expect(projectChangelog(unborn.store, unborn.project.id, 'month' as 'week')).rejects.toThrow('Ungültiger');
      await expect(projectChangelog(unborn.store, unborn.project.id, 'week', new Date(), 'invalid' as 'head')).rejects.toThrow('Quelle');
    } finally { unborn.store.close(); }
  });

  it('bounds a large history and reports when commits are hidden', () => {
    const all = Array.from({ length: 101 }, (_, index) => ({ hash: 'a'.repeat(40), committedAt: '2026-01-03T11:00:00Z', subject: `Revision ${101 - index}` }));
    const result = limitChangelogCommits(all);
    expect(result.commits).toHaveLength(100);
    expect(result.moreAvailable).toBe(true);
    expect(result.commits[0]?.subject).toBe('Revision 101');
  });

  it('rejects truncated and malformed Git records', () => {
    expect(() => parseChangelogLog('bad')).toThrow('unvollständig');
    expect(() => parseChangelogLog('bad\0date\0subject\0\0')).toThrow('ungültigen Commit');
    expect(parseChangelogLog(`${'a'.repeat(40)}\0${'2026-01-03T11:00:00Z'}\0Alex Git\0Commit\0\0`)[0]).toMatchObject({ authorName: 'Alex Git', subject: 'Commit' });
    expect(parseChangelogLog(`${'a'.repeat(40)}\0${'2026-01-03T11:00:00Z'}\0Legacy commit\0\0`)[0]).toMatchObject({ subject: 'Legacy commit' });
  });
});
