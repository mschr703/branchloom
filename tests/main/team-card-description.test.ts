import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { cardLinks } from '../../src/main/card-links';
import { putInTrash } from '../../src/main/card-trash';
import { teamBoardSnapshot } from '../../src/main/team-board';
import { applyTeamCardDraftUpdate } from '../../src/main/team-card-draft';
import { TeamRemoteAccessDeniedError } from '../../src/main/team-remote-client';
import { revokeTeamMember, setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import type { DescriptionAccept } from '../../src/shared/team-card-description';
import { teamCardFixture } from './team-card-fixture';

type Actor = Awaited<ReturnType<typeof teamCardFixture>>['admin'];

async function fixture() {
  const f = await teamCardFixture();
  const drafts = new Map<string, Y.Doc>();
  const host = { member: f.owner.owner, credential: f.owner.credential };
  const target = (actor: Actor = host) => ({ workspaceId: f.scope.workspaceId, projectId: f.projectId,
    expectedMemberId: actor.member.id, cardId: f.card.id });
  /** Replaces the whole shared text the way a person's editor sends it. */
  function write(text: string, actor: Actor = host) {
    const doc = drafts.get(f.card.id) ?? new Y.Doc();
    drafts.set(f.card.id, doc);
    const before = Y.encodeStateVector(doc), body = doc.getText('body');
    doc.transact(() => { body.delete(0, body.length); body.insert(0, text); });
    applyTeamCardDraftUpdate(f.store.db, { credential: actor.credential, projectId: f.projectId, cardId: f.card.id,
      mutationId: randomUUID(), update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString('base64') });
  }
  const review = (actor?: Actor) => f.client(actor).cardDescription(target(actor));
  async function accept(change: Partial<DescriptionAccept> = {}, actor?: Actor) {
    const { revision, draftRevision } = await review();
    return { ...target(actor), expectedRevision: revision, expectedDraftRevision: draftRevision,
      mutationId: randomUUID(), confirmed: true as const, ...change };
  }
  const description = () => f.store.card(f.card.id).description;
  return { ...f, get store() { return f.store; }, write, review, accept, target, description };
}

it('compares the shared draft with the approved description and replaces it only on a confirmed command', async () => {
  const f = await fixture();
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'edit_draft', true);
  expect(await f.review()).toEqual({ ...f.target(), revision: 0, draftRevision: 0, current: 'private brief', proposed: '',
    authors: [], locked: false, mayAccept: true, versions: [] });
  f.write('Two routes', f.editor);
  f.write('Two routes\nand a map', f.admin);
  const shown = await f.review();
  expect(shown).toMatchObject({ current: 'private brief', proposed: 'Two routes\nand a map', authors: ['admin', 'editor'] });
  expect(f.description()).toBe('private brief');
  const command = await f.accept();
  expect(await f.client().acceptCardDescription(command)).toEqual({ cardId: f.card.id, mutationId: command.mutationId, revision: 1, repeated: false });
  expect(f.description()).toBe('Two routes\nand a map');
  expect(await f.client().acceptCardDescription(command)).toMatchObject({ revision: 1, repeated: true });
  await expect(f.client().acceptCardDescription({ ...command, expectedDraftRevision: 1 })).rejects.toThrow(/changed/);
  await f.restart();
  const after = await f.review();
  expect(after).toMatchObject({ revision: 1, current: 'Two routes\nand a map', proposed: 'Two routes\nand a map', authors: [],
    versions: [{ id: command.mutationId, actorName: 'Owner', createdAt: expect.any(String) }] });
  expect(await f.client().cardDescriptionVersion({ ...f.target(), versionId: command.mutationId }))
    .toEqual({ ...f.target(), versionId: command.mutationId, text: 'private brief' });
  expect(JSON.stringify(teamBoardSnapshot(f.store, f.projectId, f.card.id))).not.toContain('Two routes');
});

it('refuses once the draft or the card changed after the comparison', async () => {
  const f = await fixture();
  f.write('First');
  const early = await f.accept();
  f.write('Second');
  await expect(f.client().acceptCardDescription(early)).rejects.toThrow(/changed/);
  const late = await f.accept();
  f.store.updateCard({ id: f.card.id, description: 'Edited on the host' });
  await expect(f.client().acceptCardDescription(late)).rejects.toThrow(/changed/);
  expect(f.description()).toBe('Edited on the host');
  expect((await f.review()).versions).toEqual([]);
  putInTrash(f.store, f.store.card(f.card.id), new Date().toISOString());
  await expect(f.review()).rejects.toThrow(/changed/);
  await expect(f.client().acceptCardDescription({ ...late, expectedRevision: 2 })).rejects.toThrow(/changed/);
});

it('separates reading the description from approving it and checks both on every request', async () => {
  const f = await fixture(), { db } = f.store, { credential } = f.owner;
  f.write('New text');
  const command = await f.accept();
  const grant = (active: boolean) => setTeamCapabilityGrant(db, credential, f.projectId, f.editor.member.id, 'start_agent', active);
  const as = (actor: Actor) => f.client(actor).acceptCardDescription({ ...command, expectedMemberId: actor.member.id });
  for (const actor of [f.viewer, f.editor]) {
    await expect(f.review(actor)).rejects.toThrow(TeamRemoteAccessDeniedError);
    await expect(as(actor)).rejects.toThrow(TeamRemoteAccessDeniedError);
  }
  grant(true);
  expect(await f.review(f.editor)).toMatchObject({ mayAccept: false, proposed: 'New text', current: 'private brief' });
  await expect(as(f.editor)).rejects.toThrow(TeamRemoteAccessDeniedError);
  // Approving a plan without the right to read what it replaces would be a blind decision.
  db.prepare("INSERT INTO team_member_code_access(member_id,state) VALUES(?,'planning')").run(f.admin.member.id);
  await expect(f.review(f.admin)).rejects.toThrow(TeamRemoteAccessDeniedError);
  await expect(as(f.admin)).rejects.toThrow(TeamRemoteAccessDeniedError);
  db.prepare('DELETE FROM team_member_code_access').run();
  expect(await f.review(f.admin)).toMatchObject({ mayAccept: true });
  setTeamProjectAccess(db, credential, f.projectId, f.admin.member.id, 'read');
  await expect(as(f.admin)).rejects.toThrow(TeamRemoteAccessDeniedError);
  setTeamProjectAccess(db, credential, f.projectId, f.admin.member.id, 'edit');
  expect(await as(f.admin)).toMatchObject({ revision: 1 });
  revokeTeamMember(db, credential, f.admin.member.id);
  await expect(f.review(f.admin)).rejects.toThrow(TeamRemoteAccessDeniedError);
});

it('keeps the approved text while an agent works and never approves an empty, unchanged, protected or overlong draft', async () => {
  const f = await fixture();
  f.write('Ready');
  const session = f.store.createSession({ cardId: f.card.id, agentId: f.store.agents()[0]!.id });
  expect(await f.review()).toMatchObject({ locked: true });
  await expect(f.client().acceptCardDescription(await f.accept())).rejects.toThrow(/locked/);
  f.store.finishSession(session.id, 'stopped', null);
  expect(await f.review()).toMatchObject({ locked: false });
  for (const [text, proposed] of [[' \n', ' \n'], ['private brief', 'private brief'], ['See C:\\Users\\Synthetic\\private.txt', null],
    ['x'.repeat(30_001), 'x'.repeat(30_001)]] as const) {
    f.write(text);
    expect((await f.review()).proposed).toBe(proposed);
    await expect(f.client().acceptCardDescription(await f.accept())).rejects.toThrow();
    expect(f.description()).toBe('private brief');
  }
  f.write('Ready');
  f.store.updateCard({ id: f.card.id, description: 'See C:\\Users\\Synthetic\\private.txt' });
  expect(await f.review()).toMatchObject({ current: null });
  await expect(f.client().acceptCardDescription(await f.accept())).rejects.toThrow();
});

it('accepts only exact requests for the card in the address', async () => {
  const f = await fixture();
  f.write('New text');
  const { workspaceId: _workspace, ...command } = { ...await f.accept(), action: 'accept' };
  const path = '/cards/' + f.card.id + '/description', full = { ...command, workspaceId: f.scope.workspaceId };
  for (const change of [{ confirmed: false }, { extra: 1 }, { action: 'other' }, { cardId: randomUUID() }, { projectId: randomUUID() },
    { expectedRevision: -1 }, { mutationId: 'no' }]) expect((await f.raw(path, { ...full, ...change })).status).toBe(400);
  expect((await f.raw(path, command)).status).toBe(400);
  expect((await f.raw(path + '?x=1', full)).status).toBe(400);
  for (const change of [{ expectedMemberId: f.admin.member.id }, { workspaceId: randomUUID() }])
    expect((await f.raw(path, { ...full, ...change })).status).toBe(403);
  await expect(f.client().cardDescriptionVersion({ ...f.target(), versionId: randomUUID() })).rejects.toThrow(/changed/);
  expect(f.description()).toBe('private brief');
  expect((await f.raw(path, full)).status).toBe(200);
});

it('treats earlier versions as part of the card itself', async () => {
  const f = await fixture();
  f.write('New text');
  await f.client().acceptCardDescription(await f.accept());
  expect(cardLinks(f.store.db, f.projectId, f.card.id)).toMatchObject({ drafts: 1, other: false });
  expect((await f.client().board(f.scope)).supportsDescriptionReview).toBe(true);
  f.store.db.prepare('DELETE FROM cards WHERE id=?').run(f.card.id);
  expect(f.store.db.prepare('SELECT count(*) FROM team_card_descriptions').pluck().get()).toBe(0);
});
