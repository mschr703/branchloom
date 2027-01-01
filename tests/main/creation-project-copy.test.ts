import { createHash } from 'node:crypto';
import { chmodSync, closeSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, it, onTestFinished, vi } from 'vitest';
import {
  COPY_BUSY, COPY_EDITED, COPY_FOLDER, COPY_HELD, COPY_LARGE, COPY_MOVED, COPY_NAME, COPY_NO_ROOT, COPY_NO_WAY_BACK, COPY_NOT_RIGHT, COPY_OTHER, COPY_OUTSIDE, copyPath, findPlace, ProjectCopies, type CopyPiece, type PlaceWish,
} from '../../src/main/creation-project-copy';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { readIcon } from '../../src/shared/icon-svg';

// Everything about the files themselves, without asking Git. What Git and agents have to do with it is in creation-project-copy-git.test.ts.

/** Steps in where another program could be faster: when the bytes are written, right before and after a file goes to its place or away, and when a file or folder is read. `sure` hears what no power failure can undo any more, and what goes from the shelf. */
const during = vi.hoisted(() => ({}) as { sure?: (what: 'kept' | 'back' | 'let go') => void; written?: () => void; place?: (file: string) => void; placed?: (file: string) => void; take?: (file: string) => void; taken?: (file: string) => void; read?: () => void; walk?: (folder: string) => AsyncIterable<unknown> | undefined });
vi.mock('node:fs', async original => {
  // Only what happens in the project counts, not on the shelf for the files that are kept.
  const real = await original<typeof import('node:fs')>(), watched = (move: (from: string, to: string) => void) => (from: string, to: string) => { const seen = !to.includes('creations'); if (seen) during.place?.(to); move(from, to); if (seen) during.placed?.(to); };
  return { ...real, linkSync: watched(real.linkSync), renameSync: watched(real.renameSync), unlinkSync: (file: string) => { during.take?.(file); real.unlinkSync(file); during.taken?.(file); }, openSync: (...given: Parameters<typeof real.openSync>) => { during.read?.(); return real.openSync(...given); },
    writeFileSync: (...given: Parameters<typeof real.writeFileSync>) => { real.writeFileSync(...given); if ((given[2] as { flush?: boolean } | undefined)?.flush) during.sure?.('kept'); },
    fsyncSync: (handle: number) => { real.fsyncSync(handle); during.sure?.('back'); }, rmSync: (...given: Parameters<typeof real.rmSync>) => { real.rmSync(...given); during.sure?.('let go'); } };
});
vi.mock('node:fs/promises', async original => {
  const real = await original<typeof import('node:fs/promises')>();
  return { ...real, opendir: async (...given: Parameters<typeof real.opendir>) => during.walk?.(String(given[0])) ?? real.opendir(...given), open: async (...given: Parameters<typeof real.open>) => {
    const handle = await real.open(...given), close = handle.close.bind(handle);
    handle.close = async () => { await close(); during.written?.(); };
    return handle;
  } };
});
const calm = () => { for (const step of Object.keys(during)) delete during[step as keyof typeof during]; };
afterEach(() => { calm(); vi.restoreAllMocks(); });
const refuse = (code: string) => (): never => { throw Object.assign(new Error(code), { code, syscall: 'synthetic' }); };

const COIN = 'c0000000-0000-4000-8000-000000000001', COIN_2 = 'c0000000-0000-4000-8000-000000000002', CHEST = 'c0000000-0000-4000-8000-000000000003';
const windows = process.platform === 'win32', PLACE = 'assets/icons/muenze.png', FOLDERS = ['assets/', 'assets/icons/'];
const coin = (text = 'Münze 1', more: Partial<CopyPiece> = {}): CopyPiece => ({ creationId: COIN, series: [COIN, COIN_2], number: 1, format: 'png', ending: 'png', name: 'Münze', bytes: Buffer.from(text), ...more });
const second = (text = 'Münze 2') => coin(text, { creationId: COIN_2, number: 2 });
const chest = (text = 'Truhe') => coin(text, { creationId: CHEST, series: [CHEST], number: undefined, name: 'Truhe' });
const drawing = (text: string) => coin(text, { format: 'svg', ending: 'svg' });
const sha = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');

const newFolder = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'branchloom-project-copy-')));
/** A database with all its tables takes long, so every test gets a copy of this one. */
const template = newFolder();
beforeAll(() => { new StudioStore(join(template, 'studio.sqlite')).close(); });
afterAll(() => removeFolder(template));

function fixture() {
  const root = newFolder(), project = join(root, 'Marktstand'), database = join(root, 'studio.sqlite'), replaced = join(root, 'creations', 'replaced'), options = { git: false };
  copyFileSync(join(template, 'studio.sqlite'), database);
  let store = new StudioStore(database), copies = new ProjectCopies(store);
  onTestFinished(() => { store.close(); removeFolder(root); });
  mkdirSync(project);
  const scope = { projectId: store.createProject({ name: 'Marktstand', path: project }).id }, at = (path: string) => join(project, path);
  const write = (path: string, content: string | Buffer) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), content); };
  /** Every folder and file with its time and content, so that nothing can have been written in between. */
  const tree = (folder = project, above = ''): string[] => readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const path = above + entry.name, file = join(folder, entry.name);
    return entry.isDirectory() ? [`${path}/`, ...tree(file, `${path}/`)] : [`${path}|${lstatSync(file, { bigint: true }).mtimeNs}|${entry.isFile() ? sha(readFileSync(file)) : 'link'}`];
  });
  const plan = (piece: CopyPiece, path = PLACE) => copies.plan(scope, project, piece, path, options);
  return { root, project, scope, at, write, tree, replaced, plan,
    get store() { return store; }, get copies() { return copies; },
    restart: () => { store.close(); store = new StudioStore(database); copies = new ProjectCopies(store); },
    names: () => tree().map(entry => entry.split('|')[0]!).sort(), read: (path = PLACE) => readFileSync(at(path), 'utf8'), /** The files of the person that are still kept. */ kept: () => { copies.tidy(); return existsSync(replaced) ? readdirSync(replaced) : []; },
    put: async (piece: CopyPiece, path = PLACE, more: { replace?: true } = {}) => copies.put(scope, project, piece, { path, token: (await plan(piece, path)).token, ...more }, options),
    undo: (path = PLACE) => copies.undo(scope, project, path, options), list: () => copies.list(scope, project), changed: (path = PLACE) => copies.changed(scope, project, path) };
}
type Fixture = ReturnType<typeof fixture>;
/** The app ends at one moment of its work: everything on the disk and in the notes is again what it was right then. */
async function cut(f: Fixture, moment: 'place' | 'placed' | 'take' | 'taken', work: () => Promise<unknown>, meanwhile = () => {}): Promise<void> {
  const parts = [f.project, join(f.root, 'creations')].map((folder, index) => [folder, join(f.root, `abbruch-${index}`)] as const), rows = f.store.db.prepare('SELECT * FROM creation_copies');
  let left: Record<string, string>[] | null = null;
  during[moment] = () => { if (left) return; meanwhile(); for (const [folder, copy] of parts) if (existsSync(folder)) cpSync(folder, copy, { recursive: true }); left = rows.all() as Record<string, string>[]; };
  await work();
  calm();
  f.store.db.prepare('DELETE FROM creation_copies').run();
  for (const row of left!) f.store.db.prepare(`INSERT INTO creation_copies (${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => '?').join()})`).run(...Object.values(row));
  for (const [folder, copy] of parts) { removeFolder(folder); if (existsSync(copy)) cpSync(copy, folder, { recursive: true }); removeFolder(copy); }
  f.restart();
}

it('puts a version in once and then writes nothing until there is another one', async () => {
  const f = fixture(), look = await f.plan(coin());
  expect(look).toEqual({ creationId: COIN, format: 'png', path: PLACE, step: 'new', size: 8, folder: 'assets/icons', token: expect.stringMatching(/^[0-9a-f]{64}$/) });
  // A look makes not even a folder.
  expect(f.tree()).toEqual([]);
  mkdirSync(f.at('assets'));
  expect([(await f.plan(coin())).folder, (await f.plan(coin(), 'assets/muenze.png')).folder, (await f.plan(coin(), 'muenze.png')).folder]).toEqual(['assets/icons', undefined, undefined]);
  removeFolder(f.at('assets'));
  expect(await f.put(coin())).toMatchObject({ step: 'same', was: { creationId: COIN, number: 1 } });
  expect(f.names()).toEqual([...FOLDERS, PLACE]);
  expect(f.read()).toBe('Münze 1');
  const before = f.tree();
  expect((await f.put(coin())).step).toBe('same');
  // The name is a part of a model, so a new name makes other bytes of the same version.
  expect((await f.put(coin('Münze 1 mit neuem Namen', { name: 'Goldmünze' }))).step).toBe('same');
  expect(f.tree()).toEqual(before);
  expect(await f.plan(second())).toMatchObject({ step: 'update', was: { creationId: COIN, number: 1 }, there: { size: 8, at: expect.stringMatching(/^\d{4}-.*Z$/) } });
  expect((await f.put(second())).was).toEqual({ creationId: COIN_2, number: 2 });
  expect(f.read()).toBe('Münze 2');
  // The format in the note does not matter, the ending of the path does.
  expect((await f.plan(coin('Münze 2 als Datei', { creationId: COIN_2, format: 'file' }))).step).toBe('update');
  expect(f.names()).toEqual([...FOLDERS, PLACE]);
  expect(f.list()).toMatchObject([{ path: PLACE, creationId: COIN_2, number: 2, format: 'png', state: 'same' }]);
});

it('leaves a file of somebody else as it is until the person says so', async () => {
  const f = fixture();
  f.write(PLACE, 'von Hand gemalt');
  const before = f.tree(), look = await f.plan(coin());
  expect(look.step).toBe('replace');
  expect(look).not.toHaveProperty('was');
  await expect(f.put(coin())).rejects.toThrow(COPY_OTHER);
  await expect(f.put(coin(), PLACE, { replace: 'yes' as unknown as true })).rejects.toThrow(COPY_OTHER);
  expect(f.tree()).toEqual(before);
  await f.put(coin(), PLACE, { replace: true });
  expect(f.read()).toBe('Münze 1');
  // Somebody goes on with the copy. From then on it is theirs, for the same version as for the next one.
  f.write(PLACE, 'Münze 1 mit Glanz');
  const edited = f.tree();
  for (const piece of [coin(), second()]) {
    expect(await f.plan(piece)).toMatchObject({ step: 'replace', was: { creationId: COIN, number: 1, edited: true } });
    await expect(f.put(piece)).rejects.toThrow(COPY_OTHER);
  }
  expect(f.tree()).toEqual(edited);
});

it('takes the copy of something else for a file of somebody else', async () => {
  const f = fixture();
  await f.put(chest());
  const before = f.tree(), look = await f.plan(coin());
  expect(look).toMatchObject({ step: 'replace', was: { creationId: CHEST } });
  expect(look.was).not.toHaveProperty('edited');
  await expect(f.put(coin())).rejects.toThrow(COPY_OTHER);
  expect(f.tree()).toEqual(before);
  // The same bytes stay what they are, whoever they came from. Only the note says something else afterwards, and not from a look alone.
  expect((await f.plan(coin('Truhe'))).step).toBe('same');
  expect(f.list()).toMatchObject([{ creationId: CHEST }]);
  expect(await f.put(coin('Truhe'))).toMatchObject({ step: 'same', was: { creationId: COIN, number: 1 } });
  expect(f.tree()).toEqual(before);
  expect(f.list()).toMatchObject([{ creationId: COIN, state: 'same', undo: 'remove' }]);
  // Nobody changed the coin, so it can come again out of the collection. The way back leads to what was there before all of them.
  await f.put(chest('Truhe 2'), PLACE, { replace: true });
  expect(f.list()).toMatchObject([{ creationId: CHEST, state: 'same', undo: 'remove' }]);
  await f.undo();
  expect([f.names(), f.list()]).toEqual([[], []]);
});

it('stops when something changed since the person looked', async () => {
  const f = fixture(), options = { git: false }, agree = async (piece: CopyPiece, change: () => void, more: { replace?: true } = {}) => {
    const { token } = await f.plan(piece);
    change();
    const before = f.tree();
    await expect(f.copies.put(f.scope, f.project, piece, { path: PLACE, token, ...more }, options)).rejects.toThrow(COPY_MOVED);
    expect(f.tree()).toEqual(before);
  };
  await agree(coin(), () => f.write(PLACE, 'plötzlich da'));
  await agree(coin(), () => f.write(PLACE, 'plötzlich anders'), { replace: true });
  await agree(coin(), () => unlinkSync(f.at(PLACE)), { replace: true });
  await f.put(coin());
  await agree(second(), () => f.write(PLACE, 'Münze 1 mit Glanz'));
  // A plan for one version, name or place says nothing about another one.
  const { token } = await f.plan(coin(), 'assets/a.png');
  for (const [piece, path] of [[second(), 'assets/a.png'], [coin('Münze 1', { name: 'Taler' }), 'assets/a.png'], [coin(), 'assets/b.png']] as const)
    await expect(f.copies.put(f.scope, f.project, piece, { path, token }, options)).rejects.toThrow(COPY_MOVED);
  // A picture that was drawn once more may differ a little.
  await f.copies.put(f.scope, f.project, coin('neu gezeichnet'), { path: 'assets/a.png', token }, options);
  expect(f.read('assets/a.png')).toBe('neu gezeichnet');
});

it('looks once more right before it writes', async () => {
  const f = fixture();
  during.written = () => f.write(PLACE, 'in letzter Sekunde');
  await expect(f.put(coin())).rejects.toThrow(COPY_MOVED);
  expect([f.names(), f.read()]).toEqual([[...FOLDERS, PLACE], 'in letzter Sekunde']);
  await f.put(coin(), PLACE, { replace: true });
  during.written = () => f.write(PLACE, 'Münze 1 mit Glanz');
  await expect(f.put(second())).rejects.toThrow(COPY_MOVED);
  expect(f.read()).toBe('Münze 1 mit Glanz');
  during.written = () => unlinkSync(f.at(PLACE));
  await expect(f.put(second(), PLACE, { replace: true })).rejects.toThrow(COPY_MOVED);
  expect(f.names()).toEqual(FOLDERS);
  // Another program was faster and took the file away. What it had in it is on the shelf.
  expect(f.kept().map(name => readFileSync(join(f.replaced, name), 'utf8')).sort()).toEqual(['Münze 1 mit Glanz', 'in letzter Sekunde']);
  // The folder itself could lead somewhere else by now.
  const outside = join(f.root, 'draussen');
  during.written = () => { renameSync(f.at('assets/icons'), outside); symlinkSync(outside, f.at('assets/icons'), 'junction'); };
  await expect(f.put(coin())).rejects.toThrow(COPY_OUTSIDE);
  expect(readdirSync(outside)).toEqual([]);
});

it('reads only the file that it looked at', async () => {
  const f = fixture();
  f.write(PLACE, 'Bild eins');
  f.write('anderes.png', 'Bild zwei');
  during.read = () => { calm(); renameSync(f.at('anderes.png'), f.at(PLACE)); };
  await expect(f.plan(coin())).rejects.toThrow(COPY_MOVED);
  expect((await f.plan(coin())).step).toBe('replace');
});

it('never replaces a file that comes there in the last moment', async () => {
  const f = fixture(), sooner = () => f.write(PLACE, 'schneller');
  // Not every disk can give a file a second name, and copying must not replace anything either.
  for (const place of [sooner, () => { sooner(); refuse('ENOSYS')(); }]) {
    during.place = place;
    await expect(f.put(coin())).rejects.toThrow(COPY_MOVED);
    expect([f.names(), f.read()]).toEqual([[...FOLDERS, PLACE], 'schneller']);
    unlinkSync(f.at(PLACE));
  }
  during.place = refuse('ENOSYS');
  await f.put(coin());
  expect([f.names(), f.read()]).toEqual([[...FOLDERS, PLACE], 'Münze 1']);
});

it('leaves the project as it was when it cannot write', async () => {
  const f = fixture();
  during.written = refuse('ENOSPC');
  await expect(f.put(coin())).rejects.toThrow(COPY_HELD);
  expect(f.tree()).toEqual([]);
  // A new folder stays when somebody else already uses it.
  during.written = () => { f.write('assets/fremd.txt', 'fremd'); refuse('EIO')(); };
  await expect(f.put(coin())).rejects.toThrow(COPY_HELD);
  expect(f.names()).toEqual(['assets/', 'assets/fremd.txt']);
  calm();
  f.write(PLACE, 'von Hand gemalt');
  const before = f.tree(), held = async () => { await expect(f.put(coin(), PLACE, { replace: true })).rejects.toThrow(COPY_HELD); expect([f.tree(), f.kept(), f.list()]).toEqual([before, [], []]); };
  chmodSync(f.at(PLACE), 0o444);
  await held();
  chmodSync(f.at(PLACE), 0o666);
  during.place = refuse('EBUSY');
  await held();
  calm();
  if (windows) { const open = openSync(f.at(PLACE), 'r'); try { await held(); } finally { closeSync(open); } }
  // What lies there has to be safe before anything takes its place.
  removeFolder(f.replaced);
  writeFileSync(f.replaced, 'kein Ordner');
  await expect(f.put(coin(), PLACE, { replace: true })).rejects.toThrow(COPY_HELD);
  expect(f.tree()).toEqual(before);
  unlinkSync(f.replaced);
  await f.put(coin(), PLACE, { replace: true });
  expect(f.read()).toBe('Münze 1');
  // The next version does not come either. The way back is the same as before.
  during.place = refuse('EBUSY');
  await expect(f.put(second())).rejects.toThrow(COPY_HELD);
  calm();
  expect(f.list()).toMatchObject([{ creationId: COIN, state: 'same', undo: 'restore' }]);
});

it('has everything safe on the disk before a file of the person goes', async () => {
  const f = fixture(), { db } = f.store, prepare = db.prepare.bind(db), level = () => db.pragma('synchronous', { simple: true }) as number, usual = level(), steps: string[] = [];
  f.write(PLACE, 'von Hand gemalt');
  vi.spyOn(db, 'prepare').mockImplementation(((sql: string) => { if (sql.startsWith('REPLACE')) steps.push(level() > usual ? 'noted for sure' : 'noted'); return prepare(sql); }) as typeof db.prepare);
  during.sure = what => { steps.push(what); };
  during.placed = () => { steps.push('replaced'); };
  await f.put(coin(), PLACE, { replace: true });
  expect(steps.splice(0)).toEqual(['kept', 'noted for sure', 'replaced', 'noted']);
  await f.undo();
  expect(steps).toEqual(['noted for sure', 'replaced', 'back', 'let go']);
  expect(level()).toBe(usual);
});

it('keeps a file of the person for a month if the notes know nothing of it', async () => {
  const f = fixture(), age = (days: number) => { for (const name of readdirSync(f.replaced)) { const time = Date.now() / 1000 - days * 24 * 60 * 60; utimesSync(join(f.replaced, name), time, time); } };
  f.write(PLACE, 'von Hand gemalt');
  await f.put(coin(), PLACE, { replace: true });
  // A backup of the database came back that is older than the copy.
  f.store.db.prepare('DELETE FROM creation_copies').run();
  f.restart();
  expect(f.kept()).toHaveLength(1);
  age(29);
  expect(f.kept()).toHaveLength(1);
  age(31);
  expect(f.kept()).toEqual([]);
});

it('says when the file did not arrive as it should, and keeps what was there before', async () => {
  const f = fixture();
  f.write(PLACE, 'von Hand gemalt');
  during.placed = file => writeFileSync(file, 'etwas anderes');
  await expect(f.put(coin(), PLACE, { replace: true })).rejects.toThrow(COPY_NOT_RIGHT);
  calm();
  expect(f.list()).toEqual([{ path: PLACE, creationId: COIN, number: 1, format: 'png', at: expect.any(String), state: 'changed', keeps: true }]);
  f.write(PLACE, 'Münze 1');
  expect(f.list()).toMatchObject([{ state: 'same', undo: 'restore' }]);
  await f.undo();
  expect(f.read()).toBe('von Hand gemalt');
  // It is there, so nobody may say that nothing was changed, whichever of the two looks fails.
  for (const [last, path] of [[0, 'assets/eins.png'], [1, 'assets/zwei.png']] as const) {
    let reads = 0;
    during.read = () => { if (reads++ >= last) refuse('EBUSY')(); };
    await expect(f.put(chest(), path)).rejects.toThrow(COPY_NOT_RIGHT);
    calm();
    f.copies.tidy();
    expect(f.list()[0]).toMatchObject({ path, state: 'same', undo: 'remove' });
  }
});

it.each([
  ['assets/muenze.png', 'assets/muenze.png'], ['.\\assets\\Icons\\Münze.PNG', 'assets/Icons/Münze.PNG'], [' assets / muenze.png ', 'assets/muenze.png'], ['Mu\u0308nze.png', 'M\u00fcnze.png'], ['muenze.png', 'muenze.png'], ['a.b/c-d_e (1) [2].png', 'a.b/c-d_e (1) [2].png'],
  ['nullen/console.png', 'nullen/console.png'], ['1/2/3/4/5/6/7/8/9/10/11/m.png', '1/2/3/4/5/6/7/8/9/10/11/m.png'], [`${'x'.repeat(116)}.png`, `${'x'.repeat(116)}.png`],
])('reads %j as a place in the project', (value, path) => { expect(copyPath(value, 'png')).toBe(path); });

it.each([
  undefined, null, 7, {}, '', ' ', '/', './', '/assets/m.png', '\\assets\\m.png', '//server/teil/m.png', '\\\\server\\teil\\m.png', '\\\\?\\C:\\m.png', 'C:\\m.png', 'C:m.png', 'file:///m.png', '../m.png', 'assets/../../m.png', 'assets/..\\m.png', '..', '.', 'assets/./m.png', '././m.png', 'assets//m.png', 'assets/',
  'assets/m\0.png', 'assets/m\n.png', 'assets\t/m.png', 'assets/m\u202egnp.png', '\u200c.git/m.png', 'assets/\ud800.png', 'a<b.png', 'a>b.png', 'a"b.png', 'a|b.png', 'a?b.png', 'a*b.png', 'm.png:strom.png', 'assets./m.png', 'assets/m.png.', 'assets /. /m.png',
  'nul.png', 'NUL.png', 'con/m.png', 'assets/AUX.png', 'prn.a.png', 'com1.png', 'LPT9/m.png', 'com\u00b9.png', 'conin$.png', 'nul .png', '.git/m.png', '.GIT/m.png', '.github/m.png', '.claude/m.png', 'assets/.m.png', '.png', 'node_modules/m.png', 'a/Node_Modules/m.png',
  `${'a/'.repeat(12)}m.png`, `${'x'.repeat(117)}.png`, `${'x'.repeat(121)}/m.png`, `${'x'.repeat(100)}/${'y'.repeat(97)}.png`, 'assets/m', 'png', 'assets/png', 'assets/m.exe', 'assets/m.png.exe', 'assets/m.png/m', 'assets/m.svg', 'assets/m.jpg',
])('never takes %j for one', value => { expect(() => copyPath(value, 'png')).toThrow(COPY_NAME); });

it('takes both names of a JPEG for the same kind, and no other two', () => {
  expect([copyPath('m.jpeg', 'jpg'), copyPath('m.JPG', 'jpeg')]).toEqual(['m.jpeg', 'm.JPG']);
  for (const [path, ending] of [['m.rbxm', 'rbxmx'], ['m.png', 'jpg'], ['m.jpg', 'png']] as const) expect(() => copyPath(path, ending)).toThrow(COPY_NAME);
});

it('never leaves the project over a link, a short name or another repository', async () => {
  const f = fixture(), outside = join(f.root, 'draussen');
  mkdirSync(join(outside, 'icons'), { recursive: true });
  const refused = async (path: string, words: string) => {
    await expect(f.plan(coin(), path)).rejects.toThrow(words);
    await expect(f.copies.put(f.scope, f.project, coin(), { path, token: '', replace: true }, { git: false })).rejects.toThrow(words);
    await expect(f.undo(path)).rejects.toThrow(words);
  };
  symlinkSync(outside, f.at('verweis'), 'junction');
  mkdirSync(f.at('assets'));
  symlinkSync(join(outside, 'icons'), f.at('assets/icons'), 'junction');
  symlinkSync(outside, f.at('ziel.png'), 'junction');
  for (const path of ['verweis/muenze.png', 'verweis/icons/muenze.png', 'verweis/neu/muenze.png', PLACE, 'ziel.png', 'ziel.png/muenze.png']) await refused(path, COPY_OUTSIDE);
  // A file in the way is no folder.
  f.write('README.md', 'Marktstand');
  await refused('README.md/muenze.png', COPY_OUTSIDE);
  // Another repository inside of this one, and a linked one that only has a file.
  mkdirSync(f.at('fremd/.git'), { recursive: true });
  f.write('modul/.git', 'gitdir: ../.git/modules/modul\n');
  await refused('fremd/muenze.png', COPY_OUTSIDE);
  await refused('modul/neu/muenze.png', COPY_OUTSIDE);
  // Windows has a second, short name for everything.
  mkdirSync(f.at('.git'));
  if (existsSync(f.at('GIT~1'))) await refused('GIT~1/muenze.png', COPY_NAME);
  let linked = false;
  try { writeFileSync(join(outside, 'geheim.png'), 'fremd'); symlinkSync(join(outside, 'geheim.png'), f.at('datei.png'), 'file'); linked = true; } catch { /* Windows without the right to create links. */ }
  if (linked) await refused('datei.png', COPY_OUTSIDE);
  expect(readdirSync(join(outside, 'icons'))).toEqual([]);
  expect(readdirSync(outside).filter(name => name !== 'geheim.png')).toEqual(['icons']);
});

it('says what is in the way', async () => {
  const f = fixture();
  mkdirSync(f.at('ordner.png'));
  await expect(f.plan(coin(), 'ordner.png')).rejects.toThrow(COPY_FOLDER);
  f.write('gross.png', Buffer.alloc(25 * 1024 * 1024 + 1));
  await expect(f.plan(coin(), 'gross.png')).rejects.toThrow(COPY_LARGE);
  await expect(f.plan(coin(), '../muenze.png')).rejects.toThrow(COPY_NAME);
  for (const root of [join(f.root, 'weg'), join(f.root, 'studio.sqlite'), '']) {
    await expect(f.copies.plan(f.scope, root, coin(), PLACE, { git: false })).rejects.toThrow(COPY_NO_ROOT);
    await expect(findPlace(root, wish())).rejects.toThrow(COPY_NO_ROOT);
  }
});

it.runIf(windows)('goes by the names on the disk where capital letters do not matter', async () => {
  const f = fixture();
  await f.put(coin(), 'Assets/Icons/Muenze.png');
  const before = f.tree();
  expect(await f.plan(coin(), 'ASSETS/icons/MUENZE.PNG')).toMatchObject({ path: 'Assets/Icons/Muenze.png', step: 'same' });
  await f.put(coin(), 'assets/ICONS/muenze.png');
  expect(f.tree()).toEqual(before);
  expect(f.list()).toHaveLength(1);
  // A new name in a folder that is there gets the spelling of the folder.
  expect((await f.plan(coin(), 'assets/icons/Neu.png')).path).toBe('Assets/Icons/Neu.png');
  // The note finds its file again in other letters.
  unlinkSync(f.at('Assets/Icons/Muenze.png'));
  await f.put(coin(), 'Assets/Icons/MUENZE.png');
  expect(f.list().map(({ path }) => path)).toEqual(['Assets/Icons/MUENZE.png']);
});

it('shows a picture that lies there, and a drawing only in its plain form', async () => {
  const f = fixture(), there = async (path: string, content: string | Buffer, ending: string) => { f.write(path, content); const { size, type, bytes } = (await f.plan(coin('neu', { ending }), path)).there!; return [size, type, bytes && Buffer.from(bytes).toString('latin1')]; };
  const plain = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path d='M4 4h16v16H4z'/></svg>`, foreign = plain.replace('<path', '<script>alert(1)</script><path');
  expect(await there('m.png', Buffer.from([0x89, 0x50, 0xff]), 'png')).toEqual([3, 'image/png', '\x89P\xff']);
  expect(await there('m.JPEG', 'Foto', 'jpg')).toEqual([4, 'image/jpeg', 'Foto']);
  expect(await there('m.svg', plain, 'svg')).toEqual([plain.length, 'image/svg+xml', readIcon(plain)]);
  expect(await there('fremd.svg', foreign, 'svg')).toEqual([foreign.length, undefined, undefined]);
  expect(await there('m.glb', 'glTF', 'glb')).toEqual([4, undefined, undefined]);
  expect(await there('gross.png', Buffer.alloc(8 * 1024 * 1024 + 1), 'png')).toEqual([8 * 1024 * 1024 + 1, undefined, undefined]);
});

it('knows after a restart what lies where, and has no other files left', async () => {
  const f = fixture(), icon = '<svg>\n<path/>\n</svg>\n';
  f.write('a.png', 'von Hand gemalt');
  await f.put(coin(), 'a.png', { replace: true });
  for (const path of ['b.png', 'c.png']) await f.put(coin(), path);
  await f.put(drawing(icon), 'd.svg');
  const [kept] = f.kept();
  writeFileSync(join(f.replaced, 'uebrig.png'), 'ohne Vermerk');
  utimesSync(join(f.replaced, 'uebrig.png'), 1, 1);
  f.write('b.png', 'Münze 1 mit Glanz');
  unlinkSync(f.at('c.png'));
  // Git may write a text with other line ends. Nobody changed it by that.
  f.write('d.svg', icon.replaceAll('\n', '\r\n'));
  f.restart();
  expect(f.list().map(({ path, state, undo }) => [path, state, undo])).toEqual([['d.svg', 'same', 'remove'], ['c.png', 'gone', undefined], ['b.png', 'changed', undefined], ['a.png', 'same', 'restore']]);
  // Whoever only reads the notes removes nothing.
  expect(readdirSync(f.replaced).sort()).toEqual([kept, 'uebrig.png'].sort());
  expect(f.kept()).toEqual([kept]);
  expect((await f.plan(drawing(icon), 'd.svg')).step).toBe('same');
  expect((await f.plan(drawing(icon.replace('path', 'rect')), 'd.svg')).step).toBe('same');
  expect(await f.plan(coin(), 'c.png')).toMatchObject({ step: 'new', was: { creationId: COIN } });
  // A model can be a text as well, whatever its name ends with. Where a zero byte stands, every byte counts.
  for (const [ending, mark, state] of [['fbx', '; FBX 7.4.0', 'same'], ['png', '\x89PNG\0', 'changed']] as const) {
    await f.put(coin(`${mark}\r\nb`, { ending }), `e.${ending}`);
    f.write(`e.${ending}`, `${mark}\nb`);
    expect(f.list()[0]).toMatchObject({ path: `e.${ending}`, state });
  }
  await f.undo('a.png');
  expect(f.read('a.png')).toBe('von Hand gemalt');
});

it('reads a file only once after it changed, and none without the folder', async () => {
  const f = fixture(), states = () => [f.list(), f.list(), f.list()].map(([copy]) => copy!.state);
  // Two texts of the same length, written right after each other, can have the same time on Windows. Nobody saves that fast.
  const save = (text: string, seconds: number) => { const time = Date.now() / 1000 + seconds; f.write(PLACE, text); utimesSync(f.at(PLACE), time, time); };
  await f.put(coin());
  during.read = vi.fn();
  expect(states()).toEqual(['same', 'same', 'same']);
  expect(during.read).not.toHaveBeenCalled();
  save('Münze 1', 1);
  expect(states()).toEqual(['same', 'same', 'same']);
  expect(during.read).toHaveBeenCalledTimes(1);
  save('Münze 9', 2);
  expect(states()).toEqual(['changed', 'changed', 'changed']);
  expect(during.read).toHaveBeenCalledTimes(2);
  unlinkSync(f.at(PLACE));
  mkdirSync(f.at(PLACE));
  expect(states()).toEqual(['changed', 'changed', 'changed']);
  removeFolder(f.at('assets'));
  f.write('assets', 'kein Ordner');
  expect(states()).toEqual(['gone', 'gone', 'gone']);
  // Without a project folder there is nothing to show, as long as nothing of the person is kept. One that is out of reach says nothing about its files.
  expect(f.copies.list(f.scope, null)).toEqual([]);
  expect(f.copies.list(f.scope, join(f.root, 'weg'))).toEqual([{ path: PLACE, creationId: COIN, number: 1, format: 'png', at: expect.any(String), state: 'away' }]);
});

it('takes a new file away again, and only the folders that were made for it', async () => {
  const f = fixture();
  mkdirSync(f.at('assets'));
  await f.put(coin());
  expect(f.list()).toMatchObject([{ state: 'same', undo: 'remove' }]);
  await f.undo();
  expect([f.names(), f.list()]).toEqual([['assets/'], []]);
  await expect(f.undo()).rejects.toThrow(COPY_NO_WAY_BACK);
  await f.put(coin());
  f.write('assets/icons/fremd.txt', 'fremd');
  await f.undo();
  expect(f.names()).toEqual([...FOLDERS, 'assets/icons/fremd.txt']);
});

/** Not a single byte may be missing when it comes back. */
const ORIGINAL = Buffer.from('\x89PNG\r\n\x1a\n\0von Hand gemalt\r\n', 'latin1');
it.each<[string, (f: Fixture) => void]>([
  ['right away', () => {}], ['after a restart', f => f.restart()], ['when the project no longer keeps them', f => f.copies.keepOnly(f.scope, [])],
  ['when the last one is gone', f => unlinkSync(f.at(PLACE))], ['when its whole folder is gone', f => removeFolder(f.at('assets'))],
])('leads from any number of versions back to the work of the person %s', async (_, meanwhile) => {
  const f = fixture();
  f.write(PLACE, ORIGINAL);
  await f.put(coin(), PLACE, { replace: true });
  for (const piece of [second(), coin(), second()]) await f.put(piece);
  meanwhile(f);
  expect(f.list()).toMatchObject([{ creationId: COIN_2, undo: 'restore', keeps: true }]);
  expect(f.kept()).toHaveLength(1);
  await f.undo();
  expect(readFileSync(f.at(PLACE))).toEqual(ORIGINAL);
  expect([f.list(), f.kept()]).toEqual([[], []]);
  await expect(f.undo()).rejects.toThrow(COPY_NO_WAY_BACK);
});

it('loses no work of the person, whatever came in between', async () => {
  const f = fixture();
  f.write(PLACE, 'von Hand gemalt');
  await f.put(coin(), PLACE, { replace: true });
  // Somebody goes on with the copy, and later the next version takes its place.
  f.write(PLACE, 'Münze 1 mit Glanz');
  await f.put(second(), PLACE, { replace: true });
  // What a note leads to stays, however old it is.
  for (const name of f.kept()) utimesSync(join(f.replaced, name), 1, 1);
  expect(f.kept()).toHaveLength(2);
  await f.undo();
  expect(f.read()).toBe('Münze 1 mit Glanz');
  expect(f.list()).toEqual([{ path: PLACE, creationId: COIN, number: 1, format: 'png', at: expect.any(String), state: 'changed', keeps: true }]);
  unlinkSync(f.at(PLACE));
  // Where nothing lies any more another version comes and goes. The first file is still the nearest one that there is.
  await f.put(second());
  expect(f.list()).toMatchObject([{ creationId: COIN_2, state: 'same', undo: 'remove', keeps: true }]);
  unlinkSync(f.at(PLACE));
  expect(f.list()).toMatchObject([{ creationId: COIN_2, state: 'gone', undo: 'restore', keeps: true }]);
  // Somebody else can be faster there. Then nothing comes in the place of that file.
  during.place = () => f.write(PLACE, 'schneller');
  await expect(f.undo()).rejects.toThrow(COPY_MOVED);
  calm();
  expect([f.read(), f.kept().length]).toEqual(['schneller', 1]);
  unlinkSync(f.at(PLACE));
  await f.undo();
  expect([f.read(), f.list(), f.kept()]).toEqual(['von Hand gemalt', [], []]);
});

it('leads back only in the project folder that the file came from', async () => {
  const f = fixture(), other = join(f.root, 'Kopie'), there = join(other, PLACE), options = { git: false }, list = (root: string | null) => f.copies.list(f.scope, root).map(({ creationId, state, undo, keeps }) => [creationId, state, undo, keeps]);
  f.write(PLACE, 'von Hand gemalt');
  await f.put(coin(), PLACE, { replace: true });
  cpSync(f.project, other, { recursive: true });
  expect([f.project, other, join(f.root, 'weg'), null].map(list)).toEqual([[[COIN, 'same', 'restore', true]], [[COIN, 'same', undefined, true]], [[COIN, 'away', undefined, true]], [[COIN, 'away', undefined, true]]]);
  await expect(f.copies.undo(f.scope, other, PLACE, options)).rejects.toThrow(COPY_NO_WAY_BACK);
  unlinkSync(there);
  expect(list(other)).toEqual([[COIN, 'gone', undefined, true]]);
  await expect(f.copies.undo(f.scope, other, PLACE, options)).rejects.toThrow(COPY_NO_WAY_BACK);
  expect(existsSync(there)).toBe(false);
  // The next version has a way back of its own there. It takes nothing from the one in the first folder.
  writeFileSync(there, 'Münze 1');
  const { token, step } = await f.copies.plan(f.scope, other, second(), PLACE, options);
  expect(step).toBe('update');
  await f.copies.put(f.scope, other, second(), { path: PLACE, token }, options);
  expect([f.project, other].map(list)).toEqual([[[COIN_2, 'gone', undefined, true]], [[COIN_2, 'same', 'restore', true]]]);
  await f.copies.undo(f.scope, other, PLACE, options);
  expect(readFileSync(there, 'utf8')).toBe('Münze 1');
  await f.undo();
  expect([f.read(), f.list(), f.kept()]).toEqual(['von Hand gemalt', [], []]);
});

it('does not take a file that came back for work on the copy', async () => {
  const f = fixture(), original = 'Zeile eins\nZeile zwei\n', look = () => f.list().map(({ creationId, state, undo, keeps }) => [creationId, state, undo, keeps]);
  f.write(PLACE, original);
  await f.put(coin(), PLACE, { replace: true });
  const before = f.list();
  // Another branch has it, maybe with other line ends.
  for (const text of [original, original.replaceAll('\n', '\r\n')]) {
    f.write(PLACE, text);
    expect(look()).toEqual([[COIN, 'gone', undefined, true]]);
    await expect(f.changed()).rejects.toThrow(COPY_MOVED);
    await expect(f.undo()).rejects.toThrow(COPY_NO_WAY_BACK);
    const plan = await f.plan(second());
    expect(plan.step).toBe('replace');
    expect(plan).not.toHaveProperty('was');
    // Something else with the same content does not take over the note by a look alone.
    expect((await f.plan(chest(original))).step).toBe('same');
  }
  f.write(PLACE, 'Münze 1');
  expect(f.list()).toEqual(before);
  // On the other branch another version can come and go. This one keeps its story, and so does the work on it.
  f.write(PLACE, 'Münze 1 mit Glanz');
  await f.put(second(), PLACE, { replace: true });
  f.write(PLACE, original);
  expect(look()).toEqual([[COIN_2, 'gone', undefined, true]]);
  await f.put(chest(), PLACE, { replace: true });
  await f.undo();
  expect([f.read(), look()]).toEqual([original, [[COIN_2, 'gone', undefined, true]]]);
  f.write(PLACE, 'Münze 2');
  expect(look()).toEqual([[COIN_2, 'same', 'restore', true]]);
  await f.undo();
  expect(f.read()).toBe('Münze 1 mit Glanz');
  f.write(PLACE, 'Münze 1');
  await f.undo();
  expect([f.read(), f.list(), f.kept()]).toEqual([original, [], []]);
});

it('hands out the file of the person where it cannot come back by itself', async () => {
  const f = fixture(), original = (path = PLACE) => { const { name, bytes } = f.copies.original(f.scope, path); return [name, bytes.toString()]; }, nothing = (path?: string) => { expect(() => original(path)).toThrow(COPY_NO_WAY_BACK); };
  nothing();
  await f.put(chest(), 'truhe.png');
  nothing('truhe.png');
  f.write(PLACE, 'von Hand gemalt');
  await f.put(coin(), PLACE, { replace: true });
  // Somebody went on with the copy.
  f.write(PLACE, 'Münze 1 mit Glanz');
  expect(original()).toEqual(['muenze.png', 'von Hand gemalt']);
  await f.put(second(), PLACE, { replace: true });
  expect(original()).toEqual(['muenze.png', 'Münze 1 mit Glanz']);
  // Then the file was gone for a while. The nearest one that is kept still counts.
  unlinkSync(f.at(PLACE));
  await f.put(coin());
  renameSync(f.project, join(f.root, 'anderswo'));
  const before = [f.copies.list(f.scope, null), f.kept()];
  expect(original()).toEqual(['muenze.png', 'Münze 1 mit Glanz']);
  expect([f.copies.list(f.scope, null), f.kept()]).toEqual(before);
  for (const name of f.kept()) writeFileSync(join(f.replaced, name), 'kaputt');
  nothing();
});

it('takes nothing back over a file that somebody changed', async () => {
  const f = fixture(), refused = async (words: string) => {
    const before = f.tree();
    expect(f.list()[0]).not.toHaveProperty('undo');
    await expect(f.undo()).rejects.toThrow(words);
    expect(f.tree()).toEqual(before);
  };
  f.write(PLACE, 'von Hand gemalt');
  await expect(f.undo()).rejects.toThrow(COPY_NO_WAY_BACK);
  await f.put(coin(), PLACE, { replace: true });
  f.write(PLACE, 'Münze 1 mit Glanz');
  await refused(COPY_EDITED);
  f.write(PLACE, 'Münze 1');
  chmodSync(f.at(PLACE), 0o444);
  await refused(COPY_HELD);
  chmodSync(f.at(PLACE), 0o666);
  // Somebody moved the folder and left a link in its place.
  const away = join(f.root, 'anderswo');
  renameSync(f.at('assets/icons'), away);
  symlinkSync(away, f.at('assets/icons'), 'junction');
  await refused(COPY_OUTSIDE);
  unlinkSync(f.at('assets/icons'));
  renameSync(away, f.at('assets/icons'));
  expect(f.list()).toMatchObject([{ undo: 'restore' }]);
  // The kept file is of no use any more, first because of its content and then because it is gone.
  const kept = join(f.replaced, f.kept()[0]!);
  writeFileSync(kept, 'kaputt gemalt !');
  await expect(f.undo()).rejects.toThrow(COPY_NO_WAY_BACK);
  unlinkSync(kept);
  await refused(COPY_NO_WAY_BACK);
  // A new file that is protected stays as well.
  await f.put(chest(), 'truhe.png');
  chmodSync(f.at('truhe.png'), 0o444);
  await expect(f.undo('truhe.png')).rejects.toThrow(COPY_HELD);
  expect(f.read('truhe.png')).toBe('Truhe');
  chmodSync(f.at('truhe.png'), 0o666);
});

const replaced = async (f: Fixture) => { f.write(PLACE, 'von Hand gemalt'); await f.put(coin(), PLACE, { replace: true }); };
const works: [string, (f: Fixture) => unknown, (f: Fixture) => Promise<unknown>, 'place' | 'take'][] = [
  ['a new file came', () => {}, f => f.put(coin()), 'place'],
  ['a file took the place of another one', f => f.write(PLACE, 'von Hand gemalt'), f => f.put(coin(), PLACE, { replace: true }), 'place'],
  ['the next version came', replaced, f => f.put(second()), 'place'],
  ['a file came back', replaced, f => f.undo(), 'place'],
  ['a file came back into a folder that was gone', async f => { await replaced(f); removeFolder(f.at('assets')); }, f => f.undo(), 'place'],
  ['a new file went away again', f => f.put(coin()), f => f.undo(), 'take'],
];
it.each(works.flatMap(([what, prepare, work, moment]) => [['before', false] as const, ['after', true] as const].map(([when, done]) => [when, what, prepare, work, moment, done] as const)))('finds out what happened if the app ended right %s %s', async (_, _what, prepare, work, moment, done) => {
  const f = fixture(), look = () => [f.kept().length, f.names(), f.names().filter(name => !name.endsWith('/')).map(name => f.read(name)), f.list()];
  await prepare(f);
  const before = look();
  let after: unknown;
  await cut(f, done ? ({ place: 'placed', take: 'taken' } as const)[moment] : moment, async () => { await work(f); after = look(); });
  f.copies.tidy();
  expect(look()).toEqual(done ? after : before);
});

it('keeps the file of the person as long as nobody can tell what happened', async () => {
  const f = fixture(), away = join(f.root, 'anderswo');
  f.write(PLACE, 'von Hand gemalt');
  await cut(f, 'placed', () => f.put(coin(), PLACE, { replace: true }));
  // At the next start the project is out of reach, and after that somebody has already gone on with the new file.
  renameSync(f.project, away);
  expect(f.kept()).toHaveLength(1);
  renameSync(away, f.project);
  f.write(PLACE, 'Münze 1 mit Glanz');
  expect(f.kept()).toHaveLength(1);
  expect(f.list()).toEqual([{ path: PLACE, creationId: COIN, number: 1, format: 'png', at: expect.any(String), state: 'changed', keeps: true }]);
  unlinkSync(f.at(PLACE));
  await f.undo();
  expect(f.read()).toBe('von Hand gemalt');
  // Nobody has to wait for the next start. The next copy finds out first as well.
  await cut(f, 'placed', () => f.put(coin(), 'neu/muenze.png'));
  expect(f.names().some(name => name.endsWith('.tmp'))).toBe(true);
  await f.put(second(), 'neu/muenze.png');
  expect(f.names()).toEqual([...FOLDERS, PLACE, 'neu/', 'neu/muenze.png']);
  await f.undo('neu/muenze.png');
  expect(f.names()).toEqual([...FOLDERS, PLACE]);
});

it('loses nothing when somebody looks or cleans up while a file comes', async () => {
  const f = fixture(), edited = 'Münze 1 mit Glanz', refused: Promise<unknown>[] = [], meanwhile = () => {
    f.copies.keepOnly(f.scope, []);
    f.copies.forget(f.scope, PLACE);
    void f.plan(chest(edited));
    refused.push(expect(f.copies.note(f.scope, f.project, PLACE, { creationId: CHEST, format: 'png', sha256: sha(edited) })).rejects.toThrow(COPY_MOVED));
    f.copies.tidy();
  };
  await f.put(coin());
  f.write(PLACE, edited);
  during.place = meanwhile;
  await f.put(second(), PLACE, { replace: true });
  calm();
  expect(f.list()).toMatchObject([{ creationId: COIN_2, state: 'same', undo: 'restore', keeps: true }]);
  await f.undo();
  expect(f.read()).toBe(edited);
  await cut(f, 'place', () => f.put(second(), PLACE, { replace: true }), meanwhile);
  f.copies.tidy();
  expect([f.names(), f.read()]).toEqual([[...FOLDERS, PLACE], edited]);
  expect(f.list()).toMatchObject([{ creationId: COIN, state: 'changed' }]);
  await Promise.all(refused);
  expect(refused).toHaveLength(2);
});

it('still knows that a version was on its way when somebody looked at the one before it', async () => {
  const f = fixture();
  await f.put(coin());
  await cut(f, 'place', () => f.put(second()), () => void f.plan(coin()));
  f.copies.tidy();
  expect(f.names()).toEqual([...FOLDERS, PLACE]);
  expect([f.read(), f.list()]).toMatchObject(['Münze 1', [{ creationId: COIN, state: 'same', undo: 'remove' }]]);
});

it('does one thing at a time in one place', async () => {
  const f = fixture(), put = async (piece: CopyPiece, path: string) => f.copies.put(f.scope, f.project, piece, { path, token: plans.get(path)! }, { git: false }), plans = new Map<string, string>();
  for (const path of [PLACE, 'truhe.png']) plans.set(path, (await f.plan(coin(), path)).token);
  const both = await Promise.allSettled([put(coin(), PLACE), put(coin(), PLACE), f.undo().then(() => undefined), put(coin(), 'truhe.png')]);
  expect(both.map(result => result.status === 'rejected' ? (result.reason as Error).message : result.value?.step)).toEqual(['same', COPY_BUSY, COPY_BUSY, 'same']);
  await f.undo();
  expect(f.names()).toEqual(['truhe.png']);
});

it('keeps the notes of every place apart', async () => {
  const f = fixture(), { projectId } = f.scope, team = (expectedMemberId: string) => ({ projectId, team: { workspaceId: 'd0000000-0000-4000-8000-000000000001', expectedMemberId } });
  const mika = team('e0000000-0000-4000-8000-000000000001'), boss = team('e0000000-0000-4000-8000-000000000002'), lists = () => [f.scope, mika, boss].map(scope => f.copies.list(scope, f.project).map(({ creationId }) => creationId));
  await f.put(coin());
  expect(lists()).toEqual([[COIN], [], []]);
  const look = await f.copies.plan(mika, f.project, second(), PLACE, { git: false });
  expect(look.step).toBe('replace');
  expect(look).not.toHaveProperty('was');
  // An agreement counts only where it was given.
  await expect(f.copies.put(boss, f.project, second(), { path: PLACE, token: look.token, replace: true }, { git: false })).rejects.toThrow(COPY_MOVED);
  await f.copies.put(mika, f.project, second(), { path: PLACE, token: look.token, replace: true }, { git: false });
  expect(lists()).toEqual([[COIN], [COIN_2], []]);
  expect(f.list()).toMatchObject([{ state: 'changed' }]);
  f.copies.keepOnly(boss, []);
  f.copies.forget(boss, PLACE);
  expect(lists()).toEqual([[COIN], [COIN_2], []]);
  f.store.db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
  expect(lists()).toEqual([[], [COIN_2], []]);
});

it('forgets a copy without touching its file', async () => {
  const f = fixture();
  f.write(PLACE, 'von Hand gemalt');
  await f.put(coin(), PLACE, { replace: true });
  for (const path of ['assets/truhe.png', 'assets/kiste.png']) await f.put(chest(), path);
  const before = f.tree(), left = () => [f.list().map(({ path, keeps }) => [path, keeps]), f.kept().length];
  f.copies.keepOnly(f.scope, [COIN, CHEST]);
  expect(left()).toEqual([[['assets/kiste.png', undefined], ['assets/truhe.png', undefined], [PLACE, true]], 1]);
  // Where no file of the person is kept, nothing goes but this one note.
  f.copies.forget(f.scope, 'assets/truhe.png');
  expect(left()).toEqual([[['assets/kiste.png', undefined], [PLACE, true]], 1]);
  // A note that leads to a file of the person stays, also when the project no longer keeps what it is about.
  f.copies.keepOnly(f.scope, []);
  expect(left()).toEqual([[[PLACE, true]], 1]);
  // Only the person can let that go, also without a project folder.
  expect(f.copies.list(f.scope, null)).toMatchObject([{ path: PLACE, state: 'away', keeps: true }]);
  f.copies.forget(f.scope, PLACE);
  expect([left(), f.copies.list(f.scope, null)]).toEqual([[[], 0], []]);
  expect(f.tree()).toEqual(before);
});

it('gives a changed copy to the next version, if it is still the one that was read', async () => {
  const f = fixture(), now = { creationId: COIN_2, number: 2, format: 'file' as const }, note = (sha256: string) => f.copies.note(f.scope, f.project, PLACE, { ...now, sha256 });
  f.write(PLACE, 'von Hand gemalt');
  await expect(f.changed()).rejects.toThrow(COPY_MOVED);
  await f.put(coin(), PLACE, { replace: true });
  await expect(f.changed()).rejects.toThrow(COPY_MOVED);
  f.write(PLACE, 'Münze 1 mit Glanz');
  const found = await f.changed();
  expect(found).toEqual({ creationId: COIN, file: f.at(PLACE), sha256: sha('Münze 1 mit Glanz') });
  f.write(PLACE, 'Münze 1 mit mehr Glanz');
  await expect(note(found.sha256)).rejects.toThrow(COPY_MOVED);
  await note((await f.changed()).sha256);
  // It is a version of its own from now on. What was there before all of them is still the way back.
  expect(f.list()).toEqual([{ path: PLACE, ...now, at: expect.any(String), state: 'same', undo: 'restore', keeps: true }]);
  await f.undo();
  expect(f.read()).toBe('von Hand gemalt');
  unlinkSync(f.at(PLACE));
  await expect(f.changed()).rejects.toThrow(COPY_MOVED);
  await expect(note(found.sha256)).rejects.toThrow(COPY_MOVED);
});

const CARD = 'f0000000-0000-4000-8000-000000000001', GIVEN = 'f0000000-0000-4000-8000-000000000002';
function wish(more: Partial<PlaceWish> = {}): PlaceWish { return { name: 'muenze', ending: 'png', alike: ['png', 'jpg', 'svg'], earlier: [], known: [], hints: [], ...more }; }
function projectWith(...paths: string[]) {
  const f = fixture();
  for (const path of paths) if (path.endsWith('/')) mkdirSync(f.at(path), { recursive: true }); else f.write(path, 'x');
  // The time stands still, so that a busy computer still gets to the last folder.
  return { ...f, find: (more?: Partial<PlaceWish>) => { vi.spyOn(Date, 'now').mockReturnValue(1); return findPlace(f.project, wish(more)); } };
}

it('notices a version that somebody else has already brought', async () => {
  const f = projectWith('bilder/1.png', 'bilder/2.png'), place = 'src/icons/coin.png', hints = [{ cardId: CARD, place: 'bilder/1.png' }], find = (piece: CopyPiece, more: Partial<PlaceWish> = {}) => f.find({ ending: piece.ending, known: f.copies.known(f.scope, f.project, piece), hints, ...more });
  f.write(place, 'Münze 1');
  f.write('src/icons/anders.png', 'Münze 9');
  f.write('node_modules/icons/coin.png', 'Münze 2');
  expect(await find(coin())).toMatchObject({ path: place, from: 'copy' });
  expect(await find(second())).toMatchObject({ path: 'bilder/1.png', from: 'card' });
  expect(await find(coin(), { earlier: ['bilder/2.png'] })).toMatchObject({ path: 'bilder/2.png', from: 'copy' });
  // One look is enough to have it with the other copies, and nothing in the project changes by that.
  const before = f.tree();
  expect((await f.plan(coin(), place)).step).toBe('same');
  expect(f.list()).toEqual([{ path: place, creationId: COIN, number: 1, format: 'png', at: expect.any(String), state: 'same' }]);
  expect(f.tree()).toEqual(before);
  // The next version takes its place without a question, and the way back leads to the file that was brought.
  await f.put(second(), place);
  expect(f.list()).toMatchObject([{ creationId: COIN_2, undo: 'restore' }]);
  await f.undo(place);
  expect([f.read(place), f.list()]).toMatchObject(['Münze 1', [{ path: place, creationId: COIN, state: 'same' }]]);
  // Git may have given a text other line ends.
  const icon = '<svg>\n<path/>\n</svg>\n', windowsIcon = icon.replaceAll('\n', '\r\n');
  for (const [there, piece] of [[icon, windowsIcon], [windowsIcon, icon]] as const) {
    f.write('src/icons/coin.svg', there);
    expect(await find(drawing(piece))).toMatchObject({ path: 'src/icons/coin.svg', from: 'copy' });
  }
});

it('goes along with a file that somebody moved', async () => {
  const f = projectWith('bilder/1.png', 'ui/'), place = 'ui/taler.png', find = (piece: CopyPiece) => f.find({ known: f.copies.known(f.scope, f.project, piece) });
  await f.put(coin());
  // A second one that somebody copied is not the first one.
  f.write(place, 'Münze 1');
  expect(await f.plan(second(), place)).toMatchObject({ step: 'replace' });
  unlinkSync(f.at(place));
  renameSync(f.at(PLACE), f.at(place));
  for (const piece of [coin(), second()]) expect(await find(piece)).toMatchObject({ path: place, from: 'copy' });
  // Something else does not take it for its own.
  const other = await f.plan(chest(), place);
  expect(other.step).toBe('replace');
  expect(other).not.toHaveProperty('was');
  expect(await f.plan(second(), place)).toMatchObject({ step: 'update', was: { creationId: COIN, number: 1 } });
  expect(f.list()).toMatchObject([{ path: PLACE, state: 'gone' }]);
  await f.put(second(), place);
  expect(f.list()).toMatchObject([{ path: place, creationId: COIN_2, state: 'same', undo: 'restore' }]);
  await f.undo(place);
  expect([f.read(place), f.list()]).toMatchObject(['Münze 1', [{ path: place, creationId: COIN, state: 'same' }]]);
  // The version itself comes before an older one.
  renameSync(f.at(place), f.at('bilder/alt.png'));
  f.write('ui/neu.png', 'Münze 2');
  expect((await find(second())).path).toBe('ui/neu.png');
  // It is enough to look at it at its new place.
  expect((await f.plan(coin(), 'bilder/alt.png')).step).toBe('same');
  expect(f.list().map(({ path, state }) => [path, state])).toEqual([['bilder/alt.png', 'same']]);
});

it('keeps both ways back when somebody moved one copy over another', async () => {
  const f = fixture(), place = 'ui/taler.png';
  f.write(PLACE, 'von Hand gemalt');
  f.write(place, 'Schild');
  await f.put(coin(), PLACE, { replace: true });
  await f.put(chest(), place, { replace: true });
  renameSync(f.at(PLACE), f.at(place));
  expect(await f.plan(second(), place)).toMatchObject({ step: 'update', was: { creationId: COIN } });
  await f.put(second(), place);
  expect(f.list().map(({ path, creationId, state, undo }) => [path, creationId, state, undo])).toEqual([[place, COIN_2, 'same', 'restore'], [PLACE, COIN, 'gone', 'restore']]);
  await f.undo(place);
  await f.undo();
  expect([f.read(place), f.read(), f.list()]).toEqual(['Schild', 'von Hand gemalt', []]);
});

it.runIf(windows)('takes no place that is too long for Git', async () => {
  const folder = 'o'.repeat(100), f = projectWith(`${folder}/1.png`), name = (length: number) => 'x'.repeat(length - `${f.project}/${folder}/.png`.length), longest = `${folder}/${name(259)}.png`;
  await f.put(coin(), longest);
  expect([f.at(longest).length, f.read(longest)]).toEqual([259, 'Münze 1']);
  await expect(f.plan(coin(), `${folder}/${name(260)}.png`)).rejects.toThrow(COPY_NAME);
  // Then it is no good suggestion either.
  expect(await f.find({ name: name(260) })).toMatchObject({ path: `assets/${name(260)}.png`, from: 'free' });
});

it('suggests the place of an earlier version before anything else', async () => {
  const f = projectWith('bilder/1.png', 'x/taler.png', 'x/taler.svg', 'y/taler.png'), hints = [{ cardId: CARD, place: 'bilder/1.png' }];
  expect(await f.find({ earlier: ['weg/taler.png', 'x/taler.svg', '../taler.png', 'x/taler.png', 'y/taler.png'], hints })).toMatchObject({ path: 'x/taler.png', from: 'copy' });
  expect(await f.find({ earlier: ['weg/taler.png'], hints })).toMatchObject({ from: 'card' });
});

const shop = ['src/Shop.tsx', 'src/assets/', 'public/img/coin.png', 'public/img/logo.svg', 'public/muenze.png', 'logo.svg', 'ordner.png/'];
it.each([
  ['Platzhalter in `public/img/coin.png`, siehe src/Shop.tsx:12.', 'public/img/coin.png'], ['(.\\public\\img\\coin.png:3:14)', 'public/img/coin.png'], ['„/public/img/coin.png“!', 'public/img/coin.png'],
  // The placeholder itself comes before any folder.
  ['src/assets oder public/img/coin.png', 'public/img/coin.png'],
  ['public/img/logo.svg', 'public/img/muenze.png'], ['public/img/fehlt.webp', 'public/img/muenze.png'], ['Bild fehlt in public/img/', 'public/img/muenze.png'], ['src/assets', 'src/assets/muenze.png'],
  // Nothing there is replaced without being the placeholder.
  ['public', 'public/muenze-2.png'], ['logo.svg', 'muenze.png'],
])('reads the place of a placeholder out of %j', async (place, path) => {
  const f = projectWith(...shop);
  expect(await f.find({ hints: [{ cardId: CARD, place: 'Workspace.Shop.Coin' }, { cardId: GIVEN, place }] })).toMatchObject({ path, from: 'card', cardId: GIVEN });
});
it('takes the place of a placeholder in another format that this version can have as well', async () => {
  const f = projectWith(...shop), find = (place: string, others = ['svg']) => f.find({ others, hints: [{ cardId: CARD, place }] });
  expect(await find('Platzhalter in `public/img/logo.svg`')).toMatchObject({ path: 'public/img/logo.svg', from: 'card', cardId: CARD });
  expect(await find('public/img/ oder logo.svg')).toMatchObject({ path: 'logo.svg', from: 'card' });
  // One in the format that was asked for comes first, and one that is gone leaves only its folder.
  expect((await find('public/img/logo.svg, public/img/coin.png')).path).toBe('public/img/coin.png');
  expect((await find('public/img/fehlt.svg')).path).toBe('public/img/muenze.png');
  expect((await find('public/img/logo.svg', ['glb'])).path).toBe('public/img/muenze.png');
  // An earlier version still comes before any card.
  expect(await f.find({ others: ['svg'], earlier: ['public/muenze.png'], hints: [{ cardId: CARD, place: 'logo.svg' }] })).toMatchObject({ path: 'public/muenze.png', from: 'copy' });
});
it('reads no place out of source code, a sentence or a way out of the project', async () => {
  const f = projectWith(...shop), outside = join(f.root, 'draussen');
  mkdirSync(outside);
  writeFileSync(join(outside, 'coin.png'), 'x');
  symlinkSync(outside, f.at('verweis'), 'junction');
  for (const place of ['', '...', 'Workspace.Shop.Coin', 'src/Shop.tsx:12', 'fehlt.png', 'nirgends/coin.png', 'das Bild oben im public Ordner', 'png', '../draussen/coin.png', 'verweis/coin.png', 'verweis/', join(f.project, 'public/img/coin.png'), 'https://example.invalid/coin.png', 'ordner.png'])
    expect([place, (await f.find({ hints: [{ cardId: CARD, place }] })).from]).toEqual([place, 'alike']);
});

it('goes where the project keeps files of this kind', async () => {
  const f = projectWith('viele/1.txt', 'viele/2.txt', 'viele/3.txt', 'eins/1.jpg', 'tief/unten/1.png', 'tief/unten/2.PNG', 'zwei/1.svg', 'zwei/muenze.png/', 'zwei/muenze-2.png');
  // With as many files the one closer to the top wins, and a name that is taken gets a number.
  expect(await f.find()).toEqual({ path: 'zwei/muenze-3.png', from: 'alike', places: ['tief/unten', 'zwei', 'eins', '', 'tief', 'viele', 'zwei/muenze.png'] });
  f.write('tief/unten/3.png', 'x');
  f.write('tief/unten/4.png', 'x');
  expect(await f.find()).toMatchObject({ path: 'tief/unten/muenze.png', from: 'alike' });
});

it('starts in one of the usual folders', async () => {
  const f = projectWith('images/', 'public/');
  expect(await f.find()).toEqual({ path: 'public/muenze.png', from: 'free', places: ['', 'images', 'public'] });
  mkdirSync(f.at('src/assets'), { recursive: true });
  expect(await f.find()).toMatchObject({ path: 'src/assets/muenze.png', from: 'free' });
  expect(await projectWith().find()).toEqual({ path: 'assets/muenze.png', from: 'free', places: [''] });
  expect(await projectWith('assets', 'muenze.png/').find()).toMatchObject({ path: 'muenze-2.png', from: 'free' });
  await expect(projectWith().find({ name: 'con' })).rejects.toThrow(COPY_NAME);
});

it('goes into no link, no other repository and nothing that a build made', async () => {
  const f = projectWith('.versteckt/1.png', 'node_modules/a/1.png', 'Dist/1.png', 'app/build/1.png', 'fremd/1.png', 'fremd/z/1.png', 'fremd/.git/', 'modul/1.png', 'modul/.git', `${'x'.repeat(130)}/1.png`), outside = join(f.root, 'draussen');
  mkdirSync(outside);
  writeFileSync(join(outside, '1.png'), 'x');
  symlinkSync(outside, f.at('verweis'), 'junction');
  expect(await f.find()).toEqual({ path: 'assets/muenze.png', from: 'free', places: ['', 'app'] });
});

it('stops early in a large project and still has a suggestion', async () => {
  const f = projectWith('1/2/3/4/5/6/7/8/9/1.png', '1/2/3/4/5/6/7/8/'), free = { path: 'assets/muenze.png', from: 'free' };
  expect(await f.find()).toMatchObject({ ...free, places: ['', '1', '1/2', '1/2/3', '1/2/3/4', '1/2/3/4/5', '1/2/3/4/5/6', '1/2/3/4/5/6/7', '1/2/3/4/5/6/7/8'] });
  f.write('1/2/3/4/5/6/7/8/1.png', 'x');
  expect(await f.find()).toMatchObject({ path: '1/2/3/4/5/6/7/8/muenze.png', from: 'alike' });
  // Made up, because so many real ones would take long.
  const entry = (name: string, folder: boolean) => ({ name, isFile: () => !folder, isDirectory: () => folder });
  const walk = (inside: (folder: string) => [number, (index: number) => ReturnType<typeof entry>]) => { let seen = 0; during.walk = folder => (async function* () { const [count, make] = inside(folder); for (let index = 0; index < count; index++) { seen++; yield make(index); } })(); return () => seen; };
  walk(folder => folder === f.project ? [2_500, index => entry(`n${String(index).padStart(4, '0')}`, true)] : folder.endsWith('n1998') || folder.endsWith('n1999') ? [1, () => entry('1.png', false)] : [0, () => entry('', false)]);
  const { places } = await f.find();
  expect([places.length, places[0], places.includes('n1999')]).toEqual([400, 'n1998', false]);
  const seen = walk(folder => folder === f.project ? [2, index => entry(`n${index}`, true)] : [25_000, index => entry(`${index}.txt`, false)]);
  expect(await f.find()).toMatchObject({ ...free, places: ['', 'n0'] });
  expect(seen()).toBe(20_000);
  calm();
  let asked = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => 800 * asked++);
  expect((await findPlace(f.project, wish())).places.length).toBeLessThan(3);
});
