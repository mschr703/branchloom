import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReviewComment, expandCardDiff, listReviewComments, previewCardDiff } from '../../src/main/diff-review';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { StudioStore } from '../../src/main/store';
import type { CardDiffView, DiffLine } from '../../src/shared/diff-review';

const roots: string[] = [], stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
    catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    }
  }
});

function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', ['-c', 'user.name=Studio Test', '-c', 'user.email=studio-test@example.invalid', '-c', 'core.autocrlf=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout;
}

const numbered = (count: number, change: Record<number, string> = {}) =>
  Array.from({ length: count }, (_, index) => `${change[index + 1] ?? `line ${index + 1}`}\n`).join('');

/** A project with one commit and a card that already has its own checkout. */
function fixture(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-diff-views-'));
  roots.push(root);
  const repository = join(root, 'repository'), appData = join(root, 'app-data');
  mkdirSync(repository); mkdirSync(appData);
  git(repository, 'init', '-q', '-b', 'main');
  git(repository, 'config', 'core.autocrlf', 'false');
  for (const [name, text] of Object.entries(files)) writeFileSync(join(repository, name), text);
  git(repository, 'add', '-A');
  git(repository, 'commit', '-qm', 'Initial');
  const store = new StudioStore(join(appData, 'studio.sqlite'));
  stores.push(store);
  const project = store.createProject({ name: 'Synthetic', path: repository });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Task' });
  const checkout = ensureCardWorktree(store, card.id).path;
  const write = (name: string, text: string) => writeFileSync(join(checkout, name), text);
  const commit = (message: string) => { git(checkout, 'add', '-A'); git(checkout, 'commit', '-qm', message); };
  const preview = (view?: Partial<CardDiffView>) => previewCardDiff(store, card.id, { scope: 'base', ignoreWhitespace: false, ...view })!;
  return { store, repository, checkout, card, write, commit, preview };
}

const changes = (lines: DiffLine[]) => lines.filter(line => line.kind === 'added' || line.kind === 'removed').map(line => (line.kind === 'added' ? '+' : '-') + line.text);

describe('comparisons of a card checkout', () => {
  it('separates everything since the base branch, uncommitted work and the last commit', () => {
    const { write, commit, preview, repository } = fixture({ 'first.txt': 'one\n', 'second.txt': 'one\n', 'third.txt': 'one\n' });
    write('first.txt', 'older commit\n'); commit('Older change');
    write('second.txt', 'newest commit\n'); commit('Newest change');
    write('third.txt', 'not committed\n');

    const base = preview(), working = preview({ scope: 'working' }), last = preview({ scope: 'commit' });
    expect(base.files.map(file => file.path)).toEqual(['first.txt', 'second.txt', 'third.txt']);
    expect(working.files.map(file => file.path)).toEqual(['third.txt']);
    expect(last.files.map(file => file.path)).toEqual(['second.txt']);

    expect(base.targetBranch).toBe('main');
    expect(base.from).toBe(git(repository, 'rev-parse', 'HEAD').trim());
    expect(working.from).toBe(working.sourceHead);
    expect(last.head).toMatchObject({ commit: last.sourceHead, subject: 'Newest change' });
    expect(new Set([base.fingerprint, working.fingerprint, last.fingerprint]).size).toBe(3);
  });

  it('recognises a last commit that the base branch already contains, including the very first one', () => {
    const { preview } = fixture({ 'first.txt': 'one\n' });
    const last = preview({ scope: 'commit' });
    expect(last.sourceHead).toBe(last.baseHead);
    expect(last.from).toBeNull();
    expect(last.files).toMatchObject([{ path: 'first.txt', status: 'added', added: 1, removed: 0 }]);
  });

  it('keeps the fingerprint of existing comments for the complete comparison', () => {
    const { card, checkout, write, preview } = fixture({ 'first.txt': 'one\n' });
    write('first.txt', 'two\n');
    const shown = preview();
    const raw = git(checkout, '-c', 'core.quotePath=false', 'diff', '--no-renames', '--unified=3', shown.baseHead, '--');
    expect(shown.fingerprint).toBe(createHash('sha256')
      .update(JSON.stringify([card.id, shown.sourceHead, shown.targetHead, shown.baseHead, raw])).digest('hex'));
  });

  it('leaves out white space changes but counts what is not shown', () => {
    const { write, preview } = fixture({ 'indent.txt': 'a\nb\n', 'mixed.txt': 'a\nb\n', 'real.txt': 'a\n' });
    write('indent.txt', '  a\n  b\n'); write('mixed.txt', '  a\nchanged\n'); write('real.txt', 'z\n');
    const all = preview(), quiet = preview({ ignoreWhitespace: true });
    expect(all.files.map(file => file.hidden)).toEqual([0, 0, 0]);
    expect(quiet.files.map(file => [file.path, changes(file.lines), file.hidden])).toEqual([
      ['indent.txt', [], 4], ['mixed.txt', ['-b', '+changed'], 2], ['real.txt', ['-a', '+z'], 0],
    ]);
    expect(quiet.files[0]).toMatchObject({ added: 2, removed: 2, status: 'modified' });
    // The same comparison, only displayed differently. Comments stay attached.
    expect(quiet.fingerprint).toBe(all.fingerprint);
  });

  it('names added, deleted, binary and permission changes', () => {
    const { checkout, write, preview } = fixture({ 'gone.txt': 'a\nb\n', 'kept.txt': 'a\n', 'tool.sh': 'echo\n' });
    unlinkSync(join(checkout, 'gone.txt'));
    write('kept.txt', 'a\nb\n');
    writeFileSync(join(checkout, 'image.bin'), Buffer.from([0, 1, 2]));
    git(checkout, 'add', 'image.bin');
    if (process.platform !== 'win32') chmodSync(join(checkout, 'tool.sh'), 0o755);
    const files = preview().files.map(({ path, status, added, removed, binary }) => ({ path, status, added, removed, binary }));
    expect(files).toEqual([
      { path: 'gone.txt', status: 'deleted', added: 0, removed: 2, binary: false },
      { path: 'image.bin', status: 'added', added: 0, removed: 0, binary: true },
      { path: 'kept.txt', status: 'modified', added: 1, removed: 0, binary: false },
      ...(process.platform === 'win32' ? [] : [{ path: 'tool.sh', status: 'mode', added: 0, removed: 0, binary: false }]),
    ]);
  });

  it('names files Git does not track yet, without ignored ones, and only where they could belong', () => {
    const { write, commit, preview } = fixture({ 'first.txt': 'one\n', '.gitignore': 'secret.env\n' });
    write('first.txt', 'two\n'); commit('Change');
    write('new file.txt', 'x\n'); write('secret.env', 'x\n');
    expect(preview().untracked).toEqual({ count: 1, paths: ['new file.txt'] });
    expect(preview({ scope: 'working' }).untracked.count).toBe(1);
    expect(preview({ scope: 'commit' }).untracked.count).toBe(0);
  });

  it('reads the same diff whatever the user configured in Git', () => {
    const { checkout, write, preview } = fixture({ 'first.txt': 'one\n\ntwo\n', 'long.txt': numbered(40) });
    write('first.txt', 'one\n\nchanged\n'); write('long.txt', numbered(40, { 5: 'x', 30: 'x' }));
    const plain = preview();
    for (const [key, value] of [['diff.mnemonicPrefix', 'true'], ['diff.noprefix', 'true'], ['diff.suppressBlankEmpty', 'true'], ['diff.interHunkContext', '50']] as const)
      git(checkout, 'config', key, value);
    expect(preview()).toEqual(plain);
    expect(plain.files[0]!.lines.at(-1)).toEqual({ kind: 'added', text: 'changed', oldLine: null, newLine: 3 });
  });

  it('refuses an unknown comparison instead of falling back to another one', () => {
    const { store, card } = fixture({ 'first.txt': 'one\n' });
    expect(() => previewCardDiff(store, card.id, { scope: 'other', ignoreWhitespace: false } as unknown as CardDiffView)).toThrow('Vergleich');
    expect(() => previewCardDiff(store, card.id, { scope: 'base' } as unknown as CardDiffView)).toThrow('Vergleich');
  });
});

describe('unchanged passages', () => {
  it('delivers a whole file with the line numbers of both sides', () => {
    const { store, card, write, preview } = fixture({ 'long.txt': numbered(40), 'other.txt': 'a\n' });
    write('long.txt', `new first line\n${numbered(40, { 30: 'changed' })}`); write('other.txt', 'b\n');
    const shown = preview();
    const full = expandCardDiff(store, { cardId: card.id, scope: 'base', ignoreWhitespace: false, fingerprint: shown.fingerprint, paths: ['long.txt'] });
    expect(full.tooLarge).toEqual([]);
    expect(full.files.map(file => file.path)).toEqual(['long.txt']);
    const lines = full.files[0]!.lines.filter(line => line.kind !== 'hunk');
    expect(lines).toHaveLength(42);
    expect(lines[15]).toEqual({ kind: 'context', text: 'line 15', oldLine: 15, newLine: 16 });
    expect(changes(lines)).toEqual(changes(shown.files[0]!.lines));
  });

  it('takes a file name literally', () => {
    const { store, card, write, preview } = fixture({ 'a[1].txt': 'x\n', 'a1.txt': 'x\n' });
    write('a[1].txt', 'y\n'); write('a1.txt', 'y\n');
    const { fingerprint } = preview();
    expect(expandCardDiff(store, { cardId: card.id, scope: 'base', ignoreWhitespace: false, fingerprint, paths: ['a[1].txt'] })
      .files.map(file => file.path)).toEqual(['a[1].txt']);
  });

  it('says which file is too long and still delivers the others', () => {
    const { store, card, write, preview } = fixture({ 'huge.txt': numbered(9_000), 'small.txt': numbered(20) });
    write('huge.txt', numbered(9_000, { 4_000: 'changed' })); write('small.txt', numbered(20, { 10: 'changed' }));
    const { fingerprint } = preview();
    const full = expandCardDiff(store, { cardId: card.id, scope: 'base', ignoreWhitespace: false, fingerprint, paths: ['huge.txt', 'small.txt'] });
    expect(full.tooLarge).toEqual(['huge.txt']);
    expect(full.files.map(file => file.path)).toEqual(['small.txt']);
  });

  it('refuses an outdated comparison and files outside of it', () => {
    const { store, card, write, preview } = fixture({ 'first.txt': 'one\n', 'same.txt': 'one\n' });
    write('first.txt', 'two\n');
    const input = { cardId: card.id, scope: 'base' as const, ignoreWhitespace: false, fingerprint: preview().fingerprint };
    expect(() => expandCardDiff(store, { ...input, paths: ['same.txt'] })).toThrow('nicht Teil');
    expect(() => expandCardDiff(store, { ...input, paths: ['../outside.txt'] })).toThrow('nicht Teil');
    write('first.txt', 'three\n');
    expect(() => expandCardDiff(store, { ...input, paths: ['first.txt'] })).toThrow('seit der Vorschau geändert');
  });
});

describe('comments in a chosen comparison', () => {
  it('saves a comment on the comparison and on unfolded lines it was written in', () => {
    const { store, card, write, commit, preview } = fixture({ 'long.txt': numbered(40) });
    write('long.txt', numbered(40, { 30: 'committed' })); commit('Change');
    write('long.txt', numbered(40, { 30: 'committed', 35: 'open' }));
    const working = preview({ scope: 'working' });
    const at = { cardId: card.id, filePath: 'long.txt', side: 'new' as const, body: 'Look here.' };
    const view = { scope: 'working' as const, ignoreWhitespace: false };
    const near = createReviewComment(store, { ...at, line: 35, fingerprint: working.fingerprint, view });
    const far = createReviewComment(store, { ...at, line: 3, fingerprint: working.fingerprint, view });
    expect(near.fingerprint).toBe(working.fingerprint);
    expect(listReviewComments(store, card.id).map(item => item.line).sort((a, b) => a - b)).toEqual([3, 35]);
    expect(far.line).toBe(3);
    // Without the view the fingerprint belongs to the complete comparison and does not match.
    expect(() => createReviewComment(store, { ...at, line: 35, fingerprint: working.fingerprint })).toThrow('seit der Vorschau geändert');
    expect(() => createReviewComment(store, { ...at, line: 99, fingerprint: working.fingerprint, view })).toThrow('nicht mehr vorhanden');
  });
});
