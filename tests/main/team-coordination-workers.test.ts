import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { runTeamMemberWorker } from '../../src/main/team-member-worker';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, setTeamCapabilityGrant } from '../../src/main/team-workspace';

// Two real CLI processes. Only Inventar knows the field name until its answer crosses the bridge.
const script = `
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
const [role, prompt] = process.argv.slice(2);
const url = process.env.BRANCHLOOM_TEAM_URL;
const token = process.env.BRANCHLOOM_TEAM_TOKEN;
if (!url || new URL(url).hostname !== '127.0.0.1' || !token || prompt.includes(token)
  || !prompt.includes('Stock counts are integers.') || !prompt.includes('BRANCHLOOM_TEAM_URL')
  || !prompt.includes('private-' + role) || prompt.includes(role === 'Shop' ? 'private-Inventar' : 'private-Shop')
  || prompt.includes('private-host')) throw new Error('Incorrect task context');
const signal = AbortSignal.timeout(7000);
async function exchange(message) {
  const response = await fetch(url, { signal, redirect: 'error', method: message ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: message && JSON.stringify({ ...message, mutationId: randomUUID() }) });
  if (!response.ok) throw new Error('Bridge status ' + response.status);
  const data = await response.json();
  if (data.cards.find(card => card.id === data.yourCard)?.title !== role || data.cards.length !== 2 ||
    data.agreement !== 'Stock counts are integers.' || JSON.stringify(data).includes('private-'))
    throw new Error('Incorrect bridge scope');
  return data;
}
async function peer(kind, replyTo) {
  for (let i = 0; i < 30; i++) {
    const data = await exchange();
    const found = data.messages.find(item => item.cardId !== data.yourCard && item.kind === kind
      && (!replyTo || item.replyTo === replyTo));
    if (found) return found;
    await wait(180, undefined, { signal });
  }
  throw new Error('Peer did not respond');
}
if (role === 'Shop') {
  const request = await exchange({ kind: 'question', text: 'Which stock field?' });
  const question = request.messages.find(item => item.kind === 'question' && item.cardId === request.yourCard);
  const answer = await peer('answer', question.id);
  writeFileSync('shop.json', JSON.stringify({ stockField: answer.text }));
  await exchange({ kind: 'note', text: 'shop.json reads ' + answer.text });
} else {
  const question = await peer('question');
  if (question.text !== 'Which stock field?') throw new Error('Unexpected question');
  const field = 'stock_' + randomUUID().slice(0, 8);
  writeFileSync('inventory.json', JSON.stringify([{ [field]: 12 }, { [field]: 0 }]));
  await exchange({ kind: 'answer', replyTo: question.id, text: field });
  if ((await peer('note')).text !== 'shop.json reads ' + field) throw new Error('Missing handoff');
}
`;

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'core.hooksPath=disabled-hooks', ...args],
    { cwd, encoding: 'utf8', windowsHide: true, timeout: 5000 }).trim();
}

it('coordinates two independently authenticated member CLIs over HTTP and uses the live answer in separate worktrees', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-coordination-'));
  const file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  let server = new TeamCoordinatorHttp(store);
  try {
    const host = join(root, 'host');
    mkdirSync(host);
    git(host, 'init', '-q');
    git(host, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
      'commit', '--no-gpg-sign', '--allow-empty', '-qm', 'base');
    const base = git(host, 'rev-parse', 'HEAD');
    const cli = join(root, 'worker.mjs');
    writeFileSync(cli, script);
    const projectId = store.createProject({ name: 'Demo', path: host }).id;
    const columnId = store.snapshot(projectId).columns[0]!.id;
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Demo', ownerName: 'Owner', projectId });
    const workspaceId = owner.workspaceId;
    let coordinatorUrl = await server.start();
    const remote = (memberId: string, credential: string) => new TeamRemoteClient({
      get: async (id: string) => id === workspaceId ? { coordinatorUrl, memberId, credential } : null,
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const profile = (name: string) => {
      const { member, credential } = acceptTeamMemberInvite(store.db,
        createTeamMemberInvite(store.db, owner.credential, workspaceId, 'developer').secret, name);
      setTeamCapabilityGrant(store.db, owner.credential, projectId, member.id, 'start_agent', true);
      const cardId = store.createCard({ projectId, columnId, title: name, description: 'private-' + name + ' stockLookup' }).id;
      const checkoutPath = join(root, name);
      git(root, 'clone', '-q', '--no-hardlinks', host, checkoutPath);
      const client = remote(member.id, credential);
      const target = { workspaceId, projectId, cardId };
      return { member, client, target, checkoutPath, start: () => runTeamMemberWorker({
        ...target, remote: client, expectedRevision: 0, mutationId: randomUUID(), deviceId: randomUUID(),
        checkoutPath, worktreeBase: join(root, 'worktrees-' + name), signal: AbortSignal.timeout(12000),
        agent: { id: randomUUID(), kind: 'custom', name, command: process.execPath, args: [cli, name, '{prompt}'], enabled: true, model: null },
      }) };
    };
    const shop = profile('Shop'), inventory = profile('Inventar');
    store.saveNote({ projectId, title: 'Private', body: 'private-host', tags: [], links: [shop.target.cardId] });
    const admin = remote(owner.owner.id, owner.credential);
    const scope = { projectId, workspaceId };
    const cards = [shop.target.cardId, inventory.target.cardId];
    store.createCard({ projectId, columnId, title: 'Loading screen', description: 'Show a landscape.' });
    const proposed = await admin.teamManagerCoordination(scope);
    expect(proposed.proposals).toHaveLength(1);
    expect(new Set(proposed.proposals[0]!.cardIds)).toEqual(new Set(cards));
    const check = { kind: 'json-fields' as const, mappingCardId: cards[0]!, mappingFile: 'shop.json',
      recordsCardId: cards[1]!, recordsFile: 'inventory.json' };
    const approval = { expectedCards: proposed.proposals[0]!.expectedCards, check, expectedMessages: 0 };
    const saved = await admin.saveTeamCoordination({ ...shop.target, cardIds: [shop.target.cardId, inventory.target.cardId],
      expectedRevision: 0, groupId: null, agreement: 'Stock counts are integers.', ...approval });
    expect((await shop.client.teamManagerCoordination(scope)).groups[0]).toMatchObject({ state: 'waiting', check });
    const reserve = { ...shop.target, expectedRevision: 0, deviceId: randomUUID(), mutationId: randomUUID() };
    // A client without bridge support must neither reserve this card nor leave a lock behind.
    await expect(shop.client.reserveMemberRun(reserve)).rejects.toThrow(/changed|Absprache|coordination|409/i);
    expect(await admin.memberRunForCard(shop.target)).toBeNull();
    const [first, second] = await Promise.allSettled([shop.start(), inventory.start()]);
    if (first.status === 'rejected') throw first.reason;
    if (second.status === 'rejected') throw second.reason;
    const a = first.value, b = second.value;
    expect(a).toMatchObject({ state: 'succeeded', exitCode: 0, reportConfirmed: true, changedPaths: ['shop.json'] });
    expect(b).toMatchObject({ state: 'succeeded', exitCode: 0, reportConfirmed: true, changedPaths: ['inventory.json'] });
    expect(a.worktreePath).not.toBe(b.worktreePath);
    const { stockField } = JSON.parse(readFileSync(join(a.worktreePath, 'shop.json'), 'utf8'));
    expect(stockField).toMatch(/^stock_[a-f0-9]{8}$/);
    expect(JSON.parse(readFileSync(join(b.worktreePath, 'inventory.json'), 'utf8'))).toEqual([{ [stockField]: 12 }, { [stockField]: 0 }]);
    const completed = await admin.teamManagerCoordination(scope);
    expect(completed).toMatchObject({ proposals: [], groups: [{ state: 'passed', check, locked: false,
      runs: [{ runId: a.runId, digest: expect.stringMatching(/^[a-f0-9]{64}$/) },
        { runId: b.runId, digest: expect.stringMatching(/^[a-f0-9]{64}$/) }] }] });
    expect(JSON.stringify(completed)).not.toContain(stockField);
    expect(JSON.stringify(completed)).not.toContain('private-');
    const [overview, firstRun, secondRun] = await Promise.all([
      admin.teamCoordination(shop.target), admin.memberRunForCard(shop.target), admin.memberRunForCard(inventory.target),
    ]);
    expect(firstRun).toMatchObject({ id: a.runId, actorId: shop.member.id, state: 'succeeded' });
    expect(secondRun).toMatchObject({ id: b.runId, actorId: inventory.member.id, state: 'succeeded' });
    expect(overview.locked).toBe(false);
    const messages = overview.group!.messages;
    expect(messages[0]?.askingRunEnded).toBe(true);
    expect(messages[1]?.fetchedAt).toEqual(expect.any(String));
    expect(messages).toMatchObject([
      { kind: 'question', cardId: shop.target.cardId, runId: a.runId, text: 'Which stock field?' },
      { kind: 'answer', cardId: inventory.target.cardId, runId: b.runId, replyTo: messages[0]!.id, text: stockField },
      { kind: 'note', cardId: shop.target.cardId, runId: a.runId, text: 'shop.json reads ' + stockField },
    ]);
    expect(JSON.stringify(overview)).not.toContain('private-');
    await server.close();
    store.close();
    store = new StudioStore(file);
    server = new TeamCoordinatorHttp(store);
    coordinatorUrl = await server.start();
    expect((await inventory.client.teamManagerCoordination(scope)).groups).toEqual(completed.groups);
    expect((await inventory.client.teamCoordination(inventory.target)).group).toEqual(overview.group);
    expect((await shop.client.teamCoordination(shop.target)).group).toEqual(overview.group);
    for (const checkout of [host, shop.checkoutPath, inventory.checkoutPath]) {
      expect(git(checkout, 'rev-parse', 'HEAD')).toBe(base);
      expect(git(checkout, 'status', '--porcelain')).toBe('');
    }
    // Claims recheck both the exact group revision and the other card's approved content.
    const pending = await shop.client.reserveMemberRun({ ...reserve, coordinationVersion: 1 });
    const ref = { id: saved.group!.id, revision: saved.group!.revision };
    expect(pending.coordination).toEqual(ref);
    const claim = { workspaceId, projectId, runId: pending.run.id, deviceId: reserve.deviceId };
    for (const coordination of [undefined, { ...ref, id: randomUUID() }, { ...ref, revision: ref.revision + 1 }])
      await expect(shop.client.claimMemberRun({ ...claim, coordination })).rejects.toThrow(/changed|Absprache|coordination|409/i);
    store.updateCard({ id: inventory.target.cardId, nextStep: 'Review quantity semantics' });
    expect((await admin.teamManagerCoordination(scope)).groups[0]).toMatchObject({ stale: true, state: 'blocked' });
    await expect(shop.client.claimMemberRun({ ...claim, coordination: ref })).rejects.toThrow(/changed|Absprache|coordination|409/i);
    expect((await admin.memberRunForCard(shop.target))?.state).toBe('reserved');
    expect((await shop.client.cancelMemberRun(claim)).state).toBe('cancelled');
  } finally {
    await server.close();
    store.close();
    if (dirname(resolve(root)) !== resolve(tmpdir())) throw new Error('Invalid synthetic worker test directory.');
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}, 25000);
