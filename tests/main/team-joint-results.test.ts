import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { setProjectRunPause, PROJECT_PAUSE_MESSAGE } from '../../src/main/project-pause';
import { memberWorktreeDestination } from '../../src/main/team-member-device';
import { setTeamMemberCodeAccess } from '../../src/main/team-code-access';
import { revokeTeamMember, setTeamProjectAccess } from '../../src/main/team-workspace';
import { checkedJointOverview } from '../../src/main/team-joint-service';
import { disjointPaths, jointFiles, jointPath } from '../../src/main/team-joint-files';
import { fixture } from './team-joint-fixture';
import { mentionsJointFile } from '../../src/main/team-joint-note';
import * as capture from '../../src/main/team-joint-project-capture';
import { joinBasis, joinVariant } from '../../src/shared/team-join-variant';

const git = (root: string, ...args: string[]) =>
  execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' }).trim();

it('rechecks both measured ends at the agreed point in a separate joint copy', async () => {
  const point = { unit: 'stud' as const, x: 31, y: 1, z: 8, heading: 90, width: 5, height: 6 };
  const f = await fixture(true, undefined, { point, measure: async (group, id) =>
    (group.check!.mappingCardId === id ? '\uFEFF' : '') +
      JSON.stringify({ ...point, heading: group.check!.mappingCardId === id ? 90 : 270 }) });
  const original = await f.checkout();
  const build = await f.both();
  const result = await f.owner.local.build(build);
  expect(result.fieldTest).toMatchObject({ kind: 'join-point', passed: true });
  expect(result.files.map(file => file.path).sort()).toEqual(['station.json', 'track.json']);
  expect(existsSync(join(original, 'station.json'))).toBe(false);
  expect(existsSync(join(original, 'track.json'))).toBe(false);
  expect((await f.owner.service().build(build)).fieldTest).toEqual(result.fieldTest);
  const basis = joinBasis(f.check, result)!;
  expect(result.files.find(row => row.path === 'station.json')!.excerpt).toBe(f.shop.body);
  expect(basis.owner).toEqual(point);
  expect(joinBasis({ ...f.check, point: { ...point, x: 32 } }, result)).toBeNull();
  for (const patch of [{ truncated: true }, { deleted: true }, { bytes: 1025 }, { cardId: randomUUID() }]) {
    const files = result.files.map((file, index) => index ? file : { ...file, ...patch });
    expect(joinBasis(f.check, { ...result, files })).toBeNull();
  }
  expect(joinBasis(f.check, { ...result, files: [...result.files, result.files[0]!] })).toBeNull();
  const fixed = { ...basis.other, x: 130 };
  const moved = { ...basis.owner, x: 36, y: 3, z: 12 };
  const variant = joinVariant(basis, moved, { fixed, maxGrade: 5, minRadius: 10 });
  expect(variant).toMatchObject({ end: { ...moved, heading: 270 }, curve: { controls: expect.any(Array) } });
  const verify = { ...build, commit: result.commit, action: 'list' as const };
  expect(await f.owner.service().check(verify)).toMatchObject({ commit: result.commit, fingerprint: build.fingerprint, history: [] });
  expect(await f.owner.service().build({ ...build, localOnly: true })).toEqual(result);
  expect(readFileSync(f.shop.file, 'utf8')).toBe(f.shop.body);
  expect(readFileSync(f.inventory.file, 'utf8')).toBe(f.inventory.body);
  expect(existsSync(join(original, 'track.json'))).toBe(false);
  await f.grant(false);
  await expect(f.owner.service().check(verify)).rejects.toThrow();
});

it('assembles two approved files on the exact Git base and reopens the verified snapshot across restart', async () => {
  const f = await fixture();
  const original = await f.checkout();
  writeFileSync(join(original, 'unrelated.txt'), 'private local change');
  const build = await f.both();
  expect(build.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  const result = await f.owner.local.build(build);
  expect(result.fieldTest).toMatchObject({ passed: true, fields: 1, rows: 2 });
  expect(result.files).toHaveLength(2);
  expect(result.files.find(row => row.path === 'inventory.json')?.excerpt).toBe(f.inventory.body);
  expect(f.owner.open).not.toHaveBeenCalled();
  expect((await f.guest.local.overview(f.guestRequest)).report).toBeUndefined();
  await expect(f.owner.local.publish({ ...build, commit: 'a'.repeat(40) })).rejects.toThrow();
  await expect(f.guest.local.publish({ ...build, memberId: f.guestId, commit: result.commit })).rejects.toThrow();
  const published = await f.owner.local.publish({ ...build, commit: result.commit });
  expect(published.report).toMatchObject({ commit: result.commit, checkedAt: result.builtAt, outcome: 'fields-passed' });
  expect((await f.guest.local.overview(f.guestRequest)).report).toEqual(published.report);
  expect(JSON.stringify(published.report)).not.toContain('units');
  expect(await f.owner.local.publish({ ...build, commit: result.commit })).toEqual(published);
  const restarted = f.owner.service();
  const same = await restarted.build(build);
  expect(same).toEqual(result);
  expect(await restarted.open({ ...build, commit: result.commit })).toBe(true);
  const path = f.owner.open.mock.calls[0]![0];
  expect(git(path, 'rev-parse', 'HEAD')).toBe(result.commit);
  expect(git(path, 'rev-list', '--parents', '-1', 'HEAD').split(' ')).toEqual([
    result.commit, ...result.contributions.map(row => row.commit)]);
  for (const [i, parent] of result.contributions.entries()) {
    expect(git(path, 'rev-parse', parent.commit + '^')).toBe(result.baseCommit);
    expect(git(path, 'ls-tree', '--name-only', parent.commit)).toBe(i ? 'inventory.json' : 'shop.json');
  }
  expect(git(path, 'status', '--porcelain')).toBe('');
  expect(git(path, 'remote')).toBe('');
  expect(existsSync(join(path, 'unrelated.txt'))).toBe(false);
  expect(git(original, 'rev-parse', 'HEAD')).toBe(result.baseCommit);
  expect(readFileSync(join(original, 'unrelated.txt'), 'utf8')).toBe('private local change');
  expect(readdirSync(f.shop.directory)).toEqual(['shop.json']);
  expect(readdirSync(f.inventory.directory)).toEqual(['inventory.json']);
  writeFileSync(join(path, 'inventory.json'), '[]');
  await expect(restarted.open({ ...build, commit: result.commit })).rejects.toThrow('verändert');
  const fresh = await restarted.build(build);
  expect(fresh.fieldTest?.passed).toBe(true);
  expect(fresh.commit).toBe(result.commit);
  expect(fresh.builtAt).toBe(result.builtAt);
  expect(readFileSync(join(path, 'inventory.json'), 'utf8')).toBe('[]');
  await f.grant(false);
  expect((await f.owner.local.overview(f.request)).report).toBeUndefined();
  await expect(restarted.open({ ...build, commit: fresh.commit })).rejects.toThrow();
  expect(f.owner.open).toHaveBeenCalledTimes(1);
}, 60_000);

it('requires a separate grant, revalidates the run-end digest and spends a preview token only once', async () => {
  const f = await fixture();
  await expect(f.inventory.prepare()).rejects.toThrow('Freigabe');
  await expect(f.guest.remote.setTeamResultSharing({ ...f.guestRequest, targetId: f.guestId, grant: true,
    expectedRoleRevision: 0 })).rejects.toMatchObject({ status: 403 });
  expect(await f.grant()).toBe(true);
  await expect(f.grant()).rejects.toThrow();
  const preflight = await f.inventory.prepare();
  expect(f.serverStore.db.prepare('SELECT * FROM team_joint_contributions').all()).toEqual([]);
  writeFileSync(f.inventory.file, '[{"units":77}]');
  await expect(f.guest.local.confirm(preflight)).rejects.toThrow('Laufende');
  writeFileSync(f.inventory.file, f.inventory.body);
  await expect(f.guest.local.confirm(preflight)).rejects.toThrow();
  const checked = await f.inventory.prepare();
  await expect(f.guest.local.confirm({ ...checked, confirmed: false as true })).rejects.toThrow();
  const overview = await f.inventory.share();
  expect(overview.fingerprint).toBeNull();
  expect(JSON.stringify(overview)).not.toContain('units');
  const own = overview.parts.find(p => p.actorId === f.guestId)!;
  await f.guest.local.withdraw({ ...f.inventory.input, digest: own.digest!, selection: overview.selection, generation: own.generation, confirmed: true });
  expect(f.serverStore.db.prepare('SELECT * FROM team_joint_contributions').all()).toEqual([]);
});

it('prevents a developer from downloading even a known complete selection and scopes the grant to the owner', async () => {
  const f = await fixture();
  const build = await f.both();
  const view = await f.guest.local.overview(f.guestRequest);
  const actor = await f.guest.remote.checkoutSession(f.project.workspaceId);
  await expect(f.guest.remote.jointResult(f.guestRequest, { action: 'publish', confirmed: true, fingerprint: build.fingerprint,
    selection: view.selection, outcome: 'fields-passed', checkedAt: new Date().toISOString(), commit: 'a'.repeat(40) }, actor))
    .rejects.toMatchObject({ status: 403 });
  await expect(f.guest.remote.jointResult(f.guestRequest, { action: 'collect', confirmed: true, fingerprint: build.fingerprint,
    selection: view.selection }, actor)).rejects.toMatchObject({ status: 403 });
  await expect(f.owner.local.overview(f.guestRequest)).rejects.toThrow();
  await expect(f.guest.local.build({ ...build, memberId: f.guestId })).rejects.toThrow();
  const other = { ...f.request, revision: 2 };
  await expect(f.owner.local.overview(other)).rejects.toThrow();
  await expect(f.owner.local.overview({ ...f.request, projectId: randomUUID() })).rejects.toThrow();
  await expect(f.owner.local.overview({ ...f.request, groupId: randomUUID() })).rejects.toThrow();
  await expect(f.owner.local.overview({ ...f.request, memberId: randomUUID() })).rejects.toThrow();
  expect(f.guest.open).not.toHaveBeenCalled();
});

it('rejects a payload with another file, path, digest, member or device before persisting anything', async () => {
  const f = await fixture();
  await f.grant();
  const input = await f.inventory.prepare();
  const actor = await f.guest.remote.checkoutSession(f.project.workspaceId);
  const file = { path: 'inventory.json', data: Buffer.from(f.inventory.body).toString('base64') };
  const upload = { ...input, generation: 0, action: 'share', deviceId: f.guest.device.deviceId(), files: [file] };
  const mutations = [
    { files: [{ ...file, path: 'other.json' }] }, { files: [{ ...file, data: null }] },
    { files: [{ ...file, data: Buffer.from('[]').toString('base64') }] },
    { digest: 'c'.repeat(64) }, { selection: 'a'.repeat(64) }, { confirmed: false },
    { runId: randomUUID() }, { runId: f.shop.run.id, cardId: f.shop.run.cardId }, { deviceId: randomUUID() },
  ];
  for (const patch of mutations) {
    await expect(f.guest.remote.jointResult(f.guestRequest, { ...upload, ...patch }, actor)).rejects.toThrow();
  }
  expect(f.serverStore.db.prepare('SELECT * FROM team_joint_contributions').all()).toEqual([]);
  const first = await f.guest.remote.jointResult(f.guestRequest, upload, actor);
  expect(await f.guest.remote.jointResult(f.guestRequest, upload, actor)).toEqual(first);
  expect(f.serverStore.db.prepare('SELECT digest FROM team_joint_contributions').all()).toEqual([{ digest: input.digest }]);
});

it('expires contributions and cannot turn an old approval into a different run', async () => {
  const f = await fixture();
  await f.both();
  f.advance(86_400_000);
  const status = await f.owner.local.overview(f.request);
  expect(status.fingerprint).toBeNull();
  expect(status.parts.every(part => !part.sharedAt)).toBe(true);
  await f.shop.share();
  expect(f.serverStore.db.prepare('SELECT actor_id FROM team_joint_contributions').all()).toEqual([{ actor_id: f.ownerId }]);
  const approval = await f.inventory.prepare();
  f.serverStore.db.prepare('UPDATE cards SET next_step = ? WHERE id = ?').run('Changed agreement.', f.inventory.input.cardId);
  await expect(f.guest.local.confirm(approval)).rejects.toThrow();
  await expect(f.owner.local.overview(f.request)).rejects.toThrow();
});

it('invalidates access after withdrawal, pause and revocation without rerunning a check', async () => {
  const f = await fixture();
  const previous = await f.both();
  const overview = await f.guest.local.overview(f.guestRequest);
  const part = overview.parts.find(row => row.actorId === f.guestId)!;
  await f.guest.local.withdraw({ ...f.inventory.input, selection: overview.selection, digest: part.digest!, generation: part.generation, confirmed: true });
  await expect(f.owner.local.build(previous)).rejects.toThrow();
  await f.inventory.share();
  const actor = await f.owner.remote.checkoutSession(f.project.workspaceId);
  const request = { action: 'collect', confirmed: true, selection: overview.selection, fingerprint: previous.fingerprint };
  setProjectRunPause(f.serverStore, { projectId: f.project.projectId, paused: true });
  await expect(f.owner.remote.jointResult(f.request, request, actor)).rejects.toThrow();
  setProjectRunPause(f.serverStore, { projectId: f.project.projectId, paused: false });
  revokeTeamMember(f.serverStore.db, f.credential, f.guestId);
  await expect(f.owner.remote.jointResult(f.request, request, actor)).rejects.toThrow();
  expect(f.serverStore.db.prepare('SELECT 1 FROM team_joint_contributions WHERE actor_id = ?').get(f.guestId)).toBeUndefined();
});

it('keeps filenames out of messages even when the changed file was in a subfolder', () => {
  expect(mentionsJointFile('Review STOCK.luaU', ['Shared/Stock.luau'])).toBe(true);
  expect(mentionsJointFile('Review stock levels', ['Shared/Stock.luau'])).toBe(false);
});

it('binds a text comparison to its contributing card and rechecks the combined copy before every send', async () => {
  const f = await fixture(false, 'return { units = 7 }\n', undefined, 'Stock.luau');
  await f.checkout();
  const build = await f.both(), result = await f.owner.local.build(build);
  const target = { ...build, commit: result.commit };
  const page = vi.spyOn(capture, 'captureJointPage');
  const remote = f.owner.remote, deliver = remote.jointResult.bind(remote);
  let legacy = true;
  const joint = vi.spyOn(remote, 'jointResult').mockImplementation(async (...args) => {
    const reply = await deliver(...args);
    return legacy && args[1].action === 'verify' ? { ...(reply as object), noteVersion: undefined } : reply;
  });
  try {
    expect((await f.owner.local.projectPreview(target)).changes.every(file => !file.noteViewId)).toBe(true);
    legacy = false;
    const preview = await f.owner.local.projectPreview(target);
    expect(preview.page).toBeNull();
    expect(preview.noteViewId).toBeUndefined();
    const stock = preview.changes.find(file => file.path === 'Stock.luau')!;
    const shop = preview.changes.find(file => file.path === 'shop.json')!;
    expect(stock.noteViewId).toMatch(/^[a-f0-9]{64}$/);
    expect(shop.noteViewId).toBeTruthy();
    expect(stock.noteViewId).not.toBe(shop.noteViewId);
    const { cardId, runId } = f.inventory.input;
    const note = { ...target, cardId, runId, viewId: stock.noteViewId!, mutationId: randomUUID(),
      language: 'de' as const, text: 'Dateivergleich · Nur Skripte\nDer Anfangswert fehlt.' };
    expect(await f.owner.local.sendNote({ ...note, viewId: shop.noteViewId! })).toBe('changed');
    expect(await f.owner.local.sendNote({ ...note, text: 'Bitte Stock.luau ändern.' })).toBe('unsafe');
    expect(await f.owner.service().sendNote(note)).toBe('changed');
    expect(await f.guest.local.sendNote({ ...note, memberId: f.guestId })).toBe('changed');
    expect(await f.owner.local.sendNote(note)).toBe('sent');
    expect(await f.owner.local.sendNote(note)).toBe('sent');
    const destination = { ...f.project, expectedMemberId: f.ownerId, topicCardId: cardId };
    const messages = (await remote.discussionPage(destination)).messages;
    expect(messages).toHaveLength(1);
    expect(messages[0]?.protectedBody).toBe('Beobachtung aus einer früheren Probe · ' + result.commit + '\n' + note.text);
    expect(messages[0]?.body).not.toContain(note.text);
    expect((await remote.discussionPage({ ...destination, topicCardId: f.shop.input.cardId })).messages).toHaveLength(0);
    const db = f.owner.store.db;
    const saved = db.prepare('SELECT receipt FROM local_joint_previews').get() as { receipt: string };
    const update = db.prepare('UPDATE local_joint_previews SET receipt = ?');
    update.run(JSON.stringify({ ...JSON.parse(saved.receipt), comparison: undefined }));
    expect((await f.owner.local.projectPreview(target)).changes.every(file => !file.noteViewId)).toBe(true);
    expect(await f.owner.local.sendNote(note)).toBe('changed');
    update.run(saved.receipt);
    const root = join(f.owner.home, 'joint-previews');
    const file = join(root, readdirSync(root)[0]!, 'Stock.luau');
    writeFileSync(file, 'return { units = 8 }\n');
    expect(await f.owner.local.sendNote(note)).toBe('changed');
    writeFileSync(file, f.inventory.body);
    await f.grant(false);
    expect(await f.owner.local.sendNote(note)).toBe('changed');
    expect(joint.mock.calls.filter(([, request]) => request.action === 'card-note')).toHaveLength(2);
    expect(joint.mock.calls.some(([, request]) => request.action === 'collect')).toBe(false);
    expect(page).not.toHaveBeenCalled();
    expect(f.owner.open).not.toHaveBeenCalled();
  } finally { page.mockRestore(); joint.mockRestore(); }
}, 35_000);

it('rechecks the joint copy on every explicit card note attempt and recovers a lost HTTP receipt', async () => {
  const f = await fixture(false, '<h1>Seven</h1>', undefined, 'index.html');
  await f.checkout();
  const build = await f.both(), result = await f.owner.local.build(build);
  const target = { ...build, commit: result.commit };
  const page = vi.spyOn(capture, 'captureJointPage').mockResolvedValue({ kind: 'image', image: 'data:image/png;base64,QQ==',
    width: 1280, height: 800, incomplete: false, clipped: false, links: [] });
  const preview = await f.owner.local.projectPreview(target);
  const { cardId, runId } = f.shop.input;
  const note = { ...target, cardId, runId, viewId: preview.noteViewId!, mutationId: randomUUID(),
    language: 'en' as const, text: 'The subtotal was clipped.' };
  const remote = f.owner.remote;
  const deliver = remote.jointResult.bind(remote);
  const generalPost = vi.spyOn(remote, 'postProjectMessage');
  const attempts: Parameters<typeof deliver>[] = [];
  let legacy = false, withdraw = false;
  const joint = vi.spyOn(remote, 'jointResult').mockImplementation(async (...args) => {
    if (args[1].action !== 'card-note') {
      const result = await deliver(...args);
      if (legacy && args[1].action === 'verify') return { ...(result as object), noteVersion: undefined };
      return result;
    }
    attempts.push(args);
    if (withdraw) await f.grant(false);
    const result = await deliver(...args);
    if (attempts.length === 1) throw Error('lost receipt');
    return result;
  });
  try {
    expect(note.viewId).toBeTruthy();
    for (const text of ['src/main.ts', 'C:\\private\\work.txt', 'private@example.invalid', 'token=synthetic', '%2Fhome%2Fuser'])
      expect(await f.owner.local.sendNote({ ...note, text })).toBe('unsafe');
    expect(await f.owner.local.sendNote({ ...note, text: 'Open index.html' })).toBe('unsafe');
    expect(await f.owner.local.sendNote({ ...note, confirmed: false as true })).toBe('changed');
    expect(await f.owner.local.sendNote({ ...note, cardId: f.inventory.input.cardId })).toBe('changed');
    expect(await f.owner.local.sendNote({ ...note, fingerprint: 'a'.repeat(64) })).toBe('changed');
    expect(await f.guest.local.sendNote({ ...note, memberId: f.guestId })).toBe('changed');
    expect(await f.owner.service().sendNote(note)).toBe('changed');
    legacy = true;
    expect((await f.owner.local.projectPreview(target)).noteViewId).toBeUndefined();
    expect(await f.owner.local.sendNote(note)).toBe('changed');
    expect(attempts).toHaveLength(0);
    legacy = false;

    expect(await f.owner.local.sendNote(note)).toBe('uncertain');
    const destination = { ...f.project, expectedMemberId: f.ownerId, topicCardId: cardId };
    const body = 'Observation from an earlier test · ' + result.commit + '\n' + note.text;
    expect(await f.owner.local.sendNote(note)).toBe('sent');
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(attempts[0]);
    const [scope, payload, actor] = attempts[0]!;
    expect(payload).toMatchObject({ cardId, runId, action: 'card-note', text: note.text });
    expect(payload).not.toHaveProperty('viewId');
    const messages = (await remote.discussionPage(destination)).messages.filter(row => row.protectedBody === body);
    expect(messages).toHaveLength(1);
    expect(messages[0]!.body).not.toContain(note.text);
    expect((await remote.discussionPage({ ...destination, topicCardId: null })).messages).toHaveLength(0);

    const other = { ...payload, mutationId: randomUUID() };
    for (const change of [{ runId: f.inventory.input.runId }, { fingerprint: '0'.repeat(64) },
      { confirmed: false }, { text: 'src/private.txt' }, { text: 'Open InDeX.html' }, { selection: 'a'.repeat(64) },
      { text: 'Another note.', mutationId: note.mutationId }]) {
      await expect(deliver(scope, { ...other, ...change }, actor)).rejects.toThrow();
    }
    setProjectRunPause(f.serverStore, { projectId: f.project.projectId, paused: true });
    await expect(deliver(scope, other, actor)).rejects.toThrow();
    setProjectRunPause(f.serverStore, { projectId: f.project.projectId, paused: false });
    await expect(deliver(scope, other, { ...actor, fingerprint: '0'.repeat(64) })).rejects.toThrow();

    // Revocation lands on the server after the last local check, just before the write.
    withdraw = true;
    const racing = { ...note, mutationId: randomUUID(), text: 'New observation.' };
    expect(await f.owner.local.sendNote(racing)).toBe('uncertain');
    expect(await f.owner.local.sendNote(racing)).toBe('changed');
    expect(attempts).toHaveLength(3);
    expect((await remote.discussionPage(destination)).messages).toHaveLength(1);
    expect(generalPost).not.toHaveBeenCalled();
  } finally { page.mockRestore(); joint.mockRestore(); generalPost.mockRestore(); }
}, 35_000);

it('also permits non-JSON agreements but never reports a functional test without an agreed check', async () => {
  const f = await fixture(false);
  await f.checkout();
  const build = await f.both();
  const result = await f.owner.local.build(build);
  expect(result.fieldTest).toBeNull();
  const published = await f.owner.local.publish({ ...build, commit: result.commit });
  expect(published.report?.outcome).toBe('assembled');
  expect(result.files).toHaveLength(2);
}, 35_000);

it('rejects hard links, stale previews and changed checkout sessions', async () => {
  const f = await fixture();
  const pending = await f.shop.prepare();
  vi.spyOn(f.owner.remote, 'checkoutSession').mockImplementationOnce(async () => ({
    memberId: f.ownerId, fingerprint: 'wrong' }));
  await expect(f.owner.local.confirm(pending)).rejects.toThrow();
  linkSync(f.shop.file, join(f.root, 'outside'));
  await expect(f.shop.prepare()).rejects.toThrow('Verknüpfungen');
});

it('checks the response against its actual scope and recomputes the receipt fingerprint', async () => {
  const f = await fixture();
  await f.both();
  const view = await f.owner.local.overview(f.request);
  for (const change of [{ revision: 0 }, { memberId: f.guestId }, { groupId: randomUUID() }, { owner: 1 },
    { fingerprint: 'c'.repeat(64) }, { selection: null }, { parts: [view.parts[0], view.parts[0]] },
    { check: { ...view.check, recordsFile: '../secret.json' } }]) {
    expect(() => checkedJointOverview({ ...view, ...change }, f.request)).toThrow();
  }
  expect(checkedJointOverview({ ...view, debug: 'private' }, f.request)).not.toHaveProperty('debug');
});

it.each(['../secrets.txt', 'AppData/profile.json', '.git/config', 'a:stream', 'a/.env', 'a\\b', 'NUL.ts',
  'test/CON', 'folder/.cache/x', 'src/a. ', 'file.lnk', 'Desktop.ini', 'x/publish.cmd', 'file\u202e.json'])(
  'rejects unsafe review path %s', path => expect(jointPath(path)).toBe(false));

it('refuses case aliases, structural conflicts, binary data and disguised secrets', () => {
  expect(disjointPaths(['app/x', 'App/y'])).toBe(false);
  expect(disjointPaths(['a', 'a/sub'])).toBe(false);
  expect(disjointPaths(['b/c', 'b'])).toBe(false);
  expect(disjointPaths(['a.ts', 'A.ts'])).toBe(false);
  expect(disjointPaths(['a/b.ts', 'a/c.ts'])).toBe(true);
  for (const text of ['BLC' + '1.' + 'x'.repeat(43), 'abc\0binary', 'a'.repeat(256 * 1024 + 1)]) {
    expect(() => jointFiles([{ path: 'a', data: Buffer.from(text).toString('base64') }])).toThrow();
  }
  expect(() => jointFiles([{ path: 'x', data: 'invalid' }])).toThrow();
  expect(() => jointFiles([{ path: 'x', data: 'AA==', other: 'ignored' }])).toThrow();
  expect(() => jointFiles([{ path: 'x', data: Buffer.from([255]).toString('base64') }])).toThrow();
});

it.each<[string, (f: Awaited<ReturnType<typeof fixture>>) => void]>([
  ['the owner temporarily limits project access', f => {
    setTeamProjectAccess(f.serverStore.db, f.credential, f.project.projectId, f.guestId, 'read');
    setTeamProjectAccess(f.serverStore.db, f.credential, f.project.projectId, f.guestId, 'edit');
  }],
  ['code access was paused for a while', f => {
    setTeamMemberCodeAccess(f.serverStore.db, f.guestId, false);
    setTeamMemberCodeAccess(f.serverStore.db, f.guestId, true);
  }],
])('does not revive a contribution after %s', async (_name, interrupt) => {
  const f = await fixture();
  await f.both();
  interrupt(f);
  const current = await f.owner.local.overview(f.request);
  expect(current.fingerprint).toBeNull();
  expect(current.parts.find(p => p.actorId === f.guestId)).toMatchObject({ generation: 1, digest: null });
});

it('does not let late network retries publish or remove a later contribution with the same bytes', async () => {
  const f = await fixture();
  await f.grant();
  const preflight = await f.inventory.prepare();
  const actor = await f.guest.remote.checkoutSession(f.project.workspaceId);
  const old = { ...preflight, generation: 0, deviceId: f.guest.device.deviceId() };
  const upload = { ...old, action: 'share', files: [{ path: 'inventory.json', data: Buffer.from(f.inventory.body).toString('base64') }] };
  const remote = (body: Record<string, unknown>) => f.guest.remote.jointResult(f.guestRequest, body, actor);
  await remote(upload);
  await remote({ ...old, action: 'withdraw' });
  await expect(remote(upload)).rejects.toThrow();
  const shared = await f.inventory.share();
  expect(shared.parts[1]?.generation).toBe(1);
  await expect(remote({ ...old, action: 'withdraw' })).rejects.toThrow();
  expect(await f.guest.local.overview(f.guestRequest)).toEqual(shared);
});

it.each(['card', 'base'])('requires the original %s revision even when the visible content matches', async kind => {
  const f = await fixture();
  await f.both();
  if (kind === 'card') f.serverStore.db.prepare('UPDATE cards SET content_revision = content_revision + 2 WHERE id = ?')
    .run(f.shop.run.cardId);
  else f.serverStore.db.prepare('UPDATE team_project_agent_bases SET revision = revision + 2 WHERE project_id = ?')
    .run(f.project.projectId);
  await expect(f.owner.local.overview(f.request)).rejects.toThrow();
});

it('allows withdrawal while a project is paused and prevents opening or preparing an old preview', async () => {
  const f = await fixture();
  const build = await f.both();
  setProjectRunPause(f.serverStore, { projectId: f.project.projectId, paused: true });
  const status = await f.owner.local.overview(f.request);
  const mine = status.parts.find(part => part.actorId === f.ownerId)!;
  await expect(f.owner.local.build(build)).rejects.toThrow(PROJECT_PAUSE_MESSAGE);
  await f.owner.local.withdraw({ ...f.shop.input, selection: status.selection, digest: mine.digest!,
    generation: mine.generation, confirmed: true });
  expect((await f.owner.local.overview(f.request)).fingerprint).toBeNull();
});

it('requires a new local review after taking back a grant before the first upload', async () => {
  const f = await fixture();
  await f.grant();
  const approval = await f.inventory.prepare();
  await f.grant(false);
  await f.grant(true);
  await expect(f.guest.local.confirm(approval)).rejects.toThrow();
  expect(f.serverStore.db.prepare('SELECT * FROM team_joint_contributions').all()).toEqual([]);
  expect((await f.inventory.share()).parts[1]?.digest).toBe(approval.digest);
});

it('prepares once when the last person shares, without opening a folder or running member code', async () => {
  const f = await fixture();
  await f.checkout();
  await f.grant();
  const view = await f.shop.share();
  const input = { ...f.request, generations: view.parts.map(part => part.generation), selection: view.selection, confirmed: true as const };
  await expect(f.guest.local.schedule({ ...input, memberId: f.guestId })).rejects.toThrow();
  expect((await f.owner.local.schedule(input)).state).toBe('waiting');
  await f.owner.local.watch.tick();
  expect(await f.owner.local.watchState(f.request)).toMatchObject({ state: 'waiting' });
  const complete = await f.inventory.share();
  const requests = vi.spyOn(f.owner.remote, 'jointResult');
  await Promise.all([f.owner.local.watch.tick(), f.owner.local.watch.tick()]);
  await f.owner.local.watch.tick();
  expect(await f.owner.local.watchState(f.request)).toMatchObject({ state: 'completed', fingerprint: complete.fingerprint });
  const read = { ...f.request, fingerprint: complete.fingerprint!, confirmed: true as const, localOnly: true as const };
  const existing = await f.owner.local.build(read);
  expect(await f.owner.service().build(read)).toEqual(existing);
  const folders = readdirSync(join(f.owner.home, 'joint-previews'));
  expect(folders).toHaveLength(1);
  writeFileSync(join(f.owner.home, 'joint-previews', folders[0]!, 'inventory.json'), '[]');
  await expect(f.owner.local.build(read)).rejects.toThrow('lokale Vorschau');
  expect(readdirSync(join(f.owner.home, 'joint-previews'))).toHaveLength(1);
  expect(requests.mock.calls.filter(([, body]) => body.action === 'collect')).toHaveLength(1);
  expect(f.owner.open).not.toHaveBeenCalled();
}, 35_000);

// Use the coordinator's publication endpoint with a synthetic receipt. No checkout is needed to test retention.
async function reportSelection(f: Awaited<ReturnType<typeof fixture>>) {
  const { owner, request } = f;
  const view = await owner.local.overview(request);
  const actor = await owner.remote.checkoutSession(request.workspaceId);
  await owner.remote.jointResult(request, { action: 'publish', confirmed: true, selection: view.selection,
    fingerprint: view.fingerprint, commit: 'a'.repeat(40), checkedAt: new Date().toISOString(),
    outcome: view.check ? 'fields-passed' : 'assembled' }, actor);
  const published = await owner.local.overview(request);
  expect(published.report?.commit).toBe('a'.repeat(40));
  return published;
}

it.each(['card', 'date', 'base', 'reservation', 'local run'])('purges the entire reported selection on a new %s', async change => {
  const f = await fixture();
  await f.both();
  const previous = await reportSelection(f);
  const { db } = f.serverStore;
  const id = f.shop.run.cardId;
  const other = f.serverStore.createCard({ projectId: f.project.projectId, columnId: f.serverStore.card(id).columnId, title: 'Unrelated' });
  f.serverStore.updateCard({ id: other.id, title: 'Still unrelated' });
  db.prepare('UPDATE cards SET content_revision = content_revision WHERE id = ?').run(id);
  expect(await f.owner.local.overview(f.request)).toEqual(previous);
  const status = async () => (await f.owner.remote.teamManagerCoordination(f.project)).groups[0]!;
  expect((await status()).state).toBe('passed');
  if (change === 'card') f.serverStore.updateCard({ id, title: 'A new requirement' });
  if (change === 'date') f.serverStore.updateCard({ id, plannedDueDate: '2031-02-01' });
  if (change === 'base') await f.owner.remote.saveTeamAgentBase({ ...f.project, kind: 'empty',
    commit: previous.baseCommit, expectedRevision: 1 });
  if (change === 'reservation') await f.owner.remote.reserveMemberRun({ ...f.project, cardId: id,
    deviceId: f.owner.device.deviceId(), mutationId: randomUUID(), expectedRevision: 1, coordinationVersion: 1 });
  if (change === 'local run') db.prepare(`INSERT INTO team_manager_runs (run_id, origin, group_id, revision, card_id)
    VALUES (?, 'local', ?, ?, ?)`).run(randomUUID(), f.request.groupId, f.request.revision, id);
  const current = await status();
  expect(current.state).not.toBe('passed');
  if (change === 'date' || change === 'base' || change === 'reservation') {
    expect(current.state).toBe('waiting');
    expect(current.runs.find(run => run.cardId === id)).toEqual({ cardId: id, runId: null, at: null, state: 'waiting' });
    expect(current.runs.find(run => run.cardId === f.inventory.run.cardId)?.runId)
      .toBe(change === 'base' ? null : f.inventory.run.id);
  }
  expect(db.prepare('SELECT 1 FROM team_joint_contributions').all()).toEqual([]);
  expect(db.prepare('SELECT 1 FROM team_joint_reports').all()).toEqual([]);
  expect(db.prepare('SELECT generation FROM team_joint_versions').all()).toEqual([{ generation: 1 }, { generation: 1 }]);
});

it('retains the original manager evidence only for the exact adoption of both member runs', async () => {
  const f = await fixture();
  const { project, owner, guest, request, serverStore } = f;
  const status = async () => (await guest.remote.teamManagerCoordination(project)).groups[0]!;
  const commit = 'd'.repeat(40);
  const base = { ...project, commit, kind: 'commit' as const };
  await owner.remote.saveTeamAgentBase({ ...base, expectedRevision: 1 });
  expect((await status()).state).toBe('waiting');
  // Use the adoption ledger directly to exercise a partial receipt as well as a complete one.
  const record = serverStore.db.prepare('INSERT INTO team_review_base_sources VALUES (?,?,?,?,?,?,?,?)');
  for (const { run } of [f.shop, f.inventory]) {
    record.run(project.projectId, 2, commit, 1, run.baseCommit, run.id, request.groupId, request.revision);
    const report = await status();
    expect(report.runs.find(r => r.cardId === run.cardId)?.runId).toBe(run.id);
    expect(report.state).toBe(run.id === f.shop.run.id ? 'waiting' : 'passed');
  }
  await owner.remote.saveTeamAgentBase({ ...base, expectedRevision: 2 });
  expect((await status()).state).toBe('waiting');
});

it('preserves approvals after automatic Review moves on upgrade, including a nonzero consent generation', async () => {
  const { installTeamCoordination } = await import('../../src/main/team-coordination');
  const f = await fixture();
  await f.both();
  await f.grant(false);
  await f.grant();
  await f.inventory.share();
  const published = await reportSelection(f);
  const { db } = f.serverStore;
  expect(db.prepare('SELECT committed_revision FROM team_member_review_candidates').all())
    .toEqual([{ committed_revision: 1 }, { committed_revision: 1 }]);
  db.exec('DROP TRIGGER clear_joint_run');
  installTeamCoordination(db);
  installTeamCoordination(db);
  expect(await f.owner.local.overview(f.request)).toEqual(published);
});

it('removes old uploads on upgrade without erasing the report for the replacement run', async () => {
  const { installTeamCoordination } = await import('../../src/main/team-coordination');
  const f = await fixture(false);
  await f.both();
  const { db } = f.serverStore;
  // An older schema retained the previous run's files until the daily expiry.
  db.exec(`DROP TRIGGER clear_joint_run; DROP TRIGGER clear_joint_reservation; DROP TRIGGER advance_joint_consent;
    CREATE TRIGGER advance_joint_consent AFTER DELETE ON team_joint_contributions BEGIN
      DELETE FROM team_joint_reports WHERE group_id = OLD.group_id;
    END;`);
  const { owner, project } = f;
  const deviceId = owner.device.deviceId(), cardId = f.shop.run.cardId;
  const { run, coordination } = await owner.remote.reserveMemberRun({ ...project, deviceId, cardId,
    mutationId: randomUUID(), expectedRevision: 0, coordinationVersion: 1 });
  const target = { ...project, deviceId, runId: run.id };
  await owner.remote.claimMemberRun({ ...target, coordination });
  await owner.remote.reportMemberRun({ ...target, state: 'running' });
  const directory = memberWorktreeDestination(owner.store.worktreeBase, project.projectId, run.id);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'shop.json'), '{}');
  owner.local.record(run, coordination!, ['shop.json']);
  await owner.remote.reportMemberRun({ ...target, state: 'succeeded', exitCode: 0, changedPaths: ['shop.json'] });
  const preview = await owner.local.preview({ ...f.request, cardId, runId: run.id });
  await owner.local.confirm({ ...preview, confirmed: true });
  await f.inventory.share();
  const current = await reportSelection(f);
  expect(db.prepare('SELECT 1 FROM team_joint_contributions').all()).toHaveLength(3);
  installTeamCoordination(db);
  expect(db.prepare('SELECT selection FROM team_joint_contributions').all()).toEqual(
    [{ selection: current.selection }, { selection: current.selection }]);
  expect(db.prepare('SELECT generation FROM team_joint_versions WHERE run_id = ?').get(f.shop.run.id)).toEqual({ generation: 1 });
  expect(await owner.local.overview(f.request)).toEqual(current);
  f.advance(86_400_000);
  expect((await owner.local.overview(f.request)).report).toBeUndefined();
  expect(db.prepare('SELECT 1 FROM team_joint_reports').get()).toBeUndefined();
});

it('hints at the same report on both cards until the first share expires, even before the next purge', async () => {
  const f = await fixture();
  await f.checkout();
  await f.grant();
  await f.inventory.share();
  f.advance(45_000);
  const scope = await f.shop.share();
  const build = { ...f.request, fingerprint: scope.fingerprint!, confirmed: true as const };
  const hints = async () => (await f.guest.remote.board(f.project)).cards.map(card => card.coordination?.reportSharedAt);
  expect(await hints()).toEqual([undefined, undefined]);
  const result = await f.owner.local.build(build);
  const { report } = await f.owner.local.publish({ ...build, commit: result.commit });
  expect(report?.sharedAt).toBeTruthy();
  expect(await hints()).toEqual([report!.sharedAt, report!.sharedAt]);
  f.advance(86_400_000 - 45_000);
  expect(await hints()).toEqual([undefined, undefined]);
}, 40_000);

it('lets the same member withdraw their exact share from another device without authorizing another upload', async () => {
  const f = await fixture();
  await f.both();
  const view = await f.guest.local.overview(f.guestRequest);
  const part = view.parts.find(row => row.actorId === f.guestId)!;
  const deviceId = randomUUID();
  await f.guest.remote.jointResult(f.guestRequest, { action: 'withdraw', selection: view.selection, generation: part.generation,
    runId: part.runId, cardId: part.cardId, digest: part.digest, deviceId, confirmed: true }, await f.guest.remote.checkoutSession(f.project.workspaceId));
  const next = await f.owner.local.overview(f.request);
  expect(next.fingerprint).toBeNull();
  expect(next.parts.find(row => row.actorId === f.guestId)).toMatchObject({ generation: part.generation + 1, digest: null });
  expect(next.parts.find(row => row.actorId === f.ownerId)?.digest).toBeTruthy();
}, 30_000);
