import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { conversationAgent } from '../../src/main/conversation-agent';
import { startCardCreations } from '../../src/main/creation-files';
import { CreationService } from '../../src/main/creation-service';
import { projectCreations } from '../../src/main/creations';
import { askForModels } from '../../src/main/model-proposal';
import { setProjectRunPause } from '../../src/main/project-pause';
import { removeFolder } from '../../src/main/remove-folder';
import { packProjectGlb } from '../../src/main/result-model-glb';
import { StudioStore } from '../../src/main/store';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { PlannerInvocation } from '../../src/main/workflow-planner';
import { modelParts, writeModel, type ModelPart } from '../../src/shared/block-model';
import { modelGlb } from '../../src/shared/block-model-glb';
import { checkedCreations, type CreationsView } from '../../src/shared/creations';
import { leaveCardModels } from '../../src/main/card-models';
import { teamCardFixture } from './team-card-fixture';

const part = (name: string, more: Partial<ModelPart> = {}): ModelPart => ({ name, shape: 'block', size: [4, 1, 4], at: [0, 0.5, 0], turn: [0, 0, 0], color: '#8b5a2b', look: 'plain', mirror: false, ...more });
/** A market stand with a counter as high as asked for. */
const stand = (height: number, more: ModelPart[] = []) => ({ name: `Marktstand ${height}`, parts: [part('Boden'), part('Theke', { size: [3, height, 1], at: [0, 1 + height / 2, 1] }), ...more] });
const refuses = () => { throw new Error('reads nothing else'); };
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('two sides')]);

function alone(kind: 'codex' | 'claude' = 'codex') {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-creation-models-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  const projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id, agent = store.saveAgent({ name: 'Nora', kind, command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'synthetic', effort: null });
  const asked: (PlannerInvocation & { files: string[] })[] = [], answers: unknown[] = [];
  const service = new CreationService({ store, remote: {} as never, owner: async () => null, raster: async () => Buffer.from('png'), execute: async call => {
    asked.push({ ...call, files: readdirSync(call.cwd) });
    const next = answers.shift();
    if (next === undefined) throw new Error('Unexpected model call');
    if (next instanceof Error) throw next;
    writeFileSync(call.outputPath, JSON.stringify(next));
  } });
  const cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Markt bauen' }).id, call = (input: object): Promise<CreationsView> => service.handle({ projectId, ...input } as never);
  const done = async () => { let view = await call({ action: 'read' }); await vi.waitFor(async () => { view = await call({ action: 'read' }); expect(view.asking).toBeUndefined(); }); return view; };
  const build = async (input: object, ...next: unknown[]) => { answers.push(...next); await call({ action: 'draw', kind: 'model', words: 'Marktstand aus Holz', language: 'de', ...input }); return done(); };
  return { root, store, projectId, cardId, agent, asked, answers, service, call, done, build };
}

it('asks for a few rough versions and shows them without keeping anything', async () => {
  const f = alone(), view = await f.build({}, { models: [stand(2), stand(3), stand(4)] });
  expect(view.rounds).toMatchObject([{ wish: 'Marktstand aus Holz', usage: { name: 'Nora', kind: 'codex' } }]);
  expect(view.rounds[0]!.icons.map(({ name, model }) => [name, modelParts(model!).length])).toEqual([['Marktstand 2', 2], ['Marktstand 3', 2], ['Marktstand 4', 2]]);
  expect(view.collection).toEqual([]);
  const { stdin, cwd } = f.asked[0]!;
  for (const words of ['exactly 3 rough versions with 5 to 16 parts', 'its front looks along +z', 'Wish: "Marktstand aus Holz"', 'in German', 'Never copy models']) expect(stdin).toContain(words);
  expect([cwd.startsWith(f.root), existsSync(cwd)]).toEqual([false, false]);
  // Without a rough version there is nothing to work out.
  f.answers.push({ models: [stand(5), stand(6)] });
  expect((await f.call({ action: 'draw', kind: 'model', words: 'Tor', finer: true, language: 'de' })).asking).toEqual([{ id: expect.any(String), kind: 'model', wish: 'Tor', since: expect.any(String), usual: { seconds: 0, runs: 1 } }]);
  await f.done();
});

it('goes on from what an agent built on a card, and shows it there until a version hangs on that card', async () => {
  const f = alone(), scope = { projectId: f.projectId }, other = f.store.createCard({ ...scope, columnId: f.store.snapshot(f.projectId).columns[0]!.id, title: 'Hafen bauen' }).id;
  const on = async (cardId: string) => (await f.service.card({ ...scope, cardId })).built?.map(({ name }) => name);
  leaveCardModels(f.store, scope, f.cardId, [stand(2), stand(3)].map(({ name, parts }) => ({ name, model: writeModel(parts) })));
  expect([await on(f.cardId), await on(other)]).toEqual([['Marktstand 2', 'Marktstand 3'], undefined]);
  const [first] = (await f.call({ action: 'read' })).rounds, { rounds } = await f.build({ words: 'Höher', basis: first!.icons[0]!.id }, { models: [stand(9)] }), changed = rounds.at(-1)!, creationId = changed.icons[0]!.id;
  expect(changed).toMatchObject({ of: first!.id, cardId: f.cardId, change: 'Höher', icons: [{ name: 'Marktstand 9' }] });
  expect(await on(f.cardId)).toEqual(['Marktstand 9', 'Marktstand 3']);
  await f.call({ action: 'keep', creationId });
  await f.call({ action: 'hangCreation', creationId, cardId: f.cardId, on: true });
  expect(await on(f.cardId)).toEqual(['Marktstand 3']);
});

it('keeps game maps distinct from props when refining a saved layout, even with a conflicting kind', async () => {
  const f = alone(), harbour = (width: number) => ({ name: 'Hafen', parts: [
    part('Boden', { size: [width, 1, 32] }), part('Ankunft', { at: [0, 1.5, 12] }), part('Turm', { at: [0, 3, -12], size: [2, 4, 2] }),
  ] });
  const view = await f.build({ kind: 'map', words: 'Hafen mit Turm' }, { models: [stand(1), stand(2)] }, { models: [harbour(40), harbour(32)] });
  expect(f.asked).toHaveLength(2);
  expect(f.asked[0]!.stdin).toContain('Build a game map at player scale');
  const [round] = view.rounds, creationId = round!.icons[0]!.id;
  expect(round!.icons).toMatchObject([{ map: true }, { map: true }]);
  expect(view.collection).toEqual([]);
  expect((await f.call({ action: 'keep', creationId })).collection).toMatchObject([{ kind: 'map', built: true }]);
  await f.call({ action: 'forget', roundId: round!.id });
  const after = await f.build({ kind: 'model', basis: creationId, finer: true, words: 'Breiter' }, { models: [harbour(54)] });
  expect(f.asked[2]!.stdin).toContain('Preserve the playable spaces');
  expect(after.rounds[0]!.icons).toMatchObject([{ map: true }]);
  expect(after.collection).toHaveLength(1);
});

it('does not present a prop with a tiny footprint as a map after a failed retry', async () => {
  const invalid = { models: [stand(3, [part('Pfeiler')]), stand(4)] };
  const view = await alone().build({ kind: 'map' }, invalid, invalid);
  expect(view.failed).toHaveLength(1);
  expect(view.rounds).toEqual([]);
});

it('works a rough one out, and changes one with a sentence', async () => {
  const f = alone(), [first] = (await f.build({}, { models: [stand(2), stand(3)] })).rounds[0]!.icons;
  f.answers.push({ models: [stand(2, [part('Dach', { shape: 'wedge', at: [0, 3.5, 0] })])] });
  const asking = f.call({ action: 'draw', words: 'Ausarbeiten', basis: first!.id, finer: true, look: png, language: 'de' });
  expect((await asking).asking).toMatchObject([{ kind: 'model', wish: 'Marktstand aus Holz', change: 'Ausarbeiten', basis: first!.id, finer: true }]);
  const { rounds } = await f.done(), [finer] = rounds.at(-1)!.icons;
  expect([rounds.at(-1)!.change, rounds.at(-1)!.icons.length, modelParts(finer!.model!).length]).toEqual(['Ausarbeiten', 1, 3]);
  const [, second] = f.asked;
  for (const words of ['the finished version of the current rough one', 'Current model, 4 × 3 × 4 studs', '"name":"Theke"', 'The attached picture P1']) expect(second!.stdin).toContain(words);
  expect(second!.stdin).toContain('What the person says about it: "Ausarbeiten"');
  expect(second!.stdin).not.toContain('What should be different');
  expect(second!.files).toContain('model.png');

  const { rounds: later } = await f.build({ words: 'höhere Theke', basis: finer!.id, look: Buffer.from('no picture') }, { models: [stand(5), stand(7)] });
  // One change makes one model, also when the agent sends more.
  expect(later.at(-1)!.icons).toHaveLength(1);
  expect([later.at(-1)!.wish, later.at(-1)!.change, later.at(-1)!.icons[0]!.name]).toEqual(['Marktstand aus Holz', 'höhere Theke', 'Marktstand 5']);
  expect(f.asked[2]!.stdin).toContain('What should be different: "höhere Theke"');
  expect(f.asked[2]!.stdin).toContain('Keep every part they did not mention');
  // Something that is no picture stays away from the agent.
  expect(f.asked[2]!.stdin).not.toContain('P1');
  expect(f.asked[2]!.files).not.toContain('model.png');
  await f.build({ words: 'niedriger', basis: finer!.id, look: Buffer.concat([png, Buffer.alloc(4 * 1024 * 1024)]) }, { models: [stand(6)] });
  expect(f.asked[3]!.files).not.toContain('model.png');
});

it('sends a model back once when it cannot be used, and says so after that', async () => {
  const f = alone(), floats = { ...stand(2), parts: [...stand(2).parts, part('Wolke', { at: [0, 40, 0] })] }, wrong = { ...stand(3), parts: [part('Kegel', { shape: 'cone' as never })] };
  const { rounds } = await f.build({}, { models: [floats, wrong] }, { models: [floats, stand(3)] });
  expect(f.asked).toHaveLength(2);
  for (const words of ['model 1 has parts that touch nothing of the rest: Wolke', 'model 2 part 1 “Kegel” has no known shape']) expect(f.asked[1]!.stdin).toContain(words);
  // Better one that floats than none. The good ones come first.
  expect(rounds[0]!.icons.map(({ name }) => name)).toEqual(['Marktstand 3', 'Marktstand 2']);
  const failed = await f.build({}, { models: [] }, { models: 'none' });
  expect([failed.failed!.map(({ failure }) => failure), failed.rounds.length]).toEqual([['Es kam kein brauchbares Modell zurück. Versuch es noch einmal oder beschreib es anders.'], 1]);
  // A rough version has few parts, and one alone is no choice.
  await f.build({}, { models: [stand(2), { name: 'Schloss', parts: Array.from({ length: 17 }, (_, at) => part('Stein', { at: [0, at, 0] })) }] }, { models: [stand(2)] });
  expect(f.asked.at(-1)!.stdin).toContain('model 2 has 17 parts, at most 16 are allowed');
  // The same model once more is no change.
  const [kept] = rounds[0]!.icons;
  expect((await f.build({ words: 'höher', basis: kept!.id }, { models: [stand(3)] }, { models: [stand(3)] })).failed!.at(-1)!.failure).toContain('kein brauchbares Modell');
  expect(f.asked.at(-1)!.stdin).toContain('model 1 is the same as before');
});

it('tells the agent how things look in this project', async () => {
  const f = alone(), prompts: string[] = [], ask = (project: { rules: string; style: string }) => askForModels({ project: { name: 'Beispielprojekt', ...project }, wish: 'Tor', agent: f.agent, settings: { model: null, effort: null }, language: 'fr' }, async ({ stdin, outputPath }) => { prompts.push(stdin); writeFileSync(outputPath, JSON.stringify({ models: [stand(2), stand(3)] })); });
  await ask({ rules: 'Holz statt Beton', style: 'Warmer Spielzeughafen' });
  for (const words of ['The style everything in this project follows. It decides about colours, forms and detail:\nWarmer Spielzeughafen', 'Design rules of the project: "Holz statt Beton"', 'in French']) expect(prompts[0]).toContain(words);
  await ask({ rules: '', style: '' });
  for (const words of ['The style everything', 'Design rules of the project']) expect(prompts[1]).not.toContain(words);
});

it('sends nothing to an agent that looks like a secret', async () => {
  const f = alone(), execute = vi.fn(), secret = `ghp_${'a1B2'.repeat(9)}`, about = { name: 'Beispielprojekt', rules: '', style: '' };
  for (const [change, place] of [[{ project: { ...about, rules: `Farben aus ${secret}` } }, 'Designregeln'], [{ project: { ...about, name: secret } }, 'Projektname'], [{ basis: { model: writeModel(stand(2).parts), change: secret } }, 'Wunsch']] as const)
    await expect(askForModels({ project: about, wish: 'Tor', agent: f.agent, settings: { model: null, effort: null }, language: 'de', ...change }, execute)).rejects.toThrow(`Modellübergabe gesperrt: ${place}`);
  expect(execute).not.toHaveBeenCalled();
});

it('has a build agent of its own, next to the one for icons', async () => {
  const f = alone('claude'), other = f.store.saveAgent({ name: 'Bruno', kind: 'claude', command: process.execPath, args: [], model: 'opus', enabled: true });
  expect(await conversationAgent(f.store, {} as never, { projectId: f.projectId, role: 'build' }, other.id)).toMatchObject({ overrideId: other.id });
  expect((await conversationAgent(f.store, {} as never, { projectId: f.projectId, role: 'create' })).overrideId).toBeNull();
  expect((await f.build({}, { models: [stand(2), stand(3)] })).rounds[0]!.usage).toMatchObject({ name: 'Bruno', kind: 'claude' });
  f.store.saveAgent({ ...f.store.agent(other.id), enabled: false });
  await expect(f.call({ action: 'draw', kind: 'model', words: 'Tor', language: 'de' })).rejects.toThrow('Wähle zuerst einen Agenten mit Codex oder Claude Code zum Bauen.');
  // Something unknown is taken for an icon.
  await expect(f.call({ action: 'draw', kind: 'toString', words: 'Tor', language: 'de' })).resolves.toMatchObject({ asking: [{ kind: 'icon' }] });
  await f.done();
  setProjectRunPause(f.store, { projectId: f.projectId, paused: true });
  await expect(f.call({ action: 'draw', kind: 'model', words: 'Tor', language: 'de' })).rejects.toThrow('angehalten');
});

it('asks the build agent with the model and the level chosen for it, and only there', async () => {
  const f = alone('claude'), scope = { projectId: f.projectId, role: 'build' as const }, choose = (how: object, role: string = 'build') => conversationAgent(f.store, {} as never, { ...scope, role } as never, f.agent.id, how as never);
  const how = (at: number) => { const { args } = f.asked[at]!; return [args[args.indexOf('--model') + 1], args[args.indexOf('--effort') + 1]]; };
  expect((await choose({ model: ' opus ', effort: 'high' })).settings).toEqual({ agentId: f.agent.id, model: 'opus', effort: 'high' });
  await f.build({}, { models: [stand(2), stand(3)] });
  expect(how(0)).toEqual(['opus', 'high']);
  // Icons still go by what is set up for everything.
  expect((await conversationAgent(f.store, {} as never, { ...scope, role: 'create' })).settings).toEqual({ agentId: f.agent.id, model: 'synthetic', effort: null });
  for (const wrong of [{ effort: 'endless' }, { model: 'x'.repeat(201) }]) await expect(choose(wrong)).rejects.toThrow('Dieses Modell oder diese Stufe geht hier nicht.');
  // Design now has its own override. It must not replace the build or default profile.
  expect((await choose({ model: 'opus' }, 'design')).settings).toEqual({ agentId: f.agent.id, model: 'opus', effort: null });
  await expect(choose({ model: '--invalid' }, 'design')).rejects.toThrow('Dieses Modell oder diese Stufe geht hier nicht.');
  expect((await conversationAgent(f.store, {} as never, { ...scope, role: 'design' })).settings).toEqual({ agentId: f.agent.id, model: 'opus', effort: null });
  expect((await conversationAgent(f.store, {} as never, scope)).settings.effort).toBe('high');
  // Without a choice the profile of the agent decides again.
  expect((await choose({ model: '', effort: null })).settings).toEqual({ agentId: f.agent.id, model: null, effort: null });
});

it('keeps a chosen model, saves it as a file and hands it to the agent of a card', async () => {
  const f = alone(), [first] = (await f.build({}, { models: [stand(2), stand(3)] })).rounds[0]!.icons, creationId = first!.id;
  const { collection } = await f.call({ action: 'keep', creationId });
  expect(collection).toEqual([{ id: creationId, kind: 'model', name: 'Marktstand 2', built: true, model: first!.model, cards: [], mine: true }]);
  expect((await f.call({ action: 'keep', creationId })).collection).toHaveLength(1);
  // From the collection it goes on as well, also when its suggestion is gone.
  await f.call({ action: 'forget', roundId: (await f.call({ action: 'read' })).rounds[0]!.id });
  expect((await f.build({ words: 'höher', basis: creationId }, { models: [stand(6)] })).rounds.at(-1)).toMatchObject({ wish: 'Marktstand 2', change: 'höher' });

  const kept = collection.find(item => item.id === creationId)!;
  const request = { projectId: f.projectId, creationId, expectedModel: kept.model! };
  expect(await f.service.studioModel(request)).toEqual({ name: kept.name, model: kept.model });
  expect(await f.service.studioModel({ ...request, expectedModel: 'old' })).toBeNull();
  const file = (format: string) => f.service.file({ projectId: f.projectId, creationId, format } as never), glb = await file('glb');
  expect(glb.name).toBe('marktstand-2.glb');
  expect(glb.bytes.equals(Buffer.from(modelGlb('Marktstand 2', modelParts(first!.model!))))).toBe(true);
  await expect(packProjectGlb(glb.bytes, true, refuses)).resolves.toBeDefined();
  expect(await file('rbxmx')).toMatchObject({ name: 'marktstand-2.rbxmx' });
  expect((await file('rbxmx')).bytes.toString()).toContain('<string name="Name">Theke</string>');

  await f.call({ action: 'hangCreation', creationId, cardId: f.cardId, on: true });
  const start = startCardCreations(f.store, { id: f.cardId, projectId: f.projectId }, 'claude', { report: 'message' }), { text, folder } = start.part!;
  expect(readdirSync(folder!).sort()).toEqual(['marktstand-2.glb', 'marktstand-2.rbxmx']);
  expect(readFileSync(join(folder!, 'marktstand-2.glb')).equals(glb.bytes)).toBe(true);
  for (const words of [`3D model “Marktstand 2”: ${join(folder!, 'marktstand-2.glb')} and ${join(folder!, 'marktstand-2.rbxmx')}`, 'ordinary Roblox parts, which needs no upload']) expect(text).toContain(words);
  expect(text).not.toContain('The PNG of an icon');
});

it('shows a model somebody made themselves, after the same checks as in the results', async () => {
  const f = alone(), good = join(f.root, 'Baum.glb'), odd = join(f.root, 'Kaputt.glb'), tree = join(f.root, 'Baum.obj'), content = (creationId: string) => f.service.content({ projectId: f.projectId, creationId });
  writeFileSync(good, modelGlb('Baum', [part('Stamm')])); writeFileSync(odd, 'glTF and nothing else'); writeFileSync(tree, 'v 0 0 0');
  const add = async (path: string) => (await f.service.addFile({ projectId: f.projectId }, path)).creationId;
  expect((await content(await add(good)))!.type).toBe('model/gltf-binary');
  expect([await content(await add(odd)), await content(await add(tree))]).toEqual([null, null]);
});

it('gives a built model to everybody in the team, so that the owner can look at it first', async () => {
  const f = await teamCardFixture(), { store, projectId } = f, cardId = f.card.id, model = writeModel(stand(2).parts), creationId = randomUUID();
  setTeamCapabilityGrant(store.db, f.owner.credential, projectId, f.editor.member.id, 'start_agent', true);
  const boss = { member: f.owner.owner, credential: f.owner.credential } as unknown as typeof f.editor, place = (who: typeof f.editor) => ({ ...f.scope, expectedMemberId: who.member.id });
  const ask = (who: typeof f.editor, change: object) => f.client(who).teamCreations(place(who), { ...place(who), ...change } as never);
  await ask(boss, { action: 'setChecks', kinds: ['model'], people: [] });
  await ask(f.editor, { action: 'keepCreation', creationId, kind: 'model', name: 'Marktstand', model });
  await ask(f.editor, { action: 'hangCreation', creationId, cardId, on: true });
  expect(projectCreations(store, projectId)).toMatchObject([{ id: creationId, kind: 'model', built: true, waits: true }]);
  const device = (who: typeof f.editor) => { const root = mkdtempSync(join(tmpdir(), 'branchloom-creation-models-')), own = new StudioStore(join(root, 'studio.sqlite')), { projectId: id, workspaceId, expectedMemberId } = place(who);
    onTestFinished(() => { own.close(); removeFolder(root); });
    const scope = { projectId: id, team: { workspaceId, expectedMemberId } }, client = f.client(who), service = new CreationService({ store: own, remote: client, owner: async () => null, raster: async () => Buffer.from('png') });
    return { scope, service, call: (input: object) => service.handle({ ...scope, ...input } as never) }; };
  const owner = device(boss), [item] = (await owner.call({ action: 'read' })).collection;
  expect(item).toMatchObject({ kind: 'model', built: true, model, waits: true, by: f.editor.member.displayName });
  const before = { ...owner.scope, creationId, expectedModel: model };
  expect(await owner.service.studioModel(before)).toEqual({ name: 'Marktstand', model });
  expect(await owner.service.studioModel(before, true)).toBeNull();
  await owner.call({ action: 'passCreation', creationId });
  const editor = device(f.editor), start = await editor.service.forStart({ ...editor.scope, cardId }, 'codex');
  expect(start.part!.text).toContain('marktstand.rbxmx');
  const bound = { ...editor.scope, creationId, expectedModel: model };
  expect(await editor.service.studioModel(bound, true)).toMatchObject({ name: 'Marktstand', model });
  setTeamCapabilityGrant(store.db, f.owner.credential, projectId, f.editor.member.id, 'start_agent', false);
  expect(await editor.service.studioModel(bound, true)).toBeNull();
  expect(await editor.service.studioModel(bound)).toEqual({ name: 'Marktstand', model });
  // What the server refuses: a model under another kind, one that is none, and a name with a secret in it.
  for (const wrong of [{ kind: 'sound', model }, { kind: 'model', model: '[]' }, { kind: 'model', model: model.replace('Theke', `ghp_${'a1B2'.repeat(9)}`) }])
    await expect(ask(f.editor, { action: 'keepCreation', creationId: randomUUID(), name: 'Tor', ...wrong })).rejects.toThrow();
  expect(projectCreations(store, projectId)).toHaveLength(1);
});

it('reads a model from a team server strictly', () => {
  const model = writeModel(stand(2).parts), item = { id: randomUUID(), kind: 'model', name: 'Tor', built: true, cards: [], mine: true }, read = (value: object) => checkedCreations({ may: true, items: [], pictures: [], ...value });
  expect(read({ items: [item], pictures: [{ id: item.id, model }] })).toMatchObject({ items: [{ built: true }], pictures: [{ id: item.id, model }] });
  for (const wrong of [{ items: [{ ...item, kind: 'sound' }] }, { items: [{ ...item, built: 1 }] }, { pictures: [{ id: item.id, model: model.replace('block', 'cone') }] }]) expect(() => read(wrong)).toThrow('Ungültige Sammlung.');
});
