import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { referenceIds } from '../../src/main/card-reference-lock';
import { localCardTrash } from '../../src/main/card-trash';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { checkedBoard, TeamRemoteAccessDeniedError } from '../../src/main/team-remote-client';
import { revokeTeamMember, setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import { ARCHIVE_INVALID, ARCHIVE_LIMIT, ARCHIVE_LOCKED, ARCHIVE_PAGE } from '../../src/shared/team-card-archive';
import { checkedTrashCommand, checkedTrashEffects, checkedTrashPage, checkedTrashReceipt, TRASH_PROTECTED,
  type TeamTrashCommand, type TrashedTeamCard } from '../../src/shared/team-card-trash';
import { teamCardFixture } from './team-card-fixture';

type Decision = Extract<TeamTrashCommand, { requestId: string }>;
type Proposal = Extract<TeamTrashCommand, { reason: string }>;
type Move = Extract<TeamTrashCommand, { action: 'trash' }>;

async function fixture() {
  const f = await teamCardFixture();
  const base = { ...f.scope, cardId: f.card.id, expectedRevision: 0, expectedArchiveStamp: f.change.expectedArchiveStamp, confirmed: true as const };
  const move = (extra: Partial<Move> = {}): Move =>
    ({ ...base, action: 'trash', expectedArchivedAt: null, mutationId: randomUUID(), ...extra });
  const fromTrash = (card: TrashedTeamCard) => ({ ...base, cardId: card.id, expectedRevision: card.revision,
    expectedArchiveStamp: card.archiveStamp, expectedDeletedAt: card.deletedAt, mutationId: randomUUID() });
  const restore = (card: TrashedTeamCard): TeamTrashCommand => ({ ...fromTrash(card), action: 'restore' });
  const purge = (card: TrashedTeamCard): TeamTrashCommand => ({ ...fromTrash(card), action: 'purge', permanent: true });
  const propose = (): Proposal => ({ ...base, expectedMemberId: f.editor.member.id, action: 'propose', reason: 'Covered by the new route',
    mutationId: randomUUID() });
  const decide = (requestId: string, action: Decision['action'] = 'accept'): Decision =>
    ({ ...base, action, requestId, mutationId: randomUUID() });
  const items = async () => (await f.client().cardTrash(f.scope)).cards;
  const effects = () => f.client().cardTrashEffects({ ...f.scope, cardId: f.card.id });
  return Object.assign(Object.create(null, Object.getOwnPropertyDescriptors(f)) as typeof f,
    { base, move, restore, purge, propose, decide, items, effects });
}

it.each([false, true])('moves a shared card to the trash and restores the same card after restart (archived: %s)', async archived => {
  const f = await fixture(), { scope, card } = f;
  const owner = f.client();
  let move = f.move();
  if (archived) {
    await owner.changeCardArchive(f.change);
    const old = (await owner.cardArchive(scope)).cards[0]!;
    move = f.move({ expectedRevision: old.revision, expectedArchiveStamp: old.archiveStamp, expectedArchivedAt: old.archivedAt });
  }
  postTeamProjectMessage(f.store, { credential: f.owner.credential, projectId: f.projectId, mutationId: randomUUID(),
    body: 'Keep the route', topicCardId: card.id });
  const before = f.store.card(card.id);
  const receipt = await owner.changeCardTrash(move);
  expect(receipt).toEqual({ cardId: card.id, mutationId: move.mutationId, action: 'trash', revision: move.expectedRevision + 1, repeated: false });
  await f.restart();
  expect(await owner.changeCardTrash(move)).toEqual({ ...receipt, repeated: true });
  expect((await owner.board(scope)).cards).toEqual([]);
  expect((await owner.cardArchive(scope)).cards).toEqual([]);
  const page = await owner.cardTrash(scope);
  expect(page).toEqual({ ...scope, next: null, requests: [], cards: [{ id: card.id, title: card.title, columnName: expect.any(String),
    deletedAt: expect.any(String), archived, revision: receipt.revision, archiveStamp: expect.any(String),
    plannedDueDate: '2028-04-04', completedAt: null }] });
  expect(JSON.stringify(page)).not.toContain('private brief');
  const [item] = page.cards;
  await expect(owner.changeCardTrash({ ...f.restore(item!), expectedDeletedAt: new Date(0).toISOString() })).rejects.toThrow(/changed/);
  const restore = f.restore(item!);
  expect(await owner.changeCardTrash(restore)).toMatchObject({ action: 'restore', revision: receipt.revision + 1, repeated: false });
  expect(await owner.changeCardTrash(restore)).toMatchObject({ repeated: true });
  expect(await f.items()).toEqual([]);
  expect(f.store.card(card.id)).toEqual({ ...before, updatedAt: expect.any(String) });
  expect((await owner.board(scope)).cards).toHaveLength(archived ? 0 : 1);
  expect((await owner.cardArchive(scope)).cards).toHaveLength(archived ? 1 : 0);
  expect((await f.effects()).discussions).toBe(1);
  await expect(owner.changeCardTrash(f.restore(item!))).rejects.toThrow(/changed/);
});

it('lets only current project managers see, restore and remove trashed cards', async () => {
  const f = await fixture();
  const { owner, scope, admin, editor, viewer } = f;
  setTeamCapabilityGrant(f.store.db, owner.credential, f.projectId, editor.member.id, 'manage_task', true);
  await f.client().changeCardTrash(f.move());
  const [item] = await f.items();
  for (const actor of [viewer, editor]) {
    const expectedMemberId = actor.member.id;
    const client = f.client(actor);
    await expect(client.cardTrash({ ...scope, expectedMemberId })).rejects.toThrow(TeamRemoteAccessDeniedError);
    await expect(client.cardTrashEffects({ ...scope, expectedMemberId, cardId: item!.id })).rejects.toThrow(TeamRemoteAccessDeniedError);
    for (const command of [f.move(), f.restore(item!), f.purge(item!)])
      await expect(client.changeCardTrash({ ...command, expectedMemberId })).rejects.toThrow(TeamRemoteAccessDeniedError);
  }
  const path = '/cards/' + f.card.id + '/trash';
  expect((await f.raw(path, { ...f.restore(item!), confirmed: false })).status).toBe(400);
  expect((await f.raw(path, { ...f.purge(item!), permanent: undefined })).status).toBe(400);
  expect((await f.raw(path, { ...f.restore(item!), expectedMemberId: admin.member.id })).status).toBe(403);
  expect((await f.raw(path, { ...f.restore(item!), workspaceId: randomUUID() })).status).toBe(403);
  expect((await f.raw(path, { ...f.restore(item!), projectId: randomUUID() })).status).toBe(400);
  expect((await f.raw('/card-trash?before=bad')).status).toBe(400);
  expect((await f.raw('/card-trash?projectId=' + randomUUID())).status).toBe(400);
  expect((await f.raw(path + '?x=1')).status).toBe(400);
  const client = f.client(admin), expectedMemberId = admin.member.id;
  expect((await client.cardTrash({ ...scope, expectedMemberId })).cards).toHaveLength(1);
  setTeamProjectAccess(f.store.db, owner.credential, f.projectId, expectedMemberId, 'read');
  await expect(client.changeCardTrash({ ...f.restore(item!), expectedMemberId })).rejects.toThrow(TeamRemoteAccessDeniedError);
  setTeamProjectAccess(f.store.db, owner.credential, f.projectId, expectedMemberId, 'edit');
  expect((await client.changeCardTrash({ ...f.restore(item!), expectedMemberId })).action).toBe('restore');
  revokeTeamMember(f.store.db, owner.credential, expectedMemberId);
  await expect(client.cardTrash({ ...scope, expectedMemberId })).rejects.toThrow(TeamRemoteAccessDeniedError);
});

it('never touches a card of another project', async () => {
  const f = await fixture();
  const path = join(f.store.project(f.projectId).path, 'other');
  mkdirSync(path);
  const project = f.store.createProject({ name: 'Other', path });
  const foreign = f.store.createCard({ title: 'Private', projectId: project.id, columnId: f.store.snapshot(project.id).columns[0]!.id });
  await expect(f.client().changeCardTrash(f.move({ cardId: foreign.id }))).rejects.toThrow(/changed/);
  await expect(f.client().cardTrashEffects({ ...f.scope, cardId: foreign.id })).rejects.toThrow(/changed/);
  expect(f.store.card(foreign.id).archivedAt).toBeNull();
});

it('shows discussions, drafts, dependencies, proofs and the Trello origin before a card is moved', async () => {
  const f = await fixture(), { store, card, projectId, scope } = f, { db } = store;
  expect(await f.effects()).toEqual({ ...scope, cardId: card.id, revision: 0, archiveStamp: f.change.expectedArchiveStamp, archivedAt: null,
    deletedAt: null, locked: false, trello: 'none', discussions: 0, drafts: 0, dependencies: 0, proofs: 0, other: false });
  const now = new Date().toISOString();
  const child = f.create('Publish');
  setCardRunDependencies(store, { cardId: child.id, prerequisiteCardIds: [card.id] });
  for (let i = 0; i < 2; i++) postTeamProjectMessage(store, { credential: f.owner.credential, projectId, mutationId: randomUUID(),
    body: 'Private wording ' + i, topicCardId: card.id });
  db.prepare("INSERT INTO team_card_drafts(card_id,project_id,state,revision,updated_at) VALUES(?,?,x'00',1,?)").run(card.id, projectId, now);
  db.prepare(`INSERT INTO design_card_proofs(run_id,project_id,workspace_id,member_id,revision,card_id,card_title,captured_at,source)
    VALUES(?,?,?,?,0,?,?,?,'browser')`).run(randomUUID(), projectId, scope.workspaceId, f.editor.member.id, card.id, card.title, now);
  db.prepare("INSERT INTO trello_imports(project_id,source_id,card_id,imported_at) VALUES(?,'synthetic',?,?)").run(projectId, card.id, now);
  const session = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id });
  const full = { discussions: 2, drafts: 1, dependencies: 1, proofs: 1, other: true, trello: 'again', locked: true };
  expect(await f.effects()).toMatchObject(full);
  store.finishSession(session.id, 'stopped', null);
  const member = f.client(f.editor), expectedMemberId = f.editor.member.id;
  const seen = await member.cardTrashEffects({ ...scope, expectedMemberId, cardId: card.id });
  expect(seen).toMatchObject({ ...full, locked: false });
  expect(JSON.stringify(seen)).not.toContain('wording');
  await expect(f.client(f.viewer).cardTrashEffects({ ...scope, expectedMemberId: f.viewer.member.id, cardId: card.id }))
    .rejects.toThrow(TeamRemoteAccessDeniedError);
  await f.client().changeCardTrash(f.move());
  expect(await f.effects()).toMatchObject({ ...full, locked: false, revision: 1, archivedAt: expect.any(String), deletedAt: expect.any(String) });
});

it.each(['session', 'neighbor', 'queue'] as const)('blocks moving and restoring during active work: %s', async mode => {
  const f = await fixture(), { store, card, projectId } = f;
  const child = f.create('Publish');
  setCardRunDependencies(store, { cardId: child.id, prerequisiteCardIds: [card.id] });
  const agentId = store.agents()[0]!.id;
  const queue = { projectId, templateWorkflowId: null, activeWorkflowId: null, pauseReason: null };
  const begin = () => {
    if (mode === 'queue') store.saveProjectQueue({ ...queue, state: 'running' });
    else return store.createSession({ cardId: mode === 'neighbor' ? child.id : card.id, agentId }).id;
  };
  const end = (id?: string) => id ? store.finishSession(id, 'stopped', null) : store.saveProjectQueue({ ...queue, state: 'off' });
  const run = begin();
  const move = f.move();
  await expect(f.client().changeCardTrash(move)).rejects.toThrow(ARCHIVE_LOCKED);
  expect(store.card(card.id).archivedAt).toBeNull();
  end(run);
  await f.client().changeCardTrash(move);
  const [item] = await f.items();
  if (mode === 'session') {
    expect(() => store.createSession({ cardId: card.id, agentId })).toThrow(/wiederherstellen/);
    return;
  }
  const next = begin();
  await expect(f.client().changeCardTrash(f.restore(item!))).rejects.toThrow(ARCHIVE_LOCKED);
  end(next);
  expect((await f.client().changeCardTrash(f.restore(item!))).revision).toBe(2);
});

it.each(['accept', 'reject'] as const)('keeps a member proposal pending until a manager can %s it', async action => {
  const f = await fixture(), { scope, card } = f;
  const member = f.client(f.editor), owner = f.client(), command = f.propose();
  const sent = await member.changeCardTrash(command);
  expect(sent).toMatchObject({ action: 'propose', revision: 0, repeated: false });
  const seen = await member.board({ ...scope, expectedMemberId: f.editor.member.id });
  expect(seen.pendingTrashRequests).toBeUndefined();
  expect(seen.cards).toHaveLength(1);
  const board = await owner.board(scope);
  expect(board).toMatchObject({ supportsCardTrash: true, pendingTrashRequests: true });
  expect(board.pendingArchiveRequests).toBeUndefined();
  expect((await owner.cardArchive(scope)).requests).toEqual([]);
  await expect(member.changeCardTrash({ ...f.propose() })).rejects.toThrow(ARCHIVE_LIMIT);
  await member.reviewCardArchive(f.proposal);
  await f.restart();
  const [request, ...more] = (await owner.cardTrash(scope)).requests;
  expect(more).toEqual([]);
  expect(request).toMatchObject({ cardId: card.id, title: card.title, authorName: 'editor', reason: command.reason, revision: 0 });
  const decision = f.decide(request!.id, action);
  await expect(owner.reviewCardArchive({ ...decision, action: 'accept' })).rejects.toThrow(/changed/);
  await expect(member.changeCardTrash({ ...decision, expectedMemberId: f.editor.member.id })).rejects.toThrow(TeamRemoteAccessDeniedError);
  const decided = await owner.changeCardTrash(decision);
  expect(decided).toMatchObject({ action, revision: Number(action === 'accept'), repeated: false });
  expect(await owner.changeCardTrash(decision)).toEqual({ ...decided, repeated: true });
  expect(await member.changeCardTrash(command)).toEqual({ ...sent, repeated: true });
  expect(await f.items()).toHaveLength(Number(action === 'accept'));
  expect((await owner.board(scope)).pendingTrashRequests).toBeUndefined();
  expect((await owner.cardArchive(scope)).requests).toHaveLength(Number(action === 'reject'));
  expect(JSON.stringify(f.store.db.prepare('SELECT * FROM team_card_commands').all())).not.toContain(command.reason);
});

it.each(['membership', 'access', 'date'] as const)('drops a proposal after a change to %s', async mode => {
  const f = await fixture(), { scope, store, editor, owner } = f;
  const member = f.client(editor);
  await member.changeCardTrash(f.propose());
  const [request] = (await f.client().cardTrash(scope)).requests;
  if (mode === 'membership') revokeTeamMember(store.db, owner.credential, editor.member.id);
  else if (mode === 'date') store.updateCard({ id: f.card.id, plannedDueDate: '2028-04-05' });
  else for (const access of ['read', 'edit'] as const) setTeamProjectAccess(store.db, owner.credential, f.projectId, editor.member.id, access);
  expect((await f.client().cardTrash(scope)).requests).toEqual([]);
  await expect(f.client().changeCardTrash(f.decide(request!.id))).rejects.toThrow(/changed/);
  expect(store.card(f.card.id).archivedAt).toBeNull();
});

it('keeps managers and readers out of proposals and refuses unclear or sensitive reasons', async () => {
  const f = await fixture(), { scope } = f;
  await expect(f.client().changeCardTrash({ ...f.propose(), expectedMemberId: scope.expectedMemberId })).rejects.toThrow(TeamRemoteAccessDeniedError);
  await expect(f.client(f.viewer).changeCardTrash({ ...f.propose(), expectedMemberId: f.viewer.member.id })).rejects.toThrow(TeamRemoteAccessDeniedError);
  for (const reason of ['', 'x'.repeat(301), 'line\nbreak', 'password=synthetic'])
    await expect(f.client(f.editor).changeCardTrash({ ...f.propose(), reason })).rejects.toThrow(ARCHIVE_INVALID);
});

it('removes an unlinked card for good only from the trash and answers an exact retry', async () => {
  const f = await fixture(), { store, scope } = f;
  const owner = f.client();
  const { cardId } = await owner.createCard({ ...scope, columnId: f.card.columnId, title: 'Empty check', mutationId: randomUUID() });
  const fresh = (await owner.board(scope)).cards.find(card => card.id === cardId)!;
  const early = f.purge({ ...fresh, revision: 0, archiveStamp: fresh.archiveStamp!, deletedAt: new Date().toISOString() } as never);
  await expect(owner.changeCardTrash(early)).rejects.toThrow(/changed/);
  await owner.changeCardTrash(f.move({ cardId, expectedArchiveStamp: fresh.archiveStamp! }));
  const [item] = await f.items();
  const purge = f.purge(item!);
  const receipt = await owner.changeCardTrash(purge);
  expect(receipt).toMatchObject({ cardId, action: 'purge', revision: item!.revision + 1, repeated: false });
  await f.restart();
  expect(await owner.changeCardTrash(purge)).toEqual({ ...receipt, repeated: true });
  await expect(owner.changeCardTrash({ ...purge, mutationId: randomUUID() })).rejects.toThrow(/changed/);
  await expect(owner.changeCardTrash({ ...f.restore(item!), mutationId: purge.mutationId })).rejects.toThrow(/changed/);
  await expect(owner.changeCardTrash(f.restore(item!))).rejects.toThrow(/changed/);
  expect(await f.items()).toEqual([]);
  expect(() => store.card(cardId)).toThrow();
  expect((await owner.board(scope)).cards.map(card => card.id)).toEqual([f.card.id]);
  const tables = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'team_card%'").pluck().all() as string[];
  for (const table of tables) expect(JSON.stringify(f.store.db.prepare(`SELECT * FROM "${table}"`).all())).not.toContain('Empty check');
});

it.each(['discussion', 'draft', 'dependency', 'proof', 'session', 'workflow', 'chat source'] as const)(
  'keeps a trashed card with a protected link: %s', async mode => {
    const f = await fixture(), { store, card, projectId, scope } = f, { db } = store;
    await f.client().changeCardTrash(f.move());
    const [item] = await f.items(), now = new Date().toISOString();
    // A link may arrive after the consequences were shown, so the removal has to look again.
    if (mode === 'discussion') db.prepare(`INSERT INTO team_project_messages(id,workspace_id,project_id,mutation_id,author_id,author_name,body,
      topic_card_id,created_at) VALUES(?,?,?,?,?,'Owner','Keep',?,?)`).run(randomUUID(), scope.workspaceId, projectId, randomUUID(),
      scope.expectedMemberId, card.id, now);
    if (mode === 'draft') db.prepare("INSERT INTO team_card_drafts(card_id,project_id,state,revision,updated_at) VALUES(?,?,x'00',1,?)")
      .run(card.id, projectId, now);
    if (mode === 'dependency') db.prepare(`INSERT INTO card_run_dependencies(child_card_id,prerequisite_card_id,created_at) VALUES(?,?,?)`)
      .run(f.create('Publish').id, card.id, now);
    if (mode === 'proof') db.prepare(`INSERT INTO design_card_proofs(run_id,project_id,workspace_id,member_id,revision,card_id,card_title,
      captured_at,source) VALUES(?,?,?,?,0,?,?,?,'browser')`).run(randomUUID(), projectId, scope.workspaceId, scope.expectedMemberId,
      card.id, card.title, now);
    if (mode === 'session') db.prepare(`INSERT INTO sessions(id,project_id,card_id,agent_id,state,started_at)
      VALUES(?,?,?,?,'stopped',?)`).run(randomUUID(), projectId, card.id, store.agents()[0]!.id, now);
    if (mode === 'workflow') db.prepare(`INSERT INTO workflows(id,project_id,name,card_ids_json,steps_json,state,current_step,created_at,updated_at)
      VALUES(?,?,'Route',?,'[]','draft',0,?,?)`).run(randomUUID(), projectId, JSON.stringify([card.id]), now, now);
    if (mode === 'chat source') db.prepare(`INSERT INTO project_chat_threads(id,project_id,title,turns_json,turn_count,created_at,updated_at)
      VALUES('thread',?,'Example',?,1,?,?)`).run(projectId, JSON.stringify([{ role: 'assistant', sources: [{ cardId: card.id }] }]), now, now);
    await expect(f.client().changeCardTrash(f.purge(item!))).rejects.toThrow(TRASH_PROTECTED);
    expect(await f.items()).toEqual([item]);
    expect(store.card(card.id)).toMatchObject({ id: card.id, description: 'private brief' });
    expect((await f.client().changeCardTrash(f.restore(item!))).action).toBe('restore');
  });

it('leaves the archive protocol of older apps unchanged and blocks their restore of a trashed card', async () => {
  const f = await fixture(), { scope, change, store, card } = f;
  const owner = f.client();
  const raw = await (await f.raw('/board')).json();
  expect(raw).toMatchObject({ cardArchiveVersion: 2, supportsCardTrash: true, cardTrashVersion: 1 });
  for (const missing of [{ supportsCardTrash: undefined }, { cardTrashVersion: undefined }, { cardTrashVersion: 2 }, { cardArchiveVersion: undefined }])
    expect(checkedBoard({ ...raw, ...missing }).supportsCardTrash).toBeUndefined();
  await owner.changeCardTrash(f.move());
  const page = await (await f.raw('/card-archive')).json();
  expect(Object.keys(page).sort()).toEqual(['cards', 'expectedMemberId', 'next', 'projectId', 'requests', 'workspaceId']);
  expect(page.cards).toEqual([]);
  const [item] = await f.items();
  await expect(owner.changeCardArchive({ ...change, action: 'restore', mutationId: randomUUID(), expectedRevision: item!.revision,
    expectedArchiveStamp: item!.archiveStamp, expectedArchivedAt: store.card(card.id).archivedAt })).rejects.toThrow(/changed/);
  expect(() => store.setCardArchived({ id: card.id, archived: false })).toThrow('Papierkorb');
  expect(() => store.updateCard({ id: card.id, title: 'Changed' })).toThrow(/wiederherstellen/);
  expect(() => store.moveCard({ id: card.id, columnId: card.columnId })).toThrow(/wiederherstellen/);
  expect(await f.items()).toEqual([item]);
});

it('bounds pages, validates cursors and hides sensitive titles', async () => {
  const f = await fixture(), { scope } = f;
  const owner = f.client();
  for (let i = 0; i < ARCHIVE_PAGE; i++) f.create(i ? 'Task ' + i : 'password=synthetic');
  for (const card of (await owner.board(scope)).cards)
    await owner.changeCardTrash(f.move({ cardId: card.id, expectedRevision: card.revision, expectedArchiveStamp: card.archiveStamp! }));
  const page = await owner.cardTrash(scope);
  expect(page.cards).toHaveLength(ARCHIVE_PAGE);
  const next = await owner.cardTrash({ ...scope, before: page.next! });
  expect(next.next).toBeNull();
  expect(new Set([...page.cards, ...next.cards].map(card => card.id)).size).toBe(ARCHIVE_PAGE + 1);
  expect(JSON.stringify([page, next])).not.toContain('password');
  await expect(owner.cardTrash({ ...scope, before: randomUUID() })).rejects.toThrow(/changed/);
  expect(() => checkedTrashPage({ ...page, cards: [...page.cards, ...next.cards] }, scope)).toThrow(ARCHIVE_INVALID);
  expect(() => checkedTrashPage({ ...page, extra: 1 }, scope)).toThrow(ARCHIVE_INVALID);
  expect(() => checkedTrashPage({ ...page, projectId: randomUUID() }, scope)).toThrow(ARCHIVE_INVALID);
});

it('refuses unclear commands, consequences and receipts before anything is sent', async () => {
  const f = await fixture(), { scope } = f;
  const move = f.move();
  const receipt = { cardId: move.cardId, mutationId: move.mutationId, action: 'trash', revision: 1, repeated: false };
  expect(checkedTrashReceipt(receipt, move)).toEqual(receipt);
  for (const extra of [{ revision: 2 }, { action: 'restore' }, { title: 'x' }])
    expect(() => checkedTrashReceipt({ ...receipt, ...extra }, move)).toThrow(ARCHIVE_INVALID);
  for (const extra of [{ confirmed: false }, { action: 'delete' }, { expectedArchiveStamp: 'x' }, { expectedArchivedAt: 'now' }, { permanent: true },
    { expectedRevision: -1 }]) expect(() => checkedTrashCommand({ ...move, ...extra })).toThrow(ARCHIVE_INVALID);
  const query = { ...scope, cardId: move.cardId }, effects = await f.effects();
  expect(checkedTrashEffects(effects, query)).toEqual(effects);
  for (const extra of [{ cardId: randomUUID() }, { drafts: -1 }, { proofs: '1' }, { trello: 'maybe' }, { locked: 1 }, { title: 'x' },
    { deletedAt: new Date().toISOString() }]) expect(() => checkedTrashEffects({ ...effects, ...extra }, query)).toThrow(ARCHIVE_INVALID);
});

it('keeps the reference marker through the trash and removes it with the card and its criteria', async () => {
  const f = await fixture(), { scope } = f, { db } = f.store;
  const owner = f.client();
  const { cardId } = await owner.createCard({ ...scope, columnId: f.card.columnId, title: 'Coin basics', mutationId: randomUUID() });
  const now = new Date().toISOString();
  db.prepare('INSERT INTO card_references(id,stamp,created_at) VALUES(?,?,?)').run(cardId, randomUUID(), now);
  db.prepare('INSERT INTO card_acceptance_criteria(id,card_id,text,position,created_at,updated_at) VALUES(?,?,?,1,?,?)')
    .run(randomUUID(), cardId, 'Names the smallest coin', now, now);
  const live = async () => (await owner.board(scope)).cards.find(card => card.id === cardId)!;
  const move = async () => {
    const { revision, archiveStamp } = await live();
    await owner.changeCardTrash(f.move({ cardId, expectedRevision: revision, expectedArchiveStamp: archiveStamp! }));
    return (await f.items())[0]!;
  };
  expect(referenceIds(db, f.projectId)).toEqual([cardId]);
  const item = await move();
  expect(referenceIds(db, f.projectId)).toEqual([]);
  await owner.changeCardTrash(f.restore(item));
  expect(referenceIds(db, f.projectId)).toEqual([cardId]);
  await owner.changeCardTrash(f.purge(await move()));
  for (const table of ['card_references', 'card_acceptance_criteria'])
    expect(db.prepare(`SELECT count(*) FROM ${table}`).pluck().get()).toBe(0);
});

it('hands the trash back to the local project when sharing ends', async () => {
  const f = await fixture(), { store, projectId, card } = f;
  await f.client().changeCardTrash(f.move());
  expect(() => localCardTrash(store, { projectId, action: 'list' })).toThrow('lokale Projekte');
  store.db.prepare('DELETE FROM team_projects WHERE project_id=?').run(projectId);
  const [item] = localCardTrash(store, { projectId, action: 'list' }).items;
  expect(item).toMatchObject({ id: card.id, archived: false });
  expect(localCardTrash(store, { projectId, action: 'restore', confirmed: true, cardId: card.id, stamp: item!.stamp }).items).toEqual([]);
  expect(store.card(card.id).archivedAt).toBeNull();
});
