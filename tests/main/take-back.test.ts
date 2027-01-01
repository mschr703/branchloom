import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { joinDivergentIntegration } from '../../src/main/divergent-integration';
import { createCardSplit, previewCardSplit } from '../../src/main/card-split';
import { previewCardDiff } from '../../src/main/diff-review';
import { GitUploads } from '../../src/main/git-upload';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview, configuredScript, integrationEvidence, runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { advanceAutomaticIntegrations, approveIntegration, enqueueIntegration, integrationQueue, prepareIntegration, setIntegrationPolicy } from '../../src/main/integration-queue';
import { integrationResultFolder } from '../../src/main/integration-results';
import { reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { integrateResultBatch, previewResultBatch } from '../../src/main/result-batch';
import { runResults } from '../../src/main/run-results';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { lookAtTakeBack, recoverTakeBacks, takeBack, testTakeBack } from '../../src/main/take-back';
import { folderOccupied } from '../../src/main/without-change';
import { integrationResultsMarkdown } from '../../src/shared/integration-results';

// The longest one here asks Git more than 900 times. That takes half a minute alone on Windows, and much longer next to other work.
vi.setConfig({ testTimeout: 300_000 });
const cleanup: Array<() => void> = [];
afterEach(() => { vi.restoreAllMocks(); for (const run of cleanup.splice(0).reverse()) run(); });

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', ['-c', 'user.name=Branchloom Test', '-c', 'user.email=branchloom-test@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}
type Files = Record<string, string | Buffer | null>;

function setup(files: Files = { 'garden.txt': 'gate\npath\npond\n' }) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-take-back-')), repo = join(root, 'repo'), file = join(root, 'studio.sqlite');
  mkdirSync(repo);
  const write = (folder: string, changes: Files) => {
    for (const [name, body] of Object.entries(changes)) if (body === null) rmSync(join(folder, name)); else writeFileSync(join(folder, name), body);
  };
  const commit = (folder: string, changes: Files, title: string) => { write(folder, changes); git(folder, 'add', '--all'); git(folder, 'commit', '-qm', title); return git(folder, 'rev-parse', 'HEAD'); };
  git(repo, 'init', '-q', '--initial-branch=main');
  git(repo, 'config', 'core.autocrlf', 'false');
  commit(repo, files, 'Base');
  let store = new StudioStore(file);
  cleanup.push(() => { if (store.db.open) store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const projectId = store.createProject({ name: 'Garden', path: repo }).id;
  const agent = store.saveAgent({ name: 'Build', kind: 'custom', command: 'synthetic', args: ['--task={prompt}'], enabled: true, role: 'coding', model: null });
  const column = (name: string) => store.snapshot(projectId).columns.find(item => item.name === name)!.id;
  const card = (title: string, at = 'Executing') => store.createCard({ projectId, columnId: column(at), title }).id;
  /** A simulated agent worked in the folder of the card and committed. */
  const work = (cardId: string, ...steps: Files[]) => {
    const { path } = ensureCardWorktree(store, cardId), session = reserveCardSession(store, { cardId, agentId: agent.id, worktreePath: path });
    for (const changes of steps) commit(path, changes, 'Work');
    store.finishSession(session.id, 'exited', 0);
    return path;
  };
  /** What the app writes down about a run that ended, as if it had begun at `base`. */
  const recorded = async (cardId: string, base?: string) => {
    const session = store.latestSession(cardId)!, state = captureRunGit(session.worktreePath!, 'card-worktree');
    recordSessionLaunch(store, { sessionId: session.id, agentName: 'Build', agentKind: 'custom', mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
      sources: ['manual-prompt'], promptDelivery: 'argv', git: { ...state, head: base ?? state.head } });
    expect(await recordSessionGitResult(store, session.id, session.worktreePath!)).toBe(true);
    return session.id;
  };
  const adopt = async (cardId: string) => {
    enqueueIntegration(store, cardId);
    if (prepareIntegration(store, cardId).state === 'blocked') { joinDivergentIntegration(store, cardId); prepareIntegration(store, cardId); }
    attestIntegrationReview(store, { cardId, confirm: true });
    if (configuredScript(store, projectId)) await runIntegrationTest(store, cardId);
    return approveIntegration(store, { cardId, confirm: true, ...(integrationEvidence(store, cardId).untested && { withoutTest: true as const }) });
  };
  /** A new card with these changes that is in the project already. */
  const adopted = async (title: string, ...steps: Files[]) => { const id = card(title); work(id, ...steps); expect((await adopt(id)).state).toBe('integrated'); return id; };
  const look = (cardId: string) => lookAtTakeBack(store, { projectId, cardId });
  const undo = (cardId: string, more: Partial<Parameters<typeof takeBack>[1]> = {}, given: Parameters<typeof takeBack>[2] = {}) =>
    takeBack(store, { projectId, cardId, token: look(cardId)!.token, confirm: true, ...more }, given);
  const read = (name: string, folder = repo) => existsSync(join(folder, name)) ? readFileSync(join(folder, name), 'utf8') : null;
  return { get store() { return store; }, root, repo, projectId, agent, column, card, work, recorded, adopt, adopted, look, undo, read, write, commit,
    head: () => git(repo, 'rev-parse', 'HEAD'), tree: (name = 'HEAD') => git(repo, 'rev-parse', `${name}^{tree}`),
    status: () => git(repo, 'status', '--porcelain'),
    stage: (cardId: string) => store.column(store.card(cardId).columnId).name,
    shown: (cardId: string) => look(cardId)!.files.map(item => [item.path, item.status]),
    restart: () => { store.close(); store = new StudioStore(file); return store; } };
}

describe('taking an adopted result back', () => {
  it('shows what goes away and changes nothing by looking', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n', 'garden.txt': 'gate\npath\npond\nshed\n' });
    const before = [f.head(), f.status(), git(f.repo, 'show-ref')];
    expect(f.look(id)).toMatchObject({ way: 'back', branch: 'main', stop: null, earlier: false, test: null, untested: false, studio: false });
    expect(f.shown(id)).toEqual([['garden.txt', 'modified'], ['shed.txt', 'deleted']]);
    expect([f.head(), f.status(), git(f.repo, 'show-ref')]).toEqual(before);
  });

  it('is a new commit on top, so everybody who already has the result can follow', async () => {
    const f = setup(), base = f.tree(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' }, { 'garden.txt': 'gate\n' }), adopted = f.head();
    const colleague = join(f.root, 'colleague');
    git(f.root, 'clone', '-q', f.repo, colleague);
    const done = f.undo(id);
    expect(done).toEqual({ way: 'back', branch: 'main', commit: f.head(), column: 'Executing' });
    expect(git(f.repo, 'rev-parse', 'HEAD^')).toBe(adopted);
    expect(f.tree()).toBe(base);
    expect(f.status()).toBe('');
    expect(git(f.repo, 'log', '-1', '--format=%s')).toBe('Revert "Shed"');
    git(colleague, 'pull', '-q', '--ff-only');
    expect(git(colleague, 'rev-parse', 'HEAD^{tree}')).toBe(base);
  });

  it('opens the card again where it was before', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' });
    expect(f.stage(id)).toBe('Done');
    f.undo(id);
    expect(f.stage(id)).toBe('Executing');
    expect(f.store.card(id).completedAt).toBeNull();
    expect(integrationQueue(f.store, f.projectId)).toEqual([]);
  });

  it('leaves a card alone that somebody moved since', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' });
    f.store.moveCard({ id, columnId: f.column('Planning') });
    f.undo(id);
    expect(f.stage(id)).toBe('Planning');
  });

  it('never puts a card back to where the queue would take it again', async () => {
    const f = setup(), id = f.card('Shed', 'To Do');
    f.work(id, { 'shed.txt': 'shed\n' });
    await f.adopt(id);
    expect(f.stage(id)).toBe('Done');
    f.undo(id);
    expect(f.stage(id)).not.toBe('To Do');
    expect(f.store.card(id).completedAt).toBeNull();
  });

  it('is not brought in again by the setting that adopts by itself', async () => {
    const f = setup({ 'package.json': JSON.stringify({ private: true, scripts: { verify: 'node --version' } }) });
    setIntegrationTestScript(f.store, { projectId: f.projectId, scriptName: 'verify' });
    const id = await f.adopted('Shed', { 'shed.txt': 'shed\n' });
    setIntegrationPolicy(f.store, { projectId: f.projectId, mode: 'automatic', confirm: true });
    f.undo(id);
    expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
    expect(f.read('shed.txt')).toBeNull();
  });

  it('knows nothing to take back for a card that is not in the project', async () => {
    const f = setup(), id = f.card('Shed');
    expect(f.look(id)).toBeNull();
    f.work(id, { 'shed.txt': 'shed\n' });
    expect(f.look(id)).toBeNull();
  });

  it('refuses when the project moved on since somebody looked', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' }), { token } = f.look(id)!;
    const head = f.commit(f.repo, { 'note.txt': 'own\n' }, 'Own note');
    expect(() => takeBack(f.store, { projectId: f.projectId, cardId: id, token, confirm: true })).toThrow('changed since it was shown');
    expect(f.head()).toBe(head);
  });

  it('refuses a card of another project', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' });
    const other = f.store.createProject({ name: 'Other', path: f.root }).id;
    expect(() => lookAtTakeBack(f.store, { projectId: other, cardId: id })).toThrow();
  });
});

describe('what came later', () => {
  it('stays when it changed other places', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'garden.txt': 'shed\ngate\npath\npond\n' });
    await f.adopted('Bench', { 'bench.txt': 'bench\n', 'garden.txt': 'shed\ngate\npath\npond\nbench\n' });
    expect(f.look(id)).toMatchObject({ stop: null, untested: true });
    f.undo(id);
    expect(f.read('garden.txt')).toBe('gate\npath\npond\nbench\n');
    expect(f.read('bench.txt')).toBe('bench\n');
  });

  it('stops it when it changed the same places, and says which card that was', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'garden.txt': 'gate\nshed\npond\n' }), later = await f.adopted('Paint', { 'garden.txt': 'gate\nred shed\npond\n' });
    await f.adopted('Bench', { 'bench.txt': 'bench\n' });
    const head = f.head();
    expect(f.look(id)!.stop).toEqual({ kind: 'later', cards: [{ id: later, title: 'Paint' }], others: [], files: ['garden.txt'] });
    expect(() => f.undo(id)).toThrow();
    expect([f.head(), f.status(), f.stage(id)]).toEqual([head, '', 'Done']);
  });

  it('gives the same answer in the next second, also when it stops', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'garden.txt': 'gate\nshed\npond\n' });
    f.commit(f.repo, { 'garden.txt': 'gate\nmy shed\npond\n' }, 'Rename the shed');
    const second = () => Math.floor(Date.now() / 1000), look = f.look(id)!, then = second();
    await vi.waitFor(() => expect(second()).toBeGreaterThan(then));
    expect(f.look(id)).toEqual(look);
    expect(() => takeBack(f.store, { projectId: f.projectId, cardId: id, token: look.token, confirm: true })).toThrow('Nothing was changed');
  });

  it('can go first, and then the earlier one goes as well', async () => {
    const f = setup(), base = f.tree(), id = await f.adopted('Shed', { 'garden.txt': 'gate\nshed\npond\n' }), later = await f.adopted('Paint', { 'garden.txt': 'gate\nred shed\npond\n' });
    f.undo(later);
    expect(f.read('garden.txt')).toBe('gate\nshed\npond\n');
    expect(f.look(id)!.stop).toBeNull();
    f.undo(id);
    expect(f.tree()).toBe(base);
  });

  it('names the commit of a person when it belongs to no card', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'garden.txt': 'gate\nshed\npond\n' });
    f.commit(f.repo, { 'garden.txt': 'gate\nmy shed\npond\n' }, 'Rename the shed');
    expect(f.look(id)!.stop).toEqual({ kind: 'later', cards: [], others: ['Rename the shed'], files: ['garden.txt'] });
  });

  it('does not blame a card that was taken back itself', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'garden.txt': 'gate\npath\npond\nshed\n' }), roof = await f.adopted('Roof', { 'garden.txt': 'gate\npath\npond\nroof\n' });
    f.undo(roof);
    f.commit(f.repo, { 'garden.txt': 'gate\npath\npond\nbarn\n' }, 'Barn');
    expect(f.look(id)!.stop).toEqual({ kind: 'later', cards: [], others: ['Barn'], files: ['garden.txt'] });
  });

  it('stops it when a card that was planned to follow is in the project', async () => {
    const f = setup(), id = f.card('Shed'), next = f.card('Tools');
    setCardRunDependencies(f.store, { cardId: next, prerequisiteCardIds: [id] });
    f.work(id, { 'shed.txt': 'shed\n' });
    await f.adopt(id);
    expect(f.look(id)!.stop).toBeNull();
    f.work(next, { 'tools.txt': 'tools\n' });
    await f.adopt(next);
    expect(f.look(id)!.stop).toEqual({ kind: 'needed', cards: [{ id: next, title: 'Tools' }] });
    f.undo(next);
    expect(f.look(id)!.stop).toBeNull();
  });

  it('protects the split queue order after adoption and a restart', async () => {
    const f = setup(), first = f.card('Base'), middle = f.card('Shed', 'To Do'), next = f.card('Tools', 'To Do');
    setCardRunDependencies(f.store, { cardId: middle, prerequisiteCardIds: [first] });
    setCardRunDependencies(f.store, { cardId: next, prerequisiteCardIds: [middle] });
    const input = { cardId: middle, columnId: f.column('To Do'), items: [
      { title: 'Walls', description: '', dependsOnIndex: null }, { title: 'Roof', description: '', dependsOnIndex: 0 }] };
    const { cards } = createCardSplit(f.store, { ...input, token: previewCardSplit(f.store, input).token, confirm: true });
    for (const id of [first, cards[0]!.id, cards[1]!.id, next]) {
      f.work(id, { [id + '.txt']: 'work\n' });
      expect((await f.adopt(id)).state).toBe('integrated');
    }
    f.restart();
    expect(f.look(first)!.stop).toEqual({ kind: 'needed', cards: [{ id: cards[0]!.id, title: 'Walls' }] });
    expect(f.look(cards[1]!.id)!.stop).toEqual({ kind: 'needed', cards: [{ id: next, title: 'Tools' }] });
  });

  it('is tested without the change before anything happens', async () => {
    const f = setup({ 'package.json': JSON.stringify({ private: true, scripts: { verify: 'node verify.js' } }), 'verify.js': '' });
    setIntegrationTestScript(f.store, { projectId: f.projectId, scriptName: 'verify' });
    const id = await f.adopted('Shed', { 'shed.js': 'module.exports = 1;\n' });
    // Nobody has to test the state that the project had before.
    expect(f.look(id)).toMatchObject({ test: null, untested: false });
    const head = f.commit(f.repo, { 'verify.js': "require('./shed.js');\n" }, 'Use the shed');
    const { token, test } = f.look(id)!;
    expect(test).toBe('verify');
    const input = { projectId: f.projectId, cardId: id, token };
    expect(() => f.undo(id)).toThrow('has to pass');
    const result = await testTakeBack(f.store, input);
    expect(result.passed).toBe(false);
    expect(result.output).toContain('shed.js');
    expect(() => f.undo(id)).toThrow('has to pass');
    expect([f.head(), f.status()]).toEqual([head, '']);
    expect(f.undo(id, { despiteTest: true }).way).toBe('back');
    expect(f.read('shed.js')).toBeNull();
  });

  it('goes on after a test that passed for exactly this state', async () => {
    const f = setup({ 'package.json': JSON.stringify({ private: true, scripts: { verify: 'node verify.js' } }), 'verify.js': '' });
    setIntegrationTestScript(f.store, { projectId: f.projectId, scriptName: 'verify' });
    const id = await f.adopted('Shed', { 'shed.js': 'module.exports = 1;\n' });
    f.commit(f.repo, { 'note.txt': 'own\n' }, 'Own note');
    expect(await testTakeBack(f.store, { projectId: f.projectId, cardId: id, token: f.look(id)!.token })).toMatchObject({ passed: true });
    expect(f.undo(id).way).toBe('back');
    expect(f.read('note.txt')).toBe('own\n');
  });
});

describe('the project folder', () => {
  it('keeps own open files that the change does not touch', async () => {
    const f = setup({ 'garden.txt': 'gate\n', 'diary.txt': 'monday\n' }), id = await f.adopted('Shed', { 'garden.txt': 'gate\nshed\n' });
    f.write(f.repo, { 'diary.txt': 'monday\ntuesday\n', 'new.txt': 'mine\n' });
    f.undo(id);
    expect([f.read('garden.txt'), f.read('diary.txt'), f.read('new.txt')]).toEqual(['gate\n', 'monday\ntuesday\n', 'mine\n']);
    expect(f.status()).toBe('M diary.txt\n?? new.txt');
  });

  it('stops at own open files it would overwrite and names them', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'garden.txt': 'gate\n' }), head = f.head();
    f.write(f.repo, { 'garden.txt': 'gate\nmine\n' });
    expect(f.look(id)!.stop).toEqual({ kind: 'open-files', files: ['garden.txt'] });
    expect(() => f.undo(id)).toThrow();
    expect([f.head(), f.read('garden.txt')]).toEqual([head, 'gate\nmine\n']);
  });

  it('does not replace a file that Git ignores', async () => {
    const f = setup({ 'secret.txt': 'old\n' }), id = await f.adopted('Clean up', { 'secret.txt': null, '.gitignore': 'secret.txt\n' });
    f.write(f.repo, { 'secret.txt': 'mine\n' });
    expect(f.look(id)!.stop).toEqual({ kind: 'open-files', files: ['secret.txt'] });
    expect(f.read('secret.txt')).toBe('mine\n');
  });

  it('has to be on the branch the result went into', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' });
    git(f.repo, 'switch', '-qc', 'experiment');
    expect(f.look(id)!.stop).toEqual({ kind: 'branch', branch: 'main' });
  });

  it('waits for an agent that works in it', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' }), other = f.card('Bench');
    reserveCardSession(f.store, { cardId: other, agentId: f.agent.id, worktreePath: null });
    expect(f.look(id)!.stop).toEqual({ kind: 'agent' });
  });

  it('knows the project folder of an agent however the path is written', () => {
    const f = setup(), names = [f.repo, realpathSync.native(f.repo), git(f.repo, 'rev-parse', '--show-toplevel')], occupied = () => names.map(name => folderOccupied(f.store.db, name));
    expect(occupied()).toEqual([false, false, false]);
    reserveCardSession(f.store, { cardId: f.card('Pond'), agentId: f.agent.id, worktreePath: null });
    expect(occupied()).toEqual([true, true, true]);
    expect(folderOccupied(f.store.db, f.root)).toBe(false);
  });

  it('says that nothing was taken back when Git cannot write a file, and that nothing was adopted on the way back', async () => {
    const f = setup({ 'garden.txt': 'gate\npath\npond\n', 'lamp.old': 'off\n', '.gitattributes': 'lamp.old filter=old\nlamp.new filter=new\n' });
    const id = await f.adopted('Lamp', { 'garden.txt': 'gate\npath\npond\nlamp\n', 'lamp.old': null, 'lamp.new': 'on\n' });
    const state = () => [f.head(), ...['garden.txt', 'lamp.old', 'lamp.new'].map(name => f.read(name))];
    /** Git cannot write this file, as if a program was in the way. */
    const hold = (name: string, on: boolean) => { for (const [key, value] of [['clean', 'cat'], ['smudge', on ? 'exit 1' : 'cat'], ['required', 'true']]) git(f.repo, 'config', `filter.${name}.${key}`, value!); };
    for (const [name, said] of [['old', 'Zurückgenommen wurde nichts.'], ['new', 'Übernommen wurde nichts.']] as const) {
      const before = state();
      hold(name, true);
      expect(() => f.undo(id)).toThrow(`Git konnte nicht alle Dateien in den Projektordner schreiben. Vielleicht benutzt gerade ein Programm eine davon. ${said}`);
      expect(state()).toEqual(before);
      hold(name, false);
      f.undo(id);
      expect(state().slice(1)).toEqual(name === 'old' ? ['gate\npath\npond\n', 'off\n', null] : ['gate\npath\npond\nlamp\n', null, 'on\n']);
    }
  });

  it('waits while another window brings a card into the project', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' }), other = f.card('Bench');
    f.work(other, { 'bench.txt': 'bench\n' }); enqueueIntegration(f.store, other);
    f.store.db.prepare("UPDATE integration_items SET state = 'integrating', owner_pid = ? WHERE card_id = ?").run(process.ppid, other);
    expect(f.look(id)!.stop).toEqual({ kind: 'busy' });
  });

  it('says so when somebody already removed the change by hand', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' });
    f.commit(f.repo, { 'shed.txt': null }, 'No shed');
    expect(f.look(id)!.stop).toEqual({ kind: 'gone' });
  });

  it('takes a whole game file back, and says which card changed it since', async () => {
    const old = Buffer.from([0x3c, 0x72, 0x6f, 0x62, 0, 1]), next = Buffer.from([0x3c, 0x72, 0x6f, 0x62, 0, 2]), last = Buffer.from([0x3c, 0x72, 0x6f, 0x62, 0, 3]);
    const f = setup({ 'garden.rbxl': old }), id = await f.adopted('Shed', { 'garden.rbxl': next }), later = await f.adopted('Bench', { 'garden.rbxl': last });
    expect(f.look(id)!.stop).toEqual({ kind: 'later', cards: [{ id: later, title: 'Bench' }], others: [], files: ['garden.rbxl'] });
    f.undo(later);
    expect(readFileSync(join(f.repo, 'garden.rbxl'))).toEqual(next);
    f.undo(id);
    expect(readFileSync(join(f.repo, 'garden.rbxl'))).toEqual(old);
  });
});

describe('results that were joined', () => {
  it('goes without what the project had in the meantime', async () => {
    const f = setup(), id = f.card('Shed');
    f.work(id, { 'shed.txt': 'shed\n' }, { 'garden.txt': 'gate\npath\npond\nshed\n' });
    f.commit(f.repo, { 'garden.txt': 'arch\ngate\npath\npond\n' }, 'Arch');
    const before = f.tree();
    await f.adopt(id);
    expect(f.read('garden.txt')).toBe('arch\ngate\npath\npond\nshed\n');
    f.undo(id);
    expect(f.tree()).toBe(before);
  });

  it('takes one card out of several that were adopted together', async () => {
    const f = setup({ 'package.json': JSON.stringify({ private: true, scripts: { verify: 'node verify.js' } }), 'verify.js': '' });
    setIntegrationTestScript(f.store, { projectId: f.projectId, scriptName: 'verify' });
    const cardIds = ['A', 'B', 'C'].map(title => { const id = f.card(title); f.work(id, { [`${title}1.txt`]: title }, { [`${title}2.txt`]: title }); return id; });
    // Only runs that Git was asked about can be adopted together.
    for (const id of cardIds) await f.recorded(id);
    const { previewToken } = previewResultBatch(f.store, { projectId: f.projectId, cardIds });
    await integrateResultBatch(f.store, { projectId: f.projectId, cardIds, previewToken, confirm: true });
    const files = () => ['A', 'B', 'C'].flatMap(title => [1, 2].map(part => `${title}${part}.txt`)).filter(name => f.read(name) !== null);
    expect(files()).toHaveLength(6);
    expect(f.shown(cardIds[1]!)).toEqual([['B1.txt', 'deleted'], ['B2.txt', 'deleted']]);
    f.undo(cardIds[1]!, { despiteTest: true });
    expect(files()).toEqual(['A1.txt', 'A2.txt', 'C1.txt', 'C2.txt']);
    f.undo(cardIds[0]!, { despiteTest: true });
    expect(files()).toEqual(['C1.txt', 'C2.txt']);
    expect(f.stage(cardIds[2]!)).toBe('Done');
  });
});

describe('changing your mind', () => {
  it('brings the result back with another click and finishes the card again', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' }), with_ = f.tree();
    const { commit } = f.undo(id);
    expect(f.look(id)).toMatchObject({ way: 'again', stop: null });
    expect(f.shown(id)).toEqual([['shed.txt', 'added']]);
    expect(f.undo(id)).toEqual({ way: 'again', branch: 'main', commit: f.head(), column: 'Done' });
    expect(git(f.repo, 'merge-base', '--is-ancestor', commit, 'HEAD')).toBe('');
    expect([f.tree(), f.stage(id)]).toEqual([with_, 'Done']);
    expect(integrationQueue(f.store, f.projectId)).toMatchObject([{ cardId: id, state: 'integrated', targetHead: commit, sourceHead: f.head() }]);
    // It is the same adoption as before, and nothing of this card was there earlier.
    expect(f.look(id)).toMatchObject({ way: 'back', earlier: false });
    f.undo(id);
    expect([f.read('shed.txt'), f.stage(id)]).toEqual([null, 'Executing']);
  });

  it('also works when the project went on in between', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' });
    f.undo(id);
    f.commit(f.repo, { 'note.txt': 'own\n' }, 'Own note');
    f.undo(id);
    expect([f.read('shed.txt'), f.read('note.txt')]).toEqual(['shed\n', 'own\n']);
  });

  it('shows the whole work of the card again, so it can be adopted the usual way', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' });
    f.commit(f.repo, { 'note.txt': 'own\n' }, 'Own note');
    f.undo(id);
    expect((await f.adopt(id)).state).toBe('integrated');
    expect([f.read('shed.txt'), f.read('note.txt'), f.stage(id)]).toEqual(['shed\n', 'own\n', 'Done']);
  });

  it('leaves nothing to adopt in the folder of the card once it is back, and only the new work after that', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' }), names = () => previewCardDiff(f.store, id)!.files.map(file => file.path);
    expect(names()).toEqual([]);
    f.undo(id);
    expect(names()).toEqual(['shed.txt']);
    f.commit(f.repo, { 'note.txt': 'own\n' }, 'Own note');
    f.undo(id);
    expect(names()).toEqual([]);
    const path = f.work(id, { 'roof.txt': 'roof\n' });
    expect(names()).toEqual(['roof.txt']);
    expect(f.read('note.txt', path)).toBe('own\n');
    await f.adopt(id);
    expect([f.read('shed.txt'), f.read('roof.txt')]).toEqual(['shed\n', 'roof\n']);
  });

  it('does not lose the first part when the agent goes on with the card', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n', 'garden.txt': 'gate\npath\npond\nshed\n' });
    f.undo(id);
    f.work(id, { 'roof.txt': 'roof\n' });
    await f.adopt(id);
    expect([f.read('shed.txt'), f.read('roof.txt'), f.read('garden.txt')]).toEqual(['shed\n', 'roof\n', 'gate\npath\npond\nshed\n']);
  });

  it('leaves open files in the folder of the card alone and catches up at the next adoption', async () => {
    const f = setup(), id = f.card('Shed'), path = f.work(id, { 'shed.txt': 'shed\n' });
    await f.adopt(id);
    f.write(path, { 'roof.txt': 'roof\n' });
    f.undo(id);
    expect(f.read('roof.txt', path)).toBe('roof\n');
    git(path, 'add', '--all'); git(path, 'commit', '-qm', 'Roof');
    await f.adopt(id);
    expect([f.read('shed.txt'), f.read('roof.txt')]).toEqual(['shed\n', 'roof\n']);
  });

  it('takes only the last part back and says that the first one stays', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' });
    f.work(id, { 'roof.txt': 'roof\n' });
    await f.adopt(id);
    expect(f.look(id)).toMatchObject({ way: 'back', earlier: true });
    f.undo(id);
    expect([f.read('shed.txt'), f.read('roof.txt')]).toEqual(['shed\n', null]);
  });
});

describe('the results', () => {
  it('no longer count what was taken back as part of the project', async () => {
    const f = setup(), first = f.head(), id = f.card('Shed'), other = f.card('Pond');
    f.work(id, { 'shed.txt': 'shed\n' }); f.work(other, { 'pond.txt': 'pond\n' });
    const run = await f.recorded(id, first), kept = await f.recorded(other, first);
    await f.adopt(id); await f.adopt(other);
    const inProject = async () => (await runResults(f.store, { projectId: f.projectId, sessionIds: [run, kept] })).map(row => [row.run.id === run ? 'Shed' : 'Pond', row.inProject]).sort();
    expect(await inProject()).toEqual([['Pond', true], ['Shed', true]]);
    f.undo(id);
    expect(await inProject()).toEqual([['Pond', true], ['Shed', false]]);
    f.undo(id);
    expect(await inProject()).toEqual([['Pond', true], ['Shed', true]]);
    f.undo(id);
    await f.adopt(id);
    expect(f.read('shed.txt')).toBe('shed\n');
    expect(await inProject()).toEqual([['Pond', true], ['Shed', true]]);
  });

  it('keep the adoption in the history and say when it was taken back', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' });
    f.undo(id);
    expect(integrationResultFolder(f.store, f.projectId)).toMatchObject({ entries: [], history: [{ cardId: id, state: 'integrated', takenBackAt: expect.any(String) }] });
    expect(integrationResultsMarkdown(integrationResultFolder(f.store, f.projectId))).toContain('Zurückgenommen:');
    f.undo(id);
    expect(integrationResultFolder(f.store, f.projectId)).toMatchObject({ entries: [{ cardId: id, state: 'integrated', gitPresence: 'present' }], history: [{ takenBackAt: expect.any(String) }] });
  });
});

describe('a remote', () => {
  it('gets it like every adoption, without force and without a question about own commits', async () => {
    const f = setup(), remote = join(f.root, 'remote.git');
    git(f.root, 'init', '-q', '--bare', '--initial-branch=main', remote);
    git(f.repo, 'remote', 'add', 'origin', remote); git(f.repo, 'push', '-q', '-u', 'origin', 'main');
    const uploads = new GitUploads(f.store, () => undefined);
    await uploads.set(f.repo, true, (await uploads.view(f.repo)).target!.place);
    const id = await f.adopted('Shed', { 'shed.txt': 'shed\n' });
    // The adoption itself was not uploaded yet, so both go together and in the right order.
    f.undo(id, {}, { moved: (root, before, after) => uploads.note(root, before, after) });
    await uploads.settled(f.repo);
    expect(await uploads.view(f.repo)).toMatchObject({ problem: null, own: 0 });
    expect(git(remote, 'rev-parse', 'main')).toBe(f.head());
    uploads.stop();
  });
});

describe('an interrupted step', () => {
  it('is finished when Git had moved the project already', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' }), moved = vi.fn();
    expect(() => f.undo(id, {}, { afterGit: () => { throw new Error('closed'); } })).toThrow('closed');
    expect([f.read('shed.txt'), f.stage(id)]).toEqual([null, 'Done']);
    f.store.db.prepare('UPDATE take_backs SET owner_pid = 0').run();
    f.restart();
    expect(recoverTakeBacks(f.store, { moved })).toEqual([{ projectId: f.projectId, cardId: id }]);
    expect(f.stage(id)).toBe('Executing');
    expect(moved).toHaveBeenCalledExactlyOnceWith(expect.any(String), git(f.repo, 'rev-parse', 'HEAD^'), f.head());
    expect(f.look(id)).toMatchObject({ way: 'again', stop: null });
    expect(recoverTakeBacks(f.store, { moved })).toEqual([]);
  });

  it('is forgotten when Git had not moved it', async () => {
    const f = setup(), id = await f.adopted('Shed', { 'shed.txt': 'shed\n' }), head = f.head();
    expect(() => f.undo(id, {}, { beforeGit: () => { throw new Error('closed'); } })).toThrow('closed');
    f.store.db.prepare('UPDATE take_backs SET owner_pid = 0').run();
    f.restart();
    expect(recoverTakeBacks(f.store)).toEqual([]);
    expect([f.head(), f.read('shed.txt'), f.stage(id)]).toEqual([head, 'shed\n', 'Done']);
    expect(f.look(id)).toMatchObject({ way: 'back', stop: null });
  });
});
