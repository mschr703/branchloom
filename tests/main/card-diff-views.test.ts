import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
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

  it('shows new files with their content before anybody has committed them, without ignored ones', () => {
    const { store, card, checkout, write, commit, preview } = fixture({ 'first.txt': 'one\n', '.gitignore': 'secret.env\n' });
    write('first.txt', 'two\n'); commit('Change');
    const before = git(checkout, 'status', '--porcelain'), index = readFileSync(git(checkout, 'rev-parse', '--path-format=absolute', '--git-path', 'index').trim());
    write('new [1] file.txt', 'a\nb\n'); write('empty.txt', ''); write('secret.env', 'x\n');
    writeFileSync(join(checkout, 'image.bin'), Buffer.from([0, 1, 2]));
    const shown = preview();
    expect(shown.files.map(({ path, status, added, binary }) => ({ path, status, added, binary }))).toEqual([
      { path: 'empty.txt', status: 'added', added: 0, binary: false }, { path: 'first.txt', status: 'modified', added: 1, binary: false },
      { path: 'image.bin', status: 'added', added: 0, binary: true }, { path: 'new [1] file.txt', status: 'added', added: 2, binary: false }]);
    expect(changes(shown.files[3]!.lines)).toEqual(['+a', '+b']);
    expect(shown).toMatchObject({ open: true, untracked: { count: 0, paths: [] } });
    expect(preview({ scope: 'working' }).files.map(file => file.path)).toEqual(['empty.txt', 'image.bin', 'new [1] file.txt']);
    expect(preview({ scope: 'commit' }).files.map(file => file.path)).toEqual(['first.txt']);
    // Looking leaves nothing behind in the folder of the card.
    expect(readFileSync(git(checkout, 'rev-parse', '--path-format=absolute', '--git-path', 'index').trim())).toEqual(index);
    expect(before).toBe('');
    expect(git(checkout, 'status', '--porcelain')).toContain('?? empty.txt');

    const { fingerprint } = shown, view = { scope: 'base' as const, ignoreWhitespace: false };
    const comment = createReviewComment(store, { cardId: card.id, fingerprint, filePath: 'new [1] file.txt', side: 'new', line: 2, body: 'Why?', view });
    expect(comment.line).toBe(2);
    expect(changes(expandCardDiff(store, { ...view, cardId: card.id, fingerprint, paths: ['new [1] file.txt'] }).files[0]!.lines)).toEqual(['+a', '+b']);
    write('new [1] file.txt', 'a\nc\n');
    expect(preview().fingerprint).not.toBe(fingerprint);
  });

  it('only names a new file that is a repository of its own, and says when there is nothing without a commit', () => {
    const { checkout, write, commit, preview } = fixture({ 'first.txt': 'one\n' });
    expect(preview()).toMatchObject({ open: false, files: [] });
    mkdirSync(join(checkout, 'inner')); git(join(checkout, 'inner'), 'init', '-q'); write('inner/file.txt', 'x\n');
    git(join(checkout, 'inner'), 'add', '-A'); git(join(checkout, 'inner'), 'commit', '-qm', 'Own');
    write('new.txt', 'x\n');
    expect(preview()).toMatchObject({ open: true, untracked: { count: 1, paths: ['inner/'] } });
    expect(preview().files.map(file => file.path)).toEqual(['new.txt']);
    rmSync(join(checkout, 'inner'), { recursive: true, force: true }); commit('All');
    expect(preview()).toMatchObject({ open: false, untracked: { count: 0 } });
  });

  it('shows as much as fits of a large change and opens the rest on request', () => {
    const { store, card, write, commit, preview } = fixture({ 'small.txt': 'one\n', 'long.txt': numbered(3_000), 'wide.txt': 'one\n' });
    write('small.txt', 'two\n'); write('long.txt', 'other\n'.repeat(2_000)); write('page.html', numbered(1_500)); write('wide.txt', `${'x'.repeat(300_000)}\n`);
    for (let index = 0; index < 80; index++) write(`part-${index}.txt`, 'x\n');
    const shown = preview();
    expect(shown.files).toHaveLength(84);
    expect(shown.files.filter(file => file.left).map(({ path, lines, added, removed }) => [path, lines, added, removed])).toEqual([
      ['long.txt', [], 2_000, 3_000], ['page.html', [], 1_500, 0], ['wide.txt', [], 1, 1]]);
    expect(changes(shown.files.find(file => file.path === 'small.txt')!.lines)).toEqual(['-one', '+two']);
    expect(preview({ ignoreWhitespace: true }).fingerprint).toBe(shown.fingerprint);
    const full = expandCardDiff(store, { cardId: card.id, scope: 'base', ignoreWhitespace: false, fingerprint: shown.fingerprint, paths: ['page.html', 'wide.txt'] });
    expect(full.files.map(file => [file.path, changes(file.lines).length])).toEqual([['page.html', 1_500], ['wide.txt', 2]]);
    // The same content as a commit is still the same comparison, apart from where the card stands.
    commit('All');
    expect(preview().files).toEqual(shown.files);
    write('page.html', numbered(1_500, { 700: 'changed' }));
    const later = preview();
    expect(later.files.find(file => file.path === 'page.html')).toMatchObject({ left: true, added: 1_500 });
    expect(later.fingerprint).not.toBe(shown.fingerprint);
  });

  it('refuses to list a folder that was forgotten in the ignore file', () => {
    const { checkout, write, preview } = fixture({ 'first.txt': 'one\n' });
    mkdirSync(join(checkout, 'packages'));
    for (let index = 0; index < 501; index++) write(`packages/${index}.js`, 'x\n');
    write('first.txt', 'two\n');
    // What Git knows stays visible, and the number says why the rest is missing.
    expect(preview()).toMatchObject({ files: [{ path: 'first.txt' }], untracked: { count: 501 } });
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
