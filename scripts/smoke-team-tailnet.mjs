// Optional local transport check. It runs only when invoked explicitly and uses synthetic data.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Y = require('yjs');
const { StudioStore } = require('../dist-main/main/store.js');
const { TeamConnectionStore } = require('../dist-main/main/team-connection-store.js');
const { TeamJoinAttemptStore } = require('../dist-main/main/team-join-attempt.js');
const { TeamLocalService } = require('../dist-main/main/team-local-service.js');
const { TeamRemoteClient } = require('../dist-main/main/team-remote-client.js');
const { setTeamCapabilityGrant } = require('../dist-main/main/team-workspace.js');
const { setProjectRunPause } = require('../dist-main/main/project-pause.js');

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 15_000, windowsHide: true });
  assert.equal(result.status, 0, `Synthetic Git setup failed: ${result.stderr || result.error}`);
}

function secureStorage() {
  const key = randomBytes(32);
  return {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
    },
    decryptStringAsync: async (sealed) => {
      const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
      decipher.setAuthTag(sealed.subarray(12, 28));
      return { result: Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8'),
        shouldReEncrypt: false };
    },
  };
}

function eventReader(reader) {
  let buffered = '';
  return async (name) => {
    while (true) {
      const boundary = buffered.indexOf('\n\n');
      if (boundary >= 0) {
        const frame = buffered.slice(0, boundary);
        buffered = buffered.slice(boundary + 2);
        if (/^event: (.+)$/m.exec(frame)?.[1] !== name) continue;
        const data = /^data: (.+)$/m.exec(frame)?.[1];
        assert.ok(data, `Missing ${name} event data`);
        return JSON.parse(data);
      }
      const chunk = await reader.read();
      assert.equal(chunk.done, false, `Stream ended before ${name}`);
      buffered += new TextDecoder().decode(chunk.value);
    }
  };
}

const root = mkdtempSync(join(tmpdir(), 'branchloom-team-tailnet-smoke-'));
if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Unexpected smoke directory.');
const ownerRoot = join(root, 'owner');
const guestRoot = join(root, 'guest');
const projectRoot = join(root, 'project');
mkdirSync(ownerRoot); mkdirSync(guestRoot); mkdirSync(projectRoot);
git(projectRoot, ['init', '-q']);
writeFileSync(join(projectRoot, 'README.md'), 'Synthetic tailnet project.\n');
git(projectRoot, ['add', 'README.md']);
git(projectRoot, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
  'commit', '-qm', 'synthetic base']);
const store = new StudioStore(join(ownerRoot, 'studio.sqlite'));
const ownerConnections = new TeamConnectionStore(ownerRoot, secureStorage());
const guestConnections = new TeamConnectionStore(guestRoot, secureStorage());
const host = new TeamLocalService(store, ownerConnections);
const streams = [new AbortController(), new AbortController()];
let step = 'setup';

try {
  const project = store.createProject({ name: 'Synthetic tailnet project', path: projectRoot });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0].id,
    title: 'Synthetic collaboration task', description: 'Accepted synthetic description' });
  const workspace = await host.create({ projectId: project.id, workspaceName: 'Synthetic team', ownerName: 'Owner' });
  step = 'tailnet bind';
  const status = await host.enableTailnet(project.id);
  assert.equal(status.enabled, true);
  assert.match(status.coordinatorUrl, /^http:\/\/100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+:\d+$/);
  step = 'invitation and join';
  const invite = await host.invite(project.id, 'editor', 'tailnet');
  assert.equal(invite.coordinatorUrl, status.coordinatorUrl);
  const guest = new TeamRemoteClient(guestConnections,
    new TeamJoinAttemptStore(guestRoot, secureStorage()));
  const joined = await guest.beginJoin({ coordinatorUrl: invite.coordinatorUrl,
    inviteSecret: invite.inviteSecret, displayName: 'Synthetic guest' });
  const ownerCredential = (await ownerConnections.get(workspace.workspaceId))?.credential;
  const guestCredential = (await guestConnections.get(workspace.workspaceId))?.credential;
  assert.ok(ownerCredential && guestCredential);
  const ownerHeaders = { Authorization: `Bearer ${ownerCredential}` };
  const guestHeaders = { Authorization: `Bearer ${guestCredential}` };
  step = 'authorized reads';
  const board = await guest.board({ workspaceId: workspace.workspaceId, projectId: project.id });
  assert.ok(board.cards.some((item) => item.id === card.id && item.title === card.title));
  const initial = await guest.cardDraft({ workspaceId: workspace.workspaceId, projectId: project.id, cardId: card.id });
  assert.equal(initial.revision, 0);
  step = 'cross-listener viewing presence';
  const presenceUrl = `${workspace.coordinatorUrl}/v1/projects/${project.id}/presence`;
  const ownerPresence = await fetch(presenceUrl, { method: 'POST',
    headers: { ...ownerHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: randomUUID(), view: 'board' }),
  });
  assert.equal(ownerPresence.status, 200);
  const guestPresence = await guest.setProjectPresence({ workspaceId: workspace.workspaceId,
    projectId: project.id, clientId: randomUUID(), view: 'workflows' });
  assert.ok(guestPresence.some((member) => member.memberId === workspace.members.find((item) => item.role === 'owner')?.id && member.view === 'board'));
  const ownerVisible = await fetch(presenceUrl, { headers: ownerHeaders });
  assert.equal(ownerVisible.status, 200);
  assert.ok((await ownerVisible.json()).members.some((member) => member.memberId === joined.memberId && member.view === 'workflows'));
  step = 'cross-listener event streams';
  const draftEvents = (base) => `${base}/v1/projects/${project.id}/cards/${card.id}/draft/events`;
  const ownerStream = await fetch(draftEvents(workspace.coordinatorUrl), {
    headers: ownerHeaders, signal: AbortSignal.any([streams[0].signal, AbortSignal.timeout(8_000)]),
  });
  assert.equal(ownerStream.status, 200);
  const nextOwner = eventReader(ownerStream.body.getReader());
  assert.equal((await nextOwner('presence')).members.length, 1);
  const guestStream = await fetch(draftEvents(status.coordinatorUrl), {
    headers: guestHeaders, signal: AbortSignal.any([streams[1].signal, AbortSignal.timeout(8_000)]),
  });
  assert.equal(guestStream.status, 200);
  const nextGuest = eventReader(guestStream.body.getReader());
  assert.equal((await nextGuest('presence')).members.length, 2);
  step = 'shared draft update';
  const document = new Y.Doc();
  document.getText('body').insert(0, 'Synthetic team note');
  await guest.updateCardDraft({ workspaceId: workspace.workspaceId, projectId: project.id,
    cardId: card.id, mutationId: randomUUID(), update: Buffer.from(Y.encodeStateAsUpdate(document)).toString('base64') });
  assert.equal((await nextOwner('draft')).revision, 1);
  const saved = await guest.cardDraft({ workspaceId: workspace.workspaceId, projectId: project.id, cardId: card.id });
  assert.equal(saved.revision, 1);
  const readBack = new Y.Doc();
  Y.applyUpdate(readBack, Buffer.from(saved.update, 'base64'));
  assert.equal(readBack.getText('body').toString(), 'Synthetic team note');
  document.destroy(); readBack.destroy();
  step = 'cross-listener card event';
  const priority = await fetch(`${workspace.coordinatorUrl}/v1/projects/${project.id}/cards/${card.id}/priority`, {
    method: 'POST', headers: { ...ownerHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mutationId: randomUUID(), expectedRevision: 0, priority: 'high' }),
  });
  assert.equal(priority.status, 200);
  assert.equal((await nextGuest('card')).revision, 1);
  assert.equal((await guest.board({ workspaceId: workspace.workspaceId, projectId: project.id })).cards.find((item) => item.id === card.id)?.priority, 'high');
  streams.forEach((stream) => stream.abort());
  step = 'member-run pause and claim over tailnet';
  setTeamCapabilityGrant(store.db, ownerCredential, project.id, joined.memberId, 'start_agent', true);
  setProjectRunPause(store, { projectId: project.id, paused: true });
  assert.equal((await guest.board({ workspaceId: workspace.workspaceId, projectId: project.id })).projectPauseState, 'paused');
  const request = { workspaceId: workspace.workspaceId, projectId: project.id, cardId: card.id,
    deviceId: randomUUID(), expectedRevision: 1, mutationId: randomUUID() };
  await assert.rejects(guest.reserveMemberRun(request), /sicher angehalten/);
  setProjectRunPause(store, { projectId: project.id, paused: false });
  assert.equal((await guest.board({ workspaceId: workspace.workspaceId, projectId: project.id })).projectPauseState, 'active');
  const reserved = await guest.reserveMemberRun({ ...request, mutationId: randomUUID() });
  assert.equal(reserved.run.state, 'reserved');
  const claimed = await guest.claimMemberRun({ workspaceId: workspace.workspaceId, projectId: project.id,
    runId: reserved.run.id, deviceId: request.deviceId });
  assert.equal(claimed.claimed, true);
  assert.equal(setProjectRunPause(store, { projectId: project.id, paused: true }).state, 'requested');
  assert.equal((await guest.board({ workspaceId: workspace.workspaceId, projectId: project.id })).projectPauseState, 'requested');
  const completed = await guest.reportMemberRun({ workspaceId: workspace.workspaceId, projectId: project.id,
    runId: reserved.run.id, deviceId: request.deviceId, state: 'succeeded', exitCode: 0, changedPaths: [] });
  assert.equal(completed.state, 'succeeded');
  assert.equal((await guest.board({ workspaceId: workspace.workspaceId, projectId: project.id })).projectPauseState, 'paused');
  assert.equal(setProjectRunPause(store, { projectId: project.id, paused: false }).state, 'active');
  step = 'revocation';
  await host.revoke(project.id, joined.memberId);
  await assert.rejects(guest.board({ workspaceId: workspace.workspaceId, projectId: project.id }));
  await assert.rejects(guest.cardDraft({ workspaceId: workspace.workspaceId, projectId: project.id, cardId: card.id }));
  process.stdout.write('Team tailnet smoke passed: join, cross-listener presence and live events, board, shared draft, pause, member-run protocol, revocation.\n');
} catch {
  process.stderr.write(`Team tailnet smoke failed at ${step}.\n`);
  process.exitCode = 1;
} finally {
  streams.forEach((stream) => stream.abort());
  try { await host.close(); }
  finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
}
