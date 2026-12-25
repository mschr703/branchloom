import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync } from 'node:fs';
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
const coin = { id: 'a', name: 'Goldmünze', svg: '<svg/>', png: Buffer.from('png') };

it('lays the icons of a card next to each other and tells its agent where they are', () => {
  const f = fixture(), { part, args } = startCreations(f.store, CARD, [coin, { ...coin, id: 'b', name: 'Goldmünze', svg: '<svg></svg>', png: null }], 'claude');
  const folder = part!.folder!;
  expect(folder.startsWith(f.root)).toBe(true);
  expect(readdirSync(folder).sort()).toEqual(['goldmuenze-2.svg', 'goldmuenze.png', 'goldmuenze.svg']);
  expect(readFileSync(join(folder, 'goldmuenze-2.svg'), 'utf8')).toBe('<svg></svg>');
  expect(part).toMatchObject({ id: 'creations', count: 2 });
  for (const words of [`“Goldmünze”: ${join(folder, 'goldmuenze.svg')} and ${join(folder, 'goldmuenze.png')}`, `“Goldmünze”: ${join(folder, 'goldmuenze-2.svg')}\n`, 'Copy', 'Do not redraw']) expect(part!.text).toContain(words);
  // Claude Code only reads where it is told, and changes nothing there. Codex reads everywhere.
  expect(args).toEqual([`--add-dir=${folder}`, expect.stringMatching(/^--disallowedTools=Edit\(.*\/\*\*\)$/)]);
  expect(startCreations(f.store, CARD, [coin], 'codex').args).toEqual([]);
  expect(composeStart([part!]).parts).toEqual([{ id: 'creations', count: 2, characters: part!.text.length }]);
});

it('leaves only what hangs on the card right now', () => {
  const f = fixture(), { folder } = startCreations(f.store, CARD, [coin, { ...coin, id: 'b', name: 'Stern' }], 'codex').part!;
  startCreations(f.store, CARD, [{ ...coin, name: 'Stern', svg: '<svg>new</svg>' }], 'codex');
  expect(readdirSync(folder!).sort()).toEqual(['stern.png', 'stern.svg']);
  expect(readFileSync(join(folder!, 'stern.svg'), 'utf8')).toBe('<svg>new</svg>');
  expect(startCreations(f.store, CARD, [], 'codex')).toEqual({ part: null, args: [] });
  expect(() => startCreations(f.store, '../../x', [coin], 'codex')).toThrow('Diese Karte gibt es nicht.');
});

it('starts all the same when something old in there cannot go', () => {
  const f = fixture(), { folder } = startCreations(f.store, CARD, [coin], 'codex').part!;
  mkdirSync(join(folder!, 'notes'));
  expect(startCreations(f.store, CARD, [{ ...coin, name: 'Stern' }], 'codex').part!.text).toContain(join(folder!, 'stern.svg'));
  expect(readdirSync(folder!).sort()).toEqual(['notes', 'stern.png', 'stern.svg']);
});

it('writes nothing for a look at the start, and says when some did not arrive', () => {
  const f = fixture(), { part } = startCreations(f.store, CARD, [coin], 'claude', { look: true, absent: 1 });
  expect(existsSync(part!.folder!)).toBe(false);
  expect(composeStart([part!]).left).toEqual([{ id: 'creations', reason: 'absent', count: 1 }]);
  expect(composeStart([startCreations(f.store, CARD, [], 'claude', { absent: 2 }).part!]).left).toEqual([{ id: 'creations', reason: 'absent' }]);
  // With too much text fewer of them are named, and the agent reads that there are more.
  const many = startCreations(f.store, CARD, Array.from({ length: 9 }, (_, index) => ({ ...coin, id: String(index), name: `Icon ${index}` })), 'codex', { look: true }).part!, fewer = many.shorter!(6);
  expect([fewer.count, fewer.missing, fewer.text.includes('Icon 6'), fewer.text.includes(many.folder!)]).toEqual([6, 3, false, true]);
  const long = { id: 'description' as const, text: 'x'.repeat(START_TEXT_LIMIT - fewer.text.length - 100) };
  expect(composeStart([long, many])).toMatchObject({ surplus: 0, parts: [{ id: 'description' }, { id: 'creations', count: 6 }], left: [{ id: 'creations', reason: 'size', count: 3 }] });
});

it('tidies up folders that no start has used for a month', () => {
  const f = fixture(), old = startCreations(f.store, CARD, [coin], 'codex').part!.folder!, fresh = startCreations(f.store, CARD.replaceAll('4', '5').replace('-5555-8', '-4555-8'), [coin], 'codex').part!.folder!;
  const month = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
  utimesSync(old, month, month);
  // The same icons once more count as a use, although no file is new.
  startCreations(f.store, CARD, [coin], 'codex');
  sweepCreationFiles(f.store);
  expect(readdirSync(dirname(old))).toHaveLength(2);
  utimesSync(old, month, month);
  sweepCreationFiles(f.store);
  expect(readdirSync(dirname(old))).toEqual([fresh.slice(dirname(fresh).length + 1)]);
  sweepCreationFiles({ worktreeBase: join(f.root, 'nowhere', 'worktrees') });
});

it.each([['Goldmünze', 'goldmuenze'], ['  Straße & Höhle! ', 'strasse-hoehle'], ['Épée', 'epee'], ['硬币', 'icon'], ['../..', 'icon'], ['CON', 'con-icon'], ['x'.repeat(60), 'x'.repeat(40)]])('makes a file name of %s', (name, plain) => { expect(fileName(name)).toBe(plain); });
