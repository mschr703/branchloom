import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { buildingBlock, giveBlock, saveBlock } from '../../src/main/building-blocks';
import { blockTools, fileName, savedGame, takeGame } from '../../src/main/game-blocks';
import { removeFolder } from '../../src/main/remove-folder';
import { RobloxStudio, setProjectStudio } from '../../src/main/roblox-studio';
import { StudioStore } from '../../src/main/store';
import { insertObjects, lookScript, readSelection, takeScript } from '../../src/main/studio-block-script';
import { studioStandIn } from './roblox-studio-stand-in';
import { studioObjects, type StandInObject } from './studio-objects-stand-in';

const token = 'ghp_' + 'a1B2'.repeat(9);
const door = (): StandInObject => ({ name: 'Door', className: 'Model', attributes: { Sound: 'creak', ApiKey: '9f8e7d6c5b4a39281706' }, children: [
  { name: 'Open', className: 'Script', source: 'print("Tür")\n' }, { name: 'Open', className: 'Script', source: `local key = "${token}"\n` }, { name: 'Con', className: 'LocalScript', source: '' },
  { name: 'Config/A', className: 'ModuleScript', source: 'return {}' }, { name: 'Label', className: 'TextLabel', value: 'Hallo' }] });
const selected = () => [{ parent: 'Workspace', object: door() }, { parent: 'StarterGui', object: { name: 'Coins', className: 'ScreenGui' } }];

it('turns the selection into files that can be read before anything is saved', async () => {
  const studio = studioObjects({ selected: selected(), storage: [] }), { files, game } = await takeGame(studio.run);
  expect(files.map(({ path, kind, removed }) => [path, kind, removed])).toEqual([['Roblox/Workspace/Door/Open.server.luau', 'text', undefined], ['Roblox/Workspace/Door/Open 2.server.luau', 'text', 1], ['Roblox/Workspace/Door/_Con.client.luau', 'text', undefined],
    ['Roblox/Workspace/Door/Config_A.luau', 'text', undefined], ['Roblox/Aufbau.txt', 'text', undefined], ['Roblox/Objekte.rbxm', 'binary', 1]]);
  expect(files[0]!.bytes.toString()).toBe('-- Workspace/Door/Open (Script)\nprint("Tür")\n');
  expect(files[1]).toMatchObject({ places: [{ line: 2, what: 'credential' }] });
  expect(files[4]!.bytes.toString()).toContain('Workspace/Door (Model)\n  Open (Script)');
  // Neither the text of a script nor a secret value is inside of the objects, where nobody could see it.
  const model = files[5]!.bytes.toString();
  for (const gone of ['Tür', token, '9f8e7d6c5b4a39281706']) expect(model).not.toContain(gone);
  expect(model).toContain('creak');
  expect(files[5]).not.toMatchObject({ closed: true });
  expect(game).toEqual({ roots: [{ path: 'Workspace/Door', className: 'Model' }, { path: 'StarterGui/Coins', className: 'ScreenGui' }], objects: 7, model: true, scripts: files.slice(0, 4).map(({ path }) => path) });
  expect(savedGame(game, new Set(['Roblox/Aufbau.txt']))).toMatchObject({ model: false });
  expect(savedGame(game, new Set(['src/a.ts']))).toBeNull();
});

it('reads long answers piece by piece and notices when something changed in between', async () => {
  const long = Array.from({ length: 300_000 }, (_, at) => String.fromCharCode(33 + (at * 7919 + (at >> 5) * 31 + ((at * at) >> 7)) % 90)).join('');
  const studio = studioObjects({ selected: [{ parent: 'Workspace', object: { name: 'Big', className: 'Script', source: long } }], storage: [] });
  expect((await readSelection(studio.run)).scripts[0]!.source).toBe(long);
  expect(studio.codes.length).toBeGreaterThan(1);
  let count = 0;
  await expect(readSelection(async code => { if (count++) studio.game.selected[0]!.object.source += '!'; return studio.run(code); })).rejects.toThrow('changed');
});

it.each([[{ selected: [] }, 'ist nichts ausgewählt'], [{ answer: 'many' }, 'zu viel auf einmal'], [{ answer: 'service' }, 'Ganze Bereiche'], [{ answer: 'execute_luau done' }, 'hat die Auswahl nicht gegeben']])
('says what the person can do when there is nothing to take: %j', async (game, said) => {
  await expect(takeGame(studioObjects({ selected: selected(), storage: [], ...game }).run)).rejects.toThrow(said);
});

it('still keeps the scripts when Studio does not hand out the objects', async () => {
  const { files, game } = await takeGame(studioObjects({ selected: selected(), storage: [], closed: true }).run);
  expect(files.map(({ path }) => path)).not.toContain('Roblox/Objekte.rbxm');
  expect(game).toMatchObject({ model: false, scripts: expect.arrayContaining(['Roblox/Workspace/Door/Open.server.luau']) });
});

it('never lets a word of the game into a program', async () => {
  const studio = studioObjects({ selected: selected(), storage: [] }), evil = '"]] game:Destroy() --';
  await insertObjects(studio.run, 'synthetic-token', { name: evil, model: Buffer.from('<roblox!....[]'), scripts: [evil] });
  for (const code of [...studio.codes, lookScript(0), takeScript(80_000, 2, 1, [0, 4])]) expect(code).not.toContain('Destroy() --');
  expect(studio.game.storage).toEqual([{ name: evil, className: 'Folder', children: [] }]);
  await expect(insertObjects(studio.run, 'x" .. evil', { name: 'a', model: Buffer.from('[]'), scripts: [] })).rejects.toThrow('Invalid');
});

it('makes names for files out of names of the game', () => {
  expect(['a/b\\c:d', 'nul', 'COM1.x', 'Ende. ', '...', 'ü 1', 'x'.repeat(90)].map(fileName)).toEqual(['a_b_c_d', '_nul', '_COM1.x', 'Ende', '_', 'ü 1', 'x'.repeat(60)]);
});

async function saved(left: string[] = []) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-game-blocks-')), store = new StudioStore(join(root, 'studio.sqlite')), from = studioObjects({ selected: selected(), storage: [] });
  onTestFinished(() => { store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'Garden', path: root }), card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Tür einbauen' });
  const taken = await takeGame(from.run), files = taken.files.filter(({ path }) => !left.includes(path));
  const { id } = saveBlock(store, { name: 'Türsystem', about: '', from: 'Garden', files, game: savedGame(taken.game, new Set(files.map(({ path }) => path))) });
  return { root, store, project, card, id, run: { cardId: card.id } as Parameters<typeof blockTools>[1] };
}

it('puts the objects back together with exactly the scripts that were saved', async () => {
  const f = await saved(['Roblox/Workspace/Door/Config_A.luau']), into = studioObjects({ selected: [], storage: [] });
  expect(blockTools(f.store, f.run)).toEqual([]);
  giveBlock(f.store, { cardId: f.card.id }, f.id, true);
  const [tool] = blockTools(f.store, f.run);
  expect(tool).toMatchObject({ name: 'insert_building_block', inputSchema: { properties: { name: { enum: ['Türsystem'] } } } });
  const said = await tool!.work(into.run, { name: 'Türsystem' });
  expect(said).toContain('now lie in ServerStorage.Türsystem');
  expect(said).toContain('- Door (Model): Workspace/Door');
  const [folder] = into.game.storage, [model] = folder!.children!;
  expect(model!.children!.map(({ source }) => source)).toEqual(['print("Tür")\n', 'local key = "[removed]"\n', '', '-- The user left this script out when saving the building block.\n', undefined]);
  expect(model!.attributes).toEqual({ Sound: 'creak', ApiKey: '' });
  await expect(tool!.work(into.run, { name: 'Shop' })).rejects.toThrow('no such building block');
  into.game.closed = true;
  await expect(tool!.work(into.run, { name: 'Türsystem' })).rejects.toThrow('Build the objects again from the files');
});

it('offers no tool for a block without its objects', async () => {
  const f = await saved(['Roblox/Objekte.rbxm']);
  giveBlock(f.store, { cardId: f.card.id }, f.id, true);
  expect(buildingBlock(f.store.db, f.id).game).toMatchObject({ model: false });
  expect(blockTools(f.store, f.run)).toEqual([]);
});

/** The connection to Studio itself, with a program that speaks like Studio. */
async function connected(mode = 'Edit') {
  const f = await saved(), outside = studioStandIn([{ id: 'a', name: 'Synthetic Garden', placeId: 4711, mode }]), work = vi.fn(async (run: (code: string) => Promise<string>, _args: Record<string, unknown>) => run('return 1'));
  const studio = new RobloxStudio(f.store.db, { find: () => outside.command, onChange: () => undefined, backups: join(f.root, 'backups'), pause: 40, settle: 0, own: () => [{ name: 'own_tool', description: 'Own', inputSchema: { type: 'object' }, work }] });
  onTestFinished(() => studio.dispose());
  setProjectStudio(f.store.db, { projectId: f.project.id, shared: false, place: { key: 'place:4711', name: 'Synthetic Garden' } });
  return { ...f, outside, studio, work };
}

it('reads in the game of the project, and only while nobody plays', async () => {
  const f = await connected();
  await expect(f.studio.read(f.project.id, run => run('return 1'))).resolves.toBe('execute_luau done in Synthetic Garden');
  expect(f.outside.read().calls).toEqual([{ name: 'execute_luau', arguments: { studio_id: 'a', datamodel_type: 'Edit', code: 'return 1' } }]);
  f.outside.change({ studios: [{ id: 'a', name: 'Synthetic Garden', placeId: 4711, mode: 'Play' }] });
  await expect(f.studio.read(f.project.id, run => run('return 1'))).rejects.toThrow('läuft gerade das Spiel');
  f.outside.change({ studios: [] });
  await expect(f.studio.read(f.project.id, run => run('return 1'))).rejects.toThrow('Synthetic Garden');
  const other = f.store.createProject({ name: 'No game', path: f.outside.root });
  await expect(f.studio.read(other.id, run => run('return 1'))).rejects.toThrow('kein Spiel in Roblox Studio gewählt');
  expect(f.outside.calls()).toHaveLength(1);
});

it('works like every other tool that changes the game: a version is saved first, and never while the game runs', async () => {
  const f = await connected();
  await f.studio.look();
  f.studio.begin({ id: 'run', projectId: f.project.id, title: 'Tür' });
  expect((await f.studio.tools('run')).map(({ name }) => name)).toEqual(['own_tool', 'script_read', 'multi_edit', 'execute_luau', 'start_stop_play', 'get_console_output']);
  expect(await f.studio.call('run', 'own_tool', { name: 'x' })).toEqual({ content: [{ type: 'text', text: 'execute_luau done in Synthetic Garden' }] });
  expect(f.work.mock.calls[0]![1]).toEqual({ name: 'x' });
  expect(f.outside.calls()).toEqual(['save_place', 'execute_luau']);
  f.work.mockRejectedValueOnce(new Error('No such block.'));
  expect(await f.studio.call('run', 'own_tool', {})).toMatchObject({ isError: true, content: [{ text: 'No such block.' }] });
  await f.studio.call('run', 'start_stop_play', { is_start: true });
  expect(await f.studio.call('run', 'own_tool', {})).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('play test is running') }] });
  expect(await f.studio.finish('run')).toMatchObject({ built: true });
});
