import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordFinalHandoff } from '../../src/main/run-handoff';
import { expandRunDiff, previewRunDiff, runResults } from '../../src/main/run-results';
import { recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { USAGE_DAYS } from '../../src/shared/usage';

const cleanup: Array<() => void> = [];
afterEach(() => { for (const done of cleanup.splice(0).reverse()) done(); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-results-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }));
  const repo = join(root, 'garden');
  mkdirSync(repo);
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
    { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (cwd: string, file: string, text: string, message: string) => {
    writeFileSync(join(cwd, file), text);
    git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', message);
    return git(cwd, 'rev-parse', 'HEAD');
  };
  git(repo, 'init', '-q', '-b', 'main');
  commit(repo, 'beds.txt', 'one\ntwo\n', 'Baseline');
  const store = new StudioStore(join(root, 'studio.sqlite'));
  cleanup.push(() => store.close());
  const project = store.createProject({ name: 'Garden', path: repo });
  const agent = store.agents()[0]!, columnId = store.snapshot(project.id).columns[0]!.id;
  /** Records a run the way the runner does. Nothing is started. */
  async function run(work: (cwd: string) => void, own = false, again?: { card: string; cwd: string }) {
    const card = again ? store.card(again.card) : store.createCard({ projectId: project.id, columnId, title: 'Water the beds' });
    let cwd = again?.cwd ?? repo;
    if (own && !again) { cwd = join(root, card.id); git(repo, 'worktree', 'add', '-q', '-b', `card-${card.id}`, cwd); }
    const session = store.createSession({ cardId: card.id, agentId: agent.id, worktreePath: own ? cwd : null });
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot', configuredModel: null,
      configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'], promptDelivery: 'argv',
      git: { scope: own ? 'card-worktree' : 'project', head: git(cwd, 'rev-parse', 'HEAD'), dirty: false, checkedAt: new Date().toISOString() } });
    work(cwd);
    store.finishSession(session.id, 'exited', 0);
    expect(await recordSessionGitResult(store, session.id, cwd)).toBe(true);
    return { id: session.id, card: card.id, cwd, branch: `card-${card.id}` };
  }
  const read = async (...ids: string[]) => new Map((await runResults(store, { projectId: project.id, sessionIds: ids })).map(row => [row.run.id, row]));
  return { store, project, repo, git, commit, run, read };
}

describe('what a run left behind', () => {
  it('names the commits of each run and says whether the project has them', async () => {
    const f = fixture();
    const first = await f.run(cwd => { f.commit(cwd, 'water.txt', 'daily\n', 'Water every bed'); f.commit(cwd, 'water.txt', 'daily\nat dawn\n', 'Water at dawn'); }, true);
    const open = await f.run(cwd => writeFileSync(join(cwd, 'draft.txt'), 'not saved\n'), true);
    const direct = await f.run(cwd => { f.commit(cwd, 'beds.txt', 'one\ntwo\nthree\n', 'Add a bed'); });
    let rows = await f.read(first.id, open.id, direct.id);
    expect(rows.get(first.id)).toMatchObject({ commitCount: 2, inProject: false, commits: [{ subject: 'Water at dawn' }, { subject: 'Water every bed' }],
      run: { changes: { files: 1, added: 2, removed: 0, open: false } } });
    // Without a commit there is nothing the project could contain.
    expect(rows.get(open.id)).toMatchObject({ commits: [], commitCount: 0, inProject: null, run: { changes: { files: 1, open: true } } });
    expect(rows.get(direct.id)).toMatchObject({ commits: [{ subject: 'Add a bed' }], inProject: true });

    f.git(f.repo, 'merge', '-q', '--no-edit', first.branch);
    rows = await f.read(first.id);
    expect(rows.get(first.id)).toMatchObject({ inProject: true, commitCount: 2 });
    expect([...rows.keys()]).toEqual([first.id]);
  });

  it('keeps the work of a card in view when its last run only answered and changed nothing', async () => {
    const f = fixture();
    const built = await f.run(cwd => { f.commit(cwd, 'water.txt', 'daily\n', 'Water every bed'); }, true);
    const answered = await f.run(() => undefined, true, built);
    expect((await f.read(answered.id)).get(answered.id)).toMatchObject({ earlier: built.id, inProject: false, commitCount: 1,
      run: { id: answered.id, changes: { files: 1, added: 1 } } });
    // Once the project has that work, the last run is what it was: a run without a change.
    f.git(f.repo, 'merge', '-q', '--no-edit', built.branch);
    const after = (await f.read(answered.id)).get(answered.id)!;
    expect(after).toMatchObject({ commits: [], inProject: null, run: { changes: { files: 0 } } });
    expect(after.earlier).toBeUndefined();
  });

  it('keeps the numbers of every card when the work one of them left untouched is older than the numbers reach', async () => {
    const f = fixture();
    const built = await f.run(cwd => { f.commit(cwd, 'water.txt', 'daily\n', 'Water every bed'); }, true);
    const answered = await f.run(() => undefined, true, built);
    const other = await f.run(cwd => { f.commit(cwd, 'sun.txt', 'noon\n', 'Give them sun'); }, true);
    f.store.db.prepare('UPDATE sessions SET started_at = ? WHERE id = ?').run(new Date(Date.now() - (USAGE_DAYS + 1) * 86_400_000).toISOString(), built.id);
    const rows = await f.read(built.id, answered.id, other.id);
    expect(rows.size).toBe(2);
    expect(rows.has(built.id)).toBe(false);
    expect(rows.get(other.id)).toMatchObject({ commitCount: 1, inProject: false, run: { changes: { files: 1 } } });
    expect(rows.get(answered.id)).toMatchObject({ commits: [], run: { changes: { files: 0 } } });
    expect(rows.get(answered.id)!.earlier).toBeUndefined();

    f.store.db.prepare('UPDATE sessions SET started_at = ? WHERE id = ?').run(new Date(Date.now() - (USAGE_DAYS - 1) * 86_400_000).toISOString(), built.id);
    const inside = await f.read(answered.id, other.id);
    expect(inside.get(answered.id)).toMatchObject({ earlier: built.id, commitCount: 1 });
    expect(inside.get(other.id)).toMatchObject({ commitCount: 1, inProject: false });
  });

  it('claims nothing once Git lost the commits, and never answers for another project', async () => {
    const f = fixture();
    const run = await f.run(cwd => { f.commit(cwd, 'water.txt', 'daily\n', 'Water every bed'); }, true);
    f.git(f.repo, 'worktree', 'remove', '--force', run.cwd);
    f.git(f.repo, 'branch', '-D', run.branch);
    expect((await f.read(run.id)).get(run.id)).toMatchObject({ commits: null, commitCount: 0, inProject: null, run: { changes: { files: 1 } } });
    // The objects stay until Git cleans up, so the comparison of the run still works.
    expect(previewRunDiff(f.store, { projectId: f.project.id, sessionId: run.id, ignoreWhitespace: false })?.files).toHaveLength(1);
    f.git(f.repo, 'reflog', 'expire', '--expire=now', '--all'); f.git(f.repo, 'gc', '-q', '--prune=now');
    expect(previewRunDiff(f.store, { projectId: f.project.id, sessionId: run.id, ignoreWhitespace: false })).toBeNull();

    const other = f.store.createProject({ name: 'Orchard', path: tmpdir() });
    expect(await runResults(f.store, { projectId: other.id, sessionIds: [run.id] })).toEqual([]);
    expect(() => previewRunDiff(f.store, { projectId: other.id, sessionId: run.id, ignoreWhitespace: false })).toThrow();
    await expect(runResults(f.store, { projectId: f.project.id, sessionIds: Array(201).fill(run.id) })).rejects.toThrow();
  });

  it('hands on the report of each run and names a test only if it ran after the run', async () => {
    const f = fixture();
    const [said, bare, silent] = [await f.run(() => undefined), await f.run(() => undefined), await f.run(() => undefined)];
    const session = (id: string) => f.store.session(id);
    recordFinalHandoff(f.store, session(said.id), 'Done.\n\nHandoff\nNew: The beds are watered at dawn.\n- Every bed\nOpen: The pump is loud');
    recordFinalHandoff(f.store, session(bare.id), 'I watered the beds.');
    const test = (id: string, sessionId: string, state: string, minutes: number) => {
      const { cardId, endedAt } = session(sessionId), started = new Date(Date.parse(endedAt!) + minutes * 60_000).toISOString();
      f.store.db.prepare(`INSERT INTO card_test_runs (id, card_id, project_id, origin, script, work, state, exit_code, output, started_at, finished_at)
        VALUES (?, ?, ?, 'auto', 'test', 'work', ?, 0, '', ?, ?)`).run(id, cardId, f.project.id, state, started, started);
    };
    test('after', said.id, 'failed', 1); test('before', bare.id, 'passed', -1); test('none', silent.id, 'none', 1);
    const rows = await f.read(said.id, bare.id, silent.id);
    expect(rows.get(said.id)).toMatchObject({ tested: true, handoff: { notes: { new: 'The beds are watered at dawn.\n- Every bed', open: 'The pump is loud' } } });
    expect(rows.get(said.id)!.handoff).not.toHaveProperty('bare');
    expect(rows.get(bare.id)!.handoff).toMatchObject({ bare: true });
    expect(rows.get(bare.id)).not.toHaveProperty('tested');
    expect(rows.get(silent.id)).not.toHaveProperty('tested');
    test('now', silent.id, 'running', 2);
    expect((await f.read(silent.id)).get(silent.id)).toMatchObject({ tested: true });
    expect(rows.get(silent.id)).not.toHaveProperty('handoff');
  });

  it('knows that a run without a changed file worked in Roblox Studio', async () => {
    const f = fixture(), report = (did: string) => `Done.\r\n\r\n[Roblox Studio, „Synthetic Garden“: ${did}.\r\nDie Fassung von vorher steht im Versionsverlauf des Spiels.]\r\n`;
    const game = await f.run(() => undefined), played = await f.run(() => undefined), claimed = await f.run(() => undefined);
    const both = await f.run(cwd => { f.commit(cwd, 'beds.txt', 'one\n', 'Beds'); });
    f.store.appendOutput(game.id, report('2 Skripte geändert (Water, Beds), 1-mal getestet'));
    f.store.appendOutput(both.id, report('ein Skript geändert (Water), nicht im Spiel getestet'));
    f.store.appendOutput(played.id, report('2-mal getestet'));
    f.store.appendOutput(claimed.id, `${report('direkt im Spiel gearbeitet, nicht im Spiel getestet')}Said by the agent.\r\n`);
    const rows = await f.read(game.id, played.id, claimed.id, both.id);
    expect([game, played, claimed, both].map(({ id }) => [rows.get(id)!.run.changes?.files, rows.get(id)!.inGame])).toEqual([[0, true], [0, undefined], [0, undefined], [1, undefined]]);
  });

  it('reads the history once for all runs and keeps the numbers without Git', async () => {
    const f = fixture();
    const ids = [];
    for (let index = 0; index < 4; index++) ids.push((await f.run(cwd => { f.commit(cwd, `bed-${index}.txt`, 'seed\n', `Bed ${index}`); })).id);
    const git = vi.fn(async () => null);
    const rows = await runResults(f.store, { projectId: f.project.id, sessionIds: ids }, git);
    expect(git).toHaveBeenCalledTimes(2);
    expect(rows).toHaveLength(4);
    expect(rows.every(row => row.commits === null && row.inProject === null && row.run.changes?.added === 1)).toBe(true);
    expect(await runResults(f.store, { projectId: f.project.id, sessionIds: [] }, git)).toEqual([]);
    expect(git).toHaveBeenCalledTimes(2);
  });
});

describe('the comparison of a single run', () => {
  it('shows only its own commits, also after the project went on, and unfolds the lines around them', async () => {
    const f = fixture();
    const lines = Array.from({ length: 40 }, (_, index) => `row ${index}`);
    f.commit(f.repo, 'rows.txt', lines.join('\n') + '\n', 'Rows');
    const run = await f.run(cwd => {
      f.commit(cwd, 'rows.txt', lines.map((line, index) => index === 20 ? 'row twenty' : line).join('\n') + '\n', 'Write twenty');
      writeFileSync(join(cwd, 'loose.txt'), 'open\n');
    });
    f.commit(f.repo, 'later.txt', 'later\n', 'Later work');
    const input = { projectId: f.project.id, sessionId: run.id, ignoreWhitespace: false };
    const preview = previewRunDiff(f.store, input)!;
    expect(preview).toMatchObject({ open: true, mixed: false, head: { subject: 'Write twenty' }, files: [{ path: 'rows.txt', added: 1, removed: 1, status: 'modified' }] });
    expect(preview.files).toHaveLength(1);
    const expanded = expandRunDiff(f.store, { ...input, fingerprint: preview.fingerprint, paths: ['rows.txt'] });
    expect(expanded.files[0]!.lines.filter(line => line.kind === 'context')).toHaveLength(39);
    expect(() => expandRunDiff(f.store, { ...input, fingerprint: '0'.repeat(64), paths: ['rows.txt'] })).toThrow();
    expect(() => expandRunDiff(f.store, { ...input, fingerprint: preview.fingerprint, paths: ['later.txt'] })).toThrow();
  });

  it('has nothing to compare for a run without a commit', async () => {
    const f = fixture();
    const run = await f.run(cwd => writeFileSync(join(cwd, 'loose.txt'), 'open\n'));
    expect(previewRunDiff(f.store, { projectId: f.project.id, sessionId: run.id, ignoreWhitespace: false })).toBeNull();
    expect(() => previewRunDiff(f.store, { projectId: f.project.id, sessionId: run.id } as never)).toThrow();
  });
});
