import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { TeamCardCreateOutboxStore } from '../../src/main/team-card-create-outbox';
import { TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { setTeamMemberCodeAccess } from '../../src/main/team-code-access';
import { CARD_DETAILS_PROTECTED, CARD_DETAILS_TOO_LARGE } from '../../src/shared/new-card';
import { teamCardFixture } from './team-card-fixture';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${Buffer.from(value).toString('base64')}`),
  decryptStringAsync: async (sealed: Buffer) =>
    ({ result: Buffer.from(sealed.toString().slice(7), 'base64').toString(), shouldReEncrypt: false }),
};
function folder() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-details-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  return root;
}
// A key-shaped text without any real access behind it.
const secret = 'Use sk-' + 'ant-api03-' + 'a1B2c3D4e5F6g7H8i9J0'.repeat(3) + ' for the test run';

it('creates the card with description and priority in one step and replays only the same request', async () => {
  const f = await teamCardFixture();
  const columnId = f.card.columnId;
  const input = { ...f.scope, columnId, title: 'Plan the stage', mutationId: randomUUID(),
    details: { description: '# Stage\n\n- lights\n- sound', priority: 'high' as const } };
  const board = await f.client().board(f.scope);
  expect(board.supportsCardDetails).toBe(true);
  const { cardId } = await f.client().createCard(input);
  expect(f.store.card(cardId)).toMatchObject({ title: 'Plan the stage', description: '# Stage\n\n- lights\n- sound', priority: 'high' });
  await f.restart();
  expect(await f.client().createCard(input)).toEqual({ cardId, repeated: true });
  for (const details of [undefined, { ...input.details, description: 'Another text' }, { ...input.details, priority: 'low' as const }])
    await expect(f.client().createCard({ ...input, details })).rejects.toThrow('Team data changed');
  expect(f.store.snapshot(f.projectId).cards.filter(card => card.title === 'Plan the stage')).toHaveLength(1);
  // Nobody but the people who may read descriptions gets the text with the board.
  expect(JSON.stringify(await f.client(f.viewer).board({ ...f.scope, expectedMemberId: f.viewer.member.id }))).not.toContain('lights');
});

it('keeps a card without details exactly as before', async () => {
  const f = await teamCardFixture();
  const input = { columnId: f.card.columnId, title: 'Bare', mutationId: randomUUID() };
  const first = await (await f.raw('/cards', input)).json();
  expect(await (await f.raw('/cards', { ...input, details: { description: '', priority: 'none' } })).json()).toEqual({ ...first, repeated: true });
  expect(f.store.card(first.cardId)).toMatchObject({ description: '', priority: 'none' });
});

it('refuses protected, oversized and unknown details without creating a card', async () => {
  const f = await teamCardFixture();
  const count = () => f.store.snapshot(f.projectId).cards.length;
  const before = count();
  const send = (details: unknown) => f.raw('/cards', { columnId: f.card.columnId, title: 'Refused', mutationId: randomUUID(), details });
  for (const details of [{ description: secret, priority: 'none' }, { description: 'x'.repeat(30_001), priority: 'none' },
    { description: 'fine', priority: 'later' }, { description: 'fine' }, { description: 'fine', priority: 'none', labels: ['ui'] }, 'text', []])
    expect((await send(details)).status).toBe(400);
  expect(count()).toBe(before);
  // The longest allowed text also fits when every character needs three bytes.
  expect((await send({ description: '灯'.repeat(30_000), priority: 'none' })).status).toBe(200);
});

it('lets only people who may read descriptions write one while creating', async () => {
  const f = await teamCardFixture();
  // An admin without a confirmed GitHub account keeps planning, but reads no descriptions.
  setTeamMemberCodeAccess(f.store.db, f.admin.member.id, false);
  const input = { ...f.scope, expectedMemberId: f.admin.member.id, columnId: f.card.columnId, title: 'Admin card', mutationId: randomUUID() };
  await expect(f.client(f.admin).createCard({ ...input, details: { description: 'Hidden from me', priority: 'none' } }))
    .rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  const { cardId } = await f.client(f.admin).createCard({ ...input, details: { description: '', priority: 'urgent' } });
  expect(f.store.card(cardId)).toMatchObject({ description: '', priority: 'urgent' });
});

it('seals the details before sending, survives a lost reply and never keeps a protected text', async () => {
  const f = await teamCardFixture();
  const root = folder();
  let lose = true;
  const url = (await f.raw('/board')).url.replace(/\/v1\/.*$/, '');
  const client = (send: typeof fetch = fetch) => new TeamRemoteClient({ get: async () => ({ workspaceId: f.owner.workspaceId,
    memberId: f.owner.owner.id, credential: f.owner.credential, coordinatorUrl: url }) } as unknown as TeamConnectionStore,
  {} as TeamJoinAttemptStore, send, undefined, undefined, undefined, undefined, new TeamCardCreateOutboxStore(root, secure));
  const unreliable = (async (target: string | URL | Request, init?: RequestInit) => {
    const response = await fetch(target, init);
    if (lose && init?.method === 'POST') { lose = false; throw Error('Connection lost'); }
    return response;
  }) as typeof fetch;
  const details = { description: 'Long text '.repeat(2_900), priority: 'medium' as const };
  const input = { ...f.scope, columnId: f.card.columnId, title: 'Sealed', mutationId: randomUUID(), details };
  await expect(client().createCard({ ...input, details: { description: secret, priority: 'none' } })).rejects.toThrow(CARD_DETAILS_PROTECTED);
  expect(await client().pendingCardCreate(f.scope)).toBeNull();
  await expect(client(unreliable).createCard(input)).rejects.toThrow('Coordinator is unavailable');
  expect(readFileSync(join(root, 'team-card-create-outbox.bin'), 'utf8')).not.toContain('Long text');
  const saved = await client().pendingCardCreate(f.scope);
  expect(saved).toMatchObject({ title: 'Sealed', cardId: null, details });
  const { cardId, repeated } = await client().createCard({ ...input, details: saved!.details });
  expect(repeated).toBe(true);
  expect(f.store.card(cardId).description).toBe(details.description);
});

it('gives the form back when a gateway refuses the size', async () => {
  const f = await teamCardFixture();
  const root = folder();
  const client = new TeamRemoteClient({ get: async () => ({ workspaceId: f.owner.workspaceId, memberId: f.owner.owner.id,
    credential: f.owner.credential, coordinatorUrl: 'https://team.example.test' }) } as unknown as TeamConnectionStore,
  {} as TeamJoinAttemptStore, (async () => Response.json({ error: 'Too large' }, { status: 413 })) as typeof fetch,
  undefined, undefined, undefined, undefined, new TeamCardCreateOutboxStore(root, secure));
  await expect(client.createCard({ ...f.scope, columnId: f.card.columnId, title: 'Too long', mutationId: randomUUID(),
    details: { description: 'text', priority: 'none' } })).rejects.toThrow(CARD_DETAILS_TOO_LARGE);
  expect(await client.pendingCardCreate(f.scope)).toBeNull();
});

it('hides a creation with details from an app that would send it without them', async () => {
  const root = folder();
  const scope = { workspaceId: randomUUID(), projectId: randomUUID(), memberId: randomUUID() };
  const outbox = new TeamCardCreateOutboxStore(root, secure);
  const command = { ...scope, mutationId: randomUUID(), columnId: randomUUID(), title: 'New app', cardId: null,
    details: { description: 'Only here', priority: 'none' as const } };
  await outbox.enqueue(command);
  const [row] = JSON.parse((await secure.decryptStringAsync(readFileSync(join(root, 'team-card-create-outbox.bin')))).result) as object[];
  // Older versions check these fields on the row itself and stop when they are missing.
  expect(row).not.toHaveProperty('workspaceId');
  expect(await new TeamCardCreateOutboxStore(root, secure).get(scope)).toEqual(command);
  await expect(outbox.enqueue({ ...command, details: { ...command.details, description: 'Changed' } })).rejects.toThrow('Resolve the pending');
});
