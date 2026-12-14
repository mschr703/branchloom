import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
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
    const scope = { workspaceId: randomUUID(), memberId: randomUUID(), projectId: randomUUID(), cardId: randomUUID() };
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
    const sealed = readFileSync(join(root, 'team-draft-outbox-v2.bin')).toString();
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
    const queued = { workspaceId: randomUUID(), memberId: randomUUID(), projectId: randomUUID(), cardId: randomUUID(),
      mutationId: randomUUID(), update: 'QQ==' };
    await box.stage(queued);
    available = false;
    const replacement = { ...queued, mutationId: randomUUID(), update: 'QUI=' };
    await expect(box.stage({ ...replacement, supersedes: queued.mutationId })).rejects.toThrow('unavailable');
    expect(await box.list(queued)).toEqual([queued]);
    available = true;
    await box.stage({ ...replacement, supersedes: queued.mutationId });
    expect(await box.list(queued)).toEqual([replacement]);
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
    const scope = { workspaceId: randomUUID(), memberId: randomUUID(), projectId: randomUUID(), cardId: randomUUID() };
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

it('keeps unowned legacy bytes isolated and only resumes updates for the same membership after sign-in', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-draft-members-'));
  try {
    const target = { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID() };
    const legacy = { ...target, mutationId: randomUUID(), update: 'QQ==' };
    const oldFile = join(root, 'team-draft-outbox.bin');
    const original = await secure.encryptStringAsync(JSON.stringify([legacy]));
    writeFileSync(oldFile, original);
    const connections = new TeamConnectionStore(root, secure);
    const member = { workspaceId: target.workspaceId, memberId: randomUUID(), displayName: 'Alex',
      role: 'editor' as const, coordinatorUrl: 'https://team.example.test', credential: 'a'.repeat(43) };
    const rejoined = { ...member, memberId: randomUUID(), credential: 'b'.repeat(43) };
    const request = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      Response.json({ projectId: target.projectId, cardId: target.cardId, repeated: false,
        revision: 1, update: 'Qg==', updatedAt: null }));
    const open = () => new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure), request,
      new TeamDraftOutboxStore(root, secure));
    const initial = open();
    await connections.save(member);
    expect(await initial.pendingCardDraftUpdates(target)).toEqual([]);
    expect(await initial.resumeCardDraftUpdates(target)).toBe(0);
    const edit = { ...target, mutationId: randomUUID(), update: 'Qg==' };
    const pinned = { ...target, expectedMemberId: member.memberId };
    await initial.stageCardDraftUpdate({ ...edit, ...pinned });
    await connections.remove(target.workspaceId);
    await expect(initial.pendingCardDraftUpdates(target)).rejects.toThrow('not saved');
    await connections.save(rejoined);
    const second = open();
    expect(await second.pendingCardDraftUpdates(target)).toEqual([]);
    expect(await second.resumeCardDraftUpdates(target)).toBe(0);
    await expect(initial.stageCardDraftUpdate({ ...edit, ...pinned })).rejects.toThrow('account changed');
    await expect(initial.updateCardDraft({ ...edit, ...pinned })).rejects.toThrow('account changed');
    await expect(initial.resumeCardDraftUpdates(pinned)).rejects.toThrow('account changed');
    await expect(initial.pendingCardDraftUpdates(pinned)).rejects.toThrow('account changed');
    await expect(initial.cardDraft(pinned)).rejects.toThrow('account changed');
    await expect(initial.streamCardDraft(pinned, () => {}, new AbortController().signal)).rejects.toThrow('account changed');
    expect(request).not.toHaveBeenCalled();
    const nextEdit = { ...target, mutationId: randomUUID(), update: 'Qw==' };
    await second.stageCardDraftUpdate({ ...nextEdit, expectedMemberId: rejoined.memberId });
    expect(await second.pendingCardDraftUpdates(target)).toEqual([nextEdit]);
    await connections.save({ ...member, credential: 'c'.repeat(43) });
    expect(await open().pendingCardDraftUpdates(pinned)).toEqual([edit]);
    expect(await open().resumeCardDraftUpdates(pinned)).toBe(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toEqual({ mutationId: edit.mutationId, update: edit.update });
    expect(await open().pendingCardDraftUpdates(pinned)).toEqual([]);
    await connections.save(rejoined);
    expect(await open().pendingCardDraftUpdates(target)).toEqual([nextEdit]);
    expect(readFileSync(oldFile)).toEqual(original);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('does not compact, claim a predecessor, or acknowledge another member’s staged draft', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-draft-chain-'));
  try {
    const box = new TeamDraftOutboxStore(root, secure);
    const first = { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID(),
      memberId: randomUUID(), mutationId: randomUUID(), update: 'QQ==' };
    const other = { ...first, memberId: randomUUID(), mutationId: randomUUID(), update: 'Qg==' };
    await box.stage(first);
    await expect(box.stage({ ...other, supersedes: first.mutationId })).rejects.toThrow('another card or member');
    await expect(box.stage({ ...other, predecessors: [{ mutationId: first.mutationId, update: first.update }] }))
      .rejects.toThrow('Invalid draft update chain');
    const unsaved = { ...first, mutationId: randomUUID() };
    await expect(box.stage({ ...other, predecessors: [unsaved] })).rejects.toThrow('Invalid draft update chain');
    await expect(box.enqueue({ ...first, memberId: other.memberId })).rejects.toThrow('already queued');
    await expect(box.acknowledge({ ...first, memberId: other.memberId })).rejects.toThrow('different draft');
    await expect(box.enqueue({ ...first, memberId: '' })).rejects.toThrow('invalid');
    expect(await box.list(other)).toEqual([]);
    expect(await box.list(first)).toEqual([first]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('preserves keystroke order on immediate reopen even when the first identity lookup is delayed', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-draft-order-'));
  try {
    const member = { memberId: randomUUID() };
    const target = { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID(), expectedMemberId: member.memberId };
    let release!: () => void;
    const slowRead = new Promise<typeof member>((resolve) => { release = () => resolve(member); });
    const get = vi.fn().mockReturnValueOnce(slowRead).mockResolvedValue(member);
    const connections = { get } as unknown as TeamConnectionStore;
    const client = new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure), vi.fn(),
      new TeamDraftOutboxStore(root, secure));
    const first = { ...target, mutationId: randomUUID(), update: 'QQ==' };
    const latest = { ...target, mutationId: randomUUID(), update: 'QUI=', supersedes: first.mutationId };
    const writes = Promise.all([client.stageCardDraftUpdate(first), client.stageCardDraftUpdate(latest)]);
    const reopened = client.pendingCardDraftUpdates(target);
    await new Promise<void>((resolve) => setImmediate(resolve));
    release();
    await writes;
    expect((await reopened).map((edit) => edit.mutationId)).toEqual([latest.mutationId]);
    expect((await client.pendingCardDraftUpdates(target)).map((edit) => edit.mutationId)).toEqual([latest.mutationId]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('detects an account switch while sealing, reading, or replaying a local update', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-draft-switch-'));
  try {
    const target = { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID() };
    const first = { memberId: randomUUID() }, next = { memberId: randomUUID() };
    const get = vi.fn().mockResolvedValue(first);
    const connections = { get } as unknown as TeamConnectionStore;
    const request = vi.fn();
    const box = new TeamDraftOutboxStore(root, secure);
    const client = new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure), request, box);
    const edit = { ...target, mutationId: randomUUID(), update: 'QQ==' };
    const pinned = { ...target, expectedMemberId: first.memberId };
    get.mockResolvedValueOnce(first).mockResolvedValueOnce(next);
    await expect(client.updateCardDraft({ ...edit, ...pinned })).rejects.toThrow('account changed');
    get.mockResolvedValueOnce(first).mockResolvedValueOnce(next);
    await expect(client.pendingCardDraftUpdates(pinned)).rejects.toThrow('account changed');
    get.mockResolvedValueOnce(first).mockResolvedValueOnce(next);
    await expect(client.resumeCardDraftUpdates(pinned)).rejects.toThrow('account changed');
    expect(request).not.toHaveBeenCalled();
    expect(await box.list({ ...target, ...first })).toEqual([{ ...edit, ...first }]);
    expect(await box.list({ ...target, ...next })).toEqual([]);
  } finally { rmSync(root, { recursive: true, force: true }); }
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
    const joined = await first.beginJoin({ coordinatorUrl: invitation.coordinatorUrl,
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
    const scope = { workspaceId: workspace.workspaceId, projectId: project.id, cardId: card.id, memberId: joined.memberId };
    expect((await outbox.list(scope)).map((item) => item.mutationId)).toEqual([mutationId]);
    expect(readFileSync(join(guestRoot, 'team-draft-outbox-v2.bin')).toString()).not.toContain('Retain this');
    expect(readFileSync(join(guestRoot, 'team-draft-outbox-v2.bin')).toString()).not.toContain(update);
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
