import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { TeamCardCreateOutboxStore } from '../../src/main/team-card-create-outbox';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${Buffer.from(value).toString('base64')}`),
  decryptStringAsync: async (sealed: Buffer) => {
    if (!sealed.toString().startsWith('sealed:')) throw new Error('Bad ciphertext');
    return { result: Buffer.from(sealed.toString().slice(7), 'base64').toString(), shouldReEncrypt: false };
  },
};

it('keeps the exact scoped command across restarts and never replaces an unresolved creation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-create-outbox-'));
  const scope = { workspaceId: randomUUID(), projectId: randomUUID(), memberId: randomUUID() };
  const command = { ...scope, mutationId: randomUUID(), columnId: randomUUID(),
    title: 'Synthetic task', cardId: null };
  const file = join(root, 'team-card-create-outbox.bin');
  try {
    const first = new TeamCardCreateOutboxStore(root, secure);
    await first.enqueue(command);
    expect(readFileSync(file, 'utf8')).not.toContain(command.title);
    const restarted = new TeamCardCreateOutboxStore(root, secure);
    expect(await restarted.get(scope)).toEqual(command);
    expect(await restarted.get({ ...scope, memberId: randomUUID() })).toBeNull();
    expect(await restarted.get({ ...scope, projectId: randomUUID() })).toBeNull();
    await restarted.enqueue(command);
    await expect(restarted.enqueue({ ...command, mutationId: randomUUID() }))
      .rejects.toThrow('Resolve the pending team card');
    await expect(restarted.enqueue({ ...command, title: 'Different task' }))
      .rejects.toThrow('Resolve the pending team card');
    const cardId = randomUUID();
    await restarted.confirm({ ...scope, mutationId: command.mutationId }, cardId);
    expect((await new TeamCardCreateOutboxStore(root, secure).get(scope))?.cardId).toBe(cardId);
    await expect(restarted.acknowledge({ ...scope, mutationId: command.mutationId,
      cardId: randomUUID() })).rejects.toThrow('has not been confirmed');
    await restarted.acknowledge({ ...scope, mutationId: command.mutationId, cardId });
    expect(await restarted.get(scope)).toBeNull();
    await restarted.enqueue(command);
    await restarted.reject({ ...scope, mutationId: command.mutationId });
    expect(await restarted.get(scope)).toBeNull();
    await restarted.enqueue(command);
    writeFileSync(file, 'broken data');
    await expect(restarted.get(scope)).rejects.toThrow('could not be decrypted');
    await expect(restarted.enqueue({ ...command, mutationId: randomUUID() })).rejects.toThrow('could not be decrypted');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('refuses to write when protected storage is unavailable', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-create-unavailable-'));
  try {
    const store = new TeamCardCreateOutboxStore(root, { ...secure,
      isAsyncEncryptionAvailable: async () => false });
    await expect(store.enqueue({ workspaceId: randomUUID(), projectId: randomUUID(),
      memberId: randomUUID(), mutationId: randomUUID(), columnId: randomUUID(),
      title: 'Synthetic task', cardId: null })).rejects.toThrow('storage is unavailable');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
