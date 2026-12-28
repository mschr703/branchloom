import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { BlockDesk, blockNameFrom, type BlockDeskParts } from '../../src/main/block-desk';
import { buildingBlocks } from '../../src/main/building-blocks';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { removeFolder } from '../../src/main/remove-folder';
import { DeviceExtensions } from '../../src/main/extensions';
import { setProjectStudio } from '../../src/main/roblox-studio';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { TeamAdoptions } from '../../src/main/team-adoptions';
import { cardFolders, removeCardFolder } from '../../src/main/worktree-removal';
import type { BlockDraft } from '../../src/shared/building-blocks';
import { studioObjects } from './studio-objects-stand-in';

const token = 'ghp_' + 'a1B2'.repeat(9);
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-block-desk-')), repo = join(root, 'repo'), other = join(root, 'other');
  for (const folder of [repo, other, join(root, 'data')]) mkdirSync(folder);
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', windowsHide: true }).trim();
  const put = (cwd: string, files: Record<string, string | Buffer>) => { for (const [name, content] of Object.entries(files)) { mkdirSync(join(cwd, name, '..'), { recursive: true }); writeFileSync(join(cwd, name), content); } };
  const commit = (cwd: string) => { git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', 'change'); };
  git(repo, 'init', '-q', '-b', 'main'); git(repo, 'config', 'core.autocrlf', 'false');
  put(repo, { 'app.ts': 'one\n', 'old.ts': 'old\n' }); commit(repo);
  const store = new StudioStore(join(root, 'data', 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'Synthetic shop', path: repo }), second = store.createProject({ name: 'Next one', path: other }), columnId = store.snapshot(project.id).columns[0]!.id;
  const card = store.createCard({ projectId: project.id, columnId, title: 'Shop mit Warenkorb bauen' }), game = studioObjects({ selected: [], storage: [] });
  const board = vi.fn(async ({ projectId }: { projectId: string }) => ({
    columns: store.snapshot(projectId).columns.map(({ id, name, autoStart }) => ({ id, name, startsAgent: autoStart })),
    queueState: store.projectQueue(projectId).state,
  }));
  const parts = { store, extensions: new DeviceExtensions(store), remote: { board, createCard: vi.fn(async () => ({ cardId: randomUUID() })) }, studio: { read: vi.fn(async (_id: string, work: (run: typeof game.run) => Promise<unknown>) => work(game.run)) },
    choose: vi.fn(async (): Promise<string[] | null> => null), checkout: vi.fn(async (): Promise<string | null> => other), boardChanged: vi.fn() };
  const desk = new BlockDesk(parts as unknown as BlockDeskParts);
  const open = async (cardId?: string) => (await desk.collect({ action: 'open', place: { projectId: project.id }, ...(cardId && { cardId }) }))!;
  const pick = async (action: 'files' | 'folder', chosen: string[]) => { const draft = await open(); parts.choose.mockResolvedValueOnce(chosen); return (await desk.collect({ action, draftId: draft.id }))!; };
  return { root, repo, other, git, put, commit, store, project, second, columnId, card, game, parts, desk, open, pick };
}
/** One run of a simulated agent in the folder of the card, with the same receipts as a real one. */
async function run({ store, card, commit }: ReturnType<typeof fixture>, cwd: string, work: () => void) {
  const session = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id, worktreePath: cwd }), at = new Date().toISOString();
  recordSessionLaunch(store, { sessionId: session.id, agentName: 'Synthetic', agentKind: 'codex', mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'], promptDelivery: 'argv', git: captureRunGit(cwd, 'card-worktree') });
  work(); commit(cwd);
  store.finishSession(session.id, 'exited', 0);
  await recordSessionGitResult(store, session.id, cwd);
  store.db.prepare("INSERT OR REPLACE INTO session_finalizations(session_id, process_exited_at, process_exit_code, git_capture_state, git_capture_finished_at) VALUES (?, ?, 0, 'captured', ?)").run(session.id, at, at);
}
const short = (draft: BlockDraft) => draft.files.map(({ path, source, refused, removed }) => [path, source, refused ?? removed]);

it('makes a name out of the title of a task', () => {
  expect(['Shop mit Warenkorb bauen', 'Eine Kasse einbauen', 'Türen', 'Build a login page', 'Der „alte“ Shop', 'x'.repeat(30) + ' ' + 'y'.repeat(50), 'bauen'].map(blockNameFrom))
    .toEqual(['Shop mit Warenkorb', 'Kasse', 'Türen', 'Login page', 'Alte Shop', 'X' + 'x'.repeat(29), 'Bauen']);
});

it('offers what the card made, with everything private already taken out', async () => {
  const f = fixture(), { path } = ensureCardWorktree(f.store, f.card.id);
  f.put(path, { 'app.ts': 'one\ntwo\n', 'shop/shop.ts': `const key = "${token}";\n`, '.env': `KEY=${token}\n`, 'shop/logo.png': Buffer.from([137, 80, 0, 1]) }); rmSync(join(path, 'old.ts')); f.commit(path);
  const draft = await f.open(f.card.id);
  expect(draft).toMatchObject({ name: 'Shop mit Warenkorb', from: 'Synthetic shop', about: '', game: null, studio: null });
  expect(short(draft)).toEqual([['.env', 'new', 'secret-file'], ['app.ts', 'changed', undefined], ['shop/logo.png', 'new', undefined], ['shop/shop.ts', 'new', 1]]);
  expect(JSON.stringify(draft)).not.toContain(token);
  expect(f.desk.file({ draftId: draft.id, path: 'shop/shop.ts' })).toEqual({ text: 'const key = "[removed]";\n', cut: false });
  expect(f.desk.file({ draftId: draft.id, path: 'shop/logo.png' })).toEqual({ picture: 'data:image/png;base64,iVAAAQ==' });
  expect(() => f.desk.file({ draftId: draft.id, path: '.env' })).toThrow('lässt sich nicht zeigen');
  // A blocked file cannot be saved, not even by asking for it.
  expect(() => f.desk.save({ draftId: draft.id, name: 'Shop', about: '', paths: ['.env', 'shop/shop.ts'] })).toThrow('nicht mehr offen');
  const answer = f.desk.save({ draftId: draft.id, name: 'Shop', about: 'Mit Kasse.', paths: ['shop/shop.ts', 'shop/logo.png'] });
  expect(answer).toMatchObject({ saved: { name: 'Shop', files: 2, from: 'Synthetic shop' } });
  const { id } = f.desk.list()[0]!;
  expect(f.desk.details(id).list.map(file => file.path)).toEqual(['shop/logo.png', 'shop/shop.ts']);
  expect(f.desk.file({ blockId: id, path: 'shop/shop.ts' })).toEqual({ text: 'const key = "[removed]";\n', cut: false });
  // Saved is saved: the same selection does not go twice.
  expect(() => f.desk.save({ draftId: draft.id, name: 'Shop 2', about: '', paths: ['shop/shop.ts'] })).toThrow('nicht mehr offen');
});

it('takes the work as it stands in the project once it was taken over', async () => {
  const f = fixture(), { path } = ensureCardWorktree(f.store, f.card.id);
  await run(f, path, () => f.put(path, { 'shop.ts': 'first\n', 'gone.ts': 'x' }));
  expect(f.desk.file({ draftId: (await f.open(f.card.id)).id, path: 'shop.ts' })).toEqual({ text: 'first\n', cut: false });
  f.git(f.repo, 'merge', '-q', '--ff-only', f.git(path, 'rev-parse', 'HEAD'));
  f.put(f.repo, { 'shop.ts': 'better\n' }); rmSync(join(f.repo, 'gone.ts'));
  const draft = await f.open(f.card.id);
  expect(short(draft)).toEqual([['shop.ts', 'new', undefined]]);
  expect(f.desk.file({ draftId: draft.id, path: 'shop.ts' })).toEqual({ text: 'better\n', cut: false });
});

it('still finds the work of a card whose folder was cleaned up', async () => {
  const f = fixture(), { path } = ensureCardWorktree(f.store, f.card.id);
  await run(f, path, () => f.put(path, { 'shop.ts': 'first\n' }));
  f.git(f.repo, 'merge', '-q', '--ff-only', f.git(path, 'rev-parse', 'HEAD'));
  const offer = (await cardFolders(f.store, f.project.id)).folders.find(({ cardId }) => cardId === f.card.id)!;
  expect(await removeCardFolder(f.store, { projectId: f.project.id, cardId: f.card.id, token: offer.token!, confirmed: true })).toBe('removed');
  const draft = await f.open(f.card.id);
  expect(f.desk.file({ draftId: draft.id, path: 'shop.ts' })).toEqual({ text: 'first\n', cut: false });
});

it('offers what the results of a team card brought into the folder of the owner', async () => {
  const f = fixture(), team = { workspaceId: randomUUID(), expectedMemberId: randomUUID() }, projectId = randomUUID(), cardId = randomUUID(), adoptions = new TeamAdoptions(f.store.db);
  const adopt = (card: string, files: Record<string, string>) => {
    const before = f.git(f.repo, 'rev-parse', 'HEAD');
    f.put(f.repo, files); f.commit(f.repo);
    const after = f.git(f.repo, 'rev-parse', 'HEAD');
    adoptions.entered({ workspaceId: team.workspaceId, projectId, cardId: card, transferId: randomUUID() }, after, f.repo, 'main', [before, after]);
  };
  adopt(cardId, { 'shop.ts': `const token = "${token}";\n`, 'app.ts': 'two\n' }); adopt(randomUUID(), { 'other.ts': 'x' }); adopt(cardId, { 'shop.ts': 'second\n' });
  const open = (more = {}) => f.desk.collect({ action: 'open', place: { projectId, team }, cardId, title: 'Shop bauen', project: 'Synthetic cloud', ...more });
  const draft = (await open())!;
  expect(draft).toMatchObject({ name: 'Shop', from: 'Synthetic cloud' });
  expect(short(draft)).toEqual([['app.ts', 'changed', undefined], ['shop.ts', 'new', undefined]]);
  expect(f.desk.file({ draftId: draft.id, path: 'shop.ts' })).toEqual({ text: 'second\n', cut: false });
  // Another device adopted it, so there is nothing to show here. The person can still choose files.
  expect(await open({ cardId: randomUUID() })).toMatchObject({ name: 'Shop', files: [] });
});

it('says when the work of a card is in the game', async () => {
  const f = fixture();
  expect(await f.open(f.card.id)).toMatchObject({ files: [], studio: null });
  setProjectStudio(f.store.db, { projectId: f.project.id, shared: false, place: { key: 'place:4711', name: 'Synthetic Garden' } });
  const denied = await f.open(f.card.id);
  expect(denied.studio).toBeNull();
  expect(denied.inGame).toBeUndefined();
  await expect(f.desk.collect({ action: 'studio', draftId: denied.id })).rejects.toThrow('Studio Models');
  expect(f.parts.studio.read).not.toHaveBeenCalled();
  f.parts.extensions.change({ id: 'studio-models', version: '1.0.0', action: 'install' });
  const draft = await f.open(f.card.id);
  expect(draft).toMatchObject({ files: [], studio: 'Synthetic Garden', inGame: true });
  f.game.game.selected = [{ parent: 'Workspace', object: { name: 'Door', className: 'Model', children: [{ name: 'Open', className: 'Script', source: 'print(1)' }] } }];
  expect(short((await f.desk.collect({ action: 'studio', draftId: draft.id }))!)).toEqual([['Roblox/Workspace/Door/Open.server.luau', 'game', undefined], ['Roblox/Aufbau.txt', 'game', undefined], ['Roblox/Objekte.rbxm', 'game', undefined]]);
  // Another look replaces the first one.
  f.game.game.selected = [{ parent: 'Workspace', object: { name: 'Gate', className: 'Part' } }];
  const again = (await f.desk.collect({ action: 'studio', draftId: draft.id }))!;
  expect(short(again)).toEqual([['Roblox/Aufbau.txt', 'game', undefined], ['Roblox/Objekte.rbxm', 'game', undefined]]);
  // Nothing selected is no reason to lose what is already there.
  f.game.game.selected = [];
  await expect(f.desk.collect({ action: 'studio', draftId: draft.id })).rejects.toThrow('ist nichts ausgewählt');
  f.parts.extensions.change({ id: 'studio-models', version: '1.0.0', action: 'remove' });
  expect(await f.desk.collect({ action: 'refresh', draftId: draft.id })).toMatchObject({ studio: null, files: again.files });
  await expect(f.desk.collect({ action: 'studio', draftId: draft.id })).rejects.toThrow('Studio Models');
  expect(f.desk.save({ draftId: draft.id, name: 'Tor', about: '', paths: again.files.map(({ path }) => path) })).toMatchObject({ saved: { game: { model: true, objects: 1, roots: [{ path: 'Workspace/Gate' }] } } });
});

it('takes chosen files and folders and leaves out what a computer makes by itself', async () => {
  const f = fixture();
  f.put(f.repo, { 'src/a.ts': 'a', 'src/deep/b.ts': 'b', 'src/node_modules/x/index.js': 'x', '.gitignore': 'src/ignored.ts\n', 'src/ignored.ts': 'x' });
  expect(short(await f.pick('folder', [join(f.repo, 'src')]))).toEqual([['src/a.ts', 'picked', undefined], ['src/deep/b.ts', 'picked', undefined]]);
  // Without Git, and from outside of the project.
  f.put(f.other, { 'kit/c.ts': 'c', 'kit/node_modules/y.js': 'y', 'kit/dist/z.js': 'z', 'kit/run.exe': 'MZ', 'kit/big.txt': 'x'.repeat(5 * 1024 * 1024 + 1) });
  expect(short(await f.pick('folder', [join(f.other, 'kit')]))).toEqual([['kit/big.txt', 'picked', 'too-large'], ['kit/c.ts', 'picked', undefined], ['kit/run.exe', 'picked', 'program']]);
  expect(short(await f.pick('files', [join(f.other, 'kit', 'c.ts'), join(f.repo, 'src', 'a.ts')]))).toEqual([['c.ts', 'picked', undefined], ['src/a.ts', 'picked', undefined]]);
  // A file that Git knows and that is gone.
  rmSync(join(f.repo, 'old.ts'));
  expect(short(await f.pick('folder', [f.repo])).map(([path]) => path)).not.toContain('old.ts');
});

it.skipIf(process.platform === 'win32')('follows no link out of the folder', async () => {
  const f = fixture();
  f.put(f.root, { 'private.txt': 'private' }); f.put(f.other, { 'kit/a.ts': 'a' }); symlinkSync(join(f.root, 'private.txt'), join(f.other, 'kit', 'link.txt')); symlinkSync(f.root, join(f.other, 'kit', 'all'));
  expect(short(await f.pick('folder', [join(f.other, 'kit')]))).toEqual([['kit/a.ts', 'picked', undefined], ['kit/all', 'picked', 'link'], ['kit/link.txt', 'picked', 'link']]);
});

it('forgets everything that was not saved', async () => {
  const f = fixture(), draft = await f.open();
  expect(await f.desk.collect({ action: 'files', draftId: draft.id })).toBeNull();
  // The window was closed while the person still chose files.
  f.parts.choose.mockImplementationOnce(async () => { await f.desk.collect({ action: 'close', draftId: draft.id }); return [join(f.repo, 'app.ts')]; });
  expect(await f.desk.collect({ action: 'files', draftId: draft.id })).toBeNull();
  for (const call of [{ action: 'files', draftId: draft.id }, { action: 'studio', draftId: draft.id }, { action: 'folder', draftId: 'other' }] as const) await expect(f.desk.collect(call)).rejects.toThrow('nicht mehr offen');
  expect(buildingBlocks(f.store.db)).toEqual([]);
});

it('asks before a name is used twice', async () => {
  const f = fixture(), first = await f.pick('files', [join(f.repo, 'app.ts')]);
  const { saved } = f.desk.save({ draftId: first.id, name: 'Shop', about: '', paths: ['app.ts'] }) as { saved: { id: string } };
  const second = await f.pick('files', [join(f.repo, 'old.ts')]), input = { draftId: second.id, name: 'shop', about: '', paths: ['old.ts'] };
  expect(f.desk.save(input)).toMatchObject({ taken: { id: saved.id, name: 'Shop' } });
  expect(f.desk.details(saved.id).list).toMatchObject([{ path: 'app.ts' }]);
  expect(f.desk.save({ ...input, replaces: saved.id })).toMatchObject({ saved: { id: saved.id, name: 'shop' } });
  expect(f.desk.details(saved.id).list).toMatchObject([{ path: 'old.ts' }]);
  expect(f.desk.change({ action: 'rename', id: saved.id, name: 'Laden', about: '' })).toMatchObject([{ name: 'Laden' }]);
  expect(f.desk.change({ action: 'delete', id: saved.id })).toEqual([]);
});

it('checks the queue again before creating a card for a block, locally and in a team', async () => {
  const f = fixture(), draft = await f.pick('files', [join(f.repo, 'app.ts')]);
  const { saved } = f.desk.save({ draftId: draft.id, name: 'Shop', about: '', paths: ['app.ts'] }) as { saved: { id: string } };
  const projectId = f.second.id, columnId = f.store.snapshot(projectId).columns[0]!.id;
  const input = { projectId, columnId, id: saved.id, title: 'Shop', description: 'Für das neue Projekt.', mutationId: randomUUID() };
  const team = { workspaceId: randomUUID(), expectedMemberId: randomUUID() };
  f.store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
  await expect(f.desk.use(input)).rejects.toThrow('Choose a manual column');
  await expect(f.desk.use({ ...input, team })).rejects.toThrow('Choose a manual column');
  expect(f.store.snapshot(projectId).cards).toEqual([]);
  expect(f.parts.boardChanged).not.toHaveBeenCalled();
  expect(f.parts.remote.board).toHaveBeenCalledWith({ projectId, ...team });
  expect(f.parts.remote.createCard).not.toHaveBeenCalled();
});

it('puts a card for the block into another project, here and in a team, and starts nothing', async () => {
  const f = fixture(), draft = await f.pick('files', [join(f.repo, 'app.ts')]), { saved } = f.desk.save({ draftId: draft.id, name: 'Shop', about: '', paths: ['app.ts'] }) as { saved: { id: string } };
  const columnId = f.store.snapshot(f.second.id).columns[0]!.id, input = { projectId: f.second.id, id: saved.id, columnId, title: '„Shop“ einbauen', description: 'Pass ihn an.', mutationId: randomUUID() };
  const { cardId } = await f.desk.use(input);
  expect(f.store.card(cardId)).toMatchObject({ projectId: f.second.id, columnId, title: '„Shop“ einbauen', description: 'Pass ihn an.' });
  expect(f.desk.card({ cardId, projectId: f.second.id })).toMatchObject({ given: [{ id: saved.id, named: false }] });
  expect(f.parts.boardChanged).toHaveBeenCalledWith(f.second.id);
  expect(f.store.snapshot(f.second.id).sessions ?? []).toEqual([]);
  const team = { workspaceId: randomUUID(), expectedMemberId: randomUUID() }, shared = await f.desk.use({ ...input, team });
  expect(f.parts.remote.createCard).toHaveBeenCalledWith({ workspaceId: team.workspaceId, projectId: f.second.id, expectedMemberId: team.expectedMemberId, columnId, title: input.title, mutationId: input.mutationId, details: { description: 'Pass ihn an.', priority: 'none' }, manualOnly: true }, false);
  // Nothing of the block itself goes to the server.
  expect(JSON.stringify(f.parts.remote.createCard.mock.calls)).not.toContain(saved.id);
  expect(f.desk.card({ cardId: shared.cardId, projectId: f.second.id, workspaceId: team.workspaceId })).toMatchObject({ given: [{ id: saved.id }] });
  expect(f.desk.card({ cardId: shared.cardId, projectId: f.second.id, workspaceId: team.workspaceId, change: { id: saved.id, on: false } })).toMatchObject({ given: [] });
  f.parts.remote.createCard.mockRejectedValueOnce(new Error('Offline.'));
  await expect(f.desk.use({ ...input, team })).rejects.toThrow('Offline.');
  await expect(f.desk.use({ ...input, id: randomUUID() })).rejects.toThrow('gibt es nicht mehr');
});
