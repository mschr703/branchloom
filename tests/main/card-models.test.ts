import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { CARD_MODELS, cardModelsNote, cardModelsWay, leaveCardModels, mayOpenCardModels, MODELS_PER_RUN, openCardModels, takeCardModels } from '../../src/main/card-models';
import { CARD_ROUNDS, CreationDesk } from '../../src/main/creation-desk';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { looksSame, modelParts, placed, writeModel, type ModelPart } from '../../src/shared/block-model';
import { fromStudio, studioParts } from '../../src/shared/block-model-roblox';
import { CREATION_ROUNDS } from '../../src/shared/creations';

const part = (change: Partial<ModelPart> = {}): ModelPart => ({ name: 'Block', shape: 'block', size: [2, 1, 1], at: [0, 0, 0], turn: [0, 0, 0], color: '#aa3322', look: 'plain', mirror: false, ...change });
const folder = () => { const root = mkdtempSync(join(tmpdir(), 'branchloom-card-models-')); onTestFinished(() => removeFolder(root)); return root; };
function fixture() {
  const root = folder(), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => store.close());
  mkdirSync(join(root, 'park'));
  const projectId = store.createProject({ name: 'Synthetic park', path: join(root, 'park') }).id, card = (title: string) => store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title }).id;
  return { store, scope: { projectId }, card, desk: new CreationDesk(store), rounds: () => new CreationDesk(store).rounds({ projectId }) };
}
const fountain = { name: 'Brunnen', model: writeModel([part({ name: 'Becken', shape: 'cylinder', size: [6, 1, 6] }), part({ name: 'Säule', at: [0, 2, 0], size: [1, 3, 1] })]) };
const nothing = { cardId: null, models: [], unusable: [] };
const bench = { name: 'Bank', model: writeModel([part({ name: 'Sitz', size: [5, 0.4, 1.4], at: [0, 1.4, 0] })]) };

it('reads the parts of a model in Studio back as they were built', () => {
  const parts = [part({ name: 'Rampe', shape: 'wedge', size: [2, 4, 6], at: [5, 2, 3], turn: [10, 35, 20] }), part({ name: 'Rad', shape: 'cylinder', size: [3, 1, 3], at: [4, 3, -2], turn: [0, 15, 90], look: 'metal' }),
    part({ name: 'Wand', size: [1, 5, 2], at: [-3, 2, 1], turn: [0, 200, 0], look: 'glass' }), part({ name: 'Licht', shape: 'ball', size: [1, 1, 1], look: 'glow', color: '#ffffff' }),
    // Here the first and the last axis fall together, and only their sum is known.
    part({ name: 'Deckel', size: [1, 2, 3], at: [0, 6, 0], turn: [90, 40, 10] }), part({ name: 'Boden', size: [1, 2, 3], at: [0, 1, 4], turn: [-90, 40, 10] })];
  const back = fromStudio(studioParts(parts)), [one, other] = [placed(parts), placed(back)];
  expect(back.map(({ name, shape, size, color, look }) => ({ name, shape, size, color, look }))).toEqual(parts.map(({ name, shape, size, color, look }) => ({ name, shape, size, color, look })));
  const near = (found: readonly number[], wanted: readonly number[]) => found.forEach((value, axis) => expect(value).toBeCloseTo(wanted[axis]!, 3));
  one.forEach(({ at, turn }, index) => {
    const found = other[index]!, sign = Math.sign(found.turn.reduce((sum, value, axis) => sum + value * turn[axis]!, 0));
    near(found.at, at); near(found.turn.map(value => value * sign), turn);
  });
});

it('knows the same model again, also in another order, with other names and somewhere else', () => {
  const parts = modelParts(fountain.model), moved = writeModel(parts.map(piece => ({ ...piece, name: 'Part', at: [piece.at[0] + 40, piece.at[1] + 3, piece.at[2] - 7] as ModelPart['at'] })).reverse());
  expect(looksSame(fountain.model, moved)).toBe(true);
  for (const change of [{ color: '#aa3321' }, { size: [6, 1.2, 6] }, { look: 'metal' }, { shape: 'block' }, { turn: [0, 0, 90] }] as Partial<ModelPart>[])
    expect(looksSame(fountain.model, writeModel([{ ...parts[0]!, ...change }, parts[1]!])), JSON.stringify(change)).toBe(false);
  expect(looksSame(fountain.model, writeModel([parts[0]!, parts[0]!]))).toBe(false);
  expect(looksSame(fountain.model, bench.model)).toBe(false);
});

it('gives an agent a folder of its own that Git does not see', () => {
  const root = folder(), git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).stdout;
  git('init', '-q');
  expect(openCardModels(root, 'market')).toBe(true);
  expect(readFileSync(join(root, CARD_MODELS, 'README.md'), 'utf8')).toContain('"shape": "cylinder"');
  writeFileSync(join(root, CARD_MODELS, 'bank.json'), JSON.stringify({ name: 'Bank', parts: modelParts(bench.model) }));
  git('add', '-A');
  expect(git('status', '--porcelain')).toBe('');
  // After a run that Branchloom did not see end it still says whose it is.
  expect(openCardModels(root, 'park')).toBe(false);
  expect(takeCardModels(root)).toEqual({ cardId: 'market', models: [bench], unusable: [] });
  expect(existsSync(join(root, CARD_MODELS))).toBe(false);
  expect(takeCardModels(root)).toEqual(nothing);
});

it('leaves a folder alone that somebody else has there', () => {
  const root = folder(), outside = folder(), own = join(root, CARD_MODELS), model = JSON.stringify({ name: 'Bank', parts: modelParts(bench.model) });
  mkdirSync(own);
  writeFileSync(join(own, 'bank.json'), model);
  expect([mayOpenCardModels(root), openCardModels(root, 'market')]).toEqual([false, false]);
  expect(takeCardModels(root)).toEqual(nothing);
  expect(readdirSync(own)).toEqual(['bank.json']);
  removeFolder(own);
  writeFileSync(join(outside, 'bank.json'), model);
  symlinkSync(outside, own, 'junction');
  expect([mayOpenCardModels(root), openCardModels(root, 'market')]).toEqual([false, false]);
  // An agent could put such a link there later.
  expect(takeCardModels(root, 'market')).toEqual({ ...nothing, cardId: 'market' });
  expect(readdirSync(outside)).toEqual(['bank.json']);
  removeFolder(own);
  writeFileSync(own, 'mine');
  expect([mayOpenCardModels(root), openCardModels(root, 'market')]).toEqual([false, false]);
  expect(readFileSync(own, 'utf8')).toBe('mine');
  expect(openCardModels(join(root, 'gone'), 'market')).toBe(false);
  removeFolder(own);
  expect(mayOpenCardModels(root)).toBe(true);
  openCardModels(root, 'market');
  expect(mayOpenCardModels(root)).toBe(true);
});

it('takes the models that an agent described and says which ones it could not read', () => {
  const root = folder(), own = join(root, CARD_MODELS), file = (name: string, content: unknown) => writeFileSync(join(own, name), typeof content === 'string' ? content : JSON.stringify(content));
  openCardModels(root, 'market');
  expect(takeCardModels(root)).toEqual({ ...nothing, cardId: 'market' });
  openCardModels(root, 'market');
  // The run knows its own folder, whatever an agent did to the mark in it.
  file('.gitignore', '');
  file('brunnen.json', { name: ' Brunnen\nmit Säule ', parts: modelParts(fountain.model) });
  // What goes without saying may be missing.
  file('bank.json', { parts: [{ shape: 'block', size: [5, 0.4, 1.4], at: [0, 1.4, 0], color: '#AA3322' }] });
  file('kaputt.json', '{ "name": "Turm", ');
  file('leer.json', { name: 'Nichts', parts: [] });
  file('stadt.json', { name: 'Stadt', parts: Array.from({ length: 161 }, () => part()) });
  file('liste.json', []);
  file('notizen.txt', 'kein Modell');
  mkdirSync(join(own, 'mehr.json'));
  expect(takeCardModels(root, 'market')).toEqual({ cardId: 'market', unusable: ['kaputt', 'Nichts', 'liste', 'Stadt'],
    models: [{ name: 'bank', model: writeModel([part({ name: 'part 1', size: [5, 0.4, 1.4], at: [0, 1.4, 0] })]) }, { name: 'Brunnen mit Säule', model: fountain.model }] });
  expect(existsSync(own)).toBe(false);
});

it('asks only for models where there may be some', () => {
  for (const words of ['Baue einen Brunnen als 3D-Modell', 'A low-poly tree', '添加3D模型', '3д-модель колодца', 'Export lamp.glb', 'Eine Bank in 3 D']) expect(cardModelsNote('spoken', words), words).toContain(`${CARD_MODELS}/README.md`);
  for (const words of ['Fix the checkout button', 'Neues Datenmodell für Bestellungen', 'obj = JSON.parse(text)', 'Version 13D prüfen', '3 Drucker anschließen']) expect(cardModelsNote('spoken', words), words).toBe('');
  expect(cardModelsNote('always', 'Den Marktplatz ausbauen')).toContain(CARD_MODELS);
  for (const way of ['never', undefined] as const) expect(cardModelsNote(way, 'Ein Brunnen als 3D-Modell')).toBe('');
});

it('asks for them on every card of a project that is made of 3D files', () => {
  const root = folder(), way = () => cardModelsWay('spoken', root), pack = (dependencies: object) => writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'park', dependencies }, null, 2));
  expect(way()).toBe('spoken');
  pack({ 'three-dots': '1.0.0' });
  expect(way()).toBe('spoken');
  for (const name of ['three', '@react-three/fiber', '@babylonjs/core']) { pack({ [name]: '1.0.0' }); expect([name, way()]).toEqual([name, 'always']); }
  pack({});
  for (const name of ['project.godot', 'default.project.json', 'Hafen.rbxl', 'baum.blend', 'ProjectSettings']) { writeFileSync(join(root, name), ''); expect([name, way()]).toEqual([name, 'always']); removeFolder(join(root, name)); }
  // Whoever leaves them to people, or cannot have any, is asked nothing here either.
  pack({ three: '1.0.0' });
  expect([cardModelsWay('never', root), cardModelsWay(undefined, root), cardModelsWay('spoken', undefined), cardModelsWay('spoken', join(root, 'gone'))]).toEqual(['never', undefined, 'spoken', 'spoken']);
});

it('stops at a sensible number and size', () => {
  const root = folder(), names = Array.from({ length: MODELS_PER_RUN + 2 }, (_, at) => `m${at + 10}`);
  openCardModels(root, 'market');
  names.forEach((name, at) => writeFileSync(join(root, CARD_MODELS, `${name}.json`), JSON.stringify({ name, parts: [part({ size: [at + 1, 1, 1] })] })));
  writeFileSync(join(root, CARD_MODELS, 'a.json'), ' '.repeat(300_000));
  const { models, unusable } = takeCardModels(root);
  expect(models.map(({ name }) => name)).toEqual(names.slice(0, MODELS_PER_RUN));
  expect(unusable).toEqual(['a', ...names.slice(MODELS_PER_RUN)]);
});

it('keeps every model of a card in a line of its own, whatever run it came from', () => {
  const f = fixture(), market = f.card('Marktplatz'), park = f.card('Park'), leave = (cardId: string, ...models: typeof fountain[]) => leaveCardModels(f.store, f.scope, cardId, models);
  expect(leave(market, fountain, bench)).toEqual(['Brunnen', 'Bank']);
  const [first] = f.rounds();
  expect(first).toEqual({ id: expect.any(String), cardId: market, since: expect.any(String), at: first!.since, wish: 'Brunnen', icons: [{ id: expect.any(String), ...fountain }] });
  // The agent leaves everything again, but only one of them is different now.
  const taller = { name: 'Brunnen', model: writeModel([part({ name: 'Becken', shape: 'cylinder', size: [8, 1, 8] })]) };
  expect(leave(market, taller, bench)).toEqual(['Brunnen']);
  expect(leave(market, taller, bench)).toEqual([]);
  expect(leave(park, bench)).toEqual(['Bank']);
  expect(leave(park)).toEqual([]);
  expect(f.rounds().map(({ of, cardId, wish }) => ({ of, cardId, wish }))).toEqual([{ cardId: market, wish: 'Brunnen' }, { cardId: market, wish: 'Bank' }, { of: first!.id, cardId: market, wish: 'Brunnen' }, { cardId: park, wish: 'Bank' }]);
  // The person had it changed, and the agent put that one into the game.
  const [, , later] = f.rounds(), improved = writeModel([part({ name: 'Becken', shape: 'cylinder', size: [9, 1, 9] })]);
  f.desk.add(f.scope, { id: 'mine', of: later!.of, cardId: market, wish: 'Brunnen', change: 'größer', icons: [{ id: 'better', name: 'Großer Brunnen', model: improved }] });
  expect(leave(market, { name: 'Brunnen', model: improved })).toEqual([]);
  expect(leave(market, { name: 'Großer Brunnen', model: improved })).toEqual([]);
});

it('never pushes out what the person asked for, and the other way round', () => {
  const f = fixture(), cardId = f.card('Marktplatz'), mine = (at: number) => f.desk.add(f.scope, { id: `own-${at}`, wish: `Wunsch ${at}`, icons: [{ id: `icon-${at}`, name: 'Münze', svg: '<svg/>' }] });
  const tower = (at: number) => leaveCardModels(f.store, f.scope, cardId, [{ name: 'Turm', model: writeModel([part({ size: [at, 1, 1] })]) }]), own = () => f.rounds().filter(round => !round.cardId || round.change), built = () => f.rounds().filter(round => round.cardId && !round.change);
  mine(0); tower(1);
  // It began on a card, but what somebody had done about it is theirs.
  f.desk.add(f.scope, { id: 'better', of: built()[0]!.id, cardId, wish: 'Turm', change: 'höher', icons: [{ id: 'high', name: 'Turm', model: bench.model }] });
  for (let at = 2; at <= CARD_ROUNDS + 2; at++) tower(at);
  expect(own().map(({ id }) => id)).toEqual(['own-0', 'better']);
  expect(built()).toHaveLength(CARD_ROUNDS);
  // The first ones are gone. What is left still belongs together.
  expect(new Set(built().map(({ of }) => of)).size).toBe(1);
  for (let at = 1; at <= CREATION_ROUNDS; at++) mine(at);
  expect(built()).toHaveLength(CARD_ROUNDS);
  expect(own().map(({ id }) => id)).toEqual(Array.from({ length: CREATION_ROUNDS }, (_, at) => `own-${at + 1}`));
});
