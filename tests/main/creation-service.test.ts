import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { conversationAgent } from '../../src/main/conversation-agent';
import { startCardCreations } from '../../src/main/creation-files';
import { CreationService, type CreationParts } from '../../src/main/creation-service';
import { changeCreations } from '../../src/main/creations';
import { StudioPlacement } from '../../src/main/studio-placement';
import { inspectMount } from '../../src/main/studio-placement-script';
import { writeModel } from '../../src/shared/block-model';
import { SessionRunner } from '../../src/main/cli';
import { decideDesignGuide } from '../../src/main/design-guide';
import { protectLocalProfile, recoverLocalCopy } from '../../src/main/local-profile-backup';
import { projectFolders } from '../../src/main/creation-folders';
import { CreationDesk } from '../../src/main/creation-desk';
import { OwnFiles, readOwnFile } from '../../src/main/creation-own-files';
import { TeamRemoteAccessDeniedError } from '../../src/main/team-remote-client';
import type { PictureCall, PictureRun } from '../../src/main/picture-proposal';
import { setProjectRunPause } from '../../src/main/project-pause';
import { decideProjectStyle } from '../../src/main/project-style';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import type { PlannerInvocation } from '../../src/main/workflow-planner';
import { CREATION_ROUNDS, type CardNeed, type Creation, type CreationScope, type CreationsView, type SharedCreations } from '../../src/shared/creations';
import { readIcon } from '../../src/shared/icon-svg';
import { emptyStyle } from '../../src/shared/project-style';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { teamCardFixture } from './team-card-fixture';

const TEAM = '11111111-1111-4111-8111-111111111111', CLOUD = '22222222-2222-4222-8222-222222222222', MEMBER = '33333333-3333-4333-8333-333333333333', CARD = '44444444-4444-4444-8444-444444444444';
const drawing = (radius: number) => `<svg viewBox="0 0 512 512"><circle cx="256" cy="256" r="${radius}" fill="#e8b04a"/></svg>`;
const answer = (...radii: number[]) => ({ icons: radii.map(radius => ({ name: `Münze ${radius}`, svg: drawing(radius) })) });

const picture = (name: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(name)]);

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-creation-service-')), file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); removeFolder(root); });
  const projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id;
  const agent = store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'synthetic', effort: null });
  writeFileSync(join(root, '.env'), 'NEVER_USE_THIS');
  const asked: PlannerInvocation[] = [], answers: (object | string | Error | (() => Promise<object>))[] = [], painted: PictureCall[] = [], paintings: (string[] | ((call: PictureCall) => Promise<string[]>))[] = [];
  const cloud: CreationScope = { projectId: CLOUD, team: { workspaceId: TEAM, expectedMemberId: MEMBER } };
  const server = { known: true, may: true, paused: false, items: [] as Creation[], svgs: new Map<string, string>(), needs: [] as CardNeed[] | undefined, broken: false };
  const teamStyle = vi.fn<CreationParts['remote']['teamStyle']>(async scope => ({ ...scope, workspaceId: TEAM, memberId: MEMBER, projectName: 'Cloudprojekt', paused: server.paused, approved: null,
    style: { revision: 1, card: { ...emptyStyle(), summary: 'Weicher Hafen', revision: 1 }, off: [] }, ...(server.known && { creations: true as const }) }));
  const teamCreations = vi.fn<CreationParts['remote']['teamCreations']>(async (_, change): Promise<SharedCreations> => {
    if (change.action === 'keepCreation') { server.items.push({ id: change.creationId, kind: change.kind, name: change.name, ...(change.kind !== 'icon' && { file: change.file }), cards: [], mine: true, by: 'Nora' }); if (change.kind === 'icon') server.svgs.set(change.creationId, change.svg); }
    if (change.action === 'removeCreation') server.items = server.items.filter(({ id }) => id !== change.creationId);
    if (change.action === 'addNeed') server.needs!.push({ id: change.needId, cardId: change.cardId, kind: change.kind, name: change.name, wait: change.wait });
    if (change.action === 'hangCreation' && change.needId) server.needs = server.needs!.map(need => need.id === change.needId ? { ...need, creationId: change.creationId } : need);
    if (change.action === 'hangCreation') server.items = server.items.map(item => item.id === change.creationId ? { ...item, cards: change.on ? [change.cardId] : [] } : item);
    if (change.action === 'creations' && change.pictures.length && server.broken) throw new Error('Offline');
    return { may: server.may, items: server.items.map(item => ({ ...item })), pictures: change.action === 'creations' ? change.pictures.map(id => ({ id, svg: server.svgs.get(id)! })) : [], ...(server.needs && { needs: [...server.needs] }) };
  });
  const raster = vi.fn<CreationParts['raster']>(async (svg, side) => Buffer.from(`png ${side} ${svg.length}`)), owner = vi.fn(async () => null), changed = vi.fn();
  /** Stands in for Codex: it leaves its pictures in a folder of its own. */
  const paint = async (call: PictureCall): Promise<PictureRun> => {
    painted.push(call);
    const next = paintings.shift() ?? [], names = typeof next === 'function' ? await next(call) : next, thread = randomUUID(), folder = join(process.env.CODEX_HOME!, 'generated_images', thread);
    mkdirSync(folder, { recursive: true });
    for (const [index, name] of names.entries()) writeFileSync(join(folder, `ig_${index}.png`), picture(name));
    return { thread, said: JSON.stringify({ names, problem: null }), trouble: null };
  };
  const make = () => new CreationService({ store, remote: { teamStyle, teamCreations }, owner, raster, changed, paint, execute: async call => {
    asked.push(call);
    const next = answers.shift();
    if (next === undefined) throw new Error('Unexpected model call');
    if (next instanceof Error) throw next;
    const value = typeof next === 'function' ? await next() : next;
    writeFileSync(call.outputPath, typeof value === 'string' ? value : JSON.stringify(value));
  } });
  let service = make();
  const own: CreationScope = { projectId };
  const call = (input: object, scope = own): Promise<CreationsView> => service.handle({ ...scope, ...input } as never);
  return { root, get store() { return store; }, own, cloud, asked, answers, painted, paintings, drafts: () => { try { return readdirSync(join(root, 'creations', 'drafts')); } catch { return []; } }, server, teamStyle, teamCreations, raster, owner, changed, agent, call,
    get service() { return service; },
    card: (title: string) => store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title }).id,
    async settled(scope = own) {
      await vi.waitFor(async () => { if ((await call({ action: 'read' }, scope)).asking) throw new Error('Still asking'); });
      return call({ action: 'read' }, scope);
    },
    async draw(words: string, scope = own, more: object = {}) { await call({ action: 'draw', words, language: 'de', ...more }, scope); return this.settled(scope); },
    restart() { store.close(); store = new StudioStore(file); service = make(); } };
}

it.each(['unchanged', 'pause', 'removed', 'renamed', 'version', 'cancel'])('rechecks the personal model after Studio lists its windows on %s', async reason => {
  const f = fixture(), { projectId } = f.own, creationId = randomUUID();
  const model = (width: number) => writeModel([{ name: 'Seat', shape: 'block', size: [width, 1, 2], at: [0, .5, 0],
    turn: [0, 0, 0], color: '#004477', look: 'plain', mirror: false }]);
  const call = { projectId, creationId, expectedModel: model(3) };
  changeCreations(f.store, projectId, { action: 'keepCreation', kind: 'model', creationId, name: 'Bench', model: call.expectedModel });
  let added = 0, checked = 0, token = '';
  const api: StudioPlacement = new StudioPlacement({
    placement: async (_project, _shared, work) => work({ key: 'file:1', name: 'Copy', revision: '1', nameOnly: false }, async (code, before) => {
      if (code === inspectMount) return JSON.stringify({ name: 'West', lineage: ['Part:West'], source: 'BasePart',
        frame: [1,2,3,1,0,0,0,1,0,0,0,1], size: [10,1,10] });
      if (!before) return 'PRESENT';
      // Between the asynchronous collection check and the synchronous dispatch decision.
      await Promise.resolve();
      if (reason === 'pause') setProjectRunPause(f.store, { projectId, paused: true });
      if (reason === 'removed') changeCreations(f.store, projectId, { action: 'removeCreation', creationId });
      if (reason === 'renamed') changeCreations(f.store, projectId, { action: 'renameCreation', creationId, name: 'New name' });
      if (reason === 'version') changeCreations(f.store, projectId, { action: 'keepCreation', kind: 'model',
        creationId: randomUUID(), versionOf: creationId, name: 'Bench', model: model(4) });
      if (reason === 'cancel') await api.request({ ...call, action: 'cancel', token });
      checked++;
      if (!before()) throw new Error('Studio copy changed.');
      added++;
      return 'ADDED';
    }),
  }, f.service, () => true);
  const preview = await api.request({ ...call, action: 'inspect' });
  if (preview.status !== 'preview') throw new Error(preview.status);
  token = preview.token;
  const confirm = { ...call, action: 'confirm' as const, confirmed: true as const, token };
  expect((await api.request(confirm)).status).toBe(reason === 'unchanged' ? 'present' : 'changed');
  expect(checked).toBe(1);
  expect((await api.request(confirm)).status).toBe('changed');
  expect(added).toBe(reason === 'unchanged' ? 1 : 0);
});

it.each(['unchanged', 'permission', 'pause', 'moved', 'replaced', 'denied', 'cancel', 'local'])(
  'checks a team model for a development copy after the final Studio inventory (%s)', async reason => {
    const f = await teamCardFixture(), { projectId } = f, client = f.client(f.editor);
    const team = { workspaceId: f.owner.workspaceId, expectedMemberId: f.editor.member.id }, place = { projectId, ...team };
    const grant = (right: 'start_agent' | 'manage_task', on: boolean) =>
      setTeamCapabilityGrant(f.store.db, f.owner.credential, projectId, team.expectedMemberId, right, on);
    grant('start_agent', true);
    grant('manage_task', true);
    const creationId = randomUUID(), folderId = randomUUID();
    const model = (width: number) => writeModel([{ name: 'Seat', shape: 'block', size: [width, 1, 2], at: [0, .5, 0],
      turn: [0, 0, 0], color: '#004477', look: 'plain', mirror: false }]);
    const call = { team, projectId, creationId, expectedModel: model(3) };
    const keep = { ...place, action: 'keepCreation' as const, creationId, name: 'Bench', kind: 'model' as const, model: call.expectedModel };
    await client.teamCreations(place, keep);
    const owner = vi.fn(async () => null), replies: SharedCreations[] = [];
    let listed = false, added = 0, token = '';
    const service = new CreationService({ store: f.store, owner, raster: async () => Buffer.alloc(0), remote: {
      teamStyle: scope => client.teamStyle(scope),
      teamCreations: async (scope, request) => {
        if (listed && reason === 'denied') throw new TeamRemoteAccessDeniedError(403);
        // Pause after the style read but before the collection's own transaction.
        if (listed && reason === 'pause') setProjectRunPause(f.store, { projectId, paused: true });
        const reply = await client.teamCreations(scope, request);
        if (listed) {
          replies.push(reply);
          if (reason === 'cancel') await api.request({ ...call, action: 'cancel', token });
        }
        return reply;
      },
    } });
    const api: StudioPlacement = new StudioPlacement({
      placement: async (_project, _shared, work) => work({ key: 'file:1', name: 'Copy', revision: '1', nameOnly: false }, async (code, before, authorize) => {
        if (code === inspectMount) return JSON.stringify({ name: 'West', lineage: ['Part:West'], source: 'BasePart',
          frame: [1,2,3,1,0,0,0,1,0,0,0,1], size: [10,1,10] });
        if (!before) return 'PRESENT';
        if (reason === 'permission') grant('start_agent', false);
        if (reason === 'moved') {
          await client.teamCreations(place, { ...place, action: 'addCreationFolder', folderId, parentId: null, name: 'Platform' });
          await client.teamCreations(place, { ...place, action: 'moveCreation', creationId, from: null, folderId, expectedRevision: 0 });
        }
        if (reason === 'replaced') {
          await client.teamCreations(place, { ...place, action: 'removeCreation', creationId });
          await client.teamCreations(place, { ...keep, model: model(4) });
        }
        listed = true;
        if (!authorize || !await authorize() || !before()) throw Error('Studio copy changed.');
        added++;
        return 'ADDED';
      }),
    }, service, () => true);
    if (reason === 'replaced') {
      const shown = await service.handle({ team, projectId, action: 'read' });
      expect(shown.collection[0]?.model).toBe(call.expectedModel);
    }
    const preview = await api.request({ ...call, action: 'inspect' });
    if (preview.status !== 'preview') throw Error(preview.status);
    token = preview.token;
    const confirm = { ...call, action: 'confirm' as const, token, confirmed: true as const };
    const result = await api.request(reason === 'local'
      ? { projectId, creationId, expectedModel: call.expectedModel, action: 'confirm', token, confirmed: true } : confirm);
    expect(result.status).toBe(reason === 'unchanged' ? 'present' : 'changed');
    expect(listed).toBe(reason !== 'local');
    expect(added).toBe(reason === 'unchanged' ? 1 : 0);
    if (reason === 'permission' || reason === 'pause') {
      expect(replies[0]?.may).toBe(true);
      expect(replies[0]?.canPlace).toBeUndefined();
    }
    if (reason === 'replaced') expect(replies[0]?.pictures[0]?.model).toBe(model(4));
    expect((await api.request(confirm)).status).toBe('changed');
    expect(owner).not.toHaveBeenCalled();
  });

it('cannot fall back to a flat keep if the host becomes older after the collection was read', async () => {
  const f = fixture(), folderId = randomUUID(), path = join(f.root, 'Stern.svg');
  writeFileSync(path, drawing(30));
  f.teamCreations.mockResolvedValueOnce({ may: true, pictures: [], items: [], folders: [{ id: folderId, parentId: null, name: 'Zug', mine: true, creationIds: [] }] });
  await expect(f.service.addFile({ ...f.cloud, folderId }, path)).rejects.toThrow('Sammlung hat sich geändert');
  expect(f.teamCreations.mock.calls.map(([, command]) => command.action)).toEqual(['creations', 'keepCreationInFolder']);
  expect(f.server.items).toEqual([]);
});

it('does not expose folder names after the permission check for a picture fails', async () => {
  const f = fixture();
  for (const status of [401, 403] as const) {
    f.teamCreations.mockResolvedValueOnce({ may: true, items: [{ id: CARD, kind: 'icon', name: 'Stern', mine: true, cards: [] }], pictures: [],
      folders: [{ id: randomUUID(), name: 'Zug', parentId: null, mine: true, creationIds: [CARD] }] }).mockRejectedValueOnce(new TeamRemoteAccessDeniedError(status));
    await expect(f.call({ action: 'read' }, f.cloud)).rejects.toThrow('Dafür fehlt dir das Recht');
    expect(f.teamCreations.mock.lastCall![1]).toMatchObject({ action: 'creations', pictures: [CARD] });
  }
});

it('leaves a returned picture with its card and folder when writing the new file fails', async () => {
  const f = fixture(), folderId = randomUUID(), cardId = f.card('Wagen'), path = join(f.root, 'Wagen.png');
  await f.call({ action: 'addCreationFolder', folderId, parentId: null, name: 'Zug' });
  writeFileSync(path, picture('before'));
  const { creationId: before } = await f.service.addFile({ ...f.own, folderId, cardId }, path);
  f.store.db.prepare("INSERT INTO creation_checks (creation_id, not_yet) VALUES (?, 'Details')").run(before);
  const old = await f.call({ action: 'read' }), after = randomUUID();
  writeFileSync(path, picture('after'));
  const { file, bytes } = await readOwnFile(path);
  new CreationDesk(f.store).add(f.own, { id: randomUUID(), instead: before, wish: 'Details', icons: [{ id: after, name: 'Neu', file }] }, new Map([[after, bytes]]));
  const writing = vi.spyOn(OwnFiles.prototype, 'keep').mockImplementationOnce(() => { throw Error('disk full'); });
  try { await expect(f.call({ action: 'keep', creationId: after })).rejects.toThrow('disk full'); }
  finally { writing.mockRestore(); }
  expect(await f.call({ action: 'read' })).toMatchObject({ collection: old.collection, folders: old.folders });
  expect((await f.service.file({ ...f.own, creationId: before, format: 'file' })).bytes).toEqual(picture('before'));
  const next = await f.call({ action: 'keep', creationId: after });
  expect(next).toMatchObject({ collection: [{ id: after, here: true, cards: [cardId] }], folders: [{ id: folderId, creationIds: [after] }] });
  await f.call({ action: 'forget', roundId: next.rounds[0]!.id });
  f.restart();
  await f.service.card({ ...f.own, cardId });
  expect((await f.service.file({ ...f.own, creationId: before, format: 'file' })).bytes).toEqual(picture('before'));
  expect((await f.service.content({ ...f.own, creationId: before }))!.bytes).toEqual(picture('before'));
});

it('rechecks the team before exporting or reading content from a previously opened collection', async () => {
  const f = fixture();
  f.server.items = [{ id: CARD, kind: 'icon', name: 'Stern', mine: true, cards: [] }];
  f.server.svgs.set(CARD, readIcon(drawing(40)));
  const call = { ...f.cloud, creationId: CARD, format: 'svg' as const };
  expect((await f.service.file(call)).bytes.toString()).toBe(readIcon(drawing(40)));
  f.teamStyle.mockRejectedValueOnce(new TeamRemoteAccessDeniedError(403));
  await expect(f.service.file(call)).rejects.toThrow('Dafür fehlt dir das Recht');
  await f.call({ action: 'read' }, f.cloud);
  f.teamStyle.mockRejectedValueOnce(new TeamRemoteAccessDeniedError(401));
  await expect(f.service.content(call)).rejects.toThrow('Dafür fehlt dir das Recht');
});

it('versions only the chosen model, keeps both exports after restart and outlives the suggestion history', async () => {
  const f = fixture(), folderId = randomUUID();
  await f.call({ action: 'addCreationFolder', folderId, parentId: null, name: 'Café' });
  const model = (name: string, width: number) => ({ name, parts: [{ name: 'Boden', shape: 'block', size: [width, 1, 4], at: [0, .5, 0], turn: [0, 0, 0], color: '#8b5a2b', look: 'plain', mirror: false }] });
  f.answers.push({ models: [model('Tresen', 6), model('Tasse', 1), model('Maschine', 3)] });
  const first = (await f.draw('Café', f.own, { kind: 'model' })).rounds[0]!;
  for (const { id } of first.icons) await f.call({ action: 'keep', creationId: id, folderId });
  const source = first.icons[1]!, exportAs = (creationId: string, format: 'glb' | 'rbxmx') => f.service.file({ ...f.own, creationId, format });
  const glb = await exportAs(source.id, 'glb'), studio = await exportAs(source.id, 'rbxmx');
  f.answers.push({ models: [model('Tasse breit', 2)] });
  const second = (await f.draw('Breiter', f.own, { basis: source.id })).rounds.at(-1)!;
  expect(second.versionOf).toBe(source.id);
  f.restart();
  const next = second.icons[0]!.id, put = { action: 'keep', creationId: next };
  const saved = await f.call(put);
  expect((await f.call(put)).past).toEqual(saved.past);
  expect(saved.collection.map(item => item.name)).toEqual(['Tresen', 'Maschine', 'Tasse breit']);
  expect(saved.collection.slice(0, 2).every(item => !item.version)).toBe(true);
  const seriesId = saved.collection[2]!.version!.seriesId;
  expect(saved.collection[2]!.version!.number).toBe(2);
  expect(saved.past).toMatchObject([{ id: source.id, version: { seriesId, number: 1 }, mine: false, cards: [] }]);
  expect(saved.folders![0]!.creationIds).toEqual(saved.collection.map(item => item.id));
  const cardId = f.card('Waggon');
  for (const change of [{ action: 'hangCreation', cardId, on: true }, { action: 'renameCreation', name: 'Anders' }, { action: 'moveCreation', folderId, from: null, expectedRevision: 0 }])
    await expect(f.call({ ...change, creationId: source.id })).rejects.toThrow();
  for (const roundId of [first.id, second.id]) await f.call({ action: 'forget', roundId });
  const desk = new CreationDesk(f.store);
  for (let i = 0; i <= CREATION_ROUNDS; i++) desk.add(f.own, { id: randomUUID(), wish: 'Weitere', icons: [] });
  f.restart();
  expect(await exportAs(source.id, 'glb')).toEqual(glb);
  expect(await exportAs(source.id, 'rbxmx')).toEqual(studio);
  expect((await exportAs(next, 'glb')).bytes).not.toEqual(glb.bytes);
  expect((await f.call({ action: 'read' })).past).toEqual(saved.past);
  expect((await f.call({ action: 'removeCreation', creationId: next })).past).toEqual([]);
  await expect(exportAs(source.id, 'glb')).rejects.toThrow();
});

it('does not send a version to an older server or convert it to an ordinary keep', async () => {
  const f = fixture(), creationId = randomUUID();
  new CreationDesk(f.store).add(f.cloud, { id: randomUUID(), wish: 'Turm', versionOf: CARD, icons: [{ id: creationId, name: 'Turm', svg: drawing(33) }] });
  f.server.items = [{ id: CARD, name: 'Tor', kind: 'icon', mine: true, cards: [] }];
  f.server.svgs.set(CARD, readIcon(drawing(22)));
  await expect(f.call({ action: 'keep', creationId }, f.cloud)).rejects.toThrow('Teamserver aktualisiert');
  expect(f.teamCreations.mock.calls.every(([, change]) => change.action === 'creations')).toBe(true);
  expect(f.server.items.map(item => item.id)).toEqual([CARD]);
});

it('keeps new suggestions and local files in the chosen folder across a restart', async () => {
  const f = fixture(), folderId = randomUUID(), path = join(f.root, 'Stern.svg');
  writeFileSync(path, drawing(30));
  await f.call({ action: 'addCreationFolder', folderId, parentId: null, name: 'Symbole' });
  f.answers.push(answer(80, 90));
  const creationId = (await f.draw('Münze')).rounds[0]!.icons[0]!.id;
  await f.call({ action: 'keep', creationId, folderId });
  const file = await f.service.addFile({ ...f.own, folderId }, path);
  await expect(f.service.addFile({ ...f.own, folderId: randomUUID() }, path)).rejects.toThrow('Sammlung hat sich geändert');
  f.restart();
  const view = await f.call({ action: 'read' });
  expect(view.collection.map(item => item.id)).toEqual([creationId, file.creationId]);
  expect(view.folders).toEqual([{ id: folderId, parentId: null, mine: true, name: 'Symbole', creationIds: [creationId, file.creationId] }]);
  expect(readFileSync(path, 'utf8')).toBe(drawing(30));
  expect(f.asked).toHaveLength(1);
  await protectLocalProfile(f.root, 'test-folders');
  await f.call({ action: 'moveCreation', creationId, from: folderId, folderId: null, expectedRevision: 1 });
  const restored = new StudioStore(recoverLocalCopy(f.root)!.database);
  try {
    expect(projectFolders(restored, f.own.projectId)).toEqual(view.folders);
    expect(projectFolders(f.store, f.own.projectId)[0]!.creationIds).toEqual([file.creationId]);
  } finally { restored.close(); }
});

it('keeps an old server flat and never sends folder commands or a misplaced import to it', async () => {
  const f = fixture(), folderId = randomUUID(), path = join(f.root, 'Stern.svg');
  writeFileSync(path, drawing(30));
  expect((await f.call({ action: 'read' }, f.cloud)).folders).toBeUndefined();
  await expect(f.call({ action: 'addCreationFolder', folderId, parentId: null, name: 'Zug' }, f.cloud)).rejects.toThrow('Sammlung hat sich geändert');
  await expect(f.service.addFile({ ...f.cloud, folderId }, path)).rejects.toThrow('Sammlung hat sich geändert');
  expect(f.teamCreations.mock.calls.every(([, change]) => change.action === 'creations')).toBe(true);
  await f.service.addFile(f.cloud, path);
  expect((await f.call({ action: 'read' }, f.cloud)).collection[0]!.name).toBe('Stern');
});

it('has several icons drawn that fit the project and keeps them as suggestions on this device', async () => {
  const f = fixture();
  expect(await f.call({ action: 'read' })).toEqual({ projectId: f.own.projectId, may: true, paused: false, collection: [], folders: [], past: [], needs: [], checks: { kinds: [], may: true, people: [] }, rounds: [] });
  decideDesignGuide(f.store, { ...f.own, workspaceId: null, expectedRevision: 0, action: 'save', draft: { text: 'Klare Kanten.', requestScreenshot: false } });
  decideDesignGuide(f.store, { ...f.own, workspaceId: null, expectedRevision: 1, action: 'approve' });
  decideProjectStyle(f.store, { ...f.own, action: 'useStyle', expectedRevision: 0, card: { ...emptyStyle(), summary: 'Warmer Spielzeughafen', colours: [{ hex: '#e8b04a', name: 'Laterne' }] } });
  f.answers.push(answer(200, 180, 160, 140));
  const asking = await f.call({ action: 'draw', words: ' Münze, \n golden ', language: 'fr' });
  expect(asking).toMatchObject({ asking: [{ wish: 'Münze, golden' }], rounds: [] });
  const { rounds, collection } = await f.settled();
  expect(rounds).toEqual([{ id: asking.asking![0]!.id, wish: 'Münze, golden', since: expect.any(String), at: expect.any(String), icons: [200, 180, 160, 140].map(radius => ({ id: expect.any(String), name: `Münze ${radius}`, svg: readIcon(drawing(radius)) })), usage: { name: 'Nora', kind: 'codex', role: 'design' } }]);
  // Nothing is part of the project before the person chose it.
  expect(collection).toEqual([]);
  const { stdin, args, cwd, patient } = f.asked[0]!;
  for (const words of ['Münze, golden', 'Warmer Spielzeughafen', '#e8b04a', 'Klare Kanten.', 'Beispielprojekt', 'in French', 'exactly 4', 'Never copy']) expect(stdin).toContain(words);
  expect(stdin).not.toContain('NEVER_USE_THIS');
  expect(args).toEqual(expect.arrayContaining(['read-only', '--model', 'synthetic']));
  expect(cwd).not.toContain(f.root);
  expect(patient).toBe(true);
  f.restart();
  expect((await f.call({ action: 'read' })).rounds).toEqual(rounds);
});

it('goes on from one of them with the words of the person', async () => {
  const f = fixture();
  f.answers.push(answer(200, 180), answer(170, 150), answer(100, 90));
  const [first] = (await f.draw('Münze, golden')).rounds, basis = first!.icons[1]!;
  const { rounds } = await f.draw('dickerer Rand', f.own, { basis: basis.id });
  expect(rounds.map(({ wish, change, icons }) => [wish, change, icons.length])).toEqual([['Münze, golden', undefined, 2], ['Münze, golden', 'dickerer Rand', 2]]);
  const { stdin, args } = f.asked[1]!;
  for (const words of ['Münze, golden', 'dickerer Rand', JSON.stringify(basis.svg)]) expect(stdin).toContain(words);
  // The agent sees how it really looks, not only its code.
  expect(f.raster).toHaveBeenCalledWith(basis.svg, 512);
  expect(args).toEqual(expect.arrayContaining(['--image', 'icon.png']));
  // The same works for something from the collection.
  await f.call({ action: 'keep', creationId: rounds[1]!.icons[0]!.id });
  await f.call({ action: 'forget', roundId: rounds[1]!.id });
  const next = (await f.draw('ohne Glanz', f.own, { basis: rounds[1]!.icons[0]!.id })).rounds;
  expect(next.map(({ wish, change }) => [wish, change])).toEqual([['Münze, golden', undefined], ['Münze 170', 'ohne Glanz']]);
  // The icon it is about comes once, all others of the collection show what it has to go with.
  const kept = JSON.stringify(rounds[1]!.icons[0]!.svg), times = (index: number) => f.asked[index]!.stdin.split(kept).length - 1;
  expect([times(2), f.asked[2]!.stdin.includes('already uses')]).toEqual([1, false]);
  f.answers.push(answer(80, 70));
  await f.draw('Stern');
  expect([times(3), f.asked[3]!.stdin.includes('already uses')]).toEqual([1, true]);
  await expect(f.call({ action: 'draw', words: 'x', language: 'de', basis: CARD })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
});

it('draws on without a picture of the icon if none can be made', async () => {
  const f = fixture();
  f.answers.push(answer(200, 180), answer(170, 150));
  const [first] = (await f.draw('Münze')).rounds;
  f.raster.mockRejectedValue(new Error('No window'));
  expect((await f.draw('größer', f.own, { basis: first!.icons[0]!.id })).rounds).toHaveLength(2);
  expect(f.asked[1]!.args).not.toContain('--image');
});

it('puts a suggestion into the collection, on a card and away again', async () => {
  const f = fixture(), cardId = f.card('Laden bauen');
  f.answers.push(answer(200, 180));
  const [{ icons }] = (await f.draw('Münze')).rounds as [CreationsView['rounds'][number]], { id } = icons[0]!;
  const kept = await f.call({ action: 'keep', creationId: id });
  expect(kept.collection).toEqual([{ id, kind: 'icon', name: 'Münze 200', svg: icons[0]!.svg, cards: [], mine: true }]);
  // A second click changes nothing.
  expect((await f.call({ action: 'keep', creationId: id })).collection).toHaveLength(1);
  expect((await f.call({ action: 'renameCreation', creationId: id, name: 'Goldmünze' })).collection[0]!.name).toBe('Goldmünze');
  expect((await f.call({ action: 'hangCreation', creationId: id, cardId, on: true })).collection[0]!.cards).toEqual([cardId]);
  expect(await f.service.card({ ...f.own, cardId })).toEqual({ may: true, passes: true, cardChecks: { project: [], overrides: {}, editable: true }, items: [{ id, kind: 'icon', name: 'Goldmünze', svg: icons[0]!.svg }], needs: [] });
  expect(await f.service.card({ ...f.own, cardId, change: { action: 'hangCreation', creationId: id, on: false } })).toEqual({ may: true, passes: true, cardChecks: { project: [], overrides: {}, editable: true }, items: [], needs: [] });
  expect((await f.call({ action: 'removeCreation', creationId: id })).collection).toEqual([]);
  // The suggestion is still there and can be taken once more.
  expect((await f.call({ action: 'keep', creationId: id })).collection).toHaveLength(1);
  await expect(f.call({ action: 'keep', creationId: CARD })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
});

it('has the files ready before an agent starts on the card, here and in a team', async () => {
  const f = fixture(), cardId = f.card('Laden bauen');
  f.answers.push(answer(200, 180), answer(170, 150));
  const ids = (await f.draw('Münze')).rounds[0]!.icons.map(({ id }) => id);
  for (const creationId of ids) await f.call({ action: 'keep', creationId });
  // Whoever starts the agent right after the click still gives it both files.
  f.raster.mockImplementationOnce(() => new Promise(resolve => { setTimeout(() => resolve(Buffer.from('slow')), 30); }));
  await f.call({ action: 'hangCreation', creationId: ids[0], cardId, on: true });
  expect(startCardCreations(f.store, { projectId: f.own.projectId, id: cardId }, 'codex', { look: true }).part!.text).toContain('muenze-200.png');
  f.raster.mockRejectedValueOnce(new Error('No window'));
  await f.call({ action: 'hangCreation', creationId: ids[1], cardId, on: true });
  const { part } = startCardCreations(f.store, { projectId: f.own.projectId, id: cardId }, 'codex');
  expect(part).toMatchObject({ id: 'creations', count: 2 });
  expect(readdirSync(part!.folder!).sort()).toEqual(['muenze-180.svg', 'muenze-200.png', 'muenze-200.svg']);
  expect(startCardCreations(f.store, { projectId: f.own.projectId, id: f.card('Ohne') }, 'codex')).toEqual({ part: null, args: [], built: [], models: 'spoken' });
  // The card tells its agent, and a look at the start writes nothing.
  removeFolder(part!.folder!);
  const claude = f.store.saveAgent({ ...f.agent, id: undefined, kind: 'claude', name: 'Claude' }), runner = new SessionRunner(f.store, () => undefined);
  const shown = runner.previewStart({ cardId, agentId: claude.id, mode: 'one-shot' });
  expect(shown.parts).toContainEqual(expect.objectContaining({ id: 'creations', count: 2 }));
  expect(shown.text).toContain(part!.text);
  expect(existsSync(part!.folder!)).toBe(false);
  // Whatever hangs there without a picture, for example because a colleague did it, gets one with the next look.
  await f.call({ action: 'read' });
  await vi.waitFor(() => { if (!startCardCreations(f.store, { projectId: f.own.projectId, id: cardId }, 'codex', { look: true }).part!.text.includes('muenze-180.png')) throw new Error('No picture yet'); });

  const { id } = (await f.draw('Stern', f.cloud)).rounds[0]!.icons[0]!, start = (look = false) => f.service.forStart({ ...f.cloud, cardId: CARD }, 'codex', { look });
  // What hangs on another card is none of its business.
  f.server.items.push({ id: MEMBER, kind: 'icon', name: 'Anker', cards: [TEAM], mine: false }); f.server.svgs.set(MEMBER, readIcon(drawing(30)));
  const before = await start();
  expect(before).toMatchObject({ args: [], built: [], waits: [], part: { text: expect.stringContaining('Missing: ') } });
  expect([before.part!.text.includes('Anker'), before.part!.count, before.part!.folder]).toEqual([false, undefined, undefined]);
  await f.call({ action: 'keep', creationId: id }, f.cloud);
  await f.call({ action: 'hangCreation', creationId: id, cardId: CARD, on: true }, f.cloud);
  expect((await start(true)).part).toMatchObject({ count: 1 });
  expect(existsSync((await start(true)).part!.folder!)).toBe(false);
  expect(readdirSync((await start()).part!.folder!).sort()).toEqual(['muenze-170.png', 'muenze-170.svg']);
  // One of a colleague that does not arrive is named as missing.
  f.server.items.push({ id: '70000000-0000-4000-8000-000000000000', kind: 'icon', name: 'Herz', cards: [CARD], mine: false }); f.server.broken = true;
  expect((await start(true)).part).toMatchObject({ count: 1, absent: 1 });
  // Whether something is missing is unknown as long as the team server says nothing, so nothing starts.
  f.teamCreations.mockRejectedValue(new Error('Offline'));
  await expect(start()).rejects.toThrow('Offline');
  // An app that is too old for this collection starts without it, as the ones before it did.
  f.teamCreations.mockRejectedValue(new Error('Ungültige Sammlung.'));
  expect(await start()).toEqual({ part: null, args: [], built: [], models: 'spoken', waits: [] });
  // An older team server has none.
  f.teamCreations.mockRejectedValue(new Error('Old'));
  f.server.known = false;
  expect(await start()).toEqual({ part: null, args: [], built: [], models: 'spoken', waits: [] });
});

it('gives it out as a file', async () => {
  const f = fixture();
  f.answers.push(answer(200, 180));
  const [{ icons }] = (await f.draw('Münze')).rounds as [CreationsView['rounds'][number]], { id, svg } = icons[0]!;
  await f.call({ action: 'keep', creationId: id });
  expect(await f.service.file({ ...f.own, creationId: id, format: 'svg' })).toEqual({ name: 'muenze-200.svg', bytes: Buffer.from(svg) });
  expect(await f.service.file({ ...f.own, creationId: id, format: 'png' })).toEqual({ name: 'muenze-200.png', bytes: Buffer.from(`png 512 ${svg.length}`) });
  await expect(f.service.file({ ...f.own, creationId: CARD, format: 'svg' })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
});

it('keeps the usable drawings, asks once more for the rest and then says that nothing came', async () => {
  const f = fixture(), bad = { name: 'Bild', svg: '<svg viewBox="0 0 9 9"><script/></svg>' };
  f.answers.push({ icons: [bad, ...answer(200, 180).icons, answer(200).icons[0]!] });
  expect((await f.draw('Münze')).rounds[0]!.icons.map(({ name }) => name)).toEqual(['Münze 200', 'Münze 180']);
  // One alone is no choice, so it asks once more. After that it is better than nothing.
  f.answers.push({ icons: [bad, answer(140).icons[0]!] }, { icons: [bad, answer(150).icons[0]!] });
  expect((await f.draw('Stern')).rounds.at(-1)).toMatchObject({ wish: 'Stern', icons: [{ name: 'Münze 150' }] });
  expect(f.asked[2]!.stdin).toContain('uses <script>');
  f.answers.push('no json', { icons: [] });
  const [first] = (await f.draw('Herz')).failed!;
  expect(first).toMatchObject({ wish: 'Herz', failure: 'Es kam keine brauchbare Zeichnung zurück. Versuch es noch einmal oder beschreib es anders.' });
  f.answers.push(new Error('Workflow agent failed or timed out (1). Review its CLI login and model settings.'), answer(100, 90));
  const [second] = (await f.draw('Herz', f.own, { again: first!.id })).failed!;
  expect(second!.failure).toContain('Workflow agent failed');
  const next = await f.draw('Herz', f.own, { again: second!.id });
  expect(next.failed).toBeUndefined();
  expect(next.rounds).toHaveLength(3);
});

it('lets go of an answer that nobody waits for', async () => {
  const f = fixture();
  let finish!: (value: object) => void;
  f.answers.push(() => new Promise(resolve => { finish = resolve; }));
  const { asking } = await f.call({ action: 'draw', words: 'Münze', language: 'de' });
  await vi.waitFor(() => { if (!finish) throw new Error('Not asked yet'); });
  expect((await f.call({ action: 'cancel', orderId: asking![0]!.id })).asking).toBeUndefined();
  finish(answer(200, 180));
  await new Promise(resolve => setImmediate(resolve));
  expect((await f.call({ action: 'read' })).rounds).toEqual([]);
});

it('says at once what is missing before it asks', async () => {
  const f = fixture(), draw = (words: unknown, scope = f.own) => f.call({ action: 'draw', words, language: 'de' }, scope);
  for (const words of ['', ' \n ', 'x'.repeat(201), 7]) await expect(draw(words)).rejects.toThrow('Schreib zuerst, was du brauchst.');
  await expect(draw('ghp_' + 'a1B2'.repeat(9))).rejects.toThrow('Modellübergabe gesperrt: Wunsch');
  setProjectRunPause(f.store, { projectId: f.own.projectId, paused: true });
  await expect(draw('Münze')).rejects.toThrow('Projekt ist sicher angehalten');
  setProjectRunPause(f.store, { projectId: f.own.projectId, paused: false });
  f.store.saveAgent({ ...f.agent, enabled: false });
  await expect(draw('Münze')).rejects.toThrow('Wähle zuerst einen Agenten mit Codex oder Claude Code zum Zeichnen.');
  await expect(f.call({ action: 'read' }, { projectId: 'x' })).rejects.toThrow('Dieses Projekt gibt es nicht.');
  f.owner.mockRejectedValue(new Error('Other account'));
  await expect(f.call({ action: 'read' })).rejects.toThrow('Other account');
  expect(f.asked).toEqual([]);
});

it('uses the agent that was chosen for drawing', async () => {
  const f = fixture(), other = f.store.saveAgent({ name: 'Mika', kind: 'claude', command: process.execPath, args: [], model: 'sonnet', enabled: true });
  await conversationAgent(f.store, {} as never, { ...f.own, role: 'create' }, other.id);
  f.answers.push(answer(200, 180));
  expect((await f.draw('Münze')).rounds[0]!.usage).toEqual({ name: 'Mika', kind: 'claude', role: 'design' });
  expect(f.asked[0]!.claude).toBeDefined();
});

it('remembers the last twenty rounds and forgets them with the project', async () => {
  const f = fixture(), insert = f.store.db.prepare(`INSERT INTO creation_rounds (id, project_id, wish, icons_json) VALUES (?, ?, ?, '[]')`);
  for (let index = 0; index < 20; index++) insert.run(`round-${index}`, f.own.projectId, `Wunsch ${index}`);
  f.answers.push(answer(200, 180));
  const { rounds } = await f.draw('Münze');
  expect([rounds.length, rounds[0]!.wish, rounds.at(-1)!.wish]).toEqual([20, 'Wunsch 1', 'Münze']);
  expect((await f.call({ action: 'forget', roundId: 'round-5' })).rounds).toHaveLength(19);
  f.store.db.prepare('DELETE FROM projects WHERE id = ?').run(f.own.projectId);
  expect(f.store.db.prepare('SELECT count(*) FROM creation_rounds').pluck().get()).toBe(0);
});

it('gives a drawing to the team only when it is chosen, and reads every picture once', async () => {
  const f = fixture();
  f.answers.push(answer(200, 180));
  const [{ icons }] = (await f.draw('Münze', f.cloud)).rounds as [CreationsView['rounds'][number]], { id, svg } = icons[0]!;
  expect(f.asked[0]!.stdin).toContain('Weicher Hafen');
  expect(f.teamCreations.mock.calls.every(([, change]) => change.action === 'creations')).toBe(true);
  expect(f.server.items).toEqual([]);
  const kept = await f.call({ action: 'keep', creationId: id }, f.cloud);
  expect(kept.collection).toEqual([{ id, kind: 'icon', name: 'Münze 200', svg, cards: [], mine: true, by: 'Nora' }]);
  // Seven of a colleague come in two answers. After that they are here.
  for (let index = 0; index < 7; index++) { const other = `${index}0000000-0000-4000-8000-000000000000`; f.server.items.push({ id: other, kind: 'icon', name: `Icon ${index}`, cards: [], mine: false, by: 'Mika' }); f.server.svgs.set(other, readIcon(drawing(20 + index))); }
  const asked = () => f.teamCreations.mock.calls.flatMap(([, change]) => change.action === 'creations' && change.pictures.length ? [change.pictures.length] : []);
  expect((await f.call({ action: 'read' }, f.cloud)).collection.filter(item => item.svg)).toHaveLength(8);
  expect(asked()).toEqual([6, 1]);
  await f.call({ action: 'read' }, f.cloud);
  expect(asked()).toEqual([6, 1]);
  // What is gone there is gone here.
  f.server.items = f.server.items.slice(0, 1);
  await f.call({ action: 'read' }, f.cloud);
  expect(f.store.db.prepare('SELECT count(*) FROM creation_files').pluck().get()).toBe(1);
  // Alone on this device nothing of it can be seen.
  expect(await f.call({ action: 'read' })).toMatchObject({ collection: [], rounds: [] });
});

it('shows the names while a picture does not come, and still draws with an older team server', async () => {
  const f = fixture();
  f.server.items = [{ id: CARD, kind: 'icon', name: 'Stern', cards: [], mine: false }]; f.server.broken = true;
  expect((await f.call({ action: 'read' }, f.cloud)).collection).toEqual([{ id: CARD, kind: 'icon', name: 'Stern', cards: [], mine: false }]);
  f.server.known = false;
  f.answers.push(answer(200, 180));
  const view = await f.draw('Münze', f.cloud);
  expect(view).toMatchObject({ unsupported: true, may: false, collection: [] });
  expect(view.rounds).toHaveLength(1);
  await expect(f.call({ action: 'keep', creationId: view.rounds[0]!.icons[0]!.id }, f.cloud)).rejects.toThrow('Der Teamserver kennt diese Sammlung noch nicht. Speichere es so lange als Datei.');
  f.server.known = true; f.server.may = false;
  await expect(f.call({ action: 'keep', creationId: view.rounds[0]!.icons[0]!.id }, f.cloud)).rejects.toThrow('Dafür fehlt dir das Recht in diesem Projekt.');
});

const OGG = Buffer.from('OggS and a bang');
it('takes a file somebody made for what was missing on a card, here and in a team', async () => {
  const f = fixture(), path = join(f.root, 'Bumm_laut 2.ogg'), here = f.card('Boss bauen');
  writeFileSync(path, OGG);
  for (const [scope, cardId] of [[f.own, here], [f.cloud, CARD]] as const) {
    const { needId, needs } = await f.service.card({ ...scope, cardId, change: { action: 'addNeed', kind: 'sound', name: 'Explosion', wait: true } });
    expect(needs).toEqual([{ id: needId, cardId, kind: 'sound', name: 'Explosion', wait: true }]);
    if (scope === f.cloud) expect((await f.service.forStart({ ...scope, cardId }, 'codex')).waits).toEqual(['Explosion']);
    const { creationId } = await f.service.addFile({ ...scope, kind: 'sound', cardId, needId }, path), card = await f.service.card({ ...scope, cardId });
    // It is there, so nobody waits any more.
    if (scope === f.cloud) expect((await f.service.forStart({ ...scope, cardId }, 'codex')).waits).toEqual([]);
    const file = { file: 'Bumm_laut 2.ogg', size: OGG.length, sha256: expect.any(String) };
    expect(card.items).toEqual([expect.objectContaining({ id: creationId, kind: 'sound', name: 'Bumm laut 2', file, here: true })]);
    expect(card.needs).toEqual([expect.objectContaining({ id: needId, creationId })]);
    expect(await f.service.content({ ...scope, creationId })).toEqual({ type: 'audio/ogg', bytes: OGG });
    expect(await f.service.file({ ...scope, creationId, format: 'file' })).toEqual({ name: 'bumm-laut-2.ogg', bytes: OGG });
    const start = scope === f.cloud ? await f.service.forStart({ ...scope, cardId }, 'codex') : startCardCreations(f.store, { projectId: scope.projectId, id: cardId }, 'codex', { report: 'message' });
    expect(start.built).toEqual([{ needId, creationId }]);
    expect(existsSync(join(start.part!.folder!, 'bumm-laut-2.ogg'))).toBe(true);
    expect(start.part!.text).toContain('Missing: icon');
  }
  // The queue of this device may go on with the card now.
  expect(f.changed).toHaveBeenCalledWith(f.own.projectId);
  // The file goes with its entry.
  const [{ id }] = (await f.call({ action: 'read' })).collection as [Creation];
  await f.call({ action: 'removeCreation', creationId: id });
  await expect(f.service.file({ ...f.own, creationId: id, format: 'file' })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
  expect(readdirSync(join(f.store.worktreeBase, '..', 'creations', 'files'))).toHaveLength(1);
});

it('leaves nothing behind when a file does not fit', async () => {
  const f = fixture(), cardId = f.card('Boss bauen'), sound = join(f.root, 'bumm.ogg'), svg = join(f.root, 'Münze.svg'), odd = join(f.root, 'odd.svg');
  writeFileSync(sound, OGG); writeFileSync(svg, drawing(200)); writeFileSync(odd, '<svg viewBox="0 0 9 9"><script/></svg>');
  const { needId } = await f.service.card({ ...f.own, cardId, change: { action: 'addNeed', kind: 'icon', name: 'Münze', wait: false } });
  await expect(f.service.addFile({ ...f.own, kind: 'icon' }, sound)).rejects.toThrow('Das passt nicht zu dem, was hier fehlt.');
  await expect(f.service.addFile({ ...f.own, cardId, needId }, sound)).rejects.toThrow('Das passt nicht zu dem, was hier fehlt.');
  await expect(f.service.addFile({ ...f.own, cardId: CARD }, sound)).rejects.toThrow('Diese Karte gibt es nicht mehr.');
  await expect(f.service.addFile(f.own, odd)).rejects.toThrow('Diese SVG-Datei enthält mehr als eine einfache Zeichnung. Speichere sie als PNG.');
  expect((await f.call({ action: 'read' })).collection).toEqual([]);
  // A drawing in a file is an icon like any other.
  const { creationId } = await f.service.addFile({ ...f.own, cardId, needId, name: 'Goldmünze' }, svg);
  expect(await f.service.card({ ...f.own, cardId })).toEqual({ may: true, passes: true, cardChecks: { project: [], overrides: {}, editable: true }, items: [{ id: creationId, kind: 'icon', name: 'Goldmünze', svg: readIcon(drawing(200)) }], needs: [{ id: needId, cardId, kind: 'icon', name: 'Münze', wait: false, creationId }] });
  expect(await f.service.content({ ...f.own, creationId })).toBeNull();
});

it('says when the file lies on another device, and takes the same one here', async () => {
  const f = fixture(), path = join(f.root, 'bumm.ogg'), other = join(f.root, 'anders.ogg');
  writeFileSync(path, OGG); writeFileSync(other, 'OggS something else');
  const { creationId } = await f.service.addFile({ ...f.cloud, cardId: CARD }, path);
  f.store.db.prepare('DELETE FROM creation_own_files').run();
  expect((await f.service.card({ ...f.cloud, cardId: CARD })).items[0]).not.toHaveProperty('here');
  expect(await f.service.content({ ...f.cloud, creationId })).toBeNull();
  await expect(f.service.file({ ...f.cloud, creationId, format: 'file' })).rejects.toThrow('Die Datei liegt auf einem anderen Computer.');
  const { part, built } = await f.service.forStart({ ...f.cloud, cardId: CARD }, 'codex');
  expect([part!.absent, built, part!.text.includes('- sound “bumm”')]).toEqual([1, [], true]);
  await expect(f.service.addFile({ ...f.cloud, creationId }, other)).rejects.toThrow('Das ist eine andere Datei als die in der Sammlung.');
  await f.service.addFile({ ...f.cloud, creationId }, path);
  expect((await f.service.card({ ...f.cloud, cardId: CARD })).items[0]).toMatchObject({ here: true });
});

it('passes on what a run in a team found out, and does without where the server is older', async () => {
  const f = fixture(), found = [{ kind: 'sound' as const, name: 'Explosion' }];
  await f.service.ran({ ...f.cloud, cardId: CARD }, { found: [], built: [] });
  expect(f.teamCreations).not.toHaveBeenCalled();
  await f.service.ran({ ...f.cloud, cardId: CARD }, { found, built: [] });
  expect(f.teamCreations.mock.lastCall![1]).toMatchObject({ action: 'reportNeeds', cardId: CARD, found, built: [] });
  f.server.needs = undefined;
  f.server.items = [{ id: CARD, kind: 'icon', name: 'Stern', cards: [CARD], mine: false }]; f.server.svgs.set(CARD, readIcon(drawing(30)));
  expect(await f.service.card({ ...f.cloud, cardId: CARD })).toMatchObject({ unsupported: true, items: [{ name: 'Stern' }], needs: [] });
  expect((await f.service.forStart({ ...f.cloud, cardId: CARD }, 'codex')).part!.text).not.toContain('Missing:');
  f.teamCreations.mockRejectedValue(new Error('Offline'));
  await expect(f.service.ran({ ...f.cloud, cardId: CARD }, { found, built: [] })).resolves.toBeUndefined();
});

/** Codex leaves its pictures below this folder. */
function codexHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'branchloom-codex-home-'));
  vi.stubEnv('CODEX_HOME', home);
  onTestFinished(() => { vi.unstubAllEnvs(); removeFolder(home); });
  return home;
}
it('has pictures made, shows them and gives the chosen one to the card', async () => {
  const f = fixture(), home = codexHome(), cardId = f.card('Menü bauen');
  decideProjectStyle(f.store, { ...f.own, action: 'useStyle', expectedRevision: 0, card: { ...emptyStyle(), summary: 'Warmer Spielzeughafen' } });
  f.paintings.push(['Hafen am Abend', 'Hafen von oben']);
  expect((await f.call({ action: 'draw', kind: 'picture', words: 'Hafen, abends', language: 'de' })).asking).toMatchObject([{ kind: 'picture', wish: 'Hafen, abends' }]);
  const { rounds: [round], collection } = await f.settled(), [first, second] = round!.icons;
  expect(round).toMatchObject({ wish: 'Hafen, abends', usage: { name: 'Nora', kind: 'codex' }, icons: [{ name: 'Hafen am Abend', file: { file: 'hafen-am-abend.png', size: picture('Hafen am Abend').length } }, { name: 'Hafen von oben' }] });
  expect([collection, f.asked, readdirSync(join(home, 'generated_images'))]).toEqual([[], [], []]);
  for (const words of ['Hafen, abends', 'Warmer Spielzeughafen', 'exactly 2 times']) expect(f.painted[0]!.stdin).toContain(words);
  expect(await f.service.content({ ...f.own, creationId: first!.id })).toEqual({ type: 'image/png', bytes: picture('Hafen am Abend') });
  expect(await f.service.file({ ...f.own, creationId: second!.id, format: 'file' })).toEqual({ name: 'hafen-von-oben.png', bytes: picture('Hafen von oben') });
  await expect(f.service.file({ ...f.own, creationId: first!.id, format: 'svg' })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
  f.restart();
  expect(await f.service.content({ ...f.own, creationId: first!.id })).not.toBeNull();

  const keep = () => f.call({ action: 'keep', creationId: first!.id });
  expect((await keep()).collection).toEqual([{ id: first!.id, kind: 'picture', name: 'Hafen am Abend', file: first!.file, here: true, cards: [], mine: true }]);
  expect((await keep()).collection).toHaveLength(1);
  await f.call({ action: 'hangCreation', creationId: first!.id, cardId, on: true });
  // The suggestions can go, what the project keeps stays.
  expect(f.drafts()).toHaveLength(2);
  await f.call({ action: 'forget', roundId: round!.id });
  expect(f.drafts()).toEqual([]);
  const { part } = startCardCreations(f.store, { id: cardId, projectId: f.own.projectId }, 'codex'), path = /: (.+hafen-am-abend\.png)/.exec(part!.text)![1]!;
  expect(readFileSync(path)).toEqual(picture('Hafen am Abend'));
});

it('changes a picture that was suggested, kept or chosen from the computer', async () => {
  const f = fixture(); codexHome();
  const given: string[] = [], look = (name: string) => async (call: PictureCall) => { given.push(readFileSync(join(call.cwd, call.args[call.args.indexOf('--image') + 1]!), 'latin1').slice(8)); return [name]; };
  f.paintings.push(['Hafen', 'Boot'], look('Hafen mit Nebel'), look('Hafen mit Mond'), look('Foto mit Mond'));
  const [round] = (await f.draw('Hafen', f.own, { kind: 'picture' })).rounds;
  // What it is follows from what is changed.
  const { rounds } = await f.draw('mehr Nebel', f.own, { basis: round!.icons[0]!.id });
  expect(rounds.at(-1)).toMatchObject({ wish: 'Hafen', change: 'mehr Nebel', icons: [{ name: 'Hafen mit Nebel' }] });
  const { id } = rounds.at(-1)!.icons[0]!;
  await f.call({ action: 'keep', creationId: id });
  for (const { id: roundId } of rounds) await f.call({ action: 'forget', roundId });
  await f.draw('mit Mond', f.own, { basis: id });
  const photo = join(f.root, 'Foto.png');
  writeFileSync(photo, picture('photo'));
  await f.draw('mit Mond', f.own, { basis: (await f.service.addFile(f.own, photo)).creationId });
  expect(given).toEqual(['Hafen', 'Hafen mit Nebel', 'photo']);
  const sound = join(f.root, 'Bumm.ogg');
  writeFileSync(sound, OGG);
  await expect(f.draw('lauter', f.own, { basis: (await f.service.addFile(f.own, sound)).creationId })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
  expect(f.asked).toEqual([]);
});

it('hands in a changed picture for the one that was given back', async () => {
  const f = fixture(); codexHome();
  f.paintings.push(['Hafen', 'Boot'], ['Hafen mit Nebel']);
  const { id } = (await f.draw('Hafen', f.own, { kind: 'picture' })).rounds[0]!.icons[0]!, cardId = f.card('Hafen bauen');
  await f.call({ action: 'keep', creationId: id }); await f.call({ action: 'hangCreation', creationId: id, cardId, on: true });
  f.store.db.prepare("INSERT INTO creation_checks VALUES (?, 'Mehr Nebel')").run(id);
  const next = (await f.draw('Mehr Nebel', f.own, { basis: id })).rounds.at(-1)!.icons[0]!;
  expect((await f.call({ action: 'keep', creationId: next.id })).collection).toMatchObject([{ id: next.id, name: 'Hafen mit Nebel', here: true, cards: [cardId] }]);
});

it('has pictures made only by Codex and says so', async () => {
  const f = fixture(); codexHome();
  const claude = f.store.saveAgent({ name: 'Mika', kind: 'claude', command: process.execPath, args: [], model: null, enabled: true }), other = f.store.saveAgent({ name: 'Ada', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  f.store.saveWorkflowAgentSettings({ agentId: claude.id, model: null, effort: null });
  await expect(f.draw('Hafen', f.own, { kind: 'picture' })).rejects.toThrow('Bilder malt nur Codex. Wähle zuerst einen Agenten mit Codex.');
  await expect(conversationAgent(f.store, {} as never, { ...f.own, role: 'picture' }, claude.id)).rejects.toThrow('Bilder malt nur Codex.');
  expect((await conversationAgent(f.store, {} as never, { ...f.own, role: 'picture' })).settings.agentId).toBeNull();
  await conversationAgent(f.store, {} as never, { ...f.own, role: 'picture' }, other.id);
  f.paintings.push(['Hafen']);
  expect((await f.draw('Hafen', f.own, { kind: 'picture' })).rounds[0]!.usage!.name).toBe('Ada');
  // Who draws icons is a choice of its own.
  expect((await conversationAgent(f.store, {} as never, { ...f.own, role: 'create' })).settings.agentId).toBe(claude.id);
});

it('ends Codex when the pictures are called off, and passes on why none came', async () => {
  const f = fixture(); codexHome();
  let stopped = false;
  f.paintings.push(call => new Promise(resolve => { call.signal.addEventListener('abort', () => { stopped = true; resolve(['zu spät']); }); }), []);
  const { asking } = await f.call({ action: 'draw', kind: 'picture', words: 'Hafen', language: 'de' });
  await vi.waitFor(() => { if (!f.painted.length) throw new Error('Not asked yet'); });
  expect((await f.call({ action: 'cancel', orderId: asking![0]!.id })).asking).toBeUndefined();
  expect(stopped).toBe(true);
  expect(await f.draw('Hafen', f.own, { kind: 'picture' })).toMatchObject({ rounds: [], failed: [{ failure: expect.stringContaining('Codex hat kein Bild gemalt.') }] });
  expect(f.drafts()).toEqual([]);
});

it('keeps no picture longer than its round', async () => {
  const f = fixture(); codexHome();
  for (let number = 0; number <= CREATION_ROUNDS; number++) { f.paintings.push([`Hafen ${number}`]); await f.draw('Hafen', f.own, { kind: 'picture' }); }
  const { rounds } = await f.call({ action: 'read' });
  expect(f.drafts().sort()).toEqual(rounds.map(({ icons }) => `${icons[0]!.id}.png`).sort());
  expect(rounds).toHaveLength(CREATION_ROUNDS);
  // What was left behind, such as from a project that is gone, goes with the next start.
  writeFileSync(join(f.root, 'creations', 'drafts', `${CARD}.png`), picture('left'));
  f.restart();
  expect(f.drafts()).toHaveLength(CREATION_ROUNDS);
});

it('does not list a picture whose file could not be kept', async () => {
  const f = fixture(); codexHome();
  f.paintings.push(['Hafen']);
  const { id } = (await f.draw('Hafen', f.own, { kind: 'picture' })).rounds[0]!.icons[0]!;
  writeFileSync(join(f.root, 'creations', 'files'), 'in the way');
  await expect(f.call({ action: 'keep', creationId: id })).rejects.toThrow('EEXIST');
  expect((await f.call({ action: 'read' })).collection).toEqual([]);
});

it('leaves no Codex at work when the app closes', async () => {
  const f = fixture(); codexHome();
  const stopped: string[] = [], waits = (name: string) => (call: PictureCall) => new Promise<string[]>(resolve => { call.signal.addEventListener('abort', () => { stopped.push(name); resolve([]); }); });
  f.paintings.push(waits('own'), waits('team'));
  await f.call({ action: 'draw', kind: 'picture', words: 'Hafen', language: 'de' });
  await f.call({ action: 'draw', kind: 'picture', words: 'Boot', language: 'de' }, f.cloud);
  await vi.waitFor(() => { if (f.painted.length < 2) throw new Error('Not asked yet'); });
  f.service.dispose();
  expect(stopped).toEqual(['own', 'team']);
  expect(await f.call({ action: 'read' })).toMatchObject({ rounds: [] });
});

it('tells the team only what the picture is, the file stays here', async () => {
  const f = fixture(); codexHome();
  f.paintings.push(['Hafen am Abend']);
  const { id, file } = (await f.draw('Hafen', f.cloud, { kind: 'picture' })).rounds[0]!.icons[0]!;
  expect((await f.call({ action: 'keep', creationId: id }, f.cloud)).collection).toMatchObject([{ id, kind: 'picture', here: true }]);
  expect(f.teamCreations.mock.calls.map(([, change]) => change).filter(({ action }) => action === 'keepCreation')).toEqual([{ projectId: CLOUD, workspaceId: TEAM, expectedMemberId: MEMBER, action: 'keepCreation', creationId: id, kind: 'picture', name: 'Hafen am Abend', file }]);
});
