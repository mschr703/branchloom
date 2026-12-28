import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { addTeamProject, changeTeamMemberRole, revokeTeamMember, setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import { goalAgreement } from '../../src/shared/goal-post';
import { managerPost } from '../../src/shared/manager-post';
import { teamCardFixture } from './team-card-fixture';

async function chat() {
  const f = await teamCardFixture();
  const post = async (body: string, author = f.admin, topicCardId: string | null = null) => {
    const memberId = author.member.id;
    const { message } = await f.client(author).postProjectMessage({ ...f.scope, expectedMemberId: memberId,
      topicCardId, body, mutationId: randomUUID() }, false);
    return { memberId, messageId: message.id };
  };
  const input = { ...f.scope, columnId: f.card.columnId, title: 'Eingang', mutationId: randomUUID(),
    manualOnly: true, onBehalfOf: await post('Leg eine Karte für den Eingang an.') };
  const receipts = () => f.store.db.prepare('SELECT COUNT(*) FROM team_card_creations').pluck().get();
  return { f, post, input, receipts };
}

it('recovers the exact chat receipt after a lost reply and author revocation without granting another write', async () => {
  const { f, input, post, receipts } = await chat();
  const other = await post('Leg noch eine Karte an.');
  const dropReply = f.client(undefined, async (url, init) => {
    const response = await fetch(url, init);
    if (init?.method === 'POST' && response.ok) throw Error('Lost reply');
    return response;
  });
  await expect(dropReply.createCard(input, false)).rejects.toThrow('Coordinator is unavailable');
  expect(receipts()).toBe(1);
  revokeTeamMember(f.store.db, f.owner.credential, input.onBehalfOf.memberId);
  await f.restart();
  const client = f.client();
  const { cardId, repeated } = await client.createCard(input, false);
  expect(repeated).toBe(true);
  expect(f.store.card(cardId).title).toBe(input.title);
  await expect(client.createCard({ ...input, mutationId: randomUUID() }, false)).rejects.toMatchObject({ status: 403 });
  for (const onBehalfOf of [other, undefined, { ...input.onBehalfOf, memberId: f.owner.owner.id }])
    await expect(client.createCard({ ...input, onBehalfOf }, false)).rejects.toThrow('Reload');
  expect(receipts()).toBe(1);
  expect(f.store.snapshot(f.projectId).sessions).toEqual([]);
});

it('requires the original public request in this project and allows a question mark in a structured approval', async () => {
  const { f, input, post, receipts } = await chat();
  const client = f.client();
  const denied = async (onBehalfOf: typeof input.onBehalfOf) =>
    expect(client.createCard({ ...input, onBehalfOf }, false)).rejects.toMatchObject({ status: 403 });
  await denied({ ...input.onBehalfOf, memberId: f.owner.owner.id });
  await denied({ ...input.onBehalfOf, messageId: randomUUID() });
  await denied(await post('Leg eine Karte an.', f.admin, f.card.id));
  const hidden = await client.postProjectMessage({ ...f.scope, protectedBody: 'Leg eine Karte an.', mutationId: randomUUID() }, false);
  await denied({ memberId: hidden.message.authorId, messageId: hidden.message.id });
  const path = join(f.root, 'other');
  mkdirSync(path);
  const projectId = f.store.createProject({ name: 'Other', path }).id;
  addTeamProject(f.store.db, f.owner.credential, projectId);
  const { message } = await client.postProjectMessage({ ...f.scope, projectId, body: 'Leg eine Karte an.', mutationId: randomUUID() }, false);
  await denied({ memberId: message.authorId, messageId: message.id });
  for (const text of ['@Manager Stand bitte', 'Karte anlegen?', 'Karte anlegen？', 'Karte anlegen؟', managerPost('Manager', 'Leg eine Karte an.')])
    await denied(await post(text));
  expect(receipts()).toBe(0);
  const onBehalfOf = await post(goalAgreement({ id: randomUUID(), draft: 1, title: 'Wo ist der Eingang?' }));
  await expect(client.createCard({ ...input, onBehalfOf }, false)).resolves.toMatchObject({ repeated: false });
  expect(receipts()).toBe(1);
});

it('rechecks the author at write time and never upgrades a request sent before promotion', async () => {
  const { f, post, input, receipts } = await chat();
  const memberId = f.editor.member.id;
  for (const right of ['manage_task', 'accept_plan'] as const)
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, memberId, right, true);
  const earlier = { ...input, onBehalfOf: await post('Eine Karte bitte.', f.editor) };
  await expect(f.client().createCard(earlier, false)).rejects.toMatchObject({ status: 403 });
  changeTeamMemberRole(f.store.db, { credential: f.owner.credential, memberId, role: 'admin', expectedRevision: 0, mutationId: randomUUID() });
  await expect(f.client().createCard(earlier, false)).rejects.toMatchObject({ status: 403 });
  const changing = f.client(undefined, async (url, init) => {
    if (init?.method === 'POST') setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.admin.member.id, 'read');
    return fetch(url, init);
  });
  await expect(changing.createCard(input, false)).rejects.toMatchObject({ status: 403 });
  setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.admin.member.id, 'edit');
  changeTeamMemberRole(f.store.db, { credential: f.owner.credential, memberId: f.admin.member.id, role: 'editor', expectedRevision: 0, mutationId: randomUUID() });
  await expect(f.client().createCard(input, false)).rejects.toMatchObject({ status: 403 });
  expect(receipts()).toBe(0);
});

it('requires one unambiguous chat target with no outbox or automatic start', async () => {
  const { f, input, receipts } = await chat();
  await expect(f.client().createCard(input)).rejects.toThrow('Invalid team card creation');
  await expect(f.client().createCard({ ...input, manualOnly: false }, false)).rejects.toThrow('Invalid team card creation');
  const { columnId, title, mutationId, onBehalfOf } = input;
  const chatTarget = { chatColumnId: columnId, onBehalfOf };
  for (const fields of [{ chatColumnId: columnId }, { columnId, onBehalfOf }, { manualColumnId: columnId, onBehalfOf },
    { ...chatTarget, columnId }, { ...chatTarget, manualColumnId: columnId }, { ...chatTarget, manualOnly: true },
    { ...chatTarget, onBehalfOf: null }, { ...chatTarget, onBehalfOf: { ...onBehalfOf, role: 'owner' } }])
    expect((await f.raw('/cards', { title, mutationId, ...fields })).status).toBe(400);
  f.store.saveProjectQueue({ projectId: f.projectId, templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, state: 'running' });
  expect((await f.raw('/cards', { title, mutationId, ...chatTarget })).status).toBe(409);
  expect(receipts()).toBe(0);
});

it('fails closed on an old server, even when it takes over between the capability check and the write', async () => {
  const { f, input, receipts } = await chat();
  let legacy = true, attempts = 0;
  const client = f.client(undefined, async (url, init) => {
    if (legacy && String(url).endsWith('/workspace')) return Response.json({ protocolCapabilities: { manualCardCreation: 1 } });
    if (init?.method !== 'POST') return fetch(url, init);
    attempts++;
    legacy = true;
    // The last version supported manual cards but knew nothing of chat authors.
    const { columnId, manualColumnId, manualOnly, title, mutationId, details, dataState } = JSON.parse(String(init.body));
    return fetch(url, { ...init, body: JSON.stringify({ columnId, manualColumnId, manualOnly, title, mutationId, details, dataState }) });
  });
  await expect(client.createCard(input, false)).rejects.toThrow('Update the team server');
  expect(attempts).toBe(0);
  legacy = false;
  await expect(client.createCard(input, false)).rejects.toThrow('Update the team server');
  expect(attempts).toBe(1);
  expect(receipts()).toBe(0);
  await expect(client.createCard({ ...input, onBehalfOf: undefined }, false)).resolves.toMatchObject({ repeated: false });
  expect(receipts()).toBe(1);
});
