import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { changeNeeds } from '../../src/main/card-needs';
import { COPY_EDITED, COPY_MOVED, COPY_NO_WAY_BACK, COPY_OTHER } from '../../src/main/creation-project-copy';
import { startCardCreations } from '../../src/main/creation-files';
import { KEPT_CLEAN } from '../../src/main/creation-project-folder';
import { CreationService, type CreationParts } from '../../src/main/creation-service';
import { GitUploads } from '../../src/main/git-upload';
import { PROJECT_PAUSE_MESSAGE, setProjectRunPause } from '../../src/main/project-pause';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { TeamMemberDevice } from '../../src/main/team-member-device';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { COPY_NO_FOLDER, CREATION_DENIED, VERSION_CHANGED, VERSION_SAME, VERSION_UNSUPPORTED, type CreationFormat, type CreationScope, type CreationsView, type ProjectCopy } from '../../src/shared/creations';
import { teamCardFixture } from './team-card-fixture';

const UNSEEN = 'Zu dieser Fassung muss erst jemand „Passt“ sagen.', OTHER_KIND = 'Eine neue Fassung braucht dieselbe Art von Datei.';
/** A small model for Roblox. What it says is all that tells two of them apart. */
const model = (words: string) => `<roblox version="4"><Item class="Model"><Properties><string name="Name">${words}</string></Properties></Item></roblox>\n`;
const png = (words: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(words)]);
const drawing = (radius: number) => `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="${radius}" fill="#e8b04a"/></svg>`;
const git = (cwd: string, ...args: string[]) => {
  const { status, stdout, stderr } = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (status !== 0) throw new Error(stderr);
  return stdout.trimEnd();
};

/** One person at one computer. The app keeps its own things in one folder, and the project lies in another. */
function computer(remote = {} as CreationParts['remote'], cloud?: CreationScope) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'branchloom-creation-project-'))), app = join(root, 'App'), project = join(root, 'Bahnhof'), file = join(app, 'studio.sqlite');
  for (const folder of [app, project]) mkdirSync(folder);
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); removeFolder(root); });
  const at = (path: string) => join(project, path);
  const write = (path: string, content: string | Buffer) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), content); };
  git(project, 'init', '-q', '-b', 'main');
  for (const [name, value] of [['core.autocrlf', 'false'], ['user.name', 'Beispiel'], ['user.email', 'beispiel@example.invalid']] as const) git(project, 'config', name, value);
  write('README.md', 'Bahnhof\n'); git(project, 'add', '-A'); git(project, 'commit', '-qm', 'Anfang');
  const scope = cloud ?? { projectId: store.createProject({ name: 'Bahnhof', path: project }).id };
  const commits: [root: string, before: string, after: string][] = [];
  const open = () => new CreationService({ store, remote, owner: async () => null, raster: async (svg, side) => Buffer.from(`png ${side} ${svg.length}`), committed: (...commit) => { commits.push(commit); } });
  let service = open();
  const call = (input: object): Promise<CreationsView> => service.handle({ ...scope, ...input } as never), read = () => call({ action: 'read' });
  const plan = async (creationId: string, more: { path?: string; format?: CreationFormat } = {}) => (await call({ action: 'planCopy', creationId, format: 'file', ...more })).plan!;
  return { root, app, project, scope, at, write, call, read, plan, commits, get store() { return store; }, get service() { return service; },
    names: (folder = project): string[] => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile() && !join(entry.parentPath, '').includes('.git')).map(entry => entry.name).sort(),
    text: (path: string) => readFileSync(at(path), 'utf8'), git: (...args: string[]) => git(project, ...args),
    /** The person chooses a file from somewhere else on the computer. */
    async add(name: string, content: string | Buffer, more: object = {}) {
      const path = join(root, name);
      writeFileSync(path, content);
      return (await service.addFile({ ...scope, ...more } as never, path)).creationId;
    },
    async put(creationId: string, more: { path?: string; format?: CreationFormat; replace?: true; commit?: true } = {}) {
      const { path, token, format } = await plan(creationId, more);
      return (await call({ action: 'putCopy', creationId, format, path, token, confirmed: true, ...(more.replace && { replace: true }), ...(more.commit && { commit: true }) })).plan!;
    },
    copies: async () => ((await read()).copies ?? []).map(({ path, creationId, number, state, undo }: ProjectCopy) => [path, creationId, number, state, undo]),
    card: (title: string) => store.createCard({ projectId: scope.projectId, columnId: store.snapshot(scope.projectId).columns[0]!.id, title }).id,
    restart() { service.dispose(); store.close(); store = new StudioStore(file); service = open(); } };
}

/** The owner and a member who may start agents, each at a computer of their own, with a real team server between them. */
async function together() {
  const server = await teamCardFixture(), { projectId, owner, editor } = server, { workspaceId } = server.scope;
  setTeamCapabilityGrant(server.store.db, owner.credential, projectId, editor.member.id, 'start_agent', true);
  const at = (who: { credential: string; member: { id: string } }) => {
    const client = server.client(who as never), line = { asked: [] as string[], down: false };
    /** Everything that leaves the computer. */
    const over = <T>(words: object, ask: () => Promise<T>): Promise<T> => { line.asked.push(JSON.stringify(words)); return line.down ? Promise.reject(new Error('Offline')) : ask(); };
    const f = computer({ teamStyle: place => over(place, () => client.teamStyle(place)), teamCreations: (place, request) => over(request, () => client.teamCreations(place, request)) }, { projectId, team: { workspaceId, expectedMemberId: who.member.id } });
    return Object.assign(f, { line, choose: (path: string) => new TeamMemberDevice(f.store.db).setCheckout(workspaceId, projectId, who.member.id, path) });
  };
  return { server, cardId: server.card.id, boss: at({ member: owner.owner, credential: owner.credential }), mika: at(editor) };
}

it('puts only the version that was worked on by hand into the project and keeps the other models as drafts', async () => {
  const f = computer(), cardId = f.card('Wagen einrichten');
  const [lamp, seat, door] = [await f.add('Lampe.rbxmx', model('Lampe')), await f.add('Sitz.rbxmx', model('Sitz')), await f.add('Tür.rbxmx', model('Tür'))];
  await f.call({ action: 'hangCreation', creationId: lamp, cardId, on: true });
  // An agent left something in its place and said where.
  changeNeeds(f.store, f.scope.projectId, { action: 'reportNeeds', cardId, found: [{ kind: 'model', name: 'Lampe', place: 'assets/modelle/lampe.rbxmx, Zeile 3' }], built: [] });
  f.write('assets/modelle/lampe.rbxmx', model('Platzhalter'));
  f.git('add', '-A'); f.git('commit', '-qm', 'Platzhalter');
  const brighter = await f.add('Lampe hell.rbxmx', model('Lampe, heller'), { versionOf: lamp, kind: 'model' });
  expect((await f.read()).collection.map(({ id, name, version, cards }) => [id, name, version?.number, cards])).toEqual([[lamp, 'Lampe', 1, [cardId]], [seat, 'Sitz', undefined, []], [door, 'Tür', undefined, []], [brighter, 'Lampe', 2, []]]);

  const look = await f.call({ action: 'planCopy', creationId: brighter, format: 'file' });
  expect(look.plan).toMatchObject({ path: 'assets/modelle/lampe.rbxmx', step: 'replace', from: 'card', cardId, git: { branch: 'main' }, there: { size: model('Platzhalter').length } });
  expect(look.plan).not.toHaveProperty('was');
  expect(look.places).toEqual(expect.arrayContaining(['', 'assets', 'assets/modelle']));
  // Until here it was only a look.
  expect([f.text('assets/modelle/lampe.rbxmx'), f.git('status', '--porcelain'), await f.copies()]).toEqual([model('Platzhalter'), '', []]);
  await expect(f.put(brighter)).rejects.toThrow(COPY_OTHER);

  expect(await f.put(brighter, { replace: true, commit: true })).toMatchObject({ step: 'same', was: { creationId: brighter, number: 2 }, git: { branch: 'main', saved: true } });
  expect([f.text('assets/modelle/lampe.rbxmx'), f.git('show', '--name-status', '--format=%s', 'HEAD')]).toEqual([model('Lampe, heller'), 'Update assets/modelle/lampe.rbxmx\n\nM\tassets/modelle/lampe.rbxmx']);
  const commits = f.git('rev-list', '--count', 'HEAD');
  // Once more changes nothing and makes no second one.
  expect((await f.put(brighter, { commit: true })).step).toBe('same');
  expect([f.git('rev-list', '--count', 'HEAD'), f.names()]).toEqual([commits, ['README.md', 'lampe.rbxmx']]);
  f.restart();
  const view = await f.read();
  expect(view.copies).toEqual([{ path: 'assets/modelle/lampe.rbxmx', creationId: brighter, number: 2, format: 'file', at: expect.any(String), state: 'same', undo: 'restore', keeps: true }]);
  // The card still has the version that was chosen for it, and nothing was taken away.
  expect(view.collection.map(({ id, cards }) => [id, cards])).toEqual([[lamp, [cardId]], [seat, []], [door, []], [brighter, []]]);
  expect((await f.service.file({ ...f.scope, creationId: lamp, format: 'file' })).bytes.toString()).toBe(model('Lampe'));
});

it('takes the place of a placeholder in its own format until somebody chooses another one', async () => {
  const f = computer(), cardId = f.card('Bahnsteig'), clock = await f.add('Uhr.svg', drawing(20)), path = 'assets/icons/platzhalter.svg';
  const look = async (more: object = {}) => (await f.call({ action: 'planCopy', creationId: clock, format: 'png', ...more })).plan!;
  await f.call({ action: 'hangCreation', creationId: clock, cardId, on: true });
  changeNeeds(f.store, f.scope.projectId, { action: 'reportNeeds', cardId, found: [{ kind: 'icon', name: 'Uhr', place: `${path}, Zeile 3` }], built: [] });
  // Without the placeholder there is nothing to go by.
  expect(await look({ anyFormat: true })).toMatchObject({ format: 'png', step: 'new' });
  f.write(path, drawing(4));
  const { format, token, ...plan } = await look({ anyFormat: true });
  expect([format, plan]).toMatchObject(['svg', { path, step: 'replace', from: 'card', cardId }]);
  expect(await look()).toMatchObject({ path: 'assets/icons/uhr.png', format: 'png', step: 'new', from: 'card', cardId });
  await f.call({ action: 'putCopy', creationId: clock, format, path, token, confirmed: true, replace: true });
  expect([f.text(path).includes("r='20'"), f.names(), await f.copies()]).toEqual([true, ['README.md', 'platzhalter.svg'], [[path, clock, undefined, 'same', 'restore']]]);
});

it('writes nothing when the person only looks, and stops when the place changed in the meantime', async () => {
  const f = computer(), seat = await f.add('Sitz.rbxmx', model('Sitz')), before = f.names();
  const { path, token } = await f.plan(seat);
  expect(path).toBe('assets/sitz.rbxmx');
  f.restart();
  expect([f.names(), existsSync(f.at('assets')), await f.copies()]).toEqual([before, false, []]);
  const put = (more: object) => f.call({ action: 'putCopy', creationId: seat, format: 'file', path, token, confirmed: true, ...more });
  await expect(put({ confirmed: undefined })).rejects.toThrow('Ungültige Sammlung.');
  f.write(path, 'von jemand anderem');
  await expect(put({})).rejects.toThrow(COPY_MOVED);
  await expect(put({ replace: true })).rejects.toThrow(COPY_MOVED);
  expect([f.text(path), await f.copies()]).toEqual(['von jemand anderem', []]);
  // Next to it there is room for both.
  expect((await f.plan(seat)).path).toBe('assets/sitz-2.rbxmx');
});

it('brings back what was there, but not over the work of somebody else', async () => {
  const f = computer(), seat = await f.add('Sitz.rbxmx', model('Sitz')), softer = await f.add('Sitz weich.rbxmx', model('Sitz, weicher'), { versionOf: seat, kind: 'model' }), path = 'modelle/sitz.rbxmx';
  f.write(path, model('Bank'));
  await f.put(softer, { path, replace: true });
  await f.put(seat, { path });
  expect([f.text(path), await f.copies()]).toEqual([model('Sitz'), [[path, seat, 1, 'same', 'restore']]]);
  f.restart();
  // However many versions came in between, the way leads back to the file of the person.
  await f.call({ action: 'undoCopy', path });
  expect([f.text(path), await f.copies()]).toEqual([model('Bank'), []]);
  await expect(f.call({ action: 'undoCopy', path })).rejects.toThrow(COPY_NO_WAY_BACK);
  await f.put(seat, { path, replace: true });
  f.write(path, model('Sitz mit Lehne'));
  await expect(f.call({ action: 'undoCopy', path })).rejects.toThrow(COPY_EDITED);
  expect(f.text(path)).toBe(model('Sitz mit Lehne'));
  // Once nothing lies there any more nothing can get lost, so it can still come back.
  rmSync(f.at(path));
  expect(await f.copies()).toEqual([[path, seat, 1, 'gone', 'restore']]);
  await f.call({ action: 'undoCopy', path });
  expect([f.text(path), await f.copies()]).toEqual([model('Bank'), []]);
  // One that came as a new file is not made again. The person takes it off the list.
  await f.put(softer, { path: 'neu/sitz.rbxmx' });
  rmSync(f.at('neu/sitz.rbxmx'));
  expect(await f.copies()).toEqual([['neu/sitz.rbxmx', softer, 2, 'gone', undefined]]);
  expect((await f.call({ action: 'forgetCopy', path: 'neu/sitz.rbxmx' })).copies).toBeUndefined();
  expect(existsSync(f.at('neu/sitz.rbxmx'))).toBe(false);
});

it('uploads what was saved in Git here like an adoption, and never holds up the next one', async () => {
  const f = computer(), sign = await f.add('Schild.png', png('Schild')), path = 'assets/schild.png', server = join(f.root, 'server.git');
  git(f.root, 'clone', '-q', '--bare', f.project, server);
  f.git('remote', 'add', 'origin', server); f.git('fetch', '-q', 'origin'); f.git('branch', '-q', '--set-upstream-to=origin/main');
  const uploads = new GitUploads(f.store, () => {});
  onTestFinished(() => uploads.stop());
  await uploads.set(f.project, true, (await uploads.view(f.project)).target!.place);
  const uploaded = async () => {
    const [root, before, after] = f.commits.at(-1)!;
    uploads.note(root, before, after);
    await uploads.settled(f.project);
    const { problem, waiting } = await uploads.view(f.project);
    return [git(server, 'rev-parse', 'main') === f.git('rev-parse', 'HEAD'), problem, waiting];
  };
  // Without a commit there is nothing to say.
  await f.put(sign, { path });
  expect(f.commits).toEqual([]);
  await f.put(sign, { path, commit: true });
  expect([f.commits.length, await uploaded()]).toEqual([1, [true, null, false]]);
  // Taking it out again is a commit as well.
  await f.call({ action: 'undoCopy', path });
  expect([f.commits.length, await uploaded(), f.git('ls-files')]).toEqual([2, [true, null, false], 'README.md']);
});

it('says when Git goes on with a version that the person took out again', async () => {
  const f = computer(), sign = await f.add('Schild.png', png('Schild')), path = 'assets/schild.png';
  // Their own file was never in a commit, so it does not get into one by this either.
  f.write(path, png('Eigenes'));
  await f.put(sign, { path, replace: true, commit: true });
  const back = await f.call({ action: 'undoCopy', path });
  expect([back.stays, f.git('show', 'HEAD:' + path).includes('Schild'), readFileSync(f.at(path)).equals(png('Eigenes'))]).toEqual([true, true, true]);
  expect(await f.read()).not.toHaveProperty('stays');
  await f.put(sign, { path: 'assets/tafel.png', commit: true });
  expect(await f.call({ action: 'undoCopy', path: 'assets/tafel.png' })).not.toHaveProperty('stays');
});

it('tells the agent of a card where a version already lies, so that no second file comes', async () => {
  const f = computer(), cardId = f.card('Bahnsteig'), sign = await f.add('Schild.png', png('Schild')), path = 'assets/schild.png';
  const told = () => /If “(.+?)” exists in the project, (.+?)[:.]/.exec(startCardCreations(f.store, { id: cardId, projectId: f.scope.projectId }, 'codex', { look: true }).part!.text)?.slice(1);
  await f.call({ action: 'hangCreation', creationId: sign, cardId, on: true });
  expect(told()).toBeUndefined();
  await f.put(sign);
  expect(told()).toEqual([path, 'that is this file already']);
  f.write(path, png('Schild mit Uhr'));
  expect(told()).toEqual([path, 'somebody changed it there by hand']);
  // Now the next version lies there, and the card still has the first one.
  await f.call({ action: 'takeCopy', path });
  expect(told()).toEqual([path, 'that is another version of it']);
  rmSync(f.at(path));
  expect(told()).toBeUndefined();
});

it('makes the next version of a file that somebody changed in the project', async () => {
  const f = computer(), cardId = f.card('Bahnsteig'), sign = await f.add('Schild.png', png('Schild')), path = 'assets/schild.png';
  await f.call({ action: 'hangCreation', creationId: sign, cardId, on: true });
  await f.put(sign);
  await expect(f.call({ action: 'takeCopy', path })).rejects.toThrow(COPY_MOVED);
  f.write(path, png('Schild mit Uhr'));
  expect(await f.copies()).toEqual([[path, sign, undefined, 'changed', undefined]]);
  const view = await f.call({ action: 'takeCopy', path }), next = view.copies![0]!.creationId;
  expect(view.collection.map(({ id, name, version, cards }) => [id, name, version!.number, cards])).toEqual([[sign, 'Schild', 1, [cardId]], [next, 'Schild', 2, []]]);
  expect(view.copies).toMatchObject([{ path, creationId: next, number: 2, state: 'same' }]);
  f.restart();
  expect((await f.service.file({ ...f.scope, creationId: next, format: 'file' })).bytes).toEqual(png('Schild mit Uhr'));
  expect((await f.service.file({ ...f.scope, creationId: sign, format: 'file' })).bytes).toEqual(png('Schild'));
  // Going back to the first one shows both pictures before anything happens.
  expect(await f.plan(sign, { path })).toMatchObject({ step: 'update', was: { creationId: next, number: 2 }, there: { type: 'image/png', bytes: png('Schild mit Uhr') } });
  // Something that is no picture any more does not become one.
  f.write(path, 'kaputt');
  await expect(f.call({ action: 'takeCopy', path })).rejects.toThrow('Der Inhalt passt nicht zur Endung der Datei.');
  expect([(await f.read()).collection.length, f.text(path)]).toEqual([2, 'kaputt']);
});

it('never makes a second version of the same file', async () => {
  const f = computer(), sign = await f.add('Schild.png', png('Schild')), path = 'assets/schild.png';
  await f.put(sign);
  f.write(path, png('Schild mit Uhr'));
  // The person takes the file from the project in as their own one, and then the button at the place as well.
  const next = await f.add('Schild mit Uhr.png', png('Schild mit Uhr'), { versionOf: sign });
  expect(await f.copies()).toEqual([[path, sign, undefined, 'changed', undefined]]);
  const view = await f.call({ action: 'takeCopy', path });
  expect([view.collection.map(({ id }) => id), view.copies]).toEqual([[next], [expect.objectContaining({ path, creationId: next, number: 2, state: 'same' })]]);
  await expect(f.add('Noch einmal.png', png('Schild mit Uhr'), { versionOf: next })).rejects.toThrow(VERSION_SAME);
  // The earlier one may come back as a new version. That changes something.
  expect((await f.read()).collection.find(({ id }) => id === next)).toBeDefined();
  const third = await f.add('Schild wieder.png', png('Schild'), { versionOf: next }), star = await f.add('Stern.svg', drawing(20));
  expect((await f.read()).collection.find(({ id }) => id === third)!.version!.number).toBe(3);
  await expect(f.add('Stern 2.svg', drawing(20), { versionOf: star })).rejects.toThrow(VERSION_SAME);
  await f.put(star, { format: 'svg' });
  f.write('assets/stern.svg', drawing(28));
  const moon = await f.add('Stern 3.svg', drawing(28), { versionOf: star });
  expect((await f.call({ action: 'takeCopy', path: 'assets/stern.svg' })).copies!.find(copy => copy.path === 'assets/stern.svg')).toMatchObject({ creationId: moon, number: 2, state: 'same' });
  expect((await f.read()).collection).toHaveLength(2);
});

it('draws an icon as the file that is asked for, and takes only a drawing back', async () => {
  const f = computer(), star = await f.add('Stern.svg', drawing(20)), svg = await f.put(star, { format: 'svg' }), picture = await f.put(star, { format: 'png' });
  expect([svg.path, picture.path]).toEqual(['assets/stern.svg', 'assets/stern.png']);
  expect(await f.copies()).toEqual([['assets/stern.png', star, undefined, 'same', 'remove'], ['assets/stern.svg', star, undefined, 'same', 'remove']]);
  await expect(f.plan(star, { format: 'glb' })).rejects.toThrow();
  await expect(f.plan(star, { format: 'file' })).rejects.toThrow();
  // Git may write other line ends. That is no change.
  f.write('assets/stern.svg', f.text('assets/stern.svg').replaceAll('\n', '\r\n'));
  expect((await f.copies())[1]![3]).toBe('same');
  f.write('assets/stern.svg', drawing(28)); f.write('assets/stern.png', 'anders gemalt');
  const next = (await f.call({ action: 'takeCopy', path: 'assets/stern.svg' })).collection.at(-1)!;
  expect(next).toMatchObject({ kind: 'icon', name: 'Stern', version: { number: 2 } });
  expect(next.svg).toContain("r='28'");
  await expect(f.call({ action: 'takeCopy', path: 'assets/stern.png' })).rejects.toThrow(OTHER_KIND);
});

it('takes a file of the person as the next version only for the same kind of thing', async () => {
  const f = computer(), star = await f.add('Stern.svg', drawing(20)), sign = await f.add('Schild.png', png('Schild')), bell = await f.add('Glocke.mp3', 'ID3 Glocke');
  for (const [creationId, name, content] of [[star, 'Stern.png', png('Stern')], [sign, 'Schild.svg', drawing(10)], [sign, 'Schild.rbxmx', model('Schild')], [bell, 'Glocke 2.mp3', 'ID3 Glocke 2']] as const)
    await expect(f.add(name, content, { versionOf: creationId })).rejects.toThrow(OTHER_KIND);
  await expect(f.add('Schild neu.png', 'kein Bild', { versionOf: sign })).rejects.toThrow('Der Inhalt passt nicht zur Endung der Datei.');
  expect((await f.read()).collection).toHaveLength(3);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('Schild')]), next = await f.add('Foto.jpg', jpeg, { versionOf: sign });
  expect((await f.read()).collection.at(-1)).toMatchObject({ id: next, name: 'Schild', version: { number: 2 }, here: true, file: { file: 'Foto.jpg' } });
  // Only the latest one can be followed.
  await expect(f.add('Schild 3.png', png('3'), { versionOf: sign })).rejects.toThrow(VERSION_CHANGED);
  await expect(f.add('Schild 4.png', png('4'), { versionOf: randomUUID() })).rejects.toThrow(VERSION_CHANGED);
});

it('keeps the file in the project when its creation is removed, and says nothing about it any more', async () => {
  const f = computer(), seat = await f.add('Sitz.rbxmx', model('Sitz')), softer = await f.add('Sitz weich.rbxmx', model('Sitz, weicher'), { versionOf: seat, kind: 'model' });
  await f.put(seat, { path: 'a/sitz.rbxmx' });
  await f.put(softer, { path: 'b/sitz.rbxmx' });
  expect((await f.copies()).map(([path]) => path).sort()).toEqual(['a/sitz.rbxmx', 'b/sitz.rbxmx']);
  await f.call({ action: 'removeCreation', creationId: softer });
  expect((await f.copies()).map(([path]) => path)).toEqual((await f.read()).collection.length ? ['a/sitz.rbxmx'] : []);
  for (const { id } of (await f.read()).collection) await f.call({ action: 'removeCreation', creationId: id });
  expect(await f.copies()).toEqual([]);
  expect([f.text('a/sitz.rbxmx'), f.text('b/sitz.rbxmx')]).toEqual([model('Sitz'), model('Sitz, weicher')]);
});

it('waits for the project, and for somebody who has to look first', async () => {
  const f = computer(), seat = await f.add('Sitz.rbxmx', model('Sitz'));
  setProjectRunPause(f.store, { projectId: f.scope.projectId, paused: true });
  await expect(f.plan(seat)).rejects.toThrow(PROJECT_PAUSE_MESSAGE);
  setProjectRunPause(f.store, { projectId: f.scope.projectId, paused: false });
  const { path, token } = await f.plan(seat);
  setProjectRunPause(f.store, { projectId: f.scope.projectId, paused: true });
  await expect(f.call({ action: 'putCopy', creationId: seat, format: 'file', path, token, confirmed: true })).rejects.toThrow(PROJECT_PAUSE_MESSAGE);
  expect(f.names()).toEqual(['README.md']);
  setProjectRunPause(f.store, { projectId: f.scope.projectId, paused: false });
  rmSync(f.project, { recursive: true });
  await expect(f.plan(seat)).rejects.toThrow('Der Projektordner ist gerade nicht erreichbar.');
});

it('leaves it to the agents of a team to bring a version into the shared project', async () => {
  const { boss, mika, cardId } = await together();
  const lamp = await mika.add('Lampe.rbxmx', model('Lampe')), brighter = await mika.add('Lampe hell.rbxmx', model('Lampe, heller'), { versionOf: lamp, kind: 'model' });
  const [seat, door] = [await mika.add('Sitz.rbxmx', model('Sitz')), await mika.add('Tür.rbxmx', model('Tür'))];
  await mika.call({ action: 'hangCreation', creationId: brighter, cardId, on: true });
  await expect(mika.plan(brighter)).rejects.toThrow(COPY_NO_FOLDER);
  // A copy that Branchloom made for the agents has to stay as it is.
  const kept = join(mika.app, 'team-agent-checkouts', 'eins');
  mkdirSync(kept, { recursive: true }); mika.choose(kept);
  await expect(mika.plan(brighter)).rejects.toThrow(KEPT_CLEAN);
  expect(readdirSync(kept)).toEqual([]);
  mika.choose(mika.project);
  const look = await mika.plan(brighter);
  expect(look).toMatchObject({ path: 'assets/lampe.rbxmx', step: 'new' });
  expect(look).not.toHaveProperty('git');
  const head = mika.git('rev-parse', 'HEAD');
  // Nobody decides for the team over this way, not even with a request that asks for it.
  expect(await mika.put(brighter, { commit: true })).toMatchObject({ step: 'same', was: { creationId: brighter, number: 2 } });
  expect([mika.git('rev-parse', 'HEAD'), mika.git('status', '--porcelain', '-uall'), mika.text('assets/lampe.rbxmx')]).toEqual([head, '?? assets/lampe.rbxmx', model('Lampe, heller')]);
  expect((await mika.put(brighter)).step).toBe('same');
  expect(mika.names()).toEqual(['README.md', 'lampe.rbxmx']);
  mika.restart();
  const view = await mika.read();
  expect(view.copies).toMatchObject([{ path: 'assets/lampe.rbxmx', creationId: brighter, number: 2, state: 'same', undo: 'remove' }]);
  expect([...view.collection, ...view.past!].map(({ id, cards }) => [id, cards]).sort()).toEqual([[lamp, []], [brighter, [cardId]], [seat, []], [door, []]].sort());
  // Where it lies is nobody else's business. The file itself is only on the computer of the member.
  boss.choose(boss.project);
  const other = await boss.read();
  expect(other).not.toHaveProperty('copies');
  expect(JSON.stringify(other)).not.toContain('assets/');
  await expect(boss.plan(brighter)).rejects.toThrow('Die Datei liegt auf einem anderen Computer.');
});

it('gives a member their own file back without the team, which never hears about the folder', async () => {
  const { server, mika } = await together(), lamp = await mika.add('Lampe.rbxmx', model('Lampe')), path = 'modelle/lampe.rbxmx';
  mika.choose(mika.project);
  mika.write(path, model('Bank'));
  const { token } = await mika.plan(lamp, { path });
  await mika.put(lamp, { path, replace: true });
  mika.line.down = true;
  await expect(mika.plan(lamp, { path })).rejects.toThrow('Offline');
  const view = await mika.call({ action: 'undoCopy', path });
  expect([mika.text(path), view.copies, view.collection.length]).toEqual([model('Bank'), undefined, 1]);
  mika.line.down = false;
  // The same goes for somebody who may not change anything there any more.
  await mika.put(lamp, { path, replace: true });
  setTeamCapabilityGrant(server.store.db, server.owner.credential, server.projectId, server.editor.member.id, 'start_agent', false);
  await expect(mika.plan(lamp, { path })).rejects.toThrow(CREATION_DENIED);
  await mika.call({ action: 'undoCopy', path });
  expect([mika.text(path), await mika.copies()]).toEqual([model('Bank'), []]);
  // After the app was closed nobody knows the collection, and still there is a way to the file.
  setTeamCapabilityGrant(server.store.db, server.owner.credential, server.projectId, server.editor.member.id, 'start_agent', true);
  await mika.put(lamp, { path, replace: true });
  mika.restart(); mika.line.down = true;
  await expect(mika.read()).rejects.toThrow('Offline');
  expect(await mika.call({ action: 'listCopies' })).toEqual({ projectId: server.projectId, may: false, paused: false, collection: [], needs: [], rounds: [], alone: true,
    copies: [expect.objectContaining({ path, state: 'same', undo: 'restore', keeps: true })] });
  const { name, bytes } = await mika.service.file({ ...mika.scope, original: path });
  expect([name, bytes.toString()]).toEqual(['lampe.rbxmx', model('Bank')]);
  // Somebody worked on it, so it stays there. Their own file can still be saved somewhere else.
  mika.write(path, model('Lampe, bearbeitet'));
  await expect(mika.call({ action: 'undoCopy', path })).rejects.toThrow(COPY_EDITED);
  expect((await mika.service.file({ ...mika.scope, original: path })).bytes.toString()).toBe(model('Bank'));
  rmSync(mika.at(path));
  expect(await mika.call({ action: 'undoCopy', path })).toEqual({ projectId: server.projectId, may: false, paused: false, collection: [], needs: [], rounds: [], alone: true });
  expect(mika.text(path)).toBe(model('Bank'));
  await expect(mika.service.file({ ...mika.scope, original: path })).rejects.toThrow(COPY_NO_WAY_BACK);
  const said = mika.line.asked.join('\n');
  expect(said).toContain('Lampe');
  for (const secret of ['modelle', token, 'Copy', JSON.stringify(mika.root).slice(1, -1), 'Bahnhof']) expect(said).not.toContain(secret);
});

it('checks the rights of a member again right before it writes', async () => {
  const { server, boss, mika } = await together(), star = await mika.add('Stern.svg', drawing(20));
  for (const who of [boss, mika]) who.choose(who.project);
  const { path, token } = await mika.plan(star, { format: 'svg' }), put = () => mika.call({ action: 'putCopy', creationId: star, format: 'svg', path, token, confirmed: true });
  setTeamCapabilityGrant(server.store.db, server.owner.credential, server.projectId, server.editor.member.id, 'start_agent', false);
  await expect(put()).rejects.toThrow(CREATION_DENIED);
  await expect(mika.plan(star, { format: 'svg' })).rejects.toThrow(CREATION_DENIED);
  expect(mika.names()).toEqual(['README.md']);
  setTeamCapabilityGrant(server.store.db, server.owner.credential, server.projectId, server.editor.member.id, 'start_agent', true);
  // From now on somebody has to look at every icon first.
  await boss.call({ action: 'setChecks', kinds: ['icon'], people: [] });
  const checked = await mika.add('Mond.svg', drawing(12));
  for (const who of [mika, boss]) await expect(who.plan(checked, { format: 'svg' })).rejects.toThrow(UNSEEN);
  await expect(mika.add('Mond 2.svg', drawing(14), { versionOf: checked })).rejects.toThrow(UNSEEN);
  await boss.call({ action: 'passCreation', creationId: checked });
  expect((await mika.put(checked, { format: 'svg' })).path).toBe('assets/mond.svg');
  // A colleague has the drawing as well, and a folder of their own.
  expect((await boss.put(checked, { format: 'svg' })).path).toBe('assets/mond.svg');
  expect(boss.text('assets/mond.svg')).toBe(mika.text('assets/mond.svg'));
  // Only whoever made it goes on with it.
  boss.write('assets/mond.svg', drawing(16));
  const taken = boss.call({ action: 'takeCopy', path: 'assets/mond.svg' });
  if ((await boss.read()).collection.find(({ id }) => id === checked)!.mine) await expect(taken).resolves.toBeDefined(); else await expect(taken).rejects.toThrow(CREATION_DENIED);
});

it('says that an older team server cannot keep another version', async () => {
  const seat = randomUUID(), file = { file: 'Sitz.rbxmx', size: 1, sha256: '0'.repeat(64) }, asked: string[] = [];
  const f = computer({ teamStyle: async (place: object) => ({ ...place, projectName: 'Bahnhof', paused: false, approved: null, creations: true }),
    teamCreations: async (_: object, { action }: { action: string }) => { asked.push(action); return { may: true, items: [{ id: seat, kind: 'model', name: 'Sitz', file, cards: [], mine: true }], pictures: [], needs: [] }; } } as never,
  { projectId: randomUUID(), team: { workspaceId: randomUUID(), expectedMemberId: randomUUID() } });
  await expect(f.add('Sitz weich.rbxmx', model('Sitz'), { versionOf: seat, kind: 'model' })).rejects.toThrow(VERSION_UNSUPPORTED);
  expect(new Set(asked)).toEqual(new Set(['creations']));
});
