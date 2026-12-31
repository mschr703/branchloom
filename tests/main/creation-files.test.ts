import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { fileName, startCreations, sweepCreationFiles } from '../../src/main/creation-files';
import { removeFolder } from '../../src/main/remove-folder';
import { composeStart } from '../../src/main/start-package';
import { START_TEXT_LIMIT } from '../../src/shared/start-package';

const CARD = '44444444-4444-4444-8444-444444444444';
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-creation-files-'));
  onTestFinished(() => removeFolder(root));
  return { root, store: { worktreeBase: join(root, 'worktrees') } };
}
const coin = { id: 'a', kind: 'icon' as const, name: 'Goldmünze', svg: '<svg/>', png: Buffer.from('png') }, gone = { id: 'c', kind: 'icon' as const, name: 'Stern' };

it('lays the icons of a card next to each other and tells its agent where they are', () => {
  const f = fixture(), { part, args } = startCreations(f.store, CARD, { items: [coin, { ...coin, id: 'b', name: 'Goldmünze', svg: '<svg></svg>', png: null }] }, 'claude');
  const folder = part!.folder!;
  expect(folder.startsWith(f.root)).toBe(true);
  expect(readdirSync(folder).sort()).toEqual(['goldmuenze-2.svg', 'goldmuenze.png', 'goldmuenze.svg']);
  expect(readFileSync(join(folder, 'goldmuenze-2.svg'), 'utf8')).toBe('<svg></svg>');
  expect(part).toMatchObject({ id: 'creations', count: 2 });
  for (const words of [`“Goldmünze”: ${join(folder, 'goldmuenze.svg')} and ${join(folder, 'goldmuenze.png')}`, `“Goldmünze”: ${join(folder, 'goldmuenze-2.svg')}\n`, 'Copy', 'Do not redraw']) expect(part!.text).toContain(words);
  // Claude Code only reads where it is told, and changes nothing there. Codex reads everywhere.
  expect(args).toEqual([`--add-dir=${folder}`, expect.stringMatching(/^--disallowedTools=Edit\(.*\/\*\*\)$/)]);
  expect(startCreations(f.store, CARD, { items: [coin] }, 'codex').args).toEqual([]);
  expect(composeStart([part!]).parts).toEqual([{ id: 'creations', count: 2, characters: part!.text.length,
    version: createHash('sha256').update(part!.text).digest('hex') }]);
});

it('leaves only what hangs on the card right now', () => {
  const f = fixture(), { folder } = startCreations(f.store, CARD, { items: [coin, { ...coin, id: 'b', name: 'Stern' }] }, 'codex').part!;
  startCreations(f.store, CARD, { items: [{ ...coin, name: 'Stern', svg: '<svg>new</svg>' }] }, 'codex');
  expect(readdirSync(folder!).sort()).toEqual(['stern.png', 'stern.svg']);
  expect(readFileSync(join(folder!, 'stern.svg'), 'utf8')).toBe('<svg>new</svg>');
  expect(startCreations(f.store, CARD, { items: [] }, 'codex')).toEqual({ part: null, args: [], built: [], models: 'spoken' });
  expect(() => startCreations(f.store, '../../x', { items: [coin] }, 'codex')).toThrow('Diese Karte gibt es nicht.');
});

it('starts all the same when something old in there cannot go', () => {
  const f = fixture(), { folder } = startCreations(f.store, CARD, { items: [coin] }, 'codex').part!;
  mkdirSync(join(folder!, 'notes'));
  expect(startCreations(f.store, CARD, { items: [{ ...coin, name: 'Stern' }] }, 'codex').part!.text).toContain(join(folder!, 'stern.svg'));
  expect(readdirSync(folder!).sort()).toEqual(['notes', 'stern.png', 'stern.svg']);
});

it('writes nothing for a look at the start, and says when some did not arrive', () => {
  const f = fixture(), { part } = startCreations(f.store, CARD, { items: [coin, gone] }, 'claude', { look: true });
  expect(existsSync(part!.folder!)).toBe(false);
  expect(composeStart([part!]).left).toEqual([{ id: 'creations', reason: 'absent', count: 1 }]);
  expect(composeStart([startCreations(f.store, CARD, { items: [gone, gone] }, 'claude').part!]).left).toEqual([{ id: 'creations', reason: 'absent', count: 2 }]);
  // With too much text fewer of them are named, and the agent reads that there are more.
  const many = startCreations(f.store, CARD, { items: Array.from({ length: 9 }, (_, index) => ({ ...coin, id: String(index), name: `Icon ${index}` })) }, 'codex', { look: true }).part!, fewer = many.shorter!(6);
  expect([fewer.count, fewer.missing, fewer.text.includes('Icon 6'), fewer.text.includes(many.folder!)]).toEqual([6, 3, false, true]);
  const long = { id: 'description' as const, text: 'x'.repeat(START_TEXT_LIMIT - fewer.text.length - 100) };
  expect(composeStart([long, many])).toMatchObject({ surplus: 0, parts: [{ id: 'description' }, { id: 'creations', count: 6 }], left: [{ id: 'creations', reason: 'size', count: 3 }] });
});

it('hands over files and says what takes the place of a placeholder', () => {
  const f = fixture(), path = join(f.root, 'bumm'), file = { file: 'Bumm laut.OGG', size: 4, sha256: 'a'.repeat(64) }, need = (id: string, more: object) => ({ id, cardId: CARD, kind: 'sound' as const, name: 'Explosion', wait: false, ...more });
  writeFileSync(path, 'OggS');
  const items = [coin, { id: 'b', kind: 'sound' as const, name: 'Bumm', file, path }, { id: 'c', kind: 'model' as const, name: 'Truhe', file: { ...file, file: 'truhe.glb' }, path: null }];
  const { part, built } = startCreations(f.store, CARD, { items, needs: [need('1', { creationId: 'b', place: 'src/boss.ts' }), need('2', { name: 'Musik', place: 'src/music.ts' }), need('3', { kind: 'model', name: 'Große Truhe', creationId: 'c' })] }, 'claude', { report: 'message' });
  expect(readFileSync(join(part!.folder!, 'bumm.ogg'), 'utf8')).toBe('OggS');
  expect(part).toMatchObject({ count: 2, absent: 1 });
  for (const words of [`- sound “Bumm”: ${join(part!.folder!, 'bumm.ogg')}. It takes the place of the placeholder in: src/boss.ts\n`, 'Not there yet, a person takes care of it:\n- sound “Musik”, placeholder so far: src/music.ts\n- 3D model “Große Truhe”\n', 'Use one simple placeholder', 'Do the same for anything else', '\nMissing: icon, picture, sound, model or map | '])
    expect(part!.text).toContain(words);
  // Only what this run really got can be in the project afterwards.
  expect(built).toEqual([{ needId: '1', creationId: 'b' }]);
  expect(startCreations(f.store, CARD, { items: [], needs: [need('2', {})] }, 'claude').part!.text).not.toContain('Missing:');
  expect(startCreations(f.store, CARD, { items: [], needs: [need('2', {})] }, 'claude').args).toEqual([]);
});

it('asks for what is missing only where the project makes use of it', () => {
  const f = fixture(), asks = (report: 'message' | 'tool') => startCreations(f.store, CARD, { items: [], used: true }, 'codex', { report }).part!;
  expect(asks('message').text).toMatch(/^If this task needs an icon, picture, sound, 3D model or map that nobody has made yet: use one simple placeholder/);
  expect(asks('tool').text).toContain('{"missing":[{"kind"');
  expect(composeStart([asks('message')])).toMatchObject({ parts: [{ id: 'creations' }], left: [] });
  expect(asks('message')).not.toHaveProperty('count');
});

it('tidies up folders that no start has used for a month', () => {
  const f = fixture(), old = startCreations(f.store, CARD, { items: [coin] }, 'codex').part!.folder!, fresh = startCreations(f.store, CARD.replaceAll('4', '5').replace('-5555-8', '-4555-8'), { items: [coin] }, 'codex').part!.folder!;
  const month = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
  utimesSync(old, month, month);
  // The same icons once more count as a use, although no file is new.
  startCreations(f.store, CARD, { items: [coin] }, 'codex');
  sweepCreationFiles(f.store);
  expect(readdirSync(dirname(old))).toHaveLength(2);
  utimesSync(old, month, month);
  sweepCreationFiles(f.store);
  expect(readdirSync(dirname(old))).toEqual([fresh.slice(dirname(fresh).length + 1)]);
  sweepCreationFiles({ worktreeBase: join(f.root, 'nowhere', 'worktrees') });
});

it.each([['Goldmünze', 'goldmuenze'], ['  Straße & Höhle! ', 'strasse-hoehle'], ['Épée', 'epee'], ['硬币', 'icon'], ['../..', 'icon'], ['CON', 'con-icon'], ['x'.repeat(60), 'x'.repeat(40)]])('makes a file name of %s', (name, plain) => { expect(fileName(name)).toBe(plain); });
it('names a file after its kind when nothing else is left', () => { expect([fileName('声音', 'sound'), fileName('nul', 'model')]).toEqual(['sound', 'nul-model']); });
