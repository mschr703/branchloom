import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createStudioDevelopmentFile } from '../../src/main/studio-development-file';
import { expect, it, onTestFinished, vi } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { changedTheGame, RobloxStudio, setProjectStudio, studioPlace, studioReport } from '../../src/main/roblox-studio';
import { StudioStore } from '../../src/main/store';
import { StudioClient } from '../../src/main/roblox-studio-client';
import { studioStandIn, type StandInPlace } from './roblox-studio-stand-in';

const garden = { key: 'place:4711', name: 'Synthetic Garden' };

function fixture(studios?: StandInPlace[], more: Partial<ConstructorParameters<typeof RobloxStudio>[1]> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-roblox-studio-'));
  onTestFinished(() => removeFolder(root));
  const path = join(root, 'garden');
  mkdirSync(path);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => store.close());
  const project = store.createProject({ name: 'Garden', path }), other = store.createProject({ name: 'Other', path: root });
  const outside = studioStandIn(studios), onChange = vi.fn();
  let wanted = false;
  const studio = new RobloxStudio(store.db, { find: () => outside.command, onChange, wanted: () => wanted, backups: join(root, 'backups'), pause: 40, settle: 0, ...more });
  onTestFinished(() => studio.dispose());
  return { root, store, project, other, outside, studio, onChange, want: (next: boolean) => { wanted = next; } };
}
const choose = (f: ReturnType<typeof fixture>, place: { key: string; name: string } | null = garden) => setProjectStudio(f.store.db, { projectId: f.project.id, shared: false, place });
const text = (answer: { content: Array<{ text?: string }> }) => answer.content.map(part => part.text).join('\n');

it('remembers the game of a project, for the team apart from the own one', () => {
  const f = fixture();
  expect(studioPlace(f.store.db, f.project.id)).toBeNull();
  choose(f);
  expect(studioPlace(f.store.db, f.project.id)).toEqual(garden);
  expect(studioPlace(f.store.db, f.other.id)).toBeNull();
  for (const wrong of [null, {}, { projectId: f.project.id, shared: false, place: { key: '', name: 'x' } }, { projectId: f.project.id, shared: false, place: { key: 'place:1' } }, { projectId: f.project.id, place: null }])
    expect(() => setProjectStudio(f.store.db, wrong as never)).toThrow('Invalid');
  expect(() => setProjectStudio(f.store.db, { projectId: f.project.id, shared: true, place: garden })).toThrow('gehört inzwischen');
  f.store.db.pragma('foreign_keys = OFF');
  f.store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', '2026-01-01')").run(f.project.id);
  expect(studioPlace(f.store.db, f.project.id)).toBeNull();
});

it('names the open games and says what a card waits for', async () => {
  const f = fixture();
  f.outside.change({ studios: [{ id: 'a', name: 'Synthetic Garden', placeId: 4711, mode: 'Edit' }, { id: 'b', name: 'Place1', placeId: 0, persistedToCloud: false },
    // A moment after opening, Studio only knows the file.
    { id: 'c', name: null, file: 'Harbor.rbxlx', mode: 'Edit', persistedToCloud: false }] });
  choose(f);
  expect(f.studio.project(f.project.id).state).toBe('checking');
  await f.studio.look();
  expect(f.studio.project(f.project.id)).toEqual({ projectId: f.project.id, shared: false, place: garden, state: 'ready',
    open: [{ ...garden, saved: true }, { key: 'name:Place1', name: 'Place1', saved: false }, { key: expect.stringMatching(/^file:[a-f0-9]{64}$/), name: 'Harbor.rbxlx', saved: true }] });
  expect(f.studio.wait(f.project.id)).toBeNull();
  // Without a game the project does not use Studio at all.
  expect(f.studio.wait(f.other.id)).toBeNull();
  f.outside.change({ studios: [{ id: 'a', name: 'Synthetic Garden', placeId: 4711, mode: 'Play' }] });
  await f.studio.look();
  expect(f.studio.wait(f.project.id)).toContain('läuft gerade das Spiel');
  f.outside.change({ studios: [{ id: 'b', name: 'Another game', placeId: 12, mode: 'Edit' }] });
  await f.studio.look();
  expect(f.studio.wait(f.project.id)).toContain('„Synthetic Garden“ ist in Roblox Studio nicht offen');
  f.outside.change({ studios: [] });
  await f.studio.look();
  expect(f.studio.wait(f.project.id)).toContain('Öffne „Synthetic Garden“ in Roblox Studio');
});

it('waits until a fresh connection names every open game', async () => {
  const f = fixture([{ id: 'other', name: 'Private game', placeId: 12, mode: 'Edit' }, { id: 'right', name: 'Synthetic Garden', placeId: 4711, mode: 'Edit' }], { settle: 10_000 });
  choose(f);
  f.outside.change({ shows: [0, 1, 2] });
  await f.studio.look();
  expect(f.studio.project(f.project.id)).toMatchObject({ state: 'ready', open: [{ name: 'Private game' }, { name: 'Synthetic Garden' }] });
});

it.each([['a list without the frame', [{ id: 'x', name: 'Old', placeId: '4711' }], 'ready'], ['only names, as older versions say it', { studios: [{ id: 'x', name: 'Synthetic Garden' }] }, 'elsewhere'], ['nothing readable', 'No studios', 'closed']])(
  'reads %s', async (_name, raw, state) => {
    const f = fixture();
    choose(f);
    f.outside.change({ raw });
    await f.studio.look();
    expect(f.studio.project(f.project.id).state).toBe(state);
  });

it('says so when Studio is not there', async () => {
  const f = fixture();
  choose(f);
  for (const [found, words] of [['missing', 'nicht installiert'], ['unsupported', 'nur für Windows und macOS']] as const) {
    const studio = new RobloxStudio(f.store.db, { find: () => found, onChange: () => {}, wanted: () => false, backups: f.root, settle: 0 });
    await studio.look();
    expect(studio.project(f.project.id).state).toBe(found);
    expect(studio.wait(f.project.id)).toContain(words);
  }
});

it('looks again while a card waits, wakes it once the game is open and then stops looking', async () => {
  const f = fixture([]);
  choose(f);
  f.want(true);
  expect(f.studio.wait(f.project.id)).toContain('wird geprüft');
  await vi.waitFor(() => expect(f.studio.project(f.project.id).state).toBe('closed'), { interval: 10 });
  const before = f.onChange.mock.calls.length;
  f.outside.change({ studios: [{ id: 'a', name: 'Synthetic Garden', placeId: 4711, mode: 'Edit' }] });
  await vi.waitFor(() => expect(f.onChange.mock.calls.length).toBeGreaterThan(before), { interval: 10 });
  expect(f.studio.wait(f.project.id)).toBeNull();
});

it('gives Studio to one run at a time', async () => {
  const f = fixture();
  choose(f);
  await f.studio.look();
  f.studio.begin({ id: 'run-1', projectId: f.project.id, title: 'Tische' });
  expect(f.studio.wait(f.project.id)).toContain('arbeitet gerade „Tische“');
  expect(() => f.studio.begin({ id: 'run-2', projectId: f.project.id, title: 'Theke' })).toThrow('arbeitet gerade „Tische“');
  await expect(f.studio.call('run-2', 'execute_luau', {})).rejects.toThrow('has ended');
  f.onChange.mockClear();
  await f.studio.finish('run-1');
  expect(f.onChange).toHaveBeenCalled();
  f.studio.begin({ id: 'run-2', projectId: f.project.id, title: 'Theke' });
  await expect(f.studio.call('run-1', 'execute_luau', {})).rejects.toThrow('has ended');
});

it('offers only tools that work in this game and takes the choice of the window away from the agent', async () => {
  const f = fixture([{ id: 'other', name: 'Private game', placeId: 12, mode: 'Edit' }, { id: 'right', name: 'Synthetic Garden', placeId: 4711, mode: 'Edit' }]);
  choose(f);
  await f.studio.look();
  f.studio.begin({ id: 'run-1', projectId: f.project.id, title: 'Tische' });
  const tools = await f.studio.tools('run-1');
  expect(tools.map(tool => tool.name)).toEqual(['script_read', 'multi_edit', 'execute_luau', 'start_stop_play', 'get_console_output']);
  expect(JSON.stringify(tools)).not.toContain('studio_id');
  // Without this mark the agent sees only names and spends its first round on loading them.
  expect(tools.filter(tool => tool._meta?.['anthropic/alwaysLoad'] !== true).map(tool => tool.name)).toEqual([]);
  expect(text(await f.studio.call('run-1', 'multi_edit', { file_path: 'game.ServerScriptService.Main', studio_id: 'other' }))).toContain('Synthetic Garden');
  expect(f.outside.read().calls.every(call => call.arguments.studio_id === 'right')).toBe(true);
  for (const name of ['close_place', 'open_place', 'upload_image', 'something_new', 'save_place', 'list_roblox_studios'])
    expect(await f.studio.call('run-1', name, {})).toMatchObject({ isError: true });
  expect(f.outside.calls()).toEqual(['save_place', 'multi_edit']);
});

it('saves a version before the first change and after the last one, but not for reading', async () => {
  const f = fixture();
  choose(f);
  await f.studio.look();
  f.studio.begin({ id: 'reads', projectId: f.project.id, title: 'Lesen' });
  await f.studio.call('reads', 'script_read', { target_file: 'game.X' });
  expect(await f.studio.finish('reads')).toBeNull();
  expect(f.outside.calls()).toEqual(['script_read']);
  f.outside.change({ calls: [] });
  f.studio.begin({ id: 'writes', projectId: f.project.id, title: 'Tische' });
  await Promise.all([f.studio.call('writes', 'multi_edit', { file_path: 'game.ServerScriptService.Main' }), f.studio.call('writes', 'multi_edit', { file_path: 'game.ServerScriptService.Seats' })]);
  await f.studio.call('writes', 'execute_luau', { code: 'x' });
  await f.studio.call('writes', 'start_stop_play', { is_start: true });
  // The agent forgot to stop the game.
  const summary = await f.studio.finish('writes');
  expect(f.outside.calls()).toEqual(['save_place', 'multi_edit', 'multi_edit', 'execute_luau', 'start_stop_play', 'start_stop_play', 'save_place']);
  const saves = f.outside.read().calls.filter(call => call.name === 'save_place').map(call => call.arguments.notes);
  expect(saves).toEqual(['Branchloom: vor „Tische“', 'Branchloom: nach „Tische“']);
  expect(f.outside.read().studios[0]!.mode).toBe('Edit');
  expect(summary).toEqual({ place: 'Synthetic Garden', scripts: ['game.ServerScriptService.Main', 'game.ServerScriptService.Seats'], built: true, plays: 1, backup: null, saved: true, playing: false });
  expect(studioReport(summary!)).toContain('2 Skripte geändert (game.ServerScriptService.Main, game.ServerScriptService.Seats), direkt im Spiel gearbeitet, 1-mal getestet.');
});

it('saves nothing for a tool of its own that only reads', async () => {
  const tool = { name: 'share_model', reads: true as const, description: 'Reads.', inputSchema: { type: 'object', properties: {} }, work: async (run: (code: string) => Promise<string>) => run('return 1') };
  const f = fixture(undefined, { own: () => [tool] });
  choose(f);
  await f.studio.look();
  f.studio.begin({ id: 'reads', projectId: f.project.id, title: 'Zeigen' });
  expect((await f.studio.tools('reads'))[0]).toEqual({ name: 'share_model', description: 'Reads.', inputSchema: tool.inputSchema, _meta: expect.anything() });
  expect(text(await f.studio.call('reads', 'share_model', {}))).toBe('execute_luau done in Synthetic Garden');
  expect(await f.studio.finish('reads')).toBeNull();
  expect(f.outside.calls()).toEqual(['execute_luau']);
});

it.each([
  // An agent can also write scripts with Luau, so the report must not claim that there are none. A failed call may have changed something before it failed.
  ['execute_luau', { code: 'x' }, 'Roblox Studio, „Synthetic Garden“: direkt im Spiel gearbeitet, nicht im Spiel getestet.'],
  ['execute_luau', { code: 'x', fails: true }, 'Roblox Studio, „Synthetic Garden“: direkt im Spiel gearbeitet, nicht im Spiel getestet.'],
  ['insert_asset', { asset_id: 1 }, 'Roblox Studio, „Synthetic Garden“: direkt im Spiel gearbeitet, nicht im Spiel getestet.'],
  ['start_stop_play', { is_start: true }, 'Roblox Studio, „Synthetic Garden“: 1-mal getestet.'],
])('reports only what is known after %s %o', async (tool, args, line) => {
  const f = fixture();
  choose(f);
  await f.studio.look();
  f.studio.begin({ id: 'run', projectId: f.project.id, title: 'Tische' });
  await f.studio.call('run', tool, args);
  const report = studioReport((await f.studio.finish('run'))!);
  expect(report.split('\n')[0]).toBe(line);
  // A test alone changes nothing, and only the last lines of a history are the report.
  const history = `Done.\n[${report}]\n`.replaceAll('\n', '\r\n');
  expect([changedTheGame(history), changedTheGame(`${history}More words.\r\n`)]).toEqual([tool !== 'start_stop_play', false]);
});

it('keeps what the agent saw before its first change and at the end, and takes no picture itself', async () => {
  const keep = vi.fn(), f = fixture(undefined, { keep }), look = (view: string, shows: string) => { f.outside.change({ picture: Buffer.from(shows).toString('base64') });
    return f.studio.call('run', 'screen_capture', { datamodel_type: view, capture_id: 'one' }); };
  const work = async (steps: () => Promise<unknown>, more: { cardId?: string; workspaceId?: string } = { cardId: 'card' }) => {
    keep.mockClear(); await f.studio.look();
    f.studio.begin({ id: 'run', projectId: f.project.id, title: 'Tische', ...more });
    await steps(); await f.studio.finish('run');
    return keep.mock.calls.map(([run, { before, after }]) => ({ run, before: before && [before.view, String(before.picture)], after: [after.view, String(after.picture)] }));
  };
  const change = () => f.studio.call('run', 'multi_edit', { file_path: 'game.X' });
  choose(f);
  const run = { projectId: f.project.id, workspaceId: undefined, cardId: 'card', runId: 'run' };
  expect(await work(async () => { await look('Edit', 'empty'); await look('Edit', 'old'); await f.studio.call('run', 'start_stop_play', { is_start: false }); await look('Client', 'old player');
    await change(); await look('Edit', 'half'); await look('Edit', 'new'); await look('Server', 'server'); })).toEqual([{ run, before: ['Edit', 'old'], after: ['Edit', 'new'] }]);
  // Two different views are no comparison.
  expect(await work(async () => { await look('Edit', 'old'); await change(); await look('Client', 'player'); })).toEqual([{ run, before: undefined, after: ['Client', 'player'] }]);
  expect(await work(async () => { await look('Edit', 'old'); await change(); })).toEqual([]);
  expect(await work(async () => { await look('Edit', 'old'); })).toEqual([]);
  expect(await work(async () => { await change(); await look('Edit', 'new'); }, {})).toEqual([]);
  // On a team card the server names the run later.
  expect(await work(async () => { f.studio.named('run', 'Theke', 'team run'); await change(); await look('Edit', 'new'); }, { cardId: 'shared', workspaceId: 'space' }))
    .toEqual([{ run: { projectId: f.project.id, workspaceId: 'space', cardId: 'shared', runId: 'team run' }, before: undefined, after: ['Edit', 'new'] }]);
  keep.mockImplementation(() => { throw Error('disk full'); });
  await f.studio.look(); f.studio.begin({ id: 'run', projectId: f.project.id, title: 'Tische', cardId: 'card' });
  await change(); await look('Edit', 'new');
  expect(await f.studio.finish('run')).toMatchObject({ saved: true });
});

it('changes nothing when the version before could not be saved', async () => {
  const f = fixture();
  choose(f);
  await f.studio.look();
  f.outside.change({ save: 'NeedsUserAction' });
  f.studio.begin({ id: 'run', projectId: f.project.id, title: 'Tische' });
  const refused = await f.studio.call('run', 'multi_edit', { file_path: 'game.X' });
  expect(refused.isError).toBe(true);
  expect(text(refused)).toContain('NeedsUserAction: This place was never saved.');
  expect(f.outside.calls()).toEqual(['save_place']);
  // The person saved it in between.
  f.outside.change({ save: 'NotNeeded' });
  expect((await f.studio.call('run', 'multi_edit', { file_path: 'game.X' })).isError).toBe(false);
});

it('leaves a game alone that nothing could bring back', async () => {
  const f = fixture([{ id: 'a', name: 'Place1', mode: 'Edit', persistedToCloud: false }]);
  choose(f, { key: 'name:Place1', name: 'Place1' });
  await f.studio.look();
  f.studio.begin({ id: 'run', projectId: f.project.id, title: 'Tische' });
  const refused = await f.studio.call('run', 'multi_edit', { file_path: 'game.X' });
  expect(refused.isError).toBe(true);
  expect(text(refused)).toContain('never been saved');
  expect(f.outside.calls()).toEqual([]);
  expect(await f.studio.finish('run')).toBeNull();
});

it('never guesses between two windows with the same game', async () => {
  const f = fixture([{ id: 'a', name: 'Synthetic Garden', placeId: 4711, mode: 'Edit' }]);
  choose(f);
  await f.studio.look();
  f.studio.begin({ id: 'run', projectId: f.project.id, title: 'Tische' });
  f.outside.change({ studios: ['a', 'b'].map(id => ({ id, name: 'Synthetic Garden', placeId: 4711, mode: 'Edit' })) });
  await f.studio.look();
  const refused = await f.studio.call('run', 'multi_edit', { file_path: 'game.X' });
  expect(text(refused)).toContain('open twice');
  expect(f.outside.calls()).toEqual([]);
  await f.studio.finish('run');
  expect(f.studio.project(f.project.id)).toMatchObject({ state: 'twice', open: [{ name: 'Synthetic Garden' }] });
  expect(f.studio.wait(f.project.id)).toBe('„Synthetic Garden“ ist in Roblox Studio zweimal offen. Schließe eines der Fenster.');
});

it('knows without asking anybody that there is no Studio on this computer', () => {
  const f = fixture([], { find: () => 'missing' });
  expect(f.studio.project(f.project.id).state).toBe('missing');
  choose(f);
  expect(f.studio.wait(f.project.id)).toBe('Roblox Studio ist auf diesem Computer nicht installiert.');
});

it('does not transfer a file grant to an identically named file opened in another window', async () => {
  const file = 'Game.rbxlx', f = fixture([{ id: 'editor-1', file }]);
  await f.studio.look();
  const choice = f.studio.project(f.project.id).open[0]!;
  choose(f, choice);
  expect(f.studio.wait(f.project.id)).toBeNull();
  f.outside.change({ studios: [{ id: 'editor-2', file }] });
  await f.studio.look();
  const current = f.studio.project(f.project.id);
  expect(current.state).toBe('elsewhere');
  expect(current.open[0]!.key).not.toBe(choice.key);
  expect(() => f.studio.begin({ projectId: f.project.id, id: 'x', title: 'Pier' })).toThrow();
  expect(f.outside.calls()).toEqual([]);
});

it('blocks two windows with the same basename and rejects a replaced file path even for a reused window', async () => {
  const file = 'Game.rbxl', f = fixture([{ id: 'first', file }, { id: 'second', file }]);
  await f.studio.look();
  choose(f, f.studio.project(f.project.id).open[0]!);
  expect(f.studio.project(f.project.id).state).toBe('twice');
  const raw = (dir: string) => ({ studios: [{ id: 'first', file, filePath: join(f.root, dir, file) }] });
  f.outside.change({ raw: raw('copy') });
  await f.studio.look();
  const target = f.studio.project(f.project.id).open[0]!;
  expect(target.name).toBe(file);
  expect(target.key).not.toContain(f.root);
  choose(f, target);
  f.outside.change({ raw: raw('original') });
  await f.studio.look();
  expect(f.studio.project(f.project.id).state).toBe('elsewhere');
});

it.each(['correct', 'other-folder', 'no-path'])('checks the project and actual development file before the first edit (%s)', async location => {
  const dir = mkdtempSync(join(tmpdir(), 'bl-dev-'));
  onTestFinished(() => removeFolder(dir));
  const projectId = 'cda27688-c52d-496f-bc48-3ee2262f4265';
  const original = join(dir, 'Original.rbxlx'), root = join(dir, 'copies');
  writeFileSync(original, 'original');
  const path = await createStudioDevelopmentFile(root, projectId, original);
  const file = basename(path), returned = location === 'correct' ? path : location === 'no-path' ? undefined : join(dir, file);
  const f = fixture([{ id: 'original', file: basename(original), path: original }, { id: 'dev', file, path: returned }], { developmentFiles: root });
  await f.studio.look();
  const available = f.studio.project(projectId).open;
  expect(available.map(p => p.name)).toEqual([file]);
  expect(f.studio.project('cda27688-c52d-496f-bc48-3ee2262f4266').open).toEqual([]);
  const run = { projectId, id: 'test', title: 'Pier', workspaceId: 'team' };
  const mainFile = f.studio.project(f.project.id).open.find(p => p.name === basename(original))!;
  setProjectStudio(f.store.db, { projectId, shared: true, place: mainFile });
  expect(() => f.studio.begin(run)).toThrow('Entwicklungskopie');
  expect(f.outside.calls()).toEqual([]);
  setProjectStudio(f.store.db, { projectId, shared: true, place: available[0]! });
  f.studio.begin(run);
  const response = await f.studio.call('test', 'multi_edit', { file_path: 'game.X' });
  const result = await f.studio.finish('test');
  if (location === 'correct') {
    expect(response.isError).toBeFalsy();
    expect(result?.saved).toBe(true);
    expect(f.outside.calls()).toEqual(['save_place', 'multi_edit', 'save_place']);
  } else {
    expect(response.isError).toBe(true);
    expect(result).toBeNull();
    expect(f.outside.calls()).toEqual(['save_place']);
  }
  expect(readFileSync(original, 'utf8')).toBe('original');
});

it.each(['Saved', 'NotNeeded'])('keeps a copy of a game that lies in a file (%s)', async save => {
  const f = fixture(), path = join(f.root, 'Harbor.rbxlx');
  writeFileSync(path, 'before');
  f.outside.change({ studios: [{ id: 'a', name: 'Harbor.rbxlx', file: 'Harbor.rbxlx', path, mode: 'Edit', persistedToCloud: false }], save });
  await f.studio.look();
  choose(f, f.studio.project(f.project.id).open[0]!);
  f.studio.begin({ id: 'run', projectId: f.project.id, title: 'Tische' });
  await f.studio.call('run', 'multi_edit', { file_path: 'game.X' });
  writeFileSync(path, 'after');
  const summary = await f.studio.finish('run');
  expect(summary).toMatchObject({ saved: true, backup: expect.stringMatching(/\.rbxlx$/) });
  expect(readFileSync(summary!.backup!, 'utf8')).toBe('before');
  expect(readdirSync(join(f.root, 'backups', f.project.id))).toHaveLength(1);
});

it.each([['Studio does not say where it lies', undefined], ['it is gone', 'gone']])('changes nothing in a file it could not copy because %s', async (_name, path) => {
  const f = fixture([{ id: 'a', name: 'Harbor.rbxlx', file: 'Harbor.rbxlx', path: path && join(tmpdir(), 'branchloom-no-such-folder', path), mode: 'Edit', persistedToCloud: false }]);
  await f.studio.look();
  choose(f, f.studio.project(f.project.id).open[0]!);
  f.studio.begin({ id: 'run', projectId: f.project.id, title: 'Tische' });
  const refused = await f.studio.call('run', 'multi_edit', { file_path: 'game.X' });
  expect(refused.isError).toBe(true);
  expect(text(refused)).toContain('nothing was changed');
  expect(f.outside.calls()).toEqual(['save_place']);
});

it('stops as soon as another game is open in that window', async () => {
  const f = fixture();
  choose(f);
  await f.studio.look();
  f.studio.begin({ id: 'run', projectId: f.project.id, title: 'Tische' });
  await f.studio.call('run', 'multi_edit', { file_path: 'game.X' });
  f.outside.change({ studios: [{ id: 'studio-1', name: 'Private game', placeId: 12, mode: 'Edit' }], calls: [] });
  await vi.waitFor(async () => expect(text(await f.studio.call('run', 'multi_edit', { file_path: 'game.X' }))).toContain('is not open'), { interval: 100 });
  f.outside.change({ calls: [] });
  expect(await f.studio.finish('run')).toMatchObject({ saved: false });
  expect(f.outside.calls()).toEqual([]);
});

const unresponsive = { id: 'a', name: 'Harbor.rbxlx', responsive: false };
const playing = { id: 'a', name: 'Harbor.rbxlx', file: 'Harbor.rbxlx', mode: 'Play', persistedToCloud: false,
  state: '- Current Studio Mode: Play\n- Available DataModels: Client, Server' };

/** Leave commands on the real transport. Only the inventory is briefly incomplete. */
async function localPlay(start = true) {
  const f = fixture();
  const file = join(f.root, playing.file);
  writeFileSync(file, 'original');
  f.outside.change({ studios: [{ id: 'a', name: playing.name, file: playing.file, path: file, mode: 'Edit', persistedToCloud: false }] });
  await f.studio.look();
  choose(f, f.studio.project(f.project.id).open[0]!);
  f.studio.begin({ id: 'run', projectId: f.project.id, title: 'Harbor' });
  if (start) expect((await f.studio.call('run', 'start_stop_play', { is_start: true })).isError).toBeFalsy();
  const frames: Array<() => object[]> = [];
  const call = StudioClient.prototype.call;
  const spy = vi.spyOn(StudioClient.prototype, 'call').mockImplementation(function(this: StudioClient, name, ...args) {
    if (name === 'list_roblox_studios' && frames.length) {
      const studios = frames.shift()!();
      return Promise.resolve({ content: [{ type: 'text', text: JSON.stringify({ studios }) }] });
    }
    return call.call(this, name, ...args);
  });
  onTestFinished(() => { spy.mockRestore(); });
  return { ...f, frames };
}

it('rechecks the local play window after a short gap on read, stop and final save without replaying commands', async () => {
  const f = await localPlay();
  f.frames.push(() => [unresponsive], () => [playing], () => [playing]);
  expect((await f.studio.call('run', 'get_studio_state', {})).isError).toBeFalsy();
  expect(f.frames).toHaveLength(0);
  f.frames.push(() => [unresponsive]);
  expect((await f.studio.call('run', 'start_stop_play', { is_start: false })).isError).toBeFalsy();
  f.frames.push(() => [playing], () => [unresponsive]);
  expect(await f.studio.finish('run')).toMatchObject({ saved: true, playing: false, plays: 1 });
  expect(f.outside.calls()).toEqual(['save_place', 'start_stop_play', 'get_studio_state', 'start_stop_play', 'save_place']);
});

it('rechecks the local play window during cleanup before stopping a forgotten test once', async () => {
  const f = await localPlay();
  f.frames.push(() => [unresponsive]);
  expect(await f.studio.finish('run')).toMatchObject({ saved: true, playing: false });
  expect(f.outside.calls()).toEqual(['save_place', 'start_stop_play', 'start_stop_play', 'save_place']);
});

it('leaves a manually started local play window alone when the card only changed a script', async () => {
  const f = await localPlay(false);
  await f.studio.call('run', 'multi_edit', { file_path: 'game.X' });
  f.outside.change({ studios: [{ ...f.outside.read().studios[0], mode: 'Play' }] });
  expect(await f.studio.finish('run')).toMatchObject({ playing: true, saved: false });
  expect(f.outside.calls()).toEqual(['save_place', 'multi_edit']);
});

it('requires a confirmed local play window even if someone else has already switched to Edit', async () => {
  const f = await localPlay();
  expect((await f.studio.call('run', 'get_studio_state', {})).isError).toBeFalsy();
  f.outside.change({ studios: [{ ...f.outside.read().studios[0], mode: 'Edit' }] });
  const summary = await f.studio.finish('run', 150);
  expect(summary).toMatchObject({ saved: false, playUnconfirmed: true });
  expect(f.outside.calls()).toEqual(['save_place', 'start_stop_play', 'get_studio_state']);
});

it('does not confirm a local play window save with a different final file receipt', async () => {
  const f = await localPlay();
  expect((await f.studio.call('run', 'start_stop_play', { is_start: false })).isError).toBeFalsy();
  f.outside.change({ studios: [{ ...f.outside.read().studios[0], path: join(f.root, 'elsewhere', playing.file) }] });
  expect(await f.studio.finish('run')).toMatchObject({ saved: false, playing: false });
  expect(f.outside.calls()).toEqual(['save_place', 'start_stop_play', 'start_stop_play', 'save_place']);
});

it('confirms the local play window in Edit after losing a stop reply without sending a second stop', async () => {
  const f = await localPlay();
  expect((await f.studio.call('run', 'start_stop_play', { is_start: false, fails: true })).isError).toBe(true);
  f.outside.change({ studios: [{ ...f.outside.read().studios[0], mode: 'Edit' }] });
  expect(await f.studio.finish('run', 1500)).toMatchObject({ saved: true, playing: false });
  expect(f.outside.calls()).toEqual(['save_place', 'start_stop_play', 'start_stop_play', 'save_place']);
});

it.each(['new file', 'second path', 'different id', 'duplicate', 'contradictory mode', 'permission', 'no window'])(
  'does not use a local play window with uncertain identity or access (%s)', async kind => {
    const f = await localPlay();
    f.frames.push(() => [unresponsive], () => [playing], () => {
      if (kind === 'permission') choose(f, null);
      if (kind === 'new file') return [{ ...playing, file: 'Other.rbxlx' }];
      if (kind === 'second path') return [{ ...playing, filePath: playing.file, file: join(f.root, 'elsewhere', playing.file) }];
      if (kind === 'different id') return [{ ...playing, id: 'b' }];
      if (kind === 'duplicate') return [playing, { ...unresponsive, id: 'b' }];
      if (kind === 'contradictory mode') return [{ ...playing, state: '- Current Studio Mode: Edit' }];
      return kind === 'no window' ? [] : [playing];
    });
    expect((await f.studio.call('run', 'user_keyboard_input', {})).isError).toBe(true);
    expect(f.frames).toHaveLength(0);
    expect(await f.studio.finish('run')).toMatchObject({ saved: false });
    expect(f.outside.calls()).toEqual(['save_place', 'start_stop_play']);
  });

it('reports uncertainty if the local play window cannot be verified and never retries a failed stop', async () => {
  const f = await localPlay();
  expect((await f.studio.call('run', 'start_stop_play', { is_start: false, fails: true })).isError).toBe(true);
  const result = await f.studio.finish('run');
  expect(result).toMatchObject({ saved: false });
  expect(studioReport(result!)).toContain('Testspiel');
  expect(f.outside.calls()).toEqual(['save_place', 'start_stop_play', 'start_stop_play']);
});

it('abandons a local play window check on cancellation and reports an unresolved play state', async () => {
  const f = await localPlay();
  f.frames.push(() => [unresponsive]);
  f.outside.change({ raw: { studios: [unresponsive] } });
  const action = f.studio.call('run', 'execute_luau', { code: 'return 1' });
  await vi.waitFor(() => expect(f.frames).toHaveLength(0));
  const result = await f.studio.finish('run', 100);
  await expect(action).resolves.toMatchObject({ isError: true });
  expect(studioReport(result!)).toContain('Testspiel');
  expect(result).toMatchObject({ saved: false });
  expect(f.outside.calls()).toEqual(['save_place', 'start_stop_play']);
});

it('frees Studio even when it no longer answers', async () => {
  const f = fixture();
  choose(f);
  await f.studio.look();
  f.studio.begin({ id: 'run', projectId: f.project.id, title: 'Tische' });
  await f.studio.call('run', 'multi_edit', { file_path: 'game.X' });
  f.outside.change({ silent: ['get_console_output', 'save_place'] });
  const hanging = f.studio.call('run', 'get_console_output', {});
  const ended = f.studio.finish('run', 100);
  await expect(hanging).resolves.toMatchObject({ isError: true });
  expect(await ended).toMatchObject({ saved: false });
  expect(f.studio.wait(f.project.id)).toBeNull();
});

it('reads what the test game wrote and how it looks, and changes nothing', async () => {
  const f = fixture([{ id: 'studio-1', name: 'Synthetic Garden', placeId: 4711, mode: 'Play' }]);
  f.outside.change({ console: 'Ernte beginnt\nServerScriptService.Ernte:3: Kein Korb', picture: Buffer.from('picture').toString('base64') });
  await expect(f.studio.playTest(f.project.id)).rejects.toThrow('kein Spiel in Roblox Studio gewählt');
  choose(f);
  expect(await f.studio.playTest(f.project.id)).toEqual({ place: 'Synthetic Garden', playing: true, output: 'Ernte beginnt\nServerScriptService.Ernte:3: Kein Korb', picture: Buffer.from('picture') });
  expect(f.outside.read().calls).toEqual([{ name: 'get_console_output', arguments: { studio_id: 'studio-1' } },
    { name: 'screen_capture', arguments: { studio_id: 'studio-1', datamodel_type: 'Client', capture_id: expect.any(String) } }]);
});

it('stops before the console or the picture if the extension loses its grant', async () => {
  const f = fixture([{ id: 'studio-1', name: 'Synthetic Garden', placeId: 4711, mode: 'Play' }]);
  choose(f);
  f.outside.change({ console: 'Testing' });
  const denied = () => { throw new Error('revoked'); };
  await expect(f.studio.playTest(f.project.id, denied)).rejects.toThrow('revoked');
  expect(f.outside.calls()).toEqual([]);
  let read = false;
  await expect(f.studio.playTest(f.project.id, () => { if (read) denied(); read = true; })).rejects.toThrow('revoked');
  expect(f.outside.calls()).toEqual(['get_console_output']);
});

it('takes no picture of a game that is only being built, and none does not hide the messages', async () => {
  const f = fixture();
  choose(f);
  f.outside.change({ console: 'Kein Korb', picture: 'AAAA' });
  expect(await f.studio.playTest(f.project.id)).toMatchObject({ playing: false, output: 'Kein Korb', picture: null });
  expect(f.outside.calls()).toEqual(['get_console_output']);
  f.outside.change({ studios: [{ id: 'studio-1', name: 'Synthetic Garden', placeId: 4711, mode: 'Play' }], picture: undefined });
  expect(await f.studio.playTest(f.project.id)).toMatchObject({ playing: true, output: 'Kein Korb', picture: null });
});

it('leaves the test game of a running card alone and says what is missing', async () => {
  const f = fixture();
  choose(f);
  await f.studio.look();
  f.studio.begin({ id: 'run-1', projectId: f.project.id, title: 'Beete' });
  await expect(f.studio.playTest(f.project.id)).rejects.toThrow('In Roblox Studio arbeitet gerade „Beete“.');
  await f.studio.finish('run-1');
  f.outside.change({ studios: [{ id: 'studio-1', name: 'Synthetic Garden', placeId: 4711, mode: 'Play' }, { id: 'studio-2', name: 'Synthetic Garden', placeId: 4711, mode: 'Edit' }] });
  await expect(f.studio.playTest(f.project.id)).rejects.toThrow('zweimal offen');
  f.outside.change({ studios: [] });
  await expect(f.studio.playTest(f.project.id)).rejects.toThrow('Öffne „Synthetic Garden“ in Roblox Studio');
  expect(f.outside.calls()).toEqual([]);
});

it('keeps the original and team copies out of personal placement, even after sharing the project', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bl-personal-'));
  onTestFinished(() => removeFolder(dir));
  const root = join(dir, 'copies'), original = join(dir, 'Original.rbxlx');
  writeFileSync(original, 'untouched');
  const f = fixture([], { developmentFiles: root, writerDirectory: join(dir, 'locks') });
  const id = f.project.id;
  const personal = await createStudioDevelopmentFile(root, id, original, { shared: false });
  const team = await createStudioDevelopmentFile(root, id, original);
  f.outside.change({ studios: [original, personal, team].map(path => ({
    id: basename(path), file: basename(path), path, mode: 'Edit', persistedToCloud: false,
  })) });
  await f.studio.look();
  const game = (path: string) => f.studio.project(id).open.find(item => item.name === basename(path))!;
  const work = vi.fn(async () => 'checked');
  expect(studioPlace(f.store.db, id)).toBeNull();
  for (const path of [original, team]) {
    choose(f, game(path));
    await expect(f.studio.placement(id, false, work)).rejects.toThrow('development copy');
  }
  choose(f, game(personal));
  await expect(f.studio.placement(id, true, work)).rejects.toThrow('development copy');
  expect(work).not.toHaveBeenCalled();
  await expect(f.studio.placement(id, false, work)).resolves.toBe('checked');
  expect(f.studio.project(id).codex).toBeUndefined();
  f.store.db.pragma('foreign_keys = OFF');
  f.store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', '2026-01-01')").run(id);
  expect(f.studio.project(id).place).toBeNull();
  expect(f.studio.project(id).open.map(item => item.name)).toEqual([basename(team)]);
  setProjectStudio(f.store.db, { projectId: id, shared: true, place: game(team) });
  await expect(f.studio.placement(id, true, work)).resolves.toBe('checked');
  expect(work).toHaveBeenCalledTimes(2);
  const before = vi.fn(() => true);
  const edit = (authorize?: () => Promise<boolean>) =>
    f.studio.placement(id, true, async (_place, run) => run('return "OK"', before, authorize));
  await expect(edit()).rejects.toThrow('changed');
  await expect(edit(async () => false)).rejects.toThrow('changed');
  await expect(edit(async () => {
    setProjectStudio(f.store.db, { projectId: id, shared: true, place: null });
    return true;
  })).rejects.toThrow('changed');
  setProjectStudio(f.store.db, { projectId: id, shared: true, place: game(team) });
  await expect(edit(async () => {
    f.outside.change({ studios: [{ id: basename(team), file: basename(original), path: original, mode: 'Edit', persistedToCloud: false }] });
    await f.studio.look();
    return true;
  })).rejects.toThrow('changed');
  expect(before).not.toHaveBeenCalled();
  expect(f.outside.calls()).not.toContain('execute_luau');
  f.outside.change({ studios: [{ id: basename(team), file: basename(team), path: team, mode: 'Edit', persistedToCloud: false }] });
  await edit(async () => true);
  expect(before).toHaveBeenCalledOnce();
  expect(f.outside.calls().filter(call => call === 'execute_luau')).toHaveLength(1);
  expect(readFileSync(original, 'utf8')).toBe('untouched');
});

it.each(['switch', 'revoked', 'playing', 'same', 'double', 'unknown', 'misplaced'])('rechecks the selected development copy at placement time (%s)', async kind => {
  const dir = mkdtempSync(join(tmpdir(), 'bl-local-'));
  onTestFinished(() => removeFolder(dir));
  const root = join(dir, 'copies'), original = join(dir, 'Original.rbxlx');
  writeFileSync(original, 'untouched');
  const f = fixture([], { developmentFiles: root, writerDirectory: join(dir, 'locks') });
  const id = f.project.id, path = await createStudioDevelopmentFile(root, id, original, { shared: false });
  const copy = { id: 'dev', file: basename(path), path, mode: 'Edit', persistedToCloud: false };
  f.outside.change({ studios: [copy] });
  await f.studio.look();
  choose(f, f.studio.project(id).open[0]);
  const check = vi.fn(() => true);
  const placing = f.studio.placement(id, false, async (_place, run) => {
    if (kind === 'switch') f.outside.change({ studios: [{ ...copy, file: 'Original.rbxlx', path: original }] });
    if (kind === 'playing') f.outside.change({ studios: [{ ...copy, mode: 'Play' }] });
    if (kind === 'unknown') f.outside.change({ raw: { studios: [{ id: 'dev', file: copy.file, state: 'Current Studio Mode: Play' }] } });
    if (kind === 'misplaced') f.outside.change({ raw: { studios: [{ ...copy, filePath: join(dir, copy.file) }] } });
    if (kind === 'revoked') choose(f, null);
    if (kind === 'double') f.outside.change({ studios: [copy, { ...copy, id: 'second' }] });
    return run('return "OK"', check);
  });
  if (kind === 'same') {
    await placing;
    expect(check).toHaveBeenCalledOnce();
    expect(f.outside.calls()).toContain('execute_luau');
  } else {
    await expect(placing).rejects.toThrow('changed');
    expect(check).not.toHaveBeenCalled();
    expect(f.outside.calls()).not.toContain('execute_luau');
  }
  expect(readFileSync(original, 'utf8')).toBe('untouched');
});

it('requires a single published editing target and rechecks the same window before a live addition', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'branchloom-studio-writer-'));
  onTestFinished(() => removeFolder(directory));
  const game = { id: 'editor', name: 'Synthetic Garden', mode: 'Edit', persistedToCloud: true, placeId: 123 };
  const unconfirmed = [
    { ...game, persistedToCloud: undefined }, { ...game, persistedToCloud: false },
    { ...game, persistedToCloud: 'true' }, { ...game, persistedToCloud: 'false' },
    { ...game, file: 'Copy.rbxl' }, { ...game, filePath: join(directory, 'Copy.rbxlx') },
  ];
  const f = fixture([game], { writerDirectory: directory });
  const projectId = 'cda27688-c52d-496f-bc48-3ee2262f4265', dispatched = vi.fn(() => true);
  f.outside.change({ gameId: '5123456789' });
  await expect(f.studio.liveAddition(f.project.id, async () => 'no')).rejects.toThrow('team game');
  await f.studio.liveAddition(projectId, async (target, run) => {
    expect(target.game).toEqual({ gameId: '5123456789', placeId: '123' });
    expect(await run('return "OK"', dispatched)).toContain('done in Synthetic Garden');
    f.outside.change({ studios: [{ ...game, id: 'different' }] });
    await expect(run('return "NO"', dispatched)).rejects.toThrow('team game');
    for (const target of unconfirmed) {
      f.outside.change({ raw: { studios: [target] } });
      await expect(run('return "NO"', dispatched)).rejects.toThrow('team game');
    }
  });
  for (const studios of [[game, { ...game, id: 'second', placeId: 124 }], [{ ...game, mode: 'Play' }], [], ...unconfirmed.map(target => [target])]) {
    f.outside.change({ raw: { studios } });
    await expect(f.studio.liveAddition(projectId, async () => 'no')).rejects.toThrow('team game');
  }
  expect(dispatched).toHaveBeenCalledOnce();
  expect(f.outside.calls()).toEqual(['execute_luau', 'execute_luau']);
});

it('serializes writers across separate profiles through the final save', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'branchloom-studio-writer-'));
  onTestFinished(() => removeFolder(directory));
  const first = fixture(undefined, { writerDirectory: directory });
  const second = fixture(undefined, { writerDirectory: directory });
  choose(first); choose(second);
  await Promise.all([first.studio.look(), second.studio.look()]);
  first.studio.begin({ id: 'one', projectId: first.project.id, title: 'Pier' });
  const start = () => second.studio.begin({ id: 'two', projectId: second.project.id, title: 'Lake' });
  expect(start).toThrow('anderes Branchloom-Fenster');
  await first.studio.finish('one');
  start();
  await second.studio.finish('two');
});

it('stops before a write if the editor was replaced or the user revoked permission', async () => {
  const f = fixture();
  choose(f); await f.studio.look();
  f.studio.begin({ id: 'run', projectId: f.project.id, title: 'Pier' });
  f.outside.change({ studios: [{ id: 'replacement', placeId: 4711, mode: 'Edit', name: garden.name }] });
  await f.studio.look();
  expect(text(await f.studio.call('run', 'multi_edit', {}))).toContain('window changed');
  choose(f, null);
  expect(text(await f.studio.call('run', 'multi_edit', {}))).toContain('permission changed');
  expect(f.outside.calls()).toEqual([]);
  await f.studio.finish('run');
});

it('requires a personal development file before editing an online place from a team card', async () => {
  const f = fixture();
  const projectId = 'cda27688-c52d-496f-bc48-3ee2262f4265';
  setProjectStudio(f.store.db, { projectId, shared: true, place: garden });
  await f.studio.look();
  f.studio.begin({ id: 'one', projectId, title: 'Tower', workspaceId: 'team' });
  expect(text(await f.studio.call('one', 'execute_luau', {}))).toContain('local development copy');
  expect(f.outside.calls()).toEqual([]);
  await f.studio.finish('one');
});
