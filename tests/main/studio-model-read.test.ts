import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { modelTools } from '../../src/main/card-models';
import { CreationDesk } from '../../src/main/creation-desk';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { readStudioModel } from '../../src/main/studio-model-read';
import { looksSame, modelParts, writeModel, type ModelPart } from '../../src/shared/block-model';
import { studioParts } from '../../src/shared/block-model-roblox';

const part = (change: Partial<ModelPart> = {}): ModelPart => ({ name: 'Block', shape: 'block', size: [2, 1, 1], at: [0, 0, 0], turn: [0, 0, 0], color: '#aa3322', look: 'plain', mirror: false, ...change });
const parts = [part({ name: 'Boden', size: [8, 1, 6], color: '#554433' }), part({ name: 'Säule', shape: 'cylinder', size: [1, 5, 1], at: [3, 3, 1], turn: [0, 0, 20], look: 'metal' }), part({ name: 'Dach', shape: 'wedge', size: [6, 2, 3], at: [-1, 6, -1], turn: [0, 30, 0] }),
  part({ name: 'Scheibe', at: [0, 2, 3], look: 'glass' }), part({ name: 'Lampe', shape: 'ball', size: [1, 1, 1], at: [0, 4, 0], look: 'glow', color: '#ffeeaa' })];
const materials = { plain: 'WoodPlanks', metal: 'DiamondPlate', glass: 'Glass', glow: 'Neon' }, shapes = { block: 'Block', ball: 'Ball', cylinder: 'Cylinder', wedge: 'Wedge' };
/** What the program answers for these parts when somebody turned the whole model by so many degrees and put it somewhere. */
function answer(degrees = 0, [right, up, back]: readonly number[] = [0, 0, 0]) {
  const angle = degrees * Math.PI / 180, [sin, cos] = [Math.sin(angle), Math.cos(angle)], turned = ([x, y, z]: readonly number[]) => [cos * x! + sin * z!, y!, cos * z! - sin * x!];
  return { name: 'Brunnen', count: parts.length, others: [], front: turned([0, 0, -1]), parts: studioParts(parts).map(({ called, shape, size, at, rows, color, look }) => {
    const [x, y, z] = turned(at), columns = [0, 1, 2].map(column => turned(rows.map(row => row[column]!)));
    return [called, shapes[shape], size, [x! + right!, y! + up!, z! + back!, ...[0, 1, 2].flatMap(row => columns.map(column => column[row]))], color.slice(1), materials[look], look === 'glass' ? 0.5 : 0];
  }) };
}
/** It never runs the program, it only knows what it would say. */
const studio = (said: unknown) => { const codes: string[] = []; return { codes, run: async (code: string) => { codes.push(code); return typeof said === 'string' ? said : JSON.stringify(said); } }; };

it('takes a model out of the game just as it stands there, wherever that is and however it is turned', async () => {
  for (const found of [answer(), answer(30, [1_500, 12, -4_000]), answer(-120, [3, 0, 3])]) {
    const { name, model } = await readStudioModel(studio(found).run, 'Workspace/Markt/Brunnen');
    expect(name).toBe('Brunnen');
    expect(looksSame(model, writeModel(parts))).toBe(true);
    expect(modelParts(model).map(({ name }) => name)).toEqual(parts.map(({ name }) => name));
  }
  // A main part that lies on its back does not lay the model down.
  expect(looksSame((await readStudioModel(studio({ ...answer(), front: [0, -1, 0] }).run, 'Workspace/Brunnen')).model, writeModel(parts))).toBe(true);
});

it('makes do with what a game may hold', async () => {
  const thin = { ...answer(), name: '  Zaun\nam Weg ', parts: [['', 'Block', [4, 0.01, 0.2], [0, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], 'aabbcc', 'Plastic', 0.6], ['x'.repeat(80), 'Block', [1, 1, 1], [0, 1.5, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], '000000', 'Slate', 0]] };
  const { name, model } = await readStudioModel(studio(thin).run, 'Workspace/Zaun'), [one, other] = modelParts(model);
  expect([name, one, other!.name.length]).toEqual(['Zaun am Weg', part({ name: 'Part', size: [4, 0.05, 0.2], color: '#aabbcc', look: 'glass' }), 40]);
});

it('tells the agent why a model cannot be shown, and that this is no reason to build it again', async () => {
  const said = async (found: unknown) => readStudioModel(studio(found).run, 'Workspace/Brunnen').then(() => '', (reason: Error) => reason.message);
  expect(await said('missing')).toContain('nothing at Workspace/Brunnen');
  expect(await said({ ...answer(), others: { MeshPart: 3, UnionOperation: 1 } })).toMatch(/3 × MeshPart, 1 × UnionOperation.*Leave the model as it is/su);
  expect(await said({ ...answer(), count: 212, parts: [] })).toMatch(/212 parts.*at most 160.*Leave the model as it is/su);
  expect(await said('many')).toMatch(/too large.*Leave the model as it is/su);
  expect(await said({ ...answer(), count: 0, parts: [] })).toMatch(/no visible parts/u);
  for (const wrong of ['', 'null', '{}', '[]', { ...answer(), parts: [['x']] }]) expect(await said(wrong), JSON.stringify(wrong)).toMatch(/could not be read/u);
});

it('only looks where models stand, and never lets a name become part of the program', async () => {
  const { codes, run } = studio(answer()), ask = (path: unknown) => readStudioModel(run, path);
  for (const path of ['Workspace/Markt/Brunnen', 'game.Workspace.Markt.Brunnen', 'Workspace.Markt.Brunnen']) await ask(path);
  expect(new Set(codes).size).toBe(1);
  expect(codes[0]).toContain('game:GetService("Workspace")');
  await ask('ReplicatedStorage/Vorlagen/Brunnen'); await ask('game.ServerStorage.Brunnen');
  expect(codes.slice(3).map(code => /GetService\("(\w+)"\)/.exec(code)![1])).toEqual(['ReplicatedStorage', 'ServerStorage']);
  await ask('Workspace/x") ClearAllChildren() --');
  expect(codes.at(-1)).not.toContain('ClearAllChildren');
  const before = codes.length;
  for (const path of [undefined, 7, '', 'Workspace', 'ServerScriptService/Brunnen', 'Workspace/../Brunnen', `Workspace/${'x'.repeat(600)}`]) await expect(ask(path), String(path)).rejects.toThrow('Workspace/Market/Fountain');
  expect(codes).toHaveLength(before);
});

it('changes nothing in the game', async () => {
  const { codes, run } = studio(answer());
  await readStudioModel(run, 'Workspace/Brunnen');
  expect(codes[0]).not.toMatch(/Instance\.new|:Destroy|:Clone|\.Parent\s*=(?!=)|:SetAttribute|PivotTo/u);
});

it('offers an agent on a card one more tool, and puts the model where the person looks for it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-studio-model-')), store = new StudioStore(join(root, 'studio.sqlite')), changed = vi.fn(), { run } = studio(answer());
  onTestFinished(() => { store.close(); removeFolder(root); });
  mkdirSync(join(root, 'park'));
  const projectId = store.createProject({ name: 'Synthetic park', path: join(root, 'park') }).id, cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Marktplatz' }).id;
  const own = { id: 'run', projectId, title: 'Marktplatz' }, team = { workspaceId: 'w', memberId: 'm' }, tools = (more: object) => modelTools(store, { ...own, ...more }, changed);
  expect(tools({})).toEqual([]);
  // Without knowing the person nobody would find it.
  expect(tools({ cardId, workspaceId: 'w' })).toEqual([]);
  const [tool, ...others] = tools({ cardId });
  expect([others, tool!.name, tool!.reads, tool!.inputSchema.required]).toEqual([[], 'share_model', true, ['path']]);
  expect(await tool!.work(run, { path: 'Workspace/Brunnen' })).toBe('The user can look at “Brunnen” in Branchloom now.');
  expect(await tool!.work(run, { path: 'Workspace/Brunnen' })).toBe('The user already has “Brunnen” the way it is.');
  expect(changed).toHaveBeenCalledTimes(1);
  await tools({ cardId, ...team })[0]!.work(run, { path: 'Workspace/Brunnen' });
  const desk = new CreationDesk(store);
  expect([desk.rounds({ projectId }), desk.rounds({ projectId, team: { workspaceId: 'w', expectedMemberId: 'm' } })].map(rounds => rounds.map(({ cardId, wish }) => ({ cardId, wish })))).toEqual([[{ cardId, wish: 'Brunnen' }], [{ cardId, wish: 'Brunnen' }]]);
});
