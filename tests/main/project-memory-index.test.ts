import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { projectMemoryIndexStatus, projectMemoryMapSources, readProjectMemorySource, refreshProjectMemoryIndex, searchProjectMemoryIndex, syncTasks } from '../../src/main/project-memory-index';

const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const store of stores.splice(0)) { try { store.close(); } catch { /* Already closed by the test. */ } }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function fixture(gitRepo = true) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-memory-index-'));
  roots.push(root);
  const projectPath = join(root, 'project');
  mkdirSync(projectPath);
  if (gitRepo) {
    git(projectPath, 'init');
    mkdirSync(join(projectPath, 'src'));
    mkdirSync(join(projectPath, 'tests'));
    writeFileSync(join(projectPath, 'src', 'relay.ts'), "export const relayMarker = 'signal alpha';\n");
    writeFileSync(join(projectPath, 'tests', 'private-fixture.ts'), "export const excludedFixture = 'never indexed';\n");
    commit(projectPath, 'Initial relay implementation');
  }
  const file = join(root, 'studio.sqlite');
  const store = new StudioStore(file);
  stores.push(store);
  const project = store.createProject({ name: 'Synthetic', path: projectPath });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Review relay' });
  store.updateCard({ id: card.id, description: 'Check signal alpha', labels: ['backend'], priority: 'high' });
  const session = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id });
  store.appendOutput(session.id, '\x1b[32mAgent checked the handshake marker\x1b[0m');
  store.finishSession(session.id, 'exited', 0);
  return { root, projectPath, file, store, project, card, session };
}

function git(path: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: path, encoding: 'utf8', windowsHide: true });
}

function commit(path: string, message: string) {
  git(path, 'add', '.');
  git(path, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-m', message);
}

describe('automatic project memory index', () => {
  it('updates created and edited cards immediately in an existing index without waiting for another scan', async () => {
    const { store, project, card } = fixture(false);
    const before = await refreshProjectMemoryIndex(store, project.id);
    const added = store.createCard({ projectId: project.id, columnId: card.columnId, title: 'Review orchard' });
    const find = (query: string) => searchProjectMemoryIndex(store, { projectId: project.id, query, kind: 'task' }).hits.map(row => row.sourceId);
    expect(find('orchard')).toEqual([added.id]);
    store.updateCard({ id: added.id, title: 'Review pruning' });
    expect(find('orchard')).toEqual([]);
    expect(find('pruning')).toEqual([added.id]);
    expect(projectMemoryIndexStatus(store, project.id).indexedAt).toEqual(before.indexedAt);
  });

  it('updates only changed Lua passages beyond the old file limit and matches a full rebuild after renames and deletion', async () => {
    const { projectPath, store, project } = fixture();
    const path = (name: string) => join(projectPath, 'src', name);
    for (let i = 0; i < 183; i++) writeFileSync(path('data-' + i + '.lua'), 'return ' + i);
    writeFileSync(path('z-menu.luau'), 'local CostBefore = 2');
    writeFileSync(path('z-old.lua'), 'return "LegacyCurrency"');
    writeFileSync(path('secrets.json'), '{"test": "ExcludedPathMarker"}');
    commit(projectPath, 'Menus');
    const first = await refreshProjectMemoryIndex(store, project.id);
    expect(first).toMatchObject({ state: 'ready', codeFilesIndexed: 186 });
    const hits = (query: string) => searchProjectMemoryIndex(store, { projectId: project.id, kind: 'code', query }).hits;
    expect(hits('CostBefore')[0]?.path).toBe('src/z-menu.luau');
    expect(hits('ExcludedPathMarker')).toEqual([]);
    store.db.exec(`CREATE TEMP TABLE writes (path TEXT);
      CREATE TEMP TRIGGER changed AFTER UPDATE OF body ON project_memory_sources WHEN new.kind='code'
        BEGIN INSERT INTO writes VALUES(new.source_path); END;
      CREATE TEMP TRIGGER removed AFTER DELETE ON project_memory_sources WHEN old.kind='code'
        BEGIN INSERT INTO writes VALUES(old.source_path); END;`);
    renameSync(path('data-0.lua'), path('z-name.lua'));
    rmSync(path('z-old.lua'));
    writeFileSync(path('z-menu.luau'), 'local CostAfter = 4');
    commit(projectPath, 'Revise prices');
    const next = await refreshProjectMemoryIndex(store, project.id);
    expect(next.gitRef).not.toEqual(first.gitRef);
    expect(store.db.prepare('SELECT path FROM writes ORDER BY path').pluck().all()).toEqual(['src/data-0.lua', 'src/z-menu.luau', 'src/z-old.lua']);
    expect(hits('CostBefore')).toEqual([]);
    expect(hits('LegacyCurrency')).toEqual([]);
    expect(hits('CostAfter')[0]).toMatchObject({ gitRef: next.gitRef, path: 'src/z-menu.luau' });
    const read = () => store.db.prepare(`SELECT source_id, title, body, git_ref, updated_at, fingerprint FROM project_memory_sources
      WHERE project_id=? AND kind='code' ORDER BY source_id`).all(project.id);
    const rows = read();
    expect(rows).toHaveLength(185);
    expect(readProjectMemorySource(store, { projectId: project.id, kind: 'code', sourceId: 'src/data-1.lua#1' })?.gitRef).toBe(next.gitRef);
    await refreshProjectMemoryIndex(store, project.id, true);
    expect(read()).toEqual(rows);
  }, 90_000);

  it('indexes task, finished conversation, commit and tracked code with provenance and survives restart', async () => {
    const { file, store, project, card, session } = fixture();
    const status = await refreshProjectMemoryIndex(store, project.id);
    expect(status.state).toBe('ready');
    expect(status.localTaskComparison).toBe(true);
    expect(status.counts).toMatchObject({ task: 1, conversation: 1, commit: 1 });
    expect(status.counts.code).toBeGreaterThan(0);
    expect(status.codeFilesSeen).toBe(1);
    expect(projectMemoryMapSources(store, project.id)).toEqual({
      gitRef: status.gitRef,
      headCommit: expect.objectContaining({ sourceId: status.gitRef, title: 'Initial relay implementation' }),
      codeFiles: [{ path: 'src/relay.ts', sourceId: 'src/relay.ts#1', updatedAt: expect.any(String) }],
      totalCodeFiles: 1,
    });
    const relay = searchProjectMemoryIndex(store, { projectId: project.id, query: 'relay' });
    expect(relay.hits.some((hit) => hit.kind === 'task' && hit.cardId === card.id)).toBe(true);
    expect(relay.hits.some((hit) => hit.kind === 'commit' && hit.gitRef === status.gitRef)).toBe(true);
    expect(relay.hits.some((hit) => hit.kind === 'code' && hit.path === 'src/relay.ts')).toBe(true);
    const codeHit = relay.hits.find((hit) => hit.kind === 'code')!;
    expect(readProjectMemorySource(store, { projectId: project.id, kind: 'code', sourceId: codeHit.sourceId })).toMatchObject({ body: expect.stringContaining('relayMarker'), gitRef: status.gitRef, path: 'src/relay.ts' });
    expect(searchProjectMemoryIndex(store, { projectId: project.id, query: 'handshake', kind: 'conversation' }).hits[0]?.sessionId).toBe(session.id);
    expect(searchProjectMemoryIndex(store, { projectId: project.id, query: 'excludedFixture' }).hits).toEqual([]);
    store.close();
    const reopened = new StudioStore(file);
    stores.push(reopened);
    expect(searchProjectMemoryIndex(reopened, { projectId: project.id, query: 'relay' }).hits.some((hit) => hit.kind === 'code')).toBe(true);
    expect(projectMemoryMapSources(reopened, project.id).codeFiles.map((item) => item.path)).toEqual(['src/relay.ts']);
    expect((await refreshProjectMemoryIndex(reopened, project.id)).gitRef).toBe(status.gitRef);
    reopened.close();
  });

  it('shows what came of a run instead of the words Branchloom asked for', () => {
    const { store, project, card } = fixture(false);
    const run = (output: string, extra: (id: string) => void = () => undefined) => {
      const { id } = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id });
      store.appendOutput(id, output);
      store.finishSession(id, 'exited', 0);
      extra(id);
      return id;
    };
    const task = 'Work on this card in the current\r\nproject folder.\r\n\r\nTask: Review relay\r\n';
    const answer = 'Relay answers again.\r\n\r\nHandoff\r\nNew: The relay repeats a lost signal.\r\nChecked: npm test, 12 passed\r\nOpen:\r\n[JARVIS_STEP_DONE]\r\n';
    const printed = run(answer);
    const noted = run(task + 'Thinking…', id => store.db.prepare('INSERT INTO run_handoffs (session_id, notes_json, received_at) VALUES (?, ?, ?)')
      .run(id, JSON.stringify({ new: 'The relay repeats a lost signal.', use: '', checked: 'npm test', open: '' }), '2026-12-24T10:00:00.000Z'));
    const reported = run(task + 'Thinking…', id => store.db.prepare('INSERT INTO session_local_reports (session_id, message) VALUES (?, ?)')
      .run(id, 'The lamp blinks twice.\n[JARVIS_STEP_DONE]'));
    const typed = run(task + 'Thinking…');
    const shown = (query: string) => Object.fromEntries(searchProjectMemoryIndex(store, { projectId: project.id, query, kind: 'conversation' }).hits
      .map(hit => [hit.sessionId, hit.snippet]));
    expect(shown('')).toMatchObject({ [printed]: 'Relay answers again. · The relay repeats a lost signal. · npm test, 12 passed',
      [noted]: 'The relay repeats a lost signal.', [reported]: 'The lamp blinks twice.', [typed]: '' });
    // A search still finds the run by its words. The cut around the hit may lie inside a marker.
    for (const query of ['passed', 'jarvis', 'relay']) expect(shown(query)[printed], query).not.toMatch(/JARVIS|STEP|DONE|Handoff|Checked:|New:/);
    store.close();
  });

  it('updates changed sources, drops removed tasks and rejects cross-project queries', async () => {
    const { root, projectPath, store, project, card } = fixture();
    await refreshProjectMemoryIndex(store, project.id);
    store.updateCard({ id: card.id, title: 'Review transport bridge', description: 'Updated card content' });
    await refreshProjectMemoryIndex(store, project.id);
    expect(searchProjectMemoryIndex(store, { projectId: project.id, query: 'transport', kind: 'task' }).hits[0]?.cardId).toBe(card.id);
    writeFileSync(join(projectPath, 'src', 'relay.ts'), "export const freshSignal = 'signal beta';\n");
    commit(projectPath, 'Replace relay with fresh signal');
    const updated = await refreshProjectMemoryIndex(store, project.id);
    expect(updated.gitRef).not.toBeNull();
    expect(searchProjectMemoryIndex(store, { projectId: project.id, query: 'relayMarker', kind: 'code' }).hits).toEqual([]);
    expect(searchProjectMemoryIndex(store, { projectId: project.id, query: 'freshSignal', kind: 'code' }).hits).toHaveLength(1);
    store.db.prepare('DELETE FROM cards WHERE id = ?').run(card.id);
    await refreshProjectMemoryIndex(store, project.id);
    expect(searchProjectMemoryIndex(store, { projectId: project.id, query: 'transport', kind: 'task' }).hits).toEqual([]);
    const otherPath = join(root, 'other');
    mkdirSync(otherPath);
    const other = store.createProject({ name: 'Other', path: otherPath });
    expect(searchProjectMemoryIndex(store, { projectId: other.id, query: 'freshSignal' }).hits).toEqual([]);
    expect(readProjectMemorySource(store, { projectId: other.id, kind: 'code', sourceId: 'src/relay.ts#1' })).toBeNull();
    expect(projectMemoryMapSources(store, other.id).codeFiles).toEqual([]);
    expect(() => searchProjectMemoryIndex(store, { projectId: 'invalid', query: 'signal' })).toThrow();
    expect(() => projectMemoryMapSources(store, 'invalid')).toThrow();
    store.close();
  });

  it('keeps task and conversation recall when Git is unavailable and validates search input', async () => {
    const { store, project, session } = fixture(false);
    const status = await refreshProjectMemoryIndex(store, project.id);
    expect(status.state).toBe('git-unavailable');
    expect(status.localTaskComparison).toBe(true);
    expect(status.counts).toMatchObject({ task: 1, conversation: 1, commit: 0, code: 0 });
    expect(projectMemoryMapSources(store, project.id)).toEqual({ gitRef: null, headCommit: null, codeFiles: [], totalCodeFiles: 0 });
    expect(searchProjectMemoryIndex(store, { projectId: project.id, query: 'handshake' }).hits[0]?.sessionId).toBe(session.id);
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM sessions').get()).toMatchObject({ count: 1 });
    expect(() => searchProjectMemoryIndex(store, { projectId: project.id, query: 'x'.repeat(161) })).toThrow('160 Zeichen');
    expect(() => searchProjectMemoryIndex(store, { projectId: project.id, query: 'signal', kind: 'invalid' as 'task' })).toThrow('Ungültige Quelle');
    store.close();
  });

  it('shows readable task excerpts without raw default metadata', async () => {
    const { store, project, card } = fixture(false);
    store.updateCard({ id: card.id, description: '', priority: 'none', labels: [] });
    await refreshProjectMemoryIndex(store, project.id);
    expect(searchProjectMemoryIndex(store, { projectId: project.id, query: '', kind: 'task' }).hits[0]?.snippet).toBe('');
    store.updateCard({ id: card.id, priority: 'high', labels: ['backend'] });
    await refreshProjectMemoryIndex(store, project.id);
    expect(searchProjectMemoryIndex(store, { projectId: project.id, query: '', kind: 'task' }).hits[0]?.snippet).toBe('Priorität: high Labels: backend');
    store.close();
  });

  it('limits a project inside a monorepo to its own commits and code', async () => {
    const { projectPath, store } = fixture();
    const childPath = join(projectPath, 'child');
    mkdirSync(childPath);
    writeFileSync(join(childPath, 'child.ts'), "export const childOnly = 'child topic';\n");
    commit(projectPath, 'Implement child topic');
    writeFileSync(join(projectPath, 'src', 'relay.ts'), "export const siblingOnly = 'sibling topic';\n");
    commit(projectPath, 'Implement sibling topic');
    const child = store.createProject({ name: 'Child', path: childPath });
    const status = await refreshProjectMemoryIndex(store, child.id);
    expect(status.counts.commit).toBe(1);
    expect(status.codeFilesSeen).toBe(1);
    expect(store.db.prepare('SELECT project_prefix FROM project_memory_index_state WHERE project_id = ?').get(child.id)).toMatchObject({ project_prefix: 'child/' });
    expect(projectMemoryMapSources(store, child.id).codeFiles.map((file) => file.path)).toEqual(['child.ts']);
    expect(searchProjectMemoryIndex(store, { projectId: child.id, query: 'childOnly', kind: 'code' }).hits).toHaveLength(1);
    expect(searchProjectMemoryIndex(store, { projectId: child.id, query: 'siblingOnly' }).hits).toEqual([]);
    expect(searchProjectMemoryIndex(store, { projectId: child.id, query: 'sibling topic', kind: 'commit' }).hits).toEqual([]);
    store.close();
  });

  it('prefers local main commits ahead of an unchanged remote tracking ref', async () => {
    const { projectPath, store, project } = fixture();
    git(projectPath, 'branch', '-M', 'main');
    const remoteCommit = git(projectPath, 'rev-parse', 'HEAD').trim();
    git(projectPath, 'update-ref', 'refs/remotes/origin/main', remoteCommit);
    expect((await refreshProjectMemoryIndex(store, project.id)).gitRef).toBe(remoteCommit);
    writeFileSync(join(projectPath, 'src', 'relay.ts'), "export const localAhead = 'new local source';\n");
    commit(projectPath, 'Add local-ahead source');
    const localCommit = git(projectPath, 'rev-parse', 'HEAD').trim();
    expect(git(projectPath, 'rev-parse', 'refs/remotes/origin/main').trim()).toBe(remoteCommit);
    const updated = await refreshProjectMemoryIndex(store, project.id);
    expect(updated.gitRef).toBe(localCommit);
    expect(searchProjectMemoryIndex(store, { projectId: project.id, query: 'localAhead', kind: 'code' }).hits).toHaveLength(1);
    store.close();
  });

  it('retries a partial scan and allows an explicit rescan of an unchanged ready ref', async () => {
    const { projectPath, store, project } = fixture();
    writeFileSync(join(projectPath, 'src', 'relay.ts'), Array.from({ length: 450 }, (_, line) => `export const row${line} = 'bounded source';`).join('\n'));
    commit(projectPath, 'Add long bounded source');
    const partial = await refreshProjectMemoryIndex(store, project.id);
    expect(partial.state).toBe('partial');
    expect(partial.counts.code).toBe(4);
    store.db.prepare("DELETE FROM project_memory_sources WHERE project_id = ? AND kind = 'code' AND source_id = ?").run(project.id, 'src/relay.ts#1');
    expect((await refreshProjectMemoryIndex(store, project.id)).counts.code).toBe(4);

    writeFileSync(join(projectPath, 'src', 'relay.ts'), "export const stableSource = 'ready source';\n");
    commit(projectPath, 'Shorten bounded source');
    const ready = await refreshProjectMemoryIndex(store, project.id);
    expect(ready.state).toBe('ready');
    store.db.prepare("DELETE FROM project_memory_sources WHERE project_id = ? AND kind = 'code'").run(project.id);
    expect((await refreshProjectMemoryIndex(store, project.id)).counts.code).toBe(0);
    const restored = await refreshProjectMemoryIndex(store, project.id, true);
    expect(restored.gitRef).toBe(ready.gitRef);
    expect(restored.counts.code).toBe(1);
    expect(searchProjectMemoryIndex(store, { projectId: project.id, query: 'stableSource', kind: 'code' }).hits).toHaveLength(1);
    const automatic = refreshProjectMemoryIndex(store, project.id);
    const removeAfterAutomatic = automatic.then(() => {
      store.db.prepare("DELETE FROM project_memory_sources WHERE project_id = ? AND kind = 'code'").run(project.id);
    });
    const queuedManual = refreshProjectMemoryIndex(store, project.id, true);
    await removeAfterAutomatic;
    expect((await queuedManual).counts.code).toBe(1);
    store.close();
  });
});

it('ignores a foreign Git environment and scopes special directory names literally for code and history', async () => {
  const { projectPath, store } = fixture();
  const foreign = fixture();
  const literal = join(projectPath, 'bundle[ab]');
  mkdirSync(literal);
  writeFileSync(join(literal, 'focus.ts'), 'const correctScope = true;');
  commit(projectPath, 'Keep literal path');
  mkdirSync(join(projectPath, 'bundlea'));
  writeFileSync(join(projectPath, 'bundlea', 'other.ts'), 'const wrongScope = true;');
  commit(projectPath, 'SiblingOnly');
  const current = store.createProject({ name: 'Literal', path: literal });
  const expected = git(projectPath, 'rev-parse', 'HEAD').trim();
  vi.stubEnv('GIT_DIR', join(foreign.projectPath, '.git'));
  vi.stubEnv('GIT_WORK_TREE', foreign.projectPath);
  vi.stubEnv('GIT_GLOB_PATHSPECS', '1');
  const state = await refreshProjectMemoryIndex(store, current.id);
  expect(state).toMatchObject({ state: 'ready', gitRef: expected, counts: { code: 1, commit: 1 } });
  const titles = searchProjectMemoryIndex(store, { projectId: current.id, query: '' }).hits.map(h => h.title);
  expect(titles).toContain('Keep literal path');
  expect(titles.join(' ')).not.toContain('SiblingOnly');
  expect(projectMemoryMapSources(store, current.id).codeFiles.map(f => f.path)).toEqual(['focus.ts']);
}, 30_000);

it('discards an old project prefix at the same commit, including cached metadata and direct reads', async () => {
  const { projectPath, store } = fixture();
  for (const dir of ['app-a', 'app-b']) {
    mkdirSync(join(projectPath, dir));
    writeFileSync(join(projectPath, dir, 'index.ts'), 'export const value = "' + dir + '";');
    commit(projectPath, 'Create ' + dir);
  }
  const { id } = store.createProject({ name: 'Selected', path: join(projectPath, 'app-a') });
  const first = await refreshProjectMemoryIndex(store, id);
  const old = projectMemoryMapSources(store, id).codeFiles[0]!;
  expect(old.sourceId).toContain('app-a/');
  store.db.prepare('UPDATE projects SET path=? WHERE id=?').run(join(projectPath, 'app-b'), id);
  expect(projectMemoryIndexStatus(store, id)).toMatchObject({ state: 'idle', localTaskComparison: true });
  expect(projectMemoryMapSources(store, id).codeFiles).toEqual([]);
  expect(searchProjectMemoryIndex(store, { projectId: id, query: 'value' }).hits).toEqual([]);
  expect(readProjectMemorySource(store, { projectId: id, kind: 'code', sourceId: old.sourceId })).toBeNull();
  const changed = await refreshProjectMemoryIndex(store, id);
  expect(changed.gitRef).toBe(first.gitRef);
  expect(projectMemoryMapSources(store, id).codeFiles[0]!.sourceId).toContain('app-b/');
  store.db.prepare('UPDATE project_memory_index_state SET scope_verified=0 WHERE project_id=?').run(id);
  createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: id, ownerName: 'Owner' });
  expect(projectMemoryIndexStatus(store, id)).toMatchObject({ state: 'idle', localTaskComparison: false });
  expect(searchProjectMemoryIndex(store, { projectId: id, query: '' }).hits).toEqual([]);
  expect((await refreshProjectMemoryIndex(store, id)).counts.code).toBe(1);
}, 30_000);

it('refreshes the timestamp of a moved task even when its searchable text is unchanged', async () => {
  const { project, store, card } = fixture(false);
  const oldTime = '2025-01-02T03:04:05.000Z';
  store.db.prepare('UPDATE cards SET updated_at=? WHERE id=?').run(oldTime, card.id);
  await refreshProjectMemoryIndex(store, project.id);
  const search = (query: string) => searchProjectMemoryIndex(store, { projectId: project.id, kind: 'task', query }).hits;
  expect(search('')).toMatchObject([{ sourceId: card.id, updatedAt: oldTime }]);
  const columnId = store.snapshot(project.id).columns[1]!.id;
  const moved = store.moveCard({ id: card.id, columnId });
  expect(moved.updatedAt).not.toBe(oldTime);
  await refreshProjectMemoryIndex(store, project.id);
  for (const query of ['', 'relay']) {
    expect(search(query)).toMatchObject([{ sourceId: card.id, title: card.title, updatedAt: moved.updatedAt }]);
  }
});

it('marks a newly archived card and its previous sessions even before a reindex', async () => {
  const { project, store, card } = fixture(false);
  await refreshProjectMemoryIndex(store, project.id);
  store.db.prepare('UPDATE cards SET archived_at=? WHERE id=?').run(new Date().toISOString(), card.id);
  const hits = searchProjectMemoryIndex(store, { projectId: project.id, query: '' }).hits;
  expect(hits.map(item => item.kind).sort()).toEqual(['conversation', 'task']);
  expect(hits.every(hit => hit.archived === true)).toBe(true);
});

describe('local active task comparison', () => {
  const options = { kind: 'task', query: '', activeTasksOnly: true } as const;

  it('flags only the comparison excerpts that cannot be sent to a local model', () => {
    const { store, project, card } = fixture(false);
    const projectId = project.id;
    const add = (title: string, description: string) => {
      const { id } = store.createCard({ projectId, columnId: card.columnId, title });
      store.updateCard({ id, description });
      return id;
    };
    const link = add('References', 'Read https://example.invalid/guide');
    const path = add('Edit src/sample.ts', 'Review the sample');
    const privateText = add('Test configuration', 'api_key=' + 'x'.repeat(28));
    const safe = add('Update references', 'Please read the guide');
    syncTasks(store, projectId);

    const comparison = () => searchProjectMemoryIndex(store, { ...options, projectId }).hits;
    const blocked = () => comparison().filter(hit => hit.comparisonBlocked).map(hit => hit.cardId);
    expect(comparison()).toHaveLength(5);
    expect(blocked().sort()).toEqual([link, path, privateText].sort());
    expect(comparison().find(hit => hit.cardId === safe)).not.toHaveProperty('comparisonBlocked');
    const keyword = searchProjectMemoryIndex(store, { projectId, kind: 'task', query: 'guide' });
    expect(keyword.hits.find(hit => hit.cardId === link)).toMatchObject({ title: 'References' });
    expect(keyword.hits.every(hit => !('comparisonBlocked' in hit))).toBe(true);
    store.updateCard({ id: link, description: 'Read the guide' });
    syncTasks(store, projectId);
    expect(blocked().sort()).toEqual([path, privateText].sort());
  });

  it('filters 24 newer archived cards before limiting results and breaks ties by source ID', () => {
    const { store, project, card } = fixture(false);
    const projectId = project.id;
    const add = (title: string) => store.createCard({ projectId, columnId: card.columnId, title }).id;
    const tied = Array.from({ length: 24 }, (_, i) => add(`Active ${i}`));
    for (let i = 0; i < 24; i++) add(`Archived ${i}`);
    store.db.prepare(`UPDATE cards SET updated_at = CASE
      WHEN title LIKE 'Archived %' THEN '2025-01-03T00:00:00Z'
      WHEN id = ? THEN '2025-01-02T00:00:00Z'
      ELSE '2025-01-01T00:00:00Z' END WHERE project_id = ?`).run(card.id, projectId);
    syncTasks(store, projectId);
    store.db.prepare("UPDATE cards SET archived_at = updated_at WHERE project_id = ? AND title LIKE 'Archived %'").run(projectId);

    const comparison = searchProjectMemoryIndex(store, { projectId, ...options });
    expect(comparison.hits.map(hit => hit.cardId)).toEqual([card.id, ...tied.sort().slice(0, 23)]);
    expect(comparison.hits.every(hit => hit.kind === 'task' && !hit.archived)).toBe(true);
    for (const query of ['', 'Archived']) {
      const { hits } = searchProjectMemoryIndex(store, { projectId, kind: 'task', query });
      expect(hits).toHaveLength(24);
      expect(hits.every(hit => hit.archived)).toBe(true);
    }
  });

  it('checks current card ownership, deletion and trash markers even with stale index rows', () => {
    const { root, store, project, card } = fixture(false);
    const projectId = project.id;
    const add = (title: string) => store.createCard({ projectId, columnId: card.columnId, title }).id;
    const removed = add('Removed');
    const trashed = add('Trashed');
    const foreign = add('Other project');
    syncTasks(store, projectId);
    const path = join(root, 'other');
    mkdirSync(path);
    const other = store.createProject({ name: 'Other', path });
    const column = store.snapshot(other.id).columns[0]!;
    store.db.prepare('UPDATE cards SET project_id = ?, column_id = ? WHERE id = ?').run(other.id, column.id, foreign);
    syncTasks(store, other.id);
    store.db.prepare('DELETE FROM cards WHERE id = ?').run(removed);
    store.db.prepare('INSERT INTO local_card_trash (card_id, deleted_at, stamp, indexed) VALUES (?, ?, ?, 1)')
      .run(trashed, '2025-01-01T00:00:00Z', 'synthetic');

    const compare = (id: string) => searchProjectMemoryIndex(store, { projectId: id, ...options }).hits.map(hit => hit.cardId);
    expect(compare(projectId)).toEqual([card.id]);
    expect(compare(other.id)).toEqual([foreign]);
    expect(compare(projectId)).toEqual([card.id]);
  });

  it('rechecks the team link without reindexing and preserves ordinary searches', () => {
    const { store, project, card } = fixture(false);
    const projectId = project.id;
    syncTasks(store, projectId);
    const compare = () => searchProjectMemoryIndex(store, { projectId, ...options });
    expect(compare()).toMatchObject({ status: { localTaskComparison: true }, hits: [{ cardId: card.id }] });
    createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId, ownerName: 'Owner' });
    expect(compare()).toMatchObject({ status: { localTaskComparison: false }, hits: [] });
    expect(searchProjectMemoryIndex(store, { projectId, kind: 'task', query: 'relay' })).toMatchObject({
      status: { localTaskComparison: false }, hits: [{ cardId: card.id }],
    });
  });

  it('requires an explicitly empty task search', () => {
    const { store, project } = fixture(false);
    const projectId = project.id;
    for (const query of ['relay', ' ', 'x']) {
      expect(() => searchProjectMemoryIndex(store, { projectId, ...options, query })).toThrow('Kartenvergleich');
    }
    expect(() => searchProjectMemoryIndex(store, { projectId, query: '', activeTasksOnly: true })).toThrow('Kartenvergleich');
    expect(() => searchProjectMemoryIndex(store, { projectId, ...options, kind: 'all' })).toThrow('Kartenvergleich');
  });
});
