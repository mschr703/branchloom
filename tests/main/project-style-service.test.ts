import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { decideDesignGuide } from '../../src/main/design-guide';
import { setProjectRunPause } from '../../src/main/project-pause';
import { decideProjectStyle } from '../../src/main/project-style';
import { ProjectStyleService, type StyleParts } from '../../src/main/project-style-service';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import type { PlannerInvocation } from '../../src/main/workflow-planner';
import { emptyStyle, type SharedStyle, type StyleCard, type StyleScope } from '../../src/shared/project-style';

const TEAM = '11111111-1111-4111-8111-111111111111', CLOUD = '22222222-2222-4222-8222-222222222222', MEMBER = '33333333-3333-4333-8333-333333333333', CARD = '44444444-4444-4444-8444-444444444444';
/** Only the header of a picture. Nothing here decodes one. */
const jpeg = (width: number, height: number, size = 64) => {
  const head = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0]);
  return new Uint8Array(Buffer.concat([head, Buffer.alloc(size)]));
};
const answer = { summary: 'Warmer Spielzeughafen am Abend', colours: [{ hex: '#E8B04A', name: 'Laternenlicht' }], shapes: 'Runde Kanten', detail: 'Große Flächen', avoid: 'Rost', unknown: [] as string[] };
const liked: StyleCard = { ...emptyStyle(), examples: [{ name: 'Inselwelt', like: 'das weiche Licht' }, { name: 'Kantenland', like: '' }] };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-style-service-')), file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); removeFolder(root); });
  const projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id;
  const agent = store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'synthetic', effort: null });
  writeFileSync(join(root, 'README.md'), 'A harbour for toys.');
  writeFileSync(join(root, '.env'), 'NEVER_USE_THIS');
  const asked: (PlannerInvocation & { files: Buffer[] })[] = [], answers: (object | string | Error | (() => Promise<object>))[] = [];
  const cloud: StyleScope = { projectId: CLOUD, team: { workspaceId: TEAM, expectedMemberId: MEMBER } };
  const server = { owner: true, paused: false, rules: 'Klare Schrift.', style: { revision: 3, card: null, off: [CARD] } as SharedStyle | undefined };
  const teamStyle = vi.fn<StyleParts['remote']['teamStyle']>(async (scope, change) => {
    if (change?.action === 'useStyle') server.style = { ...server.style!, revision: change.expectedRevision + 1, card: { ...change.card, revision: change.expectedRevision + 1 } };
    if (change?.action === 'stopStyle') server.style = { ...server.style!, revision: change.expectedRevision + 1, card: null };
    if (change?.action === 'cardStyle') server.style = { ...server.style!, off: change.on ? [] : [change.cardId] };
    return { ...scope, memberId: MEMBER, projectName: 'Cloudprojekt', paused: server.paused, approved: { text: server.rules, requestScreenshot: false, revision: 1, workspaceId: TEAM },
      ...(server.style && { style: server.style }), ...(server.owner && { ownerGuide: {} as never }) };
  });
  const owner = vi.fn(async () => null);
  const make = () => new ProjectStyleService({ store, remote: { teamStyle }, owner, execute: async call => {
    asked.push({ ...call, files: readdirSync(call.cwd).filter(name => name.endsWith('.jpg')).map(name => readFileSync(join(call.cwd, name))) });
    const next = answers.shift();
    if (next === undefined) throw new Error('Unexpected model call');
    if (next instanceof Error) throw next;
    const value = typeof next === 'function' ? await next() : next;
    writeFileSync(call.outputPath, typeof value === 'string' ? value : JSON.stringify(value));
  } });
  let service = make();
  const own: StyleScope = { projectId };
  return { root, get store() { return store; }, own, cloud, asked, answers, server, teamStyle, owner, agent,
    call: (input: object, scope = own) => service.handle({ ...scope, ...input } as never),
    get service() { return service; },
    async settled(scope = own) {
      await vi.waitFor(async () => { if ((await service.handle({ ...scope, action: 'read' })).desk!.asking) throw new Error('Still asking'); });
      return (await service.handle({ ...scope, action: 'read' })).desk!;
    },
    restart() { store.close(); store = new StudioStore(file); service = make(); } };
}

it('keeps the pictures and the unfinished card on this device, also after a restart', async () => {
  const f = fixture();
  expect(await f.call({ action: 'read' })).toEqual({ projectId: f.own.projectId, workspaceId: null, revision: 0, approved: null, paused: false,
    desk: { card: emptyStyle(), pictures: [], asking: false, unknown: [], undo: false } });
  const bytes = jpeg(640, 360);
  const { desk } = await f.call({ action: 'addPicture', bytes, colours: ['#E8B04A', '#2f6f73'] });
  expect(desk!.pictures).toEqual([{ id: expect.any(String), width: 640, height: 360, colours: ['#e8b04a', '#2f6f73'] }]);
  await f.call({ action: 'save', card: liked });
  f.restart();
  const { desk: again, approved } = await f.call({ action: 'read' });
  expect(again).toMatchObject({ card: liked, pictures: desk!.pictures });
  expect(approved).toBeNull();
  const pictureId = again!.pictures[0]!.id;
  expect(new Uint8Array(f.service.picture({ ...f.own, pictureId }))).toEqual(bytes);
  // Another place cannot read it by its name.
  expect(() => f.service.picture({ ...f.cloud, pictureId })).toThrow('Dieses Bild gibt es nicht mehr.');
  expect((await f.call({ action: 'removePicture', pictureId })).desk!.pictures).toEqual([]);
  await f.call({ action: 'addPicture', bytes, colours: [] });
  await f.call({ action: 'addPicture', bytes, colours: [] }, f.cloud);
  f.store.db.prepare('DELETE FROM projects WHERE id = ?').run(f.own.projectId);
  expect(f.store.db.prepare('SELECT count(*) FROM style_desks').pluck().get()).toBe(0);
  expect(f.store.db.prepare('SELECT project_id FROM style_pictures').pluck().all()).toEqual([CLOUD]);
});

it('takes only small pictures of its own kind, and not too many', async () => {
  const f = fixture(), add = (bytes: unknown, colours: unknown = []) => f.call({ action: 'addPicture', bytes, colours });
  for (const bytes of [new Uint8Array(40), new Uint8Array([0xff, 0xd8, 0xff]), 'text', jpeg(1_281, 20), jpeg(0, 20), jpeg(20, 20, 1_500_000)]) await expect(add(bytes)).rejects.toThrow('Dieses Bild lässt sich nicht verwenden.');
  await expect(add(jpeg(20, 20), ['blue'])).rejects.toThrow('Ungültige Stilkarte.');
  for (let index = 0; index < 6; index++) await add(jpeg(20, 20 + index));
  await expect(add(jpeg(20, 20))).rejects.toThrow('Mehr als 6 Bilder gehen nicht.');
});

it('lets the design agent fill the card from pictures and examples, without putting it to use', async () => {
  const f = fixture();
  decideDesignGuide(f.store, { ...f.own, workspaceId: null, expectedRevision: 0, action: 'save', draft: { text: 'Klare Schrift.', requestScreenshot: false } });
  decideDesignGuide(f.store, { ...f.own, workspaceId: null, expectedRevision: 1, action: 'approve' });
  await f.call({ action: 'addPicture', bytes: jpeg(640, 360), colours: ['#e8b04a'] });
  await f.call({ action: 'save', card: liked });
  f.answers.push({ ...answer, unknown: ['Kantenland', 'Never named'] });
  expect((await f.call({ action: 'propose', language: 'fr' })).desk).toMatchObject({ asking: true, card: liked });
  const desk = await f.settled();
  expect(desk).toEqual({ card: { summary: answer.summary, colours: [{ hex: '#e8b04a', name: 'Laternenlicht' }], shapes: 'Runde Kanten', detail: 'Große Flächen', avoid: 'Rost', examples: liked.examples },
    pictures: [expect.objectContaining({ width: 640 })], asking: false, unknown: ['Kantenland'], undo: true, usage: { name: 'Nora', kind: 'codex', role: 'design' } });
  expect(await f.call({ action: 'read' })).toMatchObject({ revision: 0, approved: null });
  const call = f.asked[0]!;
  expect(call.files.map(file => new Uint8Array(file))).toEqual([jpeg(640, 360)]);
  expect(call.args).toEqual(expect.arrayContaining(['--image', 'picture-1.jpg', 'read-only', '--model', 'synthetic']));
  for (const words of ['Inselwelt', 'das weiche Licht', '#e8b04a', 'A harbour for toys.', 'Klare Schrift.', 'Write in French', 'Never describe a character', 'No names of games, brands or artists']) expect(call.stdin).toContain(words);
  expect(call.stdin).not.toMatch(/NEVER_USE_THIS/);
  expect(call.stdin).not.toContain(f.root);
  expect(existsSync(call.cwd)).toBe(false);
  // One step back, exactly to what stood there before.
  expect((await f.call({ action: 'undo' })).desk).toMatchObject({ card: liked, undo: false, unknown: [] });
  await expect(f.call({ action: 'undo' })).rejects.toThrow('Hier gibt es nichts zurückzunehmen.');
  // A card that is in use has no proposal left to take back.
  f.answers.push({ ...answer, unknown: ['Kantenland'] });
  await f.call({ action: 'propose', language: 'fr' });
  const { card } = await f.settled(), used = await f.call({ action: 'use', expectedRevision: 0, card });
  expect(used.desk).toMatchObject({ card, undo: false, unknown: [] });
  expect(used.desk).not.toHaveProperty('usage');
});

it('discards an answer and skips any retry after the design selection changes', async () => {
  for (const result of [answer, { ...answer, shapes: '' }]) {
    const f = fixture();
    await f.call({ action: 'save', card: liked });
    f.answers.push(async () => {
      f.store.saveWorkflowAgentSettings({ agentId: f.agent.id, model: 'new-choice', effort: null });
      return result;
    });
    await f.call({ action: 'propose', language: 'de' });
    expect((await f.settled()).card).toEqual(liked);
    expect(f.asked).toHaveLength(1);
  }
});

it('asks nobody when the rules of the project hold a secret', async () => {
  const f = fixture();
  await f.call({ action: 'save', card: liked }, f.cloud);
  f.server.rules = 'ghp_' + 'a1B2'.repeat(9);
  await f.call({ action: 'propose', language: 'de' }, f.cloud);
  expect((await f.settled(f.cloud)).failure).toContain('Designregeln');
  expect(f.asked).toHaveLength(0);
});

it('asks once more after an unusable answer and then says so without touching the card', async () => {
  const f = fixture();
  await f.call({ action: 'save', card: liked });
  f.answers.push({ ...answer, shapes: 'x'.repeat(200) }, answer);
  await f.call({ action: 'propose', language: 'de' });
  expect(await f.settled()).toMatchObject({ card: { shapes: 'Runde Kanten' } });
  expect(f.asked[1]!.stdin).toContain('shapes');
  for (const bad of ['no json', { ...answer, colours: [{ hex: 'red', name: '' }] }, { ...answer, colours: [] }, { ...answer, summary: '' }, { ...answer, avoid: 'ghp_' + 'a1B2'.repeat(9) }]) {
    f.answers.push(bad, bad);
    await f.call({ action: 'propose', language: 'de' });
    const desk = await f.settled();
    expect(desk.failure).toBe('Der Design-Agent hat keine brauchbare Stilkarte geliefert.');
    expect(desk.card.shapes).toBe('Runde Kanten');
  }
  f.answers.push(new Error('Workflow agent failed or timed out (unknown).'));
  await f.call({ action: 'propose', language: 'de' });
  expect((await f.settled()).failure).toContain('Workflow agent failed');
  // The next change of the person ends the message.
  expect((await f.call({ action: 'save', card: liked })).desk).not.toHaveProperty('failure');
});

it('ignores a late answer after the person called it off, and holds everything still while the agent writes', async () => {
  const f = fixture();
  await f.call({ action: 'save', card: liked });
  let release!: () => void;
  f.answers.push(() => new Promise(done => { release = () => done(answer); }));
  await f.call({ action: 'propose', language: 'de' });
  await vi.waitFor(() => { if (!f.asked.length) throw new Error('Not asked'); });
  for (const change of [{ action: 'save', card: emptyStyle() }, { action: 'addPicture', bytes: jpeg(20, 20), colours: [] }, { action: 'propose', language: 'de' }, { action: 'use', expectedRevision: 0, card: { ...liked, summary: 'Now' } }])
    await expect(f.call(change)).rejects.toThrow('Der Design-Agent schreibt gerade an der Stilkarte.');
  expect((await f.call({ action: 'cancel' })).desk).toMatchObject({ asking: false, card: liked, undo: false });
  release();
  await vi.waitFor(() => { if (existsSync(f.asked[0]!.cwd)) throw new Error('Still there'); });
  expect((await f.call({ action: 'read' })).desk).toMatchObject({ card: liked, undo: false });
});

it('asks nobody without something to go on, without an agent or in a paused project', async () => {
  const f = fixture();
  await expect(f.call({ action: 'propose', language: 'de' })).rejects.toThrow('Zieh zuerst ein Bild hinein oder nenne ein Vorbild.');
  await f.call({ action: 'save', card: liked });
  f.store.saveAgent({ ...f.agent, enabled: false });
  await expect(f.call({ action: 'propose', language: 'de' })).rejects.toThrow('Wähle ein aktives Profil mit Codex oder Claude Code für Designgespräche.');
  f.store.saveAgent({ ...f.agent, enabled: true });
  setProjectRunPause(f.store, { projectId: f.own.projectId, paused: true });
  await expect(f.call({ action: 'propose', language: 'de' })).rejects.toThrow('angehalten');
  expect(f.asked).toHaveLength(0);
});

it('puts the card to use only on the word of the person and goes on from there', async () => {
  const f = fixture(), card = { ...liked, summary: 'Spielzeughafen' };
  const used = await f.call({ action: 'use', expectedRevision: 0, card });
  expect(used).toMatchObject({ revision: 1, approved: { ...card, revision: 1 }, desk: { card } });
  await expect(f.call({ action: 'use', expectedRevision: 0, card })).rejects.toThrow('Der Stil wurde gerade woanders geändert. Prüfe deine Karte und verwende sie noch einmal.');
  expect(f.owner).toHaveBeenCalledWith(f.own.projectId);
  const stopped = await f.call({ action: 'stop', expectedRevision: 1 });
  // What was chosen stays as a draft, so that nobody has to write it again.
  expect(stopped).toMatchObject({ revision: 2, approved: null, desk: { card } });
  f.owner.mockRejectedValueOnce(new Error('Other account'));
  await expect(f.call({ action: 'read' })).rejects.toThrow('Other account');
});

it('keeps a style as a draft that was chosen without one', async () => {
  const f = fixture(), card = { ...liked, summary: 'Spielzeughafen' };
  decideProjectStyle(f.store, { ...f.own, action: 'useStyle', expectedRevision: 0, card });
  expect(await f.call({ action: 'stop', expectedRevision: 1 })).toMatchObject({ approved: null, desk: { card } });
});

it('begins with the chosen style where nothing was drafted yet', async () => {
  const f = fixture(), card = { ...liked, summary: 'Spielzeughafen' };
  f.server.style = { revision: 4, card: { ...card, revision: 4 }, off: [] };
  expect((await f.call({ action: 'read' }, f.cloud)).desk!.card).toEqual(card);
});

it('shares the chosen style with the team and keeps everything else with the owner', async () => {
  const f = fixture(), card = { ...liked, summary: 'Spielzeughafen' };
  await f.call({ action: 'addPicture', bytes: jpeg(640, 360), colours: ['#e8b04a'] }, f.cloud);
  await f.call({ action: 'save', card }, f.cloud);
  f.answers.push(answer);
  await f.call({ action: 'propose', language: 'de' }, f.cloud);
  await f.settled(f.cloud);
  expect(f.asked[0]!.stdin).toContain('Cloudprojekt');
  expect(f.asked[0]!.stdin).not.toContain('A harbour for toys.');
  expect(f.teamStyle.mock.calls.every(([, change]) => change === undefined)).toBe(true);
  const used = await f.call({ action: 'use', expectedRevision: 3, card }, f.cloud);
  expect(used).toMatchObject({ workspaceId: TEAM, revision: 4, approved: { summary: 'Spielzeughafen' } });
  expect(f.teamStyle.mock.lastCall![1]).toEqual({ projectId: CLOUD, workspaceId: TEAM, expectedMemberId: MEMBER, action: 'useStyle', expectedRevision: 3, card });
  // The own project of this device knows nothing of it.
  expect((await f.call({ action: 'read' })).desk!.pictures).toEqual([]);
  f.server.owner = false;
  expect((await f.call({ action: 'read' }, f.cloud))).toMatchObject({ approved: { summary: 'Spielzeughafen' }, desk: null });
  for (const change of [{ action: 'save', card }, { action: 'propose', language: 'de' }, { action: 'use', expectedRevision: 4, card }, { action: 'stop', expectedRevision: 4 }])
    await expect(f.call(change, f.cloud)).rejects.toThrow('Den Stil legt der Owner fest.');
  f.server.style = undefined;
  expect(await f.call({ action: 'read' }, f.cloud)).toMatchObject({ unsupported: true, approved: null });
});

it('keeps working on the draft while the team server is out of reach', async () => {
  const f = fixture();
  await f.call({ action: 'read' }, f.cloud);
  f.teamStyle.mockRejectedValue(new Error('Der Teamserver ist nicht erreichbar.'));
  await f.call({ action: 'addPicture', bytes: jpeg(640, 360), colours: [] }, f.cloud);
  expect(await f.call({ action: 'save', card: liked }, f.cloud)).toMatchObject({ revision: 3, desk: { card: liked, pictures: [{ width: 640 }] } });
  // Whoever decides or asks an agent needs the current state of the team.
  for (const step of [{ action: 'read' }, { action: 'propose', language: 'de' }, { action: 'use', expectedRevision: 3, card: { ...liked, summary: 'Hafen' } }])
    await expect(f.call(step, f.cloud)).rejects.toThrow('Der Teamserver ist nicht erreichbar.');
});

it('leaves the team server alone while the window waits for the agent', async () => {
  const f = fixture();
  await f.call({ action: 'save', card: liked }, f.cloud);
  let release!: () => void;
  f.answers.push(() => new Promise(done => { release = () => done(answer); }));
  await f.call({ action: 'propose', language: 'de' }, f.cloud);
  await vi.waitFor(() => { if (!f.asked.length) throw new Error('Not asked'); });
  const before = f.teamStyle.mock.calls.length;
  for (let look = 0; look < 3; look++) expect((await f.call({ action: 'read' }, f.cloud)).desk!.asking).toBe(true);
  expect(f.teamStyle).toHaveBeenCalledTimes(before);
  release();
  expect((await f.settled(f.cloud)).card.summary).toBe(answer.summary);
  expect(f.teamStyle.mock.calls.length).toBeGreaterThan(before);
});

it('does not take a card with a secret to the team server', async () => {
  const f = fixture();
  await expect(f.call({ action: 'use', expectedRevision: 3, card: { ...liked, summary: 'ghp_' + 'a1B2'.repeat(9) } }, f.cloud)).rejects.toThrow('Zugangsdaten aus der Stilkarte entfernen.');
  await expect(f.call({ action: 'use', expectedRevision: 3, card: liked }, f.cloud)).rejects.toThrow('Die Stilkarte ist noch leer.');
  expect(f.teamStyle.mock.calls.every(([, change]) => change === undefined)).toBe(true);
});

it('shows and switches the style at a card, here and in a team', async () => {
  const f = fixture(), card = { ...liked, summary: 'Spielzeughafen' };
  const cardId = f.store.createCard({ projectId: f.own.projectId, columnId: f.store.snapshot(f.own.projectId).columns[0]!.id, title: 'Laterne', description: '' }).id;
  expect(await f.service.card({ ...f.own, cardId })).toEqual({ style: null, on: true });
  await f.call({ action: 'use', expectedRevision: 0, card });
  expect(await f.service.card({ ...f.own, cardId, on: false })).toMatchObject({ style: { summary: 'Spielzeughafen' }, on: false });
  expect(await f.service.card({ ...f.own, cardId })).toMatchObject({ on: false });
  await expect(f.service.card({ projectId: CLOUD, cardId })).rejects.toThrow('Card not found');
  f.owner.mockRejectedValueOnce(new Error('Other account'));
  await expect(f.service.card({ ...f.own, cardId })).rejects.toThrow('Other account');
  f.server.style = { revision: 4, card: { ...card, revision: 4 }, off: [CARD] };
  expect(await f.service.card({ ...f.cloud, cardId: CARD })).toMatchObject({ on: false, style: { revision: 4 } });
  expect(await f.service.card({ ...f.cloud, cardId: CARD, on: true })).toMatchObject({ on: true });
  expect(f.teamStyle.mock.lastCall![1]).toMatchObject({ action: 'cardStyle', cardId: CARD, on: true });
  f.server.style = undefined;
  expect(await f.service.card({ ...f.cloud, cardId: CARD })).toEqual({ style: null, on: true });
});
