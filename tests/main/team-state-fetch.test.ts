import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { holdMemberRun, holdStart } from '../../src/main/device-runs';
import { commitOf, repositoryOf } from '../../src/main/git-defaults';
import { fetchCheckout } from '../../src/main/git-fetch';
import { StudioStore } from '../../src/main/store';
import { TeamMemberDevice } from '../../src/main/team-member-device';
import { agentWorksIn, goForward, TeamStateFetch, withFollowMember } from '../../src/main/team-state-fetch';
import type { TeamAgentSetupService } from '../../src/main/team-agent-setup-service';
import type { TeamAgentSetup } from '../../src/shared/team-agent-setup';
import { reviewBaseMessages } from '../../src/shared/team-review-base';

vi.setConfig({ testTimeout: 120_000 });

const roots: string[] = [], stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', ['-c', 'user.name=Studio Test', '-c', 'user.email=studio-test@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}

/** The folder of a colleague, a bare repository instead of GitHub, and the owner who goes on and uploads. The team server is a stand-in here. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-state-fetch-'));
  roots.push(root);
  const owner = join(root, 'owner'), hub = join(root, 'hub.git'), path = join(root, 'shop');
  mkdirSync(owner); mkdirSync(join(root, 'app-data'));
  git(owner, 'init', '-q', '-b', 'main');
  writeFileSync(join(owner, 'app.txt'), 'one\n'); writeFileSync(join(owner, '.gitignore'), 'secret.txt\n');
  git(owner, 'add', '-A'); git(owner, 'commit', '-qm', 'One');
  git(root, 'clone', '-q', '--bare', owner, hub); git(root, 'clone', '-q', '-c', 'core.autocrlf=false', hub, path);
  git(owner, 'remote', 'add', 'origin', hub);
  const store = new StudioStore(join(root, 'app-data', 'studio.sqlite'));
  stores.push(store);
  const shared = { commit: git(owner, 'rev-parse', 'HEAD') };
  const next = (files: Record<string, string> = { 'app.txt': `${randomUUID()}\n` }, push = true) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(owner, name), text);
    git(owner, 'add', '-A', '-f'); git(owner, 'commit', '-qm', 'Next');
    if (push) git(owner, 'push', '-q', 'origin', 'HEAD:main');
    return shared.commit = git(owner, 'rev-parse', 'HEAD');
  };
  const head = () => git(path, 'rev-parse', 'HEAD');
  const scope = { workspaceId: randomUUID(), projectId: randomUUID(), expectedMemberId: randomUUID() };
  const read = async (): Promise<TeamAgentSetup> => {
    const ready = commitOf(path, shared.commit) !== null;
    return { kind: 'commit', commit: shared.commit, revision: 1, canManage: false, checkoutPath: path, localCommit: head(), ready, ...!ready && { canFetch: true as const } };
  };
  const service = { read: vi.fn(read), followGuard: vi.fn(() => () => true), fetchShared: vi.fn(async (_scope: unknown, automatic?: boolean) => {
    const problem = await fetchCheckout(path, automatic);
    if (problem) throw new Error(`Problem: ${problem}`);
    if (!commitOf(path, shared.commit)) throw new Error('Der neue Stand ist noch nicht hochgeladen.');
    return read();
  }) };
  const busy = { now: false }, fetches = new TeamStateFetch(store, service, () => busy.now);
  return { root, owner, hub, path, store, shared, next, head, scope, read, service, busy, fetches };
}

describe('getting the shared state by itself', () => {
  it('checks the same member and current team version just before advancing a known commit', async () => {
    const { fetches, scope, read, next, service, head, path } = fixture(), before = head();
    await fetches.set(scope, true);
    const two = next();
    git(path, 'fetch', '-q');
    const ordinary = await read();
    // Nothing to fetch. The second read is the only chance to learn of a late correction.
    const correction = { ...ordinary, corrected: true as const, revision: ordinary.revision + 1 };
    service.read.mockResolvedValueOnce(correction);
    expect(await fetches.after(scope, ordinary)).toMatchObject({ ...correction, follow: { on: true } });
    expect(service.read).toHaveBeenLastCalledWith(scope);
    expect(service.followGuard).toHaveBeenCalledWith(scope, path);
    expect(service.fetchShared).not.toHaveBeenCalled();
    expect(head()).toBe(before);
    service.read.mockResolvedValueOnce({ ...ordinary, revision: ordinary.revision + 1 });
    await fetches.after(scope, ordinary);
    expect(head()).toBe(before);
    service.read.mockRejectedValueOnce(Error('Access revoked'));
    await expect(fetches.after(scope, ordinary)).rejects.toThrow('Access revoked');
    expect(head()).toBe(before);
    expect((await fetches.after(scope, ordinary)).localCommit).toBe(two);
  });

  it('does not follow a different folder returned by a fetch or use a stale session after the final read', async () => {
    const { fetches, scope, read, next, service, head, path, owner } = fixture(), before = head();
    await fetches.set(scope, true);
    next();
    const pending = await read();
    git(path, 'fetch', '-q');
    const ready = await read();
    service.fetchShared.mockResolvedValueOnce(ready);
    await fetches.after(scope, { ...pending, checkoutPath: owner });
    expect(head()).toBe(before);
    let signedIn = true;
    service.followGuard.mockReturnValueOnce(() => signedIn);
    service.read.mockImplementationOnce(async () => { signedIn = false; return ready; });
    await expect(fetches.after(scope, ready)).rejects.toThrow(reviewBaseMessages.changed);
    expect(head()).toBe(before);
    expect(readFileSync(join(path, 'app.txt'), 'utf8')).toBe('one\n');
  });

  it('leaves a branch or local files changed during the last permission check in place', async () => {
    const { fetches, scope, read, next, service, head, path } = fixture(), before = head();
    await fetches.set(scope, true);
    next();
    git(path, 'fetch', '-q');
    const ready = await read();
    service.read.mockImplementationOnce(async () => {
      git(path, 'switch', '-qc', 'mine');
      return ready;
    });
    expect((await fetches.after(scope, ready)).follow?.stays).toBe('own');
    expect(git(path, 'symbolic-ref', 'HEAD')).toBe('refs/heads/mine');
    expect(head()).toBe(before);
    service.read.mockImplementationOnce(async () => {
      writeFileSync(join(path, 'notes.txt'), 'keep this\n');
      return ready;
    });
    expect((await fetches.after(scope, ready, new Date(), true)).follow?.stays).toBe('changes');
    expect(head()).toBe(before);
    expect(readFileSync(join(path, 'notes.txt'), 'utf8')).toBe('keep this\n');
  });

  it('gets a corrected commit from the chosen Git remote for future runs, without moving a clean checkout', async () => {
    const { fetches, scope, read, next, service, head, path } = fixture(), before = head();
    await fetches.set(scope, true);
    const latest = next({ 'app.txt': 'correction\n' });
    const corrected = async () => ({ ...await read(), corrected: true as const });
    service.read.mockImplementation(corrected);
    const receive = service.fetchShared.getMockImplementation()!;
    service.fetchShared.mockImplementation(async (...args) => ({ ...await receive(...args), corrected: true as const }));
    await fetches.tick();
    expect(service.fetchShared).toHaveBeenCalledExactlyOnceWith(scope, true);
    expect(await fetches.after(scope, await corrected(), new Date(), true)).toMatchObject({
      commit: latest, ready: true, localCommit: before, follow: { on: true },
    });
    expect(git(path, 'show', latest + ':app.txt')).toBe('correction');
    expect(head()).toBe(before);
    expect(readFileSync(join(path, 'app.txt'), 'utf8')).toBe('one\n');
    expect(service.fetchShared).toHaveBeenCalledOnce();
  });

  it('keeps a clean branch in place for an individual correction, even with following turned on', async () => {
    const { fetches, scope, read, next, service, head, path } = fixture(), before = head();
    await fetches.set(scope, true);
    next();
    const waiting = { ...await read(), corrected: true as const, correctionReady: true as const, canFetch: undefined };
    await fetches.after(scope, waiting);
    expect(service.fetchShared).not.toHaveBeenCalled();
    // A different version can become current while an ordinary fetch is in progress.
    service.fetchShared.mockImplementationOnce(async () => {
      await fetchCheckout(path, true);
      return { ...await read(), corrected: true as const };
    });
    const updated = await fetches.after(scope, await read());
    expect(updated).toMatchObject({ corrected: true, ready: true, localCommit: before });
    expect(head()).toBe(before);
    await fetches.after(scope, updated);
    await fetches.after(scope, { ...await read(), repositoryRequired: true });
    await fetches.after(scope, { ...await read(), repositoryName: 'Linked' });
    expect(head()).toBe(before);
  });

  it('does nothing before somebody switches it on', async () => {
    const { fetches, scope, read, next, service, head } = fixture(), before = head();
    next();
    expect(await fetches.after(scope, await read())).toMatchObject({ ready: false, canFetch: true, follow: { on: false } });
    await fetches.tick();
    expect(service.fetchShared).not.toHaveBeenCalled();
    expect(head()).toBe(before);
  });

  it('fetches and moves the clean folder forward, also without a window that asks', async () => {
    const { fetches, scope, next, head, path } = fixture();
    const two = next();
    expect(await fetches.set(scope, true)).toMatchObject({ ready: true, localCommit: two, follow: { on: true } });
    expect(head()).toBe(two);
    const three = next({ 'app.txt': 'three\n' });
    await fetches.tick();
    expect(head()).toBe(three);
    expect(readFileSync(join(path, 'app.txt'), 'utf8')).toBe('three\n');
    expect(git(path, 'status', '--porcelain')).toBe('');
    expect(git(path, 'symbolic-ref', 'HEAD')).toBe('refs/heads/main');
  });

  it('gives the state to whoever opens the project, without a click', async () => {
    const { fetches, scope, read, next, head } = fixture();
    await fetches.set(scope, true);
    const two = next();
    expect(await fetches.after(scope, await read())).toMatchObject({ ready: true, localCommit: two });
    expect(head()).toBe(two);
  });

  it('stops when it is switched off, for this person only', async () => {
    const { fetches, scope, read, next, head } = fixture(), before = head();
    await fetches.set(scope, true); await fetches.set({ ...scope, expectedMemberId: randomUUID() }, true);
    expect(await fetches.set(scope, false)).toMatchObject({ follow: { on: false } });
    next();
    expect(await fetches.after(scope, await read())).toMatchObject({ ready: false, follow: { on: false } });
    expect(head()).toBe(before);
  });

  it('keeps every change of the person and still fetches', async () => {
    const { fetches, scope, next, head, path } = fixture(), before = head();
    writeFileSync(join(path, 'app.txt'), 'mine\n');
    next();
    expect(await fetches.set(scope, true)).toMatchObject({ ready: true, localCommit: before, follow: { on: true, stays: 'changes' } });
    expect(readFileSync(join(path, 'app.txt'), 'utf8')).toBe('mine\n');
    git(path, 'checkout', '-q', '--', 'app.txt'); writeFileSync(join(path, 'new.txt'), 'mine\n');
    await fetches.tick();
    expect(head()).toBe(before);
    rmSync(join(path, 'new.txt'));
    await fetches.tick();
    expect(head()).not.toBe(before);
  });

  it('leaves the folder alone while an agent works in the project', async () => {
    const { fetches, scope, next, head, busy } = fixture(), before = head();
    busy.now = true;
    const two = next();
    expect(await fetches.set(scope, true)).toMatchObject({ ready: true, localCommit: before, follow: { stays: 'agent' } });
    busy.now = false;
    await fetches.tick();
    expect(head()).toBe(two);
  });

  it('says why it did not work and tries again later, longer apart each time', async () => {
    const { fetches, scope, read, next, service, hub, head } = fixture();
    const two = next();
    renameSync(hub, hub + '-away');
    const failed = await fetches.set(scope, true);
    expect(failed).toMatchObject({ ready: false, canFetch: true, follow: { on: true, problem: 'Problem: missing' } });
    const calls = service.fetchShared.mock.calls.length;
    // The window asks every few seconds. That must not become a call each time.
    await fetches.after(scope, await read()); await fetches.after(scope, await read());
    expect(service.fetchShared).toHaveBeenCalledTimes(calls);
    await fetches.tick(new Date(Date.now() + 61_000));
    expect(service.fetchShared).toHaveBeenCalledTimes(calls + 1);
    await fetches.tick(new Date(Date.now() + 2 * 61_000));
    expect(service.fetchShared).toHaveBeenCalledTimes(calls + 1);
    renameSync(hub + '-away', hub);
    await fetches.tick(new Date(Date.now() + 60 * 60_000));
    expect(head()).toBe(two);
    expect((await fetches.after(scope, await read())).follow).toEqual({ on: true });
  });

  it('does not let an old failure hold up a newer state', async () => {
    const { fetches, scope, read, next, head } = fixture();
    await fetches.set(scope, true);
    next(undefined, false);
    expect(await fetches.after(scope, await read())).toMatchObject({ follow: { problem: 'Der neue Stand ist noch nicht hochgeladen.' } });
    const three = next();
    expect(await fetches.after(scope, await read())).toMatchObject({ ready: true });
    expect(head()).toBe(three);
  });

  it('asks Git once when several windows look at the same time, and never opens a window for it', async () => {
    const { fetches, scope, read, next, service } = fixture();
    await fetches.set(scope, true);
    next();
    const setup = await read();
    await Promise.all([fetches.after(scope, setup), fetches.after(scope, setup), fetches.tick()]);
    expect(service.fetchShared).toHaveBeenCalledTimes(1);
    expect(service.fetchShared.mock.calls[0]![1]).toBe(true);
  });

  it('has nothing to say about a folder without a shared commit', async () => {
    const { fetches, scope, read } = fixture();
    expect(await fetches.after(scope, { ...await read(), kind: 'empty' })).not.toHaveProperty('follow');
    expect(await fetches.after({ ...scope, expectedMemberId: undefined }, await read())).not.toHaveProperty('follow');
  });
});

describe('personal correction downloads', () => {
  function personal() {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-package-follow-'));
    roots.push(root);
    const store = new StudioStore(join(root, 'desktop.sqlite'));
    stores.push(store);
    const scope = { workspaceId: randomUUID(), projectId: randomUUID(), expectedMemberId: randomUUID() };
    const packetTarget = '7'.repeat(64), grantId = randomUUID();
    const source = { grantId, cardId: randomUUID(), runId: randomUUID(), transferId: randomUUID(), baseCommit: 'a'.repeat(40) };
    const setup: TeamAgentSetup = { kind: 'commit', revision: 3, commit: 'b'.repeat(40), localCommit: source.baseCommit,
      checkoutPath: root, corrected: true, ready: false, canManage: false, packetTarget, incomingCorrection: source };
    const ready = { ...setup, ready: true, incomingCorrection: undefined };
    const service = { read: vi.fn(async () => setup), fetchShared: vi.fn<TeamAgentSetupService['fetchShared']>(async () => ready) };
    const device = new TeamMemberDevice(store.db);
    const bind = (path: string, member = scope.expectedMemberId) => device.setCheckout(scope.workspaceId, scope.projectId, member, path);
    bind(root);
    const open = () => {
      const fetches = new TeamStateFetch(store, service);
      device.onCheckoutChange = selected => fetches.checkoutChanged(selected);
      return fetches;
    };
    return { scope, setup, ready, packetTarget, source, service, open, fetches: open(), bind, root, device, store };
  }

  it('ends only packet consent on a round trip between polls, including after reopening', async () => {
    const { fetches, scope, setup, ready, service, packetTarget, open, bind, root } = personal();
    await fetches.set(scope, true);
    await fetches.set(scope, false, true, packetTarget);
    const other = join(root, 'other'), member = randomUUID();
    bind(root + '/same/..');
    bind(root, member);
    bind(other, member);
    expect((await fetches.after(scope, ready)).follow).toEqual({ on: true, packets: true, packetTarget });
    bind(other);
    bind(root);
    fetches.stop();
    const restarted = open();
    await restarted.tick();
    expect((await restarted.after(scope, setup)).follow).toEqual({ on: true, packets: false, packetTarget });
    expect(service.fetchShared).toHaveBeenCalledOnce();
    service.read.mockResolvedValue({ ...setup, canFetch: true });
    await restarted.tick();
    expect(service.fetchShared).toHaveBeenLastCalledWith(scope, true);
    restarted.stop();
  });

  it('rolls back both the folder and consent if either part of the change fails', async () => {
    const { fetches, scope, ready, packetTarget, bind, root, store, device } = personal();
    await fetches.set(scope, false, true, packetTarget);
    const change = () => bind(join(root, 'other'));
    expect(store.db.transaction(() => { change(); throw Error('cancel'); })).toThrow('cancel');
    expect((await fetches.after(scope, ready)).follow?.packets).toBe(true);
    store.db.exec(`CREATE TEMP TRIGGER fail_choice BEFORE UPDATE ON settings
      WHEN NEW.key GLOB 'team_state_fetch:*' BEGIN SELECT RAISE(ABORT, 'no save'); END;`);
    expect(change).toThrow('no save');
    expect(device.checkout(scope.workspaceId, scope.projectId, scope.expectedMemberId)).toBe(root);
    expect((await fetches.after(scope, ready)).follow?.packets).toBe(true);
  });

  it('cannot revive a pending opt-in by returning to the same folder before the response', async () => {
    const { fetches, scope, setup, packetTarget, bind, root, service } = personal();
    let reply!: (result: TeamAgentSetup) => void;
    service.read.mockReturnValueOnce(new Promise<TeamAgentSetup>(resolve => { reply = resolve; }));
    const first = fetches.set(scope, false, true, packetTarget);
    bind(join(root, 'other'));
    bind(root);
    reply(setup);
    await expect(first).rejects.toThrow(reviewBaseMessages.changed);
    await fetches.tick();
    expect(service.fetchShared).not.toHaveBeenCalled();
  });

  it('invalidates an in-flight packet on a folder round trip but not on an aborted change', async () => {
    const { request, first, finish, ready, bind, root, store } = await pendingPacket();
    const other = join(root, 'other');
    expect(store.db.transaction(() => { bind(other); throw Error('cancel'); })).toThrow('cancel');
    expect(request.current()).toBe(true);
    bind(other);
    bind(root);
    expect(request.current()).toBe(false);
    finish(ready);
    await expect(first).rejects.toThrow(reviewBaseMessages.changed);
  });

  it('keeps prior Git consent separate and strips manual pickup fields before automatic requests', async () => {
    const { fetches, scope, setup, service, packetTarget, source } = personal();
    expect((await fetches.set(scope, true)).follow).toEqual({ on: true, packets: false, packetTarget });
    await fetches.tick();
    expect(service.fetchShared).not.toHaveBeenCalled();
    const manual = { ...scope, grantId: source.grantId, packetTarget };
    await fetches.after(manual, { ...setup, canFetch: true });
    expect(service.fetchShared).toHaveBeenCalledExactlyOnceWith(scope, true);
    expect(service.read).toHaveBeenCalledWith(scope);
  });

  it('remembers explicit packet consent only in the selected folder and for that member, even with Git off', async () => {
    const { fetches, scope, setup, ready, service, packetTarget, source, open } = personal();
    await expect(fetches.set(scope, false, true, '8'.repeat(64))).rejects.toThrow(reviewBaseMessages.changed);
    await expect(fetches.set(scope, false, true)).rejects.toThrow(reviewBaseMessages.changed);
    expect(service.fetchShared).not.toHaveBeenCalled();
    // A stale Git toggle from a different window must not change the stored Git preference.
    expect((await fetches.set(scope, true, true, packetTarget)).follow).toEqual({ on: false, packets: true, packetTarget });
    expect(service.fetchShared).toHaveBeenCalledExactlyOnceWith(scope, true,
      expect.objectContaining({ packetTarget, grantId: source.grantId, git: false }));
    fetches.stop();
    const reopened = open();
    await reopened.after({ ...scope, expectedMemberId: randomUUID() }, setup);
    await reopened.after(scope, { ...setup, incomingCorrection: undefined, canFetch: true });
    await reopened.after(scope, { ...setup, correctionReady: true });
    expect(service.fetchShared).toHaveBeenCalledOnce();
    const grantId = randomUUID();
    service.read.mockResolvedValue({ ...setup, incomingCorrection: { ...source, grantId } });
    await reopened.tick();
    expect(service.fetchShared).toHaveBeenCalledTimes(2);
    expect(service.fetchShared).toHaveBeenLastCalledWith(scope, true, expect.objectContaining({ grantId, packetTarget, git: false }));
    service.read.mockResolvedValue(ready);
    expect((await reopened.after(scope, ready)).follow?.packets).toBe(true);
    expect((await reopened.set(scope, true, false)).follow).toEqual({ on: false, packets: false, packetTarget });
    service.read.mockResolvedValue(setup);
    await reopened.tick();
    expect(service.fetchShared).toHaveBeenCalledTimes(2);
  });

  it('keeps pickup off after a restart when the server could not refresh the folder on opt-out', async () => {
    const { fetches, scope, service, packetTarget, open } = personal();
    await fetches.set(scope, false, true, packetTarget);
    service.read.mockRejectedValueOnce(Error('offline'));
    await expect(fetches.set(scope, false, false)).rejects.toThrow('offline');
    fetches.stop();
    const restarted = open();
    await restarted.tick();
    expect(service.fetchShared).toHaveBeenCalledOnce();
    restarted.stop();
  });

  it('reports either saved choice for the local member without refreshing the team or fetching', async () => {
    const { fetches, scope, packetTarget, service } = personal();
    const remote = { sessionGuard: () => () => true,
      checkoutSession: vi.fn(async () => ({ memberId: scope.expectedMemberId, fingerprint: 'local' })) };
    const follows = () => withFollowMember(remote, scope, () => fetches.canStopFollowing(scope));
    expect(await follows()).toBe(false);
    await fetches.set(scope, true);
    expect(await follows()).toBe(true);
    await fetches.set(scope, false);
    await fetches.set(scope, false, true, packetTarget);
    service.read.mockClear();
    service.fetchShared.mockClear();
    expect(await follows()).toBe(true);
    expect(fetches.canStopFollowing({ ...scope, projectId: randomUUID() })).toBe(false);
    expect(fetches.canStopFollowing({ ...scope, expectedMemberId: randomUUID() })).toBe(false);
    fetches.stopFor(scope);
    expect(await follows()).toBe(false);
    expect(service.read).not.toHaveBeenCalled();
    expect(service.fetchShared).not.toHaveBeenCalled();
  });

  it.each(['git', 'packet'])('offers a local stop during the first pending %s opt-in', async source => {
    const { fetches, scope, setup, packetTarget, service } = personal();
    let finish!: (value: TeamAgentSetup) => void;
    service.read.mockReturnValueOnce(new Promise<TeamAgentSetup>(resolve => { finish = resolve; }));
    const first = source === 'packet' ? fetches.set(scope, false, true, packetTarget) : fetches.set(scope, true);
    expect(fetches.canStopFollowing(scope)).toBe(true);
    fetches.stopFor(scope);
    expect(fetches.canStopFollowing(scope)).toBe(false);
    finish(setup);
    await expect(first).rejects.toThrow(reviewBaseMessages.changed);
    expect(fetches.canStopFollowing(scope)).toBe(false);
    expect(service.read).toHaveBeenCalledTimes(1);
    expect(service.fetchShared).not.toHaveBeenCalled();
  });

  it('turns off both automatic sources locally, including a pending choice and a restart', async () => {
    const { fetches, scope, setup, packetTarget, service, open } = personal();
    await fetches.set(scope, true);
    await fetches.set(scope, true, true, packetTarget);
    const other = { ...scope, projectId: randomUUID() };
    await fetches.set(other, true);
    let resolve!: (value: TeamAgentSetup) => void;
    service.read.mockReturnValueOnce(new Promise<TeamAgentSetup>(finish => { resolve = finish; }));
    const pending = fetches.set(scope, true, true, packetTarget);
    const remote = { sessionGuard: () => () => true,
      checkoutSession: vi.fn(async () => ({ memberId: scope.expectedMemberId, fingerprint: 'test' })) };
    service.read.mockClear();
    await withFollowMember(remote, scope, () => fetches.stopFor(scope));
    expect(service.read).not.toHaveBeenCalled();
    resolve(setup);
    await expect(pending).rejects.toThrow(reviewBaseMessages.changed);
    fetches.stop();
    const restarted = open();
    expect((await restarted.after(scope, setup)).follow).toMatchObject({ on: false, packets: false });
    expect((await restarted.after(other, setup)).follow).toMatchObject({ on: true });
    restarted.stop();
  });

  it('rejects a stale team account before changing the local preference', async () => {
    const { fetches, scope, setup } = personal();
    await fetches.set(scope, true);
    const stop = vi.fn(() => fetches.stopFor(scope));
    let live = true;
    const remote = { sessionGuard: () => () => live,
      checkoutSession: vi.fn(async () => ({ memberId: randomUUID() as string, fingerprint: 'test' })) };
    await expect(withFollowMember(remote, scope, stop)).rejects.toThrow(reviewBaseMessages.changed);
    remote.checkoutSession.mockImplementationOnce(async () => {
      live = false;
      return { memberId: scope.expectedMemberId, fingerprint: 'test' };
    });
    await expect(withFollowMember(remote, scope, stop)).rejects.toThrow(reviewBaseMessages.changed);
    await expect(withFollowMember(remote, { ...scope, projectId: 'old:member' }, stop)).rejects.toThrow(reviewBaseMessages.changed);
    expect(remote.checkoutSession).toHaveBeenCalledTimes(2);
    expect(stop).not.toHaveBeenCalled();
    expect((await fetches.after(scope, setup)).follow?.on).toBe(true);
  });

  it('never restores an old packet view if the connection changes on a failed transfer', async () => {
    const { fetches, scope, packetTarget, service } = personal();
    let live = true;
    Object.assign(service, { followSession: () => () => live });
    service.fetchShared.mockImplementationOnce(async () => { live = false; throw Error('offline'); });
    await expect(fetches.set(scope, false, true, packetTarget)).rejects.toThrow(reviewBaseMessages.changed);
  });

  it('persists Git opt-out offline while keeping a separate packet choice', async () => {
    const { fetches, scope, setup, packetTarget, service, open } = personal();
    await fetches.set(scope, true);
    await fetches.set(scope, true, true, packetTarget);
    service.read.mockRejectedValueOnce(Error('offline'));
    await expect(fetches.set(scope, false)).rejects.toThrow('offline');
    fetches.stop();
    const restarted = open();
    expect((await restarted.after(scope, { ...setup, ready: true })).follow).toMatchObject({ on: false, packets: true });
    restarted.stop();
  });

  it('can turn off package pickup after loss of a grant while preserving independent Git permission', async () => {
    const { fetches, scope, setup, packetTarget, service } = personal();
    await fetches.set(scope, true);
    service.read.mockResolvedValue({ ...setup, canFetch: true });
    await fetches.set(scope, true, true, packetTarget);
    expect(service.fetchShared).toHaveBeenCalledExactlyOnceWith(scope, true, expect.objectContaining({ git: true }));
    const revoked = { ...setup, incomingCorrection: undefined };
    service.read.mockResolvedValue(revoked);
    expect((await fetches.after(scope, revoked)).follow?.packets).toBe(true);
    expect((await fetches.set(scope, false, false)).follow).toEqual({ on: true, packets: false, packetTarget });
    service.read.mockResolvedValue(setup);
    await fetches.tick();
    expect(service.fetchShared).toHaveBeenCalledOnce();
  });

  async function pendingPacket(withGit = false) {
    const fixture = personal();
    const { fetches, scope, setup, ready, service, packetTarget } = fixture;
    if (withGit) {
      await fetches.set(scope, true);
      service.read.mockResolvedValue({ ...setup, canFetch: true });
    }
    let finish!: (result: TeamAgentSetup) => void, fail!: (reason: Error) => void;
    service.fetchShared.mockReturnValueOnce(new Promise<TeamAgentSetup>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    }));
    const first = fetches.set(scope, withGit, true, packetTarget);
    await vi.waitFor(() => expect(service.fetchShared).toHaveBeenCalledOnce());
    const request = service.fetchShared.mock.calls[0]![2]!;
    expect(request.current()).toBe(true);
    // index-pack has finished. The original request is still rechecking its grant.
    const observation = await fetches.after(scope, ready);
    expect(observation).toMatchObject({ ready: true, follow: { on: withGit, packets: true } });
    return { ...fixture, request, first, finish, fail };
  }

  it('discards an in-flight packet on a local stop and requires opt-in again after reconnecting', async () => {
    const { fetches, scope, setup, ready, request, first, finish, packetTarget, source, service, open } = await pendingPacket(true);
    const remote = { sessionGuard: () => () => true,
      checkoutSession: vi.fn(async () => ({ memberId: scope.expectedMemberId, fingerprint: 'local' })) };
    await withFollowMember(remote, scope, () => fetches.stopFor(scope));
    expect(request.current()).toBe(false);
    finish(ready);
    await expect(first).rejects.toThrow(reviewBaseMessages.changed);
    fetches.stop();

    const next = open(), grantId = randomUUID();
    const renewed: TeamAgentSetup = { ...setup, canFetch: true, incomingCorrection: { ...source, grantId } };
    service.read.mockResolvedValue(renewed);
    service.fetchShared.mockClear();
    const enable = () => withFollowMember(remote, scope, () => next.set(scope, false, true, packetTarget));
    remote.checkoutSession.mockRejectedValueOnce(Error('Signed out'));
    await expect(enable()).rejects.toThrow('Signed out');
    await next.tick();
    expect((await next.after(scope, renewed)).follow).toMatchObject({ on: false, packets: false });
    expect(service.fetchShared).not.toHaveBeenCalled();
    const result = await enable();
    expect(result.follow).toMatchObject({ on: false, packets: true });
    expect(service.fetchShared).toHaveBeenCalledExactlyOnceWith(scope, true, expect.objectContaining({ grantId, packetTarget, git: false }));
    expect(request.current()).toBe(false);
    next.stop();
  });

  it.each([false, true])('observes the exact received object without cancelling its final grant check (Git %s)', async withGit => {
    const { fetches, scope, ready, request, first, finish, service } = await pendingPacket(withGit);
    expect(request.current()).toBe(true);
    for (const other of [{ projectId: randomUUID() }, { workspaceId: randomUUID() }, { expectedMemberId: randomUUID() }]) {
      const elsewhere = await fetches.after({ ...scope, ...other }, { ...ready, revision: 99 });
      expect(elsewhere.follow?.packets).toBe(false);
    }
    expect(request.current()).toBe(true);
    finish(ready);
    await expect(first).resolves.toMatchObject({ ready: true, follow: { packets: true, on: withGit } });
    expect(service.fetchShared).toHaveBeenCalledOnce();
  });

  it('still requires the final grant check after observing the received object', async () => {
    const { first, fail, request } = await pendingPacket();
    expect(request.current()).toBe(true);
    fail(Error(reviewBaseMessages.denied));
    await expect(first).resolves.toMatchObject({ ready: false, follow: { problem: reviewBaseMessages.denied } });
  });

  it.each(['revision', 'team commit', 'local HEAD', 'folder', 'target', 'grant', 'withdrawal', 'off'])(
    'cancels the pickup on a changed %s even after observing the received object', async change => {
      const { fetches, scope, setup, ready, first, request, source, finish } = await pendingPacket();
      const different: Record<string, TeamAgentSetup> = {
        revision: { ...ready, revision: ready.revision + 1 },
        'team commit': { ...ready, commit: 'c'.repeat(40) },
        'local HEAD': { ...ready, localCommit: 'd'.repeat(40) },
        folder: { ...ready, checkoutPath: join(ready.checkoutPath!, 'different') },
        target: { ...ready, packetTarget: '9'.repeat(64) },
        grant: { ...ready, incomingCorrection: { ...source, grantId: randomUUID() } },
        withdrawal: { ...setup, incomingCorrection: undefined },
      };
      if (change === 'off') await fetches.set(scope, false, false);
      else await fetches.after(scope, different[change]!);
      expect(request.current()).toBe(false);
      // A late matching observation cannot reactivate a cancelled request.
      await fetches.after(scope, ready);
      expect(request.current()).toBe(false);
      finish(ready);
      await expect(first).rejects.toThrow(reviewBaseMessages.changed);
    });

  it.each(['off', 'revoked', 'different grant', 'different folder'])('invalidates an unfinished pickup on %s', async reason => {
    const { fetches, scope, setup, ready, packetTarget, source, service } = personal();
    let finish!: (result: TeamAgentSetup) => void;
    service.fetchShared.mockReturnValueOnce(new Promise<TeamAgentSetup>(resolve => { finish = resolve; }));
    const first = fetches.set(scope, false, true, packetTarget);
    await vi.waitFor(() => expect(service.fetchShared).toHaveBeenCalledOnce());
    const request = service.fetchShared.mock.calls[0]![2]!;
    expect(request.current()).toBe(true);
    const fresh = reason === 'off' ? fetches.set(scope, false, false) : fetches.after(scope,
      reason === 'different folder' ? { ...setup, checkoutPath: join(setup.checkoutPath!, 'other'), packetTarget: '9'.repeat(64) }
        : { ...setup, incomingCorrection: reason === 'revoked' ? undefined : { ...source, grantId: randomUUID() } });
    expect(request.current()).toBe(false);
    expect(await fresh).toMatchObject({ ready: false, follow: { packets: reason === 'revoked' || reason === 'different grant' } });
    finish(ready);
    await expect(first).rejects.toThrow(reviewBaseMessages.changed);
    if (reason === 'off' || reason === 'different folder') {
      expect((await fetches.after(scope, setup)).follow?.packets).toBe(false);
      expect(service.fetchShared).toHaveBeenCalledOnce();
    }
  });

  it.each(['switch off', 'change folder'])('discards a late permission check after %s', async reason => {
    const { fetches, scope, setup, service, packetTarget } = personal();
    let reply!: (result: TeamAgentSetup) => void;
    service.read.mockReturnValueOnce(new Promise<TeamAgentSetup>(resolve => { reply = resolve; }));
    const first = fetches.set(scope, false, true, packetTarget);
    if (reason === 'switch off') await fetches.set(scope, false, false);
    else await fetches.after(scope, { ...setup, packetTarget: '9'.repeat(64), checkoutPath: join(setup.checkoutPath!, 'other') });
    reply(setup);
    await expect(first).rejects.toThrow(reviewBaseMessages.changed);
    await fetches.tick();
    expect(service.fetchShared).not.toHaveBeenCalled();
  });

  it('rechecks the grant for a new attempt on the same commit, never reusing an error or another folder’s success', async () => {
    const { fetches, scope, setup, ready, service, packetTarget, source } = personal();
    service.fetchShared.mockRejectedValueOnce(Error('private file name'));
    const first = await fetches.set(scope, false, true, packetTarget);
    expect(first.follow?.problem).toBe(reviewBaseMessages.unconfirmed);
    await fetches.after(scope, setup);
    expect(service.fetchShared).toHaveBeenCalledOnce();
    const renewed = { ...setup, incomingCorrection: { ...source, grantId: randomUUID() } };
    service.fetchShared.mockResolvedValueOnce({ ...ready, packetTarget: '0'.repeat(64) });
    await expect(fetches.after(scope, renewed)).rejects.toThrow(reviewBaseMessages.changed);
    const next = await fetches.after(scope, renewed);
    expect(next.ready).toBe(true);
    expect(next.follow?.problem).toBeUndefined();
    expect(service.fetchShared).toHaveBeenCalledTimes(3);
  });
});

describe('moving a folder forward', () => {
  const ready = () => { const t = fixture(), two = t.next(); git(t.path, 'fetch', '-q'); return { ...t, two, before: t.head() }; };

  it('only goes forward and never joins anything', async () => {
    const { path, two, head } = ready();
    writeFileSync(join(path, 'own.txt'), 'own\n'); git(path, 'add', '-A'); git(path, 'commit', '-qm', 'own');
    const own = head();
    expect(await goForward(path, two)).toBe('own');
    expect(head()).toBe(own);
    // Whoever works on from the shared state has it already.
    git(path, 'reset', '-q', '--hard', two);
    writeFileSync(join(path, 'own.txt'), 'own\n'); git(path, 'add', '-A'); git(path, 'commit', '-qm', 'own');
    const ahead = head();
    expect(await goForward(path, two)).toBeNull();
    expect(head()).toBe(ahead);
  });

  it('does not touch a folder without a branch or in the middle of something', async () => {
    const { path, two, before, head } = ready();
    git(path, 'switch', '-q', '--detach');
    expect(await goForward(path, two)).toBe('own');
    expect(head()).toBe(before);
  });

  it('does not overwrite a file that Git ignores', async () => {
    const { path, next, head } = fixture(), before = head();
    writeFileSync(join(path, 'secret.txt'), 'mine\n');
    const two = next({ 'secret.txt': 'theirs\n' });
    git(path, 'fetch', '-q');
    expect(await goForward(path, two)).toBe('changes');
    expect(head()).toBe(before);
    expect(readFileSync(join(path, 'secret.txt'), 'utf8')).toBe('mine\n');
    expect(git(path, 'status', '--porcelain')).toBe('');
  });

  it('runs no hook and leaves files with a filter to the person', async () => {
    const { root, path, next, two, head } = ready(), mark = join(root, 'ran');
    mkdirSync(join(path, '.git', 'hooks'), { recursive: true });
    writeFileSync(join(path, '.git', 'hooks', 'post-merge'), `#!/bin/sh\necho ran > '${mark}'\n`, { mode: 0o755 });
    expect(await goForward(path, two)).toBeNull();
    expect(head()).toBe(two);
    expect(existsSync(mark)).toBe(false);
    const three = next({ '.gitattributes': '*.png filter=lfs diff=lfs merge=lfs -text\n' });
    git(path, 'fetch', '-q');
    expect(await goForward(path, three)).toBe('filter');
    expect(head()).toBe(two);
  });
});

describe('an agent in the project', () => {
  it('counts shared runs of this project and own runs in the same folder', () => {
    const { store, path, root, scope } = fixture(), id = repositoryOf(path).id, other = join(root, 'other');
    mkdirSync(other); git(other, 'init', '-q');
    const works = () => agentWorksIn(store, scope.projectId, id);
    expect(works()).toBe(false);
    const release = holdMemberRun(store.db, { workspaceId: scope.workspaceId, projectId: scope.projectId, cardId: randomUUID() });
    expect(works()).toBe(true);
    release();
    const own = store.createProject({ name: 'Own', path }), foreign = store.createProject({ name: 'Other', path: other });
    const away = holdStart(store.db, { projectId: foreign.id, cardId: randomUUID() });
    expect(works()).toBe(false);
    away();
    const here = holdStart(store.db, { projectId: own.id, cardId: randomUUID() });
    expect(works()).toBe(true);
    here();
    expect(works()).toBe(false);
  });
});
