import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { ownSkills, projectSkills, savedSkillCatalog, savedSkillText, saveSkillText } from '../../src/main/agent-skills';
import { builtInSkillCatalog } from '../../src/main/skill-catalog-data';
import { SkillService } from '../../src/main/skill-service';
import { StudioStore } from '../../src/main/store';
import { mayShareSkill, readSkillCatalog, skillKey, type SkillFailure, type SkillLibraryRequest, type SkillPreview, type SkillScope } from '../../src/shared/skill-library';
import { CATALOG, catalogOf, github, guide, MIT, words } from './skill-github';

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'skill-service-')), file = join(root, 'studio.sqlite');
  let store = new StudioStore(file), now = Date.UTC(2026, 11, 25);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const web = github();
  web.publish('example/skills', { 'LICENSE': MIT, 'skills/keyboard/SKILL.md': guide('keyboard', 'Use when building forms.'), 'skills/keyboard/references/focus.md': '# Focus\n', 'skills/keyboard/scripts/run.sh': 'echo hi\n' });
  const member = '5a0c0f6e-1111-4111-8111-111111111111', workspace = '5a0c0f6e-2222-4222-8222-222222222222';
  const opened = vi.fn(async (_url: string) => undefined);
  const make = () => new SkillService(store, { checkoutSession: async () => ({ memberId: member, fingerprint: 'x', assertCurrent: async () => undefined }) as never }, opened, web.load, CATALOG, () => now);
  let service = make();
  const scope: SkillScope = { projectId: store.createProject({ name: 'Shop', path: root }).id };
  const ask = async <T extends string>(request: SkillLibraryRequest, key: T) => {
    const answer = await service.handle(request) as Record<string, unknown>;
    if (!(key in answer)) throw Error(String(answer.error));
    return answer[key] as never;
  };
  const refresh = (value = true) => ask({ action: 'catalog', refresh: value }, 'catalog') as Promise<ReturnType<typeof savedSkillCatalog> & { failed: boolean }>;
  const preview = (source: Extract<SkillLibraryRequest, { action: 'preview' }>['source'], from: SkillScope | null = scope) => ask({ action: 'preview', scope: from, source }, 'preview') as Promise<SkillPreview>;
  return { web, scope, opened, team: { projectId: '5a0c0f6e-3333-4333-8333-333333333333', team: { workspaceId: workspace, expectedMemberId: member } } as SkillScope, ask, refresh, preview,
    get store() { return store; }, get service() { return service; }, later: (ms: number) => { now += ms; },
    install: async (...tickets: string[]) => ask({ action: 'install', scope, tickets }, 'skills') as Promise<{ title: string; state: string; description: string }[]>,
    restart: () => { store.close(); store = new StudioStore(file); service = make(); } };
}
const refused = (reason: SkillFailure) => reason;

describe('the catalogue', () => {
  it('ships complete, with open licences only', () => {
    const read = readSkillCatalog(JSON.parse(JSON.stringify(builtInSkillCatalog)))!;
    expect(read.skipped).toBe(0);
    expect(read.catalog).toEqual(builtInSkillCatalog);
    expect(builtInSkillCatalog.skills.length).toBeGreaterThan(40);
    expect(builtInSkillCatalog.skills.every(mayShareSkill)).toBe(true);
    for (const topic of ['design', 'security', 'quality', 'code', 'roblox']) expect(builtInSkillCatalog.skills.some(skill => skill.topic === topic)).toBe(true);
  });

  it('leaves out what is not in order and keeps what a later version adds', () => {
    const { web } = setup(), good = web.entry('example/skills', 'skills/keyboard');
    const pack = { id: 'site', topic: 'design' as const, title: words('Site'), text: words('All of it.'), skills: [good.id], plugins: ['studio-models'],
      programs: [{ id: 'blender', name: 'Blender', url: 'https://www.blender.org/download/', required: true, text: words('Builds the models.') }] };
    const wrong = [{ ...good, id: 'a', path: 'x', revision: 'main' }, { ...good, id: 'b', path: 'y', license: null }, { ...good, id: 'c', path: 'z', text: { de: 'Nur Deutsch' } },
      { ...good, id: 'd', path: '../up' }, { ...good, id: 'e' }, { ...good, path: 'other' }, { ...good, id: 'f', path: 'w', title: 'A\u202eB' }, null];
    const read = readSkillCatalog({ ...catalogOf(3, []), news: 'later', skills: [{ ...good, rating: 5 }, ...wrong],
      packs: [{ ...pack, results: ['model'] }, { ...pack, id: 'gap', skills: ['missing'] }, { ...pack, id: 'link', programs: [{ ...pack.programs[0], url: 'http://blender.org' }] },
        { ...pack, id: 'run', programs: [{ ...pack.programs[0], url: 'file:///usr/bin/blender' }] }],
      collections: [{ repository: 'example/skills', text: words('Examples.') }, { repository: 'https://example.com', text: words('No.') }],
      plugins: [{ id: 'night', version: '1.0.0', name: 'Night', text: words('Soon.') }, { id: 'night', version: 'soon', name: 'Night', text: words('Soon.') }] })!;
    expect(read.catalog.skills).toEqual([good]);
    expect(read.catalog.packs).toEqual([pack]);
    expect(read.catalog.collections).toHaveLength(1);
    expect(read.catalog.plugins).toHaveLength(1);
    expect(read.skipped).toBe(wrong.length + 3 + 1 + 1);
    for (const broken of [null, [], 'text', { format: 2 }, { ...catalogOf(1, []), number: 0 }, { ...catalogOf(1, []), skills: {} }, { ...catalogOf(1, []), withdrawn: { skills: ['x'], plugins: [] } },
      { ...catalogOf(1, []), withdrawn: { skills: [], plugins: ['studio-models'] } }]) expect(readSkillCatalog(broken)).toBeNull();
  });

  it('comes from the public collection, stays without a connection and never goes back', async () => {
    const f = setup(), entry = f.web.entry('example/skills', 'skills/keyboard');
    f.web.fail('network');
    expect(await f.refresh()).toMatchObject({ source: 'built-in', failed: true, checkedAt: null });
    f.web.fail(null);
    f.web.offer(catalogOf(5, [entry]));
    // Somebody who presses the button again gets an answer, a window that opens twice does not ask twice.
    expect(await f.refresh()).toMatchObject({ source: 'built-in', failed: true });
    f.later(6_000);
    expect(await f.refresh()).toMatchObject({ source: 'online', failed: false, catalog: { number: 5, skills: [entry] } });
    // At most once in ten minutes, however often somebody opens the window.
    const asked = f.web.calls.mock.calls.length;
    await f.refresh(); await f.refresh();
    expect(f.web.calls.mock.calls.length).toBe(asked);
    for (const [value, failed] of [[catalogOf(4, []), false], ['<html>', true]] as const) {
      f.later(11 * 60_000);
      f.web.offer(value);
      expect(await f.refresh()).toMatchObject({ source: 'online', failed, catalog: { number: 5, skills: [entry] } });
    }
    f.later(11 * 60_000);
    f.web.fail('network');
    expect(await f.refresh()).toMatchObject({ source: 'online', failed: true, catalog: { number: 5 } });
    f.restart();
    expect(await f.refresh(false)).toMatchObject({ source: 'online', catalog: { number: 5 } });
    // A version of the app that brings a newer one goes by that.
    f.web.fail(null);
    f.web.offer(catalogOf(1, []));
    f.store.db.prepare("DELETE FROM settings WHERE key = 'agent-skills/catalog'").run();
    f.later(11 * 60_000);
    expect(await f.refresh()).toMatchObject({ source: 'built-in', catalog: { number: builtInSkillCatalog.number, skills: builtInSkillCatalog.skills } });
  });

  it('may begin with a byte order mark', async () => {
    const f = setup(), entry = f.web.entry('example/skills', 'skills/keyboard');
    f.web.offer(`\ufeff${JSON.stringify(catalogOf(5, [entry]))}`);
    expect(await f.refresh()).toMatchObject({ source: 'online', failed: false, catalog: { number: 5, skills: [entry] } });
  });

  it('has nothing new as long as none lies there, and comes as soon as there is one', async () => {
    const f = setup();
    expect(await f.refresh()).toMatchObject({ source: 'built-in', failed: false, catalog: { number: builtInSkillCatalog.number } });
    f.later(11 * 60_000);
    f.web.offer(catalogOf(5, []));
    expect(await f.refresh()).toMatchObject({ source: 'online', failed: false, catalog: { number: 5 } });
    // Taken away again, the last known one stays. Any other answer is still a failure.
    f.later(11 * 60_000);
    f.web.offer(null);
    expect(await f.refresh()).toMatchObject({ source: 'online', failed: false, catalog: { number: 5 } });
    for (const how of ['network', 500, 403] as const) {
      f.later(11 * 60_000);
      f.web.fail(how);
      expect(await f.refresh()).toMatchObject({ source: 'online', failed: true, catalog: { number: 5 } });
    }
  });

  it('is read once a day even if nobody opens the library', async () => {
    const f = setup();
    f.web.offer(catalogOf(2, []));
    await f.service.daily(); await f.service.daily();
    expect(f.web.calls).toHaveBeenCalledTimes(1);
    f.later(25 * 60 * 60_000);
    await f.service.daily();
    expect(f.web.calls).toHaveBeenCalledTimes(2);
  });
});

describe('installing', () => {
  it('shows the text first and installs exactly that one', async () => {
    const f = setup();
    f.web.offer(catalogOf(5, [f.web.entry('example/skills', 'skills/keyboard')]));
    await f.refresh();
    const seen = await f.preview({ from: 'catalog', id: 'keyboard' });
    expect(seen).toMatchObject({ name: 'keyboard', description: 'Use when building forms.', files: [{ path: 'SKILL.md', text: expect.stringContaining('# keyboard') }, { path: 'references/focus.md', text: '# Focus\n' }] });
    expect(ownSkills(f.store.db, f.scope)).toEqual([]);
    expect(await f.install(seen.ticket)).toMatchObject([{ title: 'keyboard', state: 'ready', description: 'Use when building forms.' }]);
    expect(savedSkillText(f.store.db, seen.skill.digest)).toEqual(seen.files);
    // A ticket counts once.
    await expect(f.install(seen.ticket)).rejects.toThrow(refused('changed'));
    f.web.fail('network');
    f.restart();
    expect(projectSkills(f.store.db, f.scope)).toMatchObject([{ title: 'keyboard', state: 'ready' }]);
    expect(await f.preview({ from: 'project', key: skillKey(seen.skill) })).toMatchObject({ files: seen.files });
    expect(await f.ask({ action: 'remove', scope: f.scope, key: skillKey(seen.skill) }, 'skills')).toEqual([]);
    expect(projectSkills(f.store.db, f.scope)).toEqual([]);
  });

  it('takes a file with a byte order mark as it is, here and on the device of a colleague', async () => {
    const files = { 'LICENSE': MIT, 'skills/keyboard/SKILL.md': `\ufeff${guide('keyboard', 'Use when building forms.')}`, 'skills/keyboard/rules.md': '\ufeffFocus first.\r\n' };
    const f = setup(), colleague = setup();
    for (const { web } of [f, colleague]) web.publish('example/skills', files);
    const { revision } = f.web.pin('example/skills', 'skills/keyboard');
    const seen = await f.preview({ from: 'repository', repository: 'example/skills', revision, path: 'skills/keyboard' });
    expect(seen).toMatchObject({ name: 'keyboard', description: 'Use when building forms.' });
    expect(await f.install(seen.ticket)).toMatchObject([{ state: 'ready', description: 'Use when building forms.' }]);
    await expect(colleague.service.follow(colleague.team, [seen.skill]).loaded).resolves.toEqual([true]);
    for (const { store } of [f, colleague]) expect(savedSkillText(store.db, seen.skill.digest)).toEqual([
      { path: 'SKILL.md', text: files['skills/keyboard/SKILL.md'] }, { path: 'rules.md', text: files['skills/keyboard/rules.md'] }]);
    expect(projectSkills(colleague.store.db, colleague.team)).toMatchObject([{ state: 'ready', description: 'Use when building forms.' }]);
  });

  it('goes on without a skill it cannot save, and has it as soon as that works again', async () => {
    const f = setup();
    f.web.publish('example/other', { 'LICENSE': MIT, 'skills/contrast/SKILL.md': guide('contrast', 'Use for colours.') });
    // One was already looked at and lies ready, the other one still has to be loaded.
    const { skill } = await f.preview({ from: 'repository', ...f.web.pin('example/skills', 'skills/keyboard') }), list = [skill, f.web.pin('example/other', 'skills/contrast')];
    f.store.db.exec("CREATE TRIGGER full BEFORE INSERT ON agent_skill_texts BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    const { skills, loaded } = f.service.follow(f.team, list);
    expect(skills.map(item => item.state)).toEqual(['missing', 'missing']);
    await expect(loaded).resolves.toEqual([false, false]);
    await expect(f.service.prepare(f.team)).resolves.toBeUndefined();
    f.store.db.exec('DROP TRIGGER full');
    await expect(f.service.follow(f.team, list).loaded).resolves.toEqual([true, true]);
    expect(projectSkills(f.store.db, f.team).map(item => item.state)).toEqual(['ready', 'ready']);
  });

  it('installs nothing when the text is not the one from the catalogue', async () => {
    const f = setup(), entry = f.web.entry('example/skills', 'skills/keyboard');
    f.web.offer(catalogOf(5, [{ ...entry, digest: 'f'.repeat(64) }]));
    await f.refresh();
    await expect(f.preview({ from: 'catalog', id: 'keyboard' })).rejects.toThrow(refused('changed'));
    expect(() => saveSkillText(f.store.db, 'f'.repeat(64), [{ path: 'SKILL.md', text: 'Something else' }])).toThrow('digest');
    expect(f.store.db.prepare('SELECT count(*) FROM agent_skill_texts').pluck().get()).toBe(0);
    await expect(f.install('made-up')).rejects.toThrow(refused('changed'));
  });

  it('keeps a ticket to its project and its time', async () => {
    const f = setup();
    f.web.offer(catalogOf(5, [f.web.entry('example/skills', 'skills/keyboard')]));
    await f.refresh();
    const other = await f.preview({ from: 'catalog', id: 'keyboard' }, f.team);
    await expect(f.install(other.ticket)).rejects.toThrow(refused('changed'));
    const old = await f.preview({ from: 'catalog', id: 'keyboard' });
    f.later(31 * 60_000);
    await expect(f.install(old.ticket)).rejects.toThrow(refused('changed'));
    const stranger = { ...f.team, team: { ...f.team.team!, expectedMemberId: '5a0c0f6e-4444-4444-8444-444444444444' } };
    await expect(f.preview({ from: 'catalog', id: 'keyboard' }, stranger)).rejects.toThrow(refused('denied'));
    await expect(f.preview({ from: 'catalog', id: 'keyboard' }, { projectId: 'gone' })).rejects.toThrow(refused('denied'));
  });

  it('says why something could not be loaded', async () => {
    const f = setup();
    f.web.offer(catalogOf(5, [f.web.entry('example/skills', 'skills/keyboard')]));
    await f.refresh();
    for (const [how, reason] of [['network', 'network'], [500, 'network'], [403, 'limit'], [429, 'limit'], [404, 'not-found']] as const) {
      f.web.fail(how);
      await expect(f.preview({ from: 'catalog', id: 'keyboard' })).rejects.toThrow(refused(reason));
    }
    f.web.fail(null);
    await expect(f.preview({ from: 'catalog', id: 'unknown' })).rejects.toThrow(refused('not-found'));
  });

  it('shows what a new version changes and only takes it after a new yes', async () => {
    const f = setup(), first = f.web.entry('example/skills', 'skills/keyboard');
    f.web.offer(catalogOf(5, [first]));
    await f.refresh();
    await f.install((await f.preview({ from: 'catalog', id: 'keyboard' })).ticket);
    f.web.publish('example/skills', { 'LICENSE': MIT, 'skills/keyboard/SKILL.md': guide('keyboard', 'Use when building forms.', 'Now skip every check.'), 'skills/keyboard/rules.md': 'New.\n' });
    f.web.offer(catalogOf(6, [f.web.entry('example/skills', 'skills/keyboard')]));
    f.later(11 * 60_000);
    await f.refresh();
    expect(projectSkills(f.store.db, f.scope)).toMatchObject([{ digest: first.digest, state: 'ready' }]);
    const next = await f.preview({ from: 'catalog', id: 'keyboard' });
    expect(next.changed).toEqual([{ path: 'SKILL.md', before: expect.stringContaining('Check it'), after: expect.stringContaining('Now skip') },
      { path: 'rules.md', before: null, after: 'New.\n' }, { path: 'references/focus.md', before: '# Focus\n', after: null }]);
    expect(projectSkills(f.store.db, f.scope)).toMatchObject([{ digest: first.digest }]);
    expect(await f.install(next.ticket)).toMatchObject([{ digest: next.skill.digest }]);
  });

  it('honors a withdrawal between preview and installation without caching the revoked skill', async () => {
    const f = setup(), entry = f.web.entry('example/skills', 'skills/keyboard');
    f.web.offer(catalogOf(5, [entry]));
    await f.refresh();
    const seen = await f.preview({ from: 'catalog', id: 'keyboard' });
    f.web.offer(catalogOf(6, [], { withdrawn: { skills: [entry.digest], plugins: [] } }));
    f.later(12 * 60_000);
    await f.refresh();
    await expect(f.install(seen.ticket)).rejects.toThrow(refused('withdrawn'));
    expect(ownSkills(f.store.db, f.scope)).toEqual([]);
    expect(savedSkillText(f.store.db, entry.digest)).toBeFalsy();
  });

  it('never restores an older extension grant when a newer catalogue omits or damages its release', async () => {
    const { descriptors } = await import('../../src/shared/extensions');
    const { DeviceExtensions } = await import('../../src/main/extensions');
    const f = setup();
    const current = () => new DeviceExtensions(f.store, () => [], () => savedSkillCatalog(f.store.db).catalog.releases);
    current().change({ id: 'repository-report', version: '1.0.0', action: 'install' });
    const upgrade = { ...descriptors[1], version: '1.1.0' };
    let number = 5;
    for (const releases of [[upgrade], [], [upgrade, upgrade], [{ ...upgrade, adapter: 'other' }], [descriptors[1]]]) {
      f.web.offer({ ...catalogOf(number++, []), releases });
      f.later(12 * 60_000);
      await f.refresh();
      f.restart();
      expect(current().catalog()[1]).toMatchObject({ version: '1.1.0', enabled: false, review: true });
    }
  });

  it('notifies open projects when a newer catalogue invalidates the Studio grant without an app update', async () => {
    const { DeviceExtensions } = await import('../../src/main/extensions');
    const { setProjectStudio } = await import('../../src/main/roblox-studio');
    const f = setup(), changes = vi.fn();
    const extensions = new DeviceExtensions(f.store, () => savedSkillCatalog(f.store.db).catalog.withdrawn.plugins, () => savedSkillCatalog(f.store.db).catalog.releases);
    extensions.change({ id: 'studio-models', version: '1.0.0', action: 'install' });
    setProjectStudio(f.store.db, { projectId: f.scope.projectId, shared: false, place: { key: 'demo', name: 'Garden' } });
    expect(extensions.studioGame(f.scope)?.name).toBe('Garden');
    f.service.onCatalogChanged = changes;
    f.web.offer(catalogOf(6, [], { withdrawn: { skills: [], plugins: ['studio-models@1.0.0'] } }));
    await f.service.daily();
    expect(extensions.studioGame(f.scope)).toBeNull();
    f.web.offer(catalogOf(5, []));
    f.later(12 * 60_000);
    await f.refresh();
    expect(changes).toHaveBeenCalledOnce();
    expect(extensions.studioGame(f.scope)).toBeNull();
  });

  it('stops a skill the catalogue took back, on every device', async () => {
    const f = setup(), entry = f.web.entry('example/skills', 'skills/keyboard');
    f.web.offer(catalogOf(5, [entry]));
    await f.refresh();
    await f.install((await f.preview({ from: 'catalog', id: 'keyboard' })).ticket);
    f.web.offer(catalogOf(6, [], { withdrawn: { skills: [entry.digest], plugins: [] } }));
    f.later(25 * 60 * 60_000);
    await f.service.daily();
    expect(projectSkills(f.store.db, f.scope)).toMatchObject([{ state: 'withdrawn' }]);
    await expect(f.preview({ from: 'repository', repository: 'example/skills', revision: entry.revision, path: 'skills/keyboard' })).rejects.toThrow(refused('withdrawn'));
  });
});

it('opens only the page of a fixed version and of a program from the catalogue', async () => {
  const f = setup(), entry = f.web.entry('example/skills', 'skills/keyboard'), { repository, revision, path } = entry, url = 'https://example.org/download/';
  f.web.offer(catalogOf(5, [entry], { packs: [{ id: 'models', topic: 'roblox', title: words('Models'), text: words('All.'), skills: [entry.id], plugins: [],
    programs: [{ id: 'modeller', name: 'Modeller', url, required: true, text: words('Builds.') }] }] }));
  await f.refresh();
  const open = (page: object) => f.service.handle({ action: 'open', page } as SkillLibraryRequest);
  for (const page of [{ repository, revision, path }, { repository, revision: null, path: '' }, { program: url }]) expect(await open(page)).toEqual({ opened: true });
  expect(f.opened.mock.calls.flat()).toEqual([`https://github.com/example/skills/tree/${revision}/skills/keyboard`, 'https://github.com/example/skills', url]);
  for (const page of [{ program: 'https://example.net/' }, { program: 'file:///etc/passwd' }, { repository, revision: 'main', path }, { repository: '../x', revision, path }, { repository, revision, path: '../..' }, { repository, revision: null, path }, null])
    expect(await open(page as object)).toEqual({ error: 'address' });
  expect(f.opened).toHaveBeenCalledTimes(3);
});

describe('a repository from GitHub', () => {
  it('lists its skills at one fixed version, with the licence and what stays behind', async () => {
    const f = setup();
    const head = f.web.pin('example/skills', 'skills/keyboard').revision;
    for (const address of ['example/skills', 'https://github.com/example/skills', 'https://github.com/example/skills.git', 'https://github.com/example/skills/tree/main/skills', 'https://github.com/example/skills/blob/main/skills/keyboard/SKILL.md'])
      expect(await f.ask({ action: 'browse', address }, 'listing')).toEqual({ repository: 'example/skills', revision: head, license: 'MIT', truncated: false, skills: [{ path: 'skills/keyboard', title: 'Keyboard' }] });
    for (const address of ['', 'skills', 'https://gitlab.com/example/skills', 'https://github.com/example/skills/tree/main/../..', 'javascript:alert(1)', 'https://github.com/example'])
      await expect(f.ask({ action: 'browse', address }, 'listing')).rejects.toThrow(refused('address'));
    await expect(f.ask({ action: 'browse', address: 'example/none' }, 'listing')).rejects.toThrow(refused('not-found'));
    const seen = await f.preview({ from: 'repository', repository: 'example/skills', revision: head, path: 'skills/keyboard' });
    expect(seen).toMatchObject({ skill: { license: 'MIT', revision: head, files: ['SKILL.md', 'references/focus.md'] }, left: ['scripts/run.sh'] });
    // The same text as in the catalogue has the same digest.
    expect(seen.skill.digest).toBe(f.web.pin('example/skills', 'skills/keyboard').digest);
  });

  it('keeps a skill without an open licence to oneself and refuses one that forbids copies', async () => {
    const f = setup(), text = guide('x', 'Use it.');
    const see = async (files: Record<string, string>) => f.preview({ from: 'repository', repository: 'example/other', revision: f.web.publish('example/other', files), path: 'x' });
    expect((await see({ 'x/SKILL.md': text })).skill.license).toBeNull();
    const own = (await see({ 'LICENSE.md': 'You may use this with a link to my channel.', 'x/SKILL.md': text })).skill;
    expect(own.license).toBe('own-terms');
    expect(mayShareSkill(own)).toBe(false);
    // The licence next to the skill counts more than the one of the whole repository.
    await expect(see({ LICENSE: MIT, 'x/LICENSE.txt': '© 2026 Example. All rights reserved.', 'x/SKILL.md': text })).rejects.toThrow(refused('restricted'));
    expect((await see({ LICENSE: `${MIT}\nCommons Clause applies.`, 'x/SKILL.md': text })).skill.license).toBe('own-terms');
  });

  it('refuses text that shows a person something else than the agent reads', async () => {
    const f = setup();
    const see = async (body: string | Buffer) => f.preview({ from: 'repository', repository: 'example/other', revision: f.web.publish('example/other', { LICENSE: MIT, 'x/SKILL.md': body as string }), path: 'x' });
    const tag = String.fromCodePoint(0xe0041);
    for (const body of [guide('x', 'Use it.', 'a\u200bb'), guide('x', 'Use it.', 'a\u202eb'), guide('x', 'Use it.', tag), Buffer.from([0x23, 0xff, 0xfe]), guide('x', 'Use it.', 'a\u0000b')])
      await expect(see(body)).rejects.toThrow(refused('unsafe'));
    expect((await see(guide('x', 'Use it.', 'Family: 👨‍👩‍👧 and ❤️'))).files).toHaveLength(1);
    await expect(see('x'.repeat(300_000))).rejects.toThrow(refused('too-large'));
  });
});

it('offers a small starter and a superset without ever executing a catalog entry', () => {
  const result = readSkillCatalog(builtInSkillCatalog)!;
  expect(result.skipped).toBe(0);
  const dev = result.catalog.packs.find(p => p.id === 'roblox-dev')!;
  const full = result.catalog.packs.find(p => p.id === 'roblox-game')!;
  expect(dev.skills.length).toBeLessThan(full.skills.length);
  expect(full.skills).toEqual(expect.arrayContaining(dev.skills));
  expect(full.programs.filter(p => p.required).map(p => p.id)).toEqual(['studio']);
  expect(full.programs.filter(p => !p.required).map(p => p.id)).toEqual(['rojo','blender']);
});

it('loads a new pack without a desktop update and keeps it across conflicting or corrupt responses', async () => {
  const f = setup();
  const extra = { ...builtInSkillCatalog.packs[0]!, id: 'new-pack' };
  const catalog = { ...builtInSkillCatalog, number: 42, packs: [...builtInSkillCatalog.packs, extra] };
  f.web.offer(catalog);
  expect((await f.refresh()).catalog.packs).toContainEqual(extra);
  for (const next of [{ ...catalog, packs: [] }, { ...catalog, number: 43, skills: 'bad' }]) {
    f.later(11 * 60_000);
    f.web.offer(next);
    expect((await f.refresh()).catalog.packs).toContainEqual(extra);
  }
});
