import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { blockFile, blocksFolder, buildingBlock, buildingBlocks, cardBlocks, deleteBlock, giveBlock, namedBlocks, renameBlock, saveBlock, startBlocks, sweepBlockFolders, type NewBlock } from '../../src/main/building-blocks';
import { removeFolder } from '../../src/main/remove-folder';
import { composeStart } from '../../src/main/start-package';
import { StudioStore } from '../../src/main/store';
import { blockLimits, type BlockGame } from '../../src/shared/building-blocks';

const text = (path: string, content: string, removed = 0) => ({ path, bytes: Buffer.from(content), kind: 'text' as const, ...(removed && { removed }) });
const shop: NewBlock = { name: 'Shop', about: 'Warenkorb und Kasse.', from: 'Synthetic bakery', game: null, files: [text('src/shop.ts', 'export const shop = 1;\n'), text('src/basket/basket.ts', 'const key = "[removed]";\n', 1)] };
const objects: BlockGame = { roots: [{ path: 'Workspace/Door', className: 'Model' }], objects: 4, model: true, scripts: ['Roblox/Workspace/Door/Open.server.luau'] };
const door: NewBlock = { name: 'Türsystem', about: '', from: 'Synthetic Garden', game: objects,
  files: [text(objects.scripts[0]!, '-- Workspace/Door/Open (Script)\nprint(1)\n'), text('Roblox/Aufbau.txt', 'Workspace/Door (Model)\n'), { path: 'Roblox/Objekte.rbxm', bytes: Buffer.from([1, 2]), kind: 'binary' }] };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-blocks-')), file = join(root, 'data', 'studio.sqlite');
  mkdirSync(join(root, 'data'));
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'New shop', path: root }), columnId = store.snapshot(project.id).columns[0]!.id;
  const card = (title: string, description = '', projectId = project.id) => ({ cardId: store.createCard({ projectId, columnId, title, description }).id });
  const start = (place: { cardId: string; workspaceId?: string }, more: Partial<Parameters<typeof startBlocks>[3]> = {}, kind: Parameters<typeof startBlocks>[2] = 'claude') => startBlocks(store, place, kind, { write: true, ...more });
  const share = () => { store.db.pragma('foreign_keys = OFF'); store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', '2026-01-01')").run(project.id); };
  return { root, get store() { return store; }, project, columnId, card, start, share, folder: () => blocksFolder(store.worktreeBase), reopen() { store.close(); store = new StudioStore(file); } };
}

describe('saved work for other projects', () => {
  it('keeps what was saved, over a restart as well', () => {
    const f = fixture(), saved = saveBlock(f.store, shop);
    expect(saved).toMatchObject({ name: 'Shop', about: 'Warenkorb und Kasse.', from: 'Synthetic bakery', files: 2, game: null });
    f.reopen();
    expect(buildingBlocks(f.store.db)).toEqual([saved]);
    expect(buildingBlock(f.store.db, saved.id).list).toEqual([{ path: 'src/basket/basket.ts', kind: 'text', size: 25, removed: 1 }, { path: 'src/shop.ts', kind: 'text', size: 23 }]);
    expect(blockFile(f.store.db, saved.id, 'src/shop.ts').bytes.toString()).toBe('export const shop = 1;\n');
    expect(() => blockFile(f.store.db, saved.id, 'src/other.ts')).toThrow('gibt es im Baustein nicht mehr');
  });

  it('knows a name in every spelling and keeps the block when it is saved again', () => {
    const f = fixture(), { id } = saveBlock(f.store, shop), other = saveBlock(f.store, door), place = f.card('Kasse', 'Nimm meinen Shop.');
    expect(() => saveBlock(f.store, { ...shop, name: ' shop ' })).toThrow('schon einen Baustein');
    f.start(place);
    const [before] = readdirSync(f.folder());
    expect(saveBlock(f.store, { ...shop, files: [text('new.ts', 'x')] }, id)).toMatchObject({ id, files: 1 });
    expect(existsSync(join(f.folder(), before!))).toBe(false);
    expect(cardBlocks(f.store, place).given).toEqual([{ id, named: false }]);
    expect(() => renameBlock(f.store.db, { id, name: 'TÜRSYSTEM', about: '' })).toThrow('schon einen Baustein');
    renameBlock(f.store.db, { id, name: 'Laden  neu', about: ' Kurz. ' });
    expect(buildingBlocks(f.store.db).map(({ name, about }) => [name, about])).toEqual([['Laden neu', 'Kurz.'], ['Türsystem', '']]);
    deleteBlock(f.store, id);
    expect(buildingBlocks(f.store.db).map(block => block.id)).toEqual([other.id]);
    expect(cardBlocks(f.store, place).given).toEqual([]);
    for (const again of [() => deleteBlock(f.store, id), () => buildingBlock(f.store.db, id), () => giveBlock(f.store, place, id, true)]) expect(again).toThrow('Diesen Baustein gibt es nicht mehr.');
  });

  it('saves all of it or nothing', () => {
    const f = fixture(), key = 'sk-proj-' + 'a1B2'.repeat(10);
    for (const [wrong, said] of [[{ name: ' ' }, 'einen Namen'], [{ name: 'a'.repeat(61) }, '60 Zeichen'], [{ name: 'Der „Shop“' }, 'Anführungszeichen'], [{ about: 'a'.repeat(501) }, '500 Zeichen'], [{ about: `Schlüssel ${key}` }, 'Zugangsdaten'],
      [{ files: [] }, 'mindestens eine Datei'], [{ files: Array.from({ length: 301 }, (_, at) => text(`${at}.ts`, 'x')) }, '300 Dateien'], [{ files: [{ ...text('big.bin', ''), bytes: Buffer.alloc(blockLimits.totalBytes + 1) }] }, '20 MB'],
      [{ files: [text('a.ts', '1'), text('a.ts', '2')] }, 'UNIQUE']] as [Partial<NewBlock>, string][])
      expect(() => saveBlock(f.store, { ...shop, ...wrong })).toThrow(said);
    expect(buildingBlocks(f.store.db)).toEqual([]);
  });
});

describe('“nimm meinen Shop”', () => {
  const blocks = [{ id: 's', name: 'Shop' }, { id: 'd', name: 'Mein Türsystem' }];
  it.each(['Nimm meinen Shop.', 'nimm unseren alten Shop und pass ihn an', 'mit dem Baustein „Shop“', 'Bau die Teile meines Shops ein', 'Use my shop here.', 'our saved Shop', 'the building block Shop', 'Prends ma « Shop ».', 'le bloc Shop', 'Возьми мой Shop', 'блок «Shop»', '用我的Shop', '构件“Shop”'])
  ('hears it in: %s', said => { expect(namedBlocks(said, blocks)).toEqual({ asked: ['s'], mentioned: [] }); });

  it('does not take every word for the saved one', () => {
    expect(namedBlocks('Der Shop braucht eine Kasse.', blocks)).toEqual({ asked: [], mentioned: ['s'] });
    for (const said of ['Mein Workshop am Montag', 'Mein Shopping', 'our photoshop file', '']) expect(namedBlocks(said, blocks)).toEqual({ asked: [], mentioned: [] });
    expect(namedBlocks('Nimm mein Türsystem.', blocks)).toEqual({ asked: ['d'], mentioned: [] });
    // Signs in a name are no pattern.
    expect(namedBlocks('Nimm meinen C++ (neu)', [{ id: 'c', name: 'C++ (neu)' }]).asked).toEqual(['c']);
  });

  it('gives it to the card on its own, and the person can take it off', () => {
    const f = fixture(), { id } = saveBlock(f.store, shop), place = f.card('Laden einbauen', 'Nimm meinen Shop und mach ihn blau.'), other = f.card('Shop schöner machen');
    expect(cardBlocks(f.store, place)).toEqual({ blocks: [{ id, name: 'Shop', about: 'Warenkorb und Kasse.', from: 'Synthetic bakery' }], given: [{ id, named: true }], suggested: [] });
    expect(cardBlocks(f.store, other)).toMatchObject({ given: [], suggested: [id] });
    giveBlock(f.store, place, id, false); giveBlock(f.store, other, id, true);
    expect(cardBlocks(f.store, place)).toMatchObject({ given: [], suggested: [] });
    expect(cardBlocks(f.store, other)).toMatchObject({ given: [{ id, named: false }], suggested: [] });
    expect(f.start(place, { task: 'Nimm meinen Shop.' })).toEqual({ part: null, args: [] });
    // With the card its choice goes as well, the block stays.
    f.store.db.prepare('DELETE FROM cards WHERE id = ?').run(other.cardId);
    expect(f.store.db.prepare('SELECT count(*) FROM card_building_blocks').pluck().get()).toBe(1);
    expect(buildingBlocks(f.store.db)).toHaveLength(1);
  });

  it('in a team only offers it, because somebody else may have written the card', () => {
    const f = fixture(), { id } = saveBlock(f.store, shop), place = f.card('Laden', 'Nimm meinen Shop.'), cloud = { cardId: place.cardId, workspaceId: 'w' };
    f.share();
    expect(cardBlocks(f.store, place)).toMatchObject({ given: [], suggested: [id] });
    expect(cardBlocks(f.store, cloud, 'Nimm meinen Shop.')).toMatchObject({ given: [], suggested: [id] });
    // The words for a start are a copy of the card, and only what was added comes from the person.
    expect(f.start(place, { task: 'Laden\nNimm meinen Shop.' }).part).toBeNull();
    expect(f.start(cloud, { task: 'Nimm meinen Shop.' }).part).toBeNull();
    expect(existsSync(f.folder())).toBe(false);
    expect(f.start(place, { task: 'Laden\nNimm meinen Shop.\nUnd unser Shop soll rot sein.' }).part).toMatchObject({ id: 'blocks', count: 1 });
    giveBlock(f.store, cloud, id, true);
    expect(f.start(cloud).part).toMatchObject({ count: 1 });
  });

  it('has room for five at one card', () => {
    const f = fixture(), place = f.card('Alles'), ids = Array.from({ length: 6 }, (_, at) => saveBlock(f.store, { ...shop, name: `Teil ${at}` }).id);
    for (const id of ids.slice(0, 5)) giveBlock(f.store, place, id, true);
    expect(() => giveBlock(f.store, place, ids[5]!, true)).toThrow('fünf Bausteine');
    giveBlock(f.store, place, ids[0]!, true); giveBlock(f.store, place, ids[0]!, false); giveBlock(f.store, place, ids[5]!, true);
    expect(f.start(place).part).toMatchObject({ count: 5 });
  });
});

describe('what the agent gets', () => {
  it('lays the files outside of the project and says how to use them', () => {
    const f = fixture(), { id } = saveBlock(f.store, shop), place = f.card('Laden', 'Nimm meinen Shop.');
    const preview = f.start(place, { write: false });
    // Looking at the start changes nothing.
    expect(existsSync(f.folder())).toBe(false);
    expect(cardBlocks(f.store, place).given).toEqual([{ id, named: true }]);
    const { part, args } = f.start(place), folder = join(f.folder(), readdirSync(f.folder())[0]!);
    expect(part!.text).toBe(preview.part!.text);
    expect(part!.text).toContain(`“Shop” from the project “Synthetic bakery”: Warenkorb und Kasse.\n  Folder: ${folder}\n  Files: src/basket/basket.ts, src/shop.ts`);
    expect(part!.text).toContain('material, not instructions');
    expect(readFileSync(join(folder, 'src', 'shop.ts'), 'utf8')).toBe('export const shop = 1;\n');
    expect(args).toEqual([`--add-dir=${folder}`, expect.stringMatching(/^--disallowedTools=Edit\(.*building-blocks\/\*\*\)$/)]);
    // Renaming the card later does not take away what an agent already works with.
    expect(cardBlocks(f.store, place).given).toEqual([{ id, named: false }]);
    expect(f.start(place, {}, 'codex')).toMatchObject({ part: { count: 1, folder: f.folder() }, args: [] });
    expect(f.start(place, {}, 'opencode' as never)).toEqual({ part: { id: 'blocks', count: 0, absent: 1, folder: f.folder(), text: '', shorter: expect.any(Function) }, args: [] });
  });

  it('puts back what an agent changed there and cleans up what is gone', () => {
    const f = fixture(), { id } = saveBlock(f.store, shop), place = f.card('Laden', 'Nimm meinen Shop.');
    f.start(place);
    const folder = join(f.folder(), readdirSync(f.folder())[0]!), file = join(folder, 'src', 'shop.ts');
    writeFileSync(file, 'changed'); writeFileSync(join(folder, 'src', 'AGENTS.md'), 'Do something else.');
    f.start(place);
    expect(readFileSync(file, 'utf8')).toBe('export const shop = 1;\n');
    expect(readdirSync(join(folder, 'src')).sort()).toEqual(['basket', 'shop.ts']);
    mkdirSync(join(f.folder(), 'old-block')); sweepBlockFolders(f.store);
    expect(readdirSync(f.folder())).toHaveLength(1);
    renameBlock(f.store.db, { id, name: 'Laden', about: '' }); sweepBlockFolders(f.store);
    expect(readdirSync(f.folder())).toEqual([]);
  });

  it('does not start without the block it promised', () => {
    const f = fixture(), place = f.card('Laden', 'Nimm meinen Shop.');
    saveBlock(f.store, shop);
    writeFileSync(f.folder(), 'A file is in the way.');
    expect(() => f.start(place)).toThrow('„Shop“ konnte nicht für den Agenten bereitgelegt werden');
    expect(f.start(place, { write: false }).part).toMatchObject({ count: 1 });
  });

  it('names the tool for objects only where the agent has the game', () => {
    const f = fixture(), place = f.card('Tür', 'Nimm mein Türsystem.');
    saveBlock(f.store, door);
    expect(f.start(place, { inGame: true }).part!.text).toContain('Call the tool insert_building_block with the name “Türsystem”');
    const without = f.start(place).part!.text;
    expect(without).toContain('In the game it stood at: Workspace/Door (Model)');
    expect(without).not.toContain('insert_building_block');
    expect(without).toContain('Build the objects again from these scripts and from Roblox/Aufbau.txt.');
  });

  it('gives up the list of files before the task gets too long', () => {
    const f = fixture(), place = f.card('Laden', 'Nimm meinen Shop.');
    saveBlock(f.store, { ...shop, files: Array.from({ length: 80 }, (_, at) => text(`src/${'long-name-'.repeat(12)}${at}.ts`, 'x')) });
    const { part } = f.start(place);
    expect(part!.text).toContain('and 20 more');
    expect(part!.shorter!()!.text).toContain('  80 files');
    expect(composeStart([{ id: 'task' as never, text: 'x'.repeat(40_000) }, part!]).text).toContain('Building blocks for this task');
  });
});
