import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { addCardContextReference, previewCardContextReference } from '../../src/main/card-context';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { projectFileLinks, readingHints } from '../../src/main/project-file-links';
import { cardReadingList, projectReadingList, requireCurrentContext } from '../../src/main/project-reading-list';
import { cardStartParts, composeStart, referencesPart } from '../../src/main/start-package';
import { StudioStore } from '../../src/main/store';
import { memberStartParts } from '../../src/main/team-start-package';
import { inspectBasis } from '../../src/main/worktree-basis';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.fsmonitor=false',
  '-c', 'user.name=Tester', '-c', 'user.email=test@example.invalid', ...args], { cwd, windowsHide: true, encoding: 'utf8' }).trim();

function write(folder: string, path: string, text: string) {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), text);
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-reading-'));
  const repo = join(root, 'repo');
  write(repo, 'src/menu.luau', 'local order = require(script.Parent.Parent.server.Order)\norder.coffee()\n');
  write(repo, 'server/Order.luau', 'local rules = require(script.Parent.Rules)\nfunction Order.coffee() end');
  write(repo, 'server/Rules.lua', 'return { minCoins = 3 }');
  write(repo, 'client/Counter.lua', 'local order = require("../server/Order")');
  write(repo, 'tests/Order.spec.luau', 'local order = require("../server/Order")');
  write(repo, 'world.project.json', '{"$path": "server/Rules.lua"}');
  write(repo, 'private/credentials.json', '{"test":"server/Order.luau"}');
  git(repo, 'init', '-q', '-b', 'main');
  const commit = () => { git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'Fixture'); return git(repo, 'rev-parse', 'HEAD'); };
  const at = commit();
  const store = new StudioStore(join(root, 'test.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const project = store.createProject({ name: 'Cafe', path: repo });
  const create = (title: string) => store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title });
  const card = create('Order coffee from the menu');
  const [ref] = addCardContextReference(store, { cardId: card.id, kind: 'file', target: 'src/menu.luau' });
  return { store, root, repo, commit, card, create, at, project, ref: ref! };
}

it('reads dependencies and callers from a sparse commit including Lua, tests and configuration without exposing text', () => {
  const { root, repo, store, card, ref, at } = fixture();
  expect(previewCardContextReference(store, { cardId: card.id, referenceId: ref.id })).toBeTruthy();
  const sparse = join(root, 'sparse');
  git(repo, 'worktree', 'add', '--detach', '--no-checkout', sparse, at);
  git(sparse, 'sparse-checkout', 'set', 'src');
  git(sparse, 'checkout', '-q', '--detach', at);
  expect(git(sparse, 'ls-files', '-t', 'server/Order.luau')).toContain('S server/Order.luau');
  const task = { area: '', labels: [], nextStep: '', criteria: [], larger: null, reasons: [], design: '', references: { entries: [ref.target], total: 1 } };
  const start = () => memberStartParts({ title: 'Order coffee', description: '', task, folder: { path: sparse, at } });
  const { text } = composeStart(start());
  for (const file of ['server/Order.luau', 'server/Rules.lua', 'tests/Order.spec.luau', 'client/Counter.lua', 'world.project.json']) expect(text).toContain(file);
  expect(text).toContain(at.slice(0, 12));
  expect(text).toContain('git show');
  expect(text).not.toMatch(/credentials|minCoins|require\(/);
  expect(composeStart(start(), ['references']).text).not.toMatch(/\.lua|git show/);
  expect(git(sparse, 'ls-files', '-t', 'server/Order.luau')).toContain('S server/Order.luau');
  const sub = projectReadingList({ path: join(repo, 'src'), at }, ['menu.luau'], 'coffee');
  expect(sub).not.toMatch(/server|Order\.luau/);
  expect(sub).toContain(at.slice(0, 12));
}, 90_000);

it('re-resolves both directions after a rename, deletion, new symbol and a branch switch', () => {
  const { repo, commit, at } = fixture();
  const read = (hash: string) => readingHints(projectFileLinks(repo, hash, ['src/menu.luau']), ['src/menu.luau'], '').hints.map(hint => hint.path);
  expect(read(at)).toContain('server/Rules.lua');
  renameSync(join(repo, 'server', 'Order.luau'), join(repo, 'server', 'Cart.luau'));
  rmSync(join(repo, 'server', 'Rules.lua'));
  write(repo, 'src/menu.luau', 'local cart = require(script.Parent.Parent.server.Cart)');
  write(repo, 'server/Cart.luau', 'function Cart.priceList() end');
  const next = commit();
  expect(read(next)).toEqual(['src/menu.luau', 'server/Cart.luau']);
  expect(readingHints(projectFileLinks(repo, next, []), [], 'priceList').hints[0]).toMatchObject({ path: 'server/Cart.luau', line: 1 });
  expect(readingHints(projectFileLinks(repo, next, []), [], 'coffee').hints).toEqual([]);
  git(repo, 'checkout', '-q', '--detach', at);
  expect(projectReadingList({ path: repo }, ['src/menu.luau'], '')).toContain('server/Order.luau');
}, 90_000);

it('isolates real overlapping and unrelated drafts from the shared revision and refreshes the hint after a save', async () => {
  const { repo, store, card, create, at } = fixture();
  const other = create('Other private title');
  const tree = ensureCardWorktree(store, other.id);
  const own = ensureCardWorktree(store, card.id);
  const session = store.createSession({ cardId: other.id, agentId: store.agents()[0]!.id, worktreePath: tree.path });
  const current = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id, worktreePath: own.path });
  const checkout = { path: own.path, ownFolder: true };
  const text = () => composeStart(cardStartParts(store, { cardId: card.id, checkout })).text;
  await Promise.all([
    writeFile(join(tree.path, 'server/Rules.lua'), 'return { unpublishedPrice = 72 }'),
    writeFile(join(tree.path, 'server/unrelated.luau'), 'local onlyHere = 42'),
    writeFile(join(own.path, 'server/Rules.lua'), 'return { temporaryPrice = 31 }'),
    writeFile(join(own.path, 'src/menu.luau'), 'local menu = require("../server/Rules")'),
  ]);
  const draft = text();
  expect(draft).toContain('Parallel draft on card ' + other.id.slice(0, 8));
  expect(draft).toContain(at.slice(0, 12));
  expect(draft).toContain('uncommitted changes');
  expect(draft).toContain('"server/Rules.lua" (dependency of "src/menu.luau":1)');
  expect(draft).not.toMatch(/unpublishedPrice|temporaryPrice|Other private|onlyHere|unrelated/);
  const approved = projectReadingList({ path: repo, at }, ['src/menu.luau'], '');
  expect(approved).toContain('"server/Order.luau" (dependency of "src/menu.luau":1)');
  expect(approved).not.toMatch(/uncommitted changes|Parallel draft/);
  write(tree.path, 'server/Rules.lua', 'return { minCoins = 3 }');
  expect(text()).not.toContain('Parallel draft');
  store.finishSession(session.id, 'exited', 0);
  store.finishSession(current.id, 'exited', 0);
  expect(cardReadingList(store, card, checkout, ['src/menu.luau'], '')).toContain('server/Order.luau');
}, 120_000);

it('keeps source warnings when trimming the list and respects explicit paths even after a failed handoff', () => {
  const { repo, at } = fixture();
  const view = projectFileLinks(repo, at, []);
  const withheld = new Set(['server/Order.luau']);
  const read = (files: string[], task: string) => readingHints(view, files, task, 10, withheld).hints.map(hint => hint.path);
  expect(read(['src/menu.luau'], 'coffee')).not.toContain('server/Order.luau');
  expect(read(['server/Order.luau'], '')).toContain('server/Order.luau');
  expect(read([], 'Review server/Order.luau')).toContain('server/Order.luau');
  const trimmed = referencesPart(['one', 'two'], 2, 'Parallel draft', 1).shorter!(1);
  expect(trimmed).toMatchObject({ count: 1, missing: 1, absent: 1 });
  expect(trimmed.text).toContain('Parallel draft');
  expect(trimmed.text).toContain('Some linked sources are unavailable');
  expect(trimmed.shorter!(0).text).toBe('');
}, 90_000);

it('keeps the project prefix inside an existing checkout even when Windows reports its short name', () => {
  const { repo, store, commit } = fixture();
  write(repo, 'nested project/start.lua', 'return require("./Base")');
  write(repo, 'nested project/Base.lua', 'return true');
  write(repo, 'nested project/Draft.lua', 'return false');
  write(repo, 'start.lua', 'return require("./WrongRoot")');
  write(repo, 'WrongRoot.lua', 'return false');
  commit();
  const projectId = store.createProject({ name: 'Nested', path: join(repo, 'nested project') }).id;
  const card = store.createCard({ title: 'Entry point', projectId, columnId: store.snapshot(projectId).columns[0]!.id });
  const own = ensureCardWorktree(store, card.id);
  write(own.cwd, 'start.lua', 'return require("./Draft")');
  const path = process.platform === 'win32'
    ? execFileSync('cmd.exe', ['/d', '/u', '/c', 'for %I in (.) do @echo %~fsI'],
      { cwd: own.path, windowsHide: true, encoding: 'utf16le' }).trim()
    : own.path;
  const text = cardReadingList(store, card, { path, ownFolder: true }, ['start.lua'], '');
  expect(text).toContain('"Draft.lua" (dependency of "start.lua":1)');
  expect(text).not.toMatch(/WrongRoot|Base\.lua|cannot be verified/);
}, 90_000);

it('blocks automatic integration on lost links and on changed interfaces even when Git sees no textual conflict', () => {
  const { repo, store, project, card, at, commit } = fixture();
  const session = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id });
  store.finishSession(session.id, 'exited', 0);
  store.db.prepare(`INSERT INTO session_run_evidence (session_id,agent_name,agent_kind,mode,profile_argument_count,sources_json,prompt_delivery,
    git_scope,git_head,git_checked_at,version_check,recorded_at) VALUES (?,'test','custom','one-shot',0,'[]','argv','card-worktree',?,?,'unchecked',?)`)
    .run(session.id, at, session.startedAt, session.startedAt);
  write(repo, 'server/Order.luau', 'function Order.buy() end');
  const target = commit();
  write(repo, 'src/menu.luau', 'local order = require("../server/Order")\norder.coffee()');
  const source = commit();
  expect(() => requireCurrentContext(store, card.id, source, target)).toThrow('changed during');
  store.db.prepare('UPDATE session_run_evidence SET git_head=? WHERE session_id=?').run(target, session.id);
  expect(() => requireCurrentContext(store, card.id, source, target)).not.toThrow();
  store.db.prepare(`INSERT INTO agent_questions (id, project_id, card_id, session_id, request_id, card_revision, question, asked_at, delivery)
    SELECT 'q',?,id,?,'r',content_revision,'Which price?',?,'open' FROM cards WHERE id=?`).run(project.id, session.id, session.startedAt, card.id);
  expect(() => requireCurrentContext(store, card.id, source, target)).toThrow('open question');
  // A label does not answer it.
  store.updateCard({ id: card.id, labels: ['later'] });
  expect(() => requireCurrentContext(store, card.id, source, target)).toThrow('open question');
  store.db.prepare("UPDATE agent_questions SET delivery='stale'").run();
  rmSync(join(repo, 'src/menu.luau'));
  expect(() => requireCurrentContext(store, card.id, source, target)).toThrow('unavailable');
}, 90_000);

it('marks a changed dependency of a linked file as relevant to the active card', async () => {
  const { repo, store, card, commit } = fixture();
  const own = ensureCardWorktree(store, card.id);
  const current = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id, worktreePath: own.path });
  write(repo, 'server/Order.luau', 'function Order.buy() end');
  write(repo, 'unrelated.lua', 'return {}');
  const head = commit();
  const { basis } = await inspectBasis(store, store.cardWorktree(card.id)!, head, '', Date.now() + 40_000, current.id);
  expect(basis).toMatchObject({ relevantCount: 1, changedCount: 2, changes: [
    { path: 'server/Order.luau', source: 'file', reference: 'src/menu.luau' },
    { path: 'unrelated.lua', source: null, reference: null },
  ] });
  store.finishSession(current.id, 'exited', 0);
}, 90_000);
