import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamDraftOutboxStore } from '../../src/main/team-draft-outbox';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamLocalService } from '../../src/main/team-local-service';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { StudioStore } from '../../src/main/store';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${[...value].reverse().join('')}`),
  decryptStringAsync: async (value: Buffer) => ({ result: [...value.toString().slice(7)].reverse().join(''), shouldReEncrypt: false }),
};

it('keeps the first upload immutable and seals queued edits before a card can reopen', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-draft-tail-'));
  try {
    const box = new TeamDraftOutboxStore(root, secure);
    const scope = { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID() };
    const edit = (value: string) => ({ ...scope, mutationId: randomUUID(), update: Buffer.from(value).toString('base64') });
    const first = edit('first'), second = edit('second'), latest = edit('second and third');
    const writing = Promise.all([box.enqueue(first), box.stage(second), box.stage({ ...latest, supersedes: second.mutationId })]);
    expect(await box.list(scope)).toEqual([first, latest]);
    await writing;
    await expect(box.stage({ ...edit('cross-card'), cardId: randomUUID(), supersedes: latest.mutationId }))
      .rejects.toThrow('another card');
    await expect(box.stage({ ...latest, update: first.update })).rejects.toThrow('already queued');
    const extra = edit('extra');
    await box.stage({ ...extra, supersedes: first.mutationId });
    expect(await new TeamDraftOutboxStore(root, secure).list(scope)).toEqual([first, latest, extra]);
    const sealed = readFileSync(join(root, 'team-draft-outbox.bin')).toString();
    expect(sealed).not.toContain(latest.update);
    expect(sealed).not.toContain('second and third');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('does not drop the previous draft if protecting its replacement fails', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-draft-seal-'));
  let available = true;
  const box = new TeamDraftOutboxStore(root, { ...secure, encryptStringAsync: async (value) => {
    if (!available) throw new Error('test encryption unavailable');
    return secure.encryptStringAsync(value);
  } });
  try {
    const queued = { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID(),
      mutationId: randomUUID(), update: 'QQ==' };
    await box.stage(queued);
    available = false;
    const replacement = { ...queued, mutationId: randomUUID(), update: 'QUI=' };
    await expect(box.stage({ ...replacement, supersedes: queued.mutationId })).rejects.toThrow('unavailable');
    expect(await box.list()).toEqual([queued]);
    available = true;
    await box.stage({ ...replacement, supersedes: queued.mutationId });
    expect(await box.list()).toEqual([replacement]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('seals a missing predecessor with the next edit and protects the batch being replayed', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-draft-recovery-'));
  const doc = new Y.Doc(), restored = new Y.Doc();
  let first = true;
  const outbox = new TeamDraftOutboxStore(root, { ...secure, encryptStringAsync: async (value) => {
    if (first) { first = false; throw new Error('test encryption unavailable'); }
    return secure.encryptStringAsync(value);
  } });
  try {
    const scope = { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID() };
    const edit = (value: string) => {
      const state = Y.encodeStateVector(doc);
      const body = doc.getText('body');
      body.insert(body.length, value);
      return { ...scope, mutationId: randomUUID(), update: Buffer.from(Y.encodeStateAsUpdate(doc, state)).toString('base64') };
    };
    const firstEdit = edit('First '), second = edit('change'), third = edit('!');
    await expect(outbox.enqueue(firstEdit)).rejects.toThrow('unavailable');
    await outbox.stage({ ...second, predecessors: [firstEdit] });
    expect(await outbox.list(scope, true)).toEqual([firstEdit, second]);
    const merged = { ...third, update: Buffer.from(Y.mergeUpdates([second, third].map((delta) =>
      Buffer.from(delta.update, 'base64')))).toString('base64') };
    await outbox.stage({ ...merged, predecessors: [firstEdit], supersedes: second.mutationId });
    const saved = await new TeamDraftOutboxStore(root, secure).list(scope);
    expect(saved).toEqual([firstEdit, second, merged]);
    for (const delta of saved) Y.applyUpdate(restored, Buffer.from(delta.update, 'base64'));
    expect(restored.getText('body').toString()).toBe('First change!');
  } finally { doc.destroy(); restored.destroy(); rmSync(root, { recursive: true, force: true }); }
});

it('replays a draft update after a lost response and client restart without duplicating it', async () => {
  const hostRoot = mkdtempSync(join(tmpdir(), 'branchloom-team-outbox-host-'));
  const guestRoot = mkdtempSync(join(tmpdir(), 'branchloom-team-outbox-guest-'));
  const store = new StudioStore(join(hostRoot, 'studio.sqlite'));
  const host = new TeamLocalService(store, new TeamConnectionStore(hostRoot, secure));
  try {
    const project = store.createProject({ name: 'Shared project', path: hostRoot });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Shared draft' });
    const workspace = await host.create({ projectId: project.id, workspaceName: 'Team', ownerName: 'Owner' });
    const invitation = await host.invite(project.id, 'editor');
    const connections = new TeamConnectionStore(guestRoot, secure);
    const attempts = new TeamJoinAttemptStore(guestRoot, secure);
    const outbox = new TeamDraftOutboxStore(guestRoot, secure);
    const first = new TeamRemoteClient(connections, attempts, fetch, outbox);
    await first.beginJoin({ coordinatorUrl: invitation.coordinatorUrl,
      inviteSecret: invitation.inviteSecret, displayName: 'Alex' });
    const document = new Y.Doc();
    document.getText('body').insert(0, 'Retain this after a lost reply.');
    const update = Buffer.from(Y.encodeStateAsUpdate(document)).toString('base64');
    const mutationId = randomUUID();
    let dropped = false;
    const unreliable: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (!dropped && String(input).endsWith('/draft') && init?.method === 'POST') {
        dropped = true; await response.arrayBuffer(); throw new Error('Response lost after server commit');
      }
      return response;
    };
    const interrupted = new TeamRemoteClient(connections, attempts, unreliable, outbox);
    await expect(interrupted.updateCardDraft({ workspaceId: workspace.workspaceId, projectId: project.id,
      cardId: card.id, mutationId, update })).rejects.toThrow('unavailable');
    expect((await outbox.list()).map((item) => item.mutationId)).toEqual([mutationId]);
    expect(readFileSync(join(guestRoot, 'team-draft-outbox.bin')).toString()).not.toContain('Retain this');
    expect(readFileSync(join(guestRoot, 'team-draft-outbox.bin')).toString()).not.toContain(update);
    const resumed = new TeamRemoteClient(new TeamConnectionStore(guestRoot, secure),
      new TeamJoinAttemptStore(guestRoot, secure), fetch, new TeamDraftOutboxStore(guestRoot, secure));
    expect(await resumed.resumeCardDraftUpdates({ workspaceId: workspace.workspaceId, projectId: project.id, cardId: card.id })).toBe(1);
    expect((await resumed.cardDraft({ workspaceId: workspace.workspaceId, projectId: project.id, cardId: card.id })).revision).toBe(1);
    expect(await resumed.pendingCardDraftUpdates({ workspaceId: workspace.workspaceId, projectId: project.id, cardId: card.id })).toEqual([]);
    document.destroy();
  } finally {
    await host.close(); store.close();
    rmSync(hostRoot, { recursive: true, force: true });
    rmSync(guestRoot, { recursive: true, force: true });
  }
});
