import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface Encryptor {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(value: string): Promise<Buffer>;
  decryptStringAsync(value: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

export interface PendingTeamProjectMessage {
  workspaceId: string;
  projectId: string;
  memberId: string;
  mutationId: string;
  body: string;
  topicCardId: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_ITEMS = 100;
const MAX_FILE = 250_000;

function checked(value: unknown): PendingTeamProjectMessage {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Saved team project message is invalid.');
  const item = value as Partial<PendingTeamProjectMessage>;
  if (![item.workspaceId, item.projectId, item.memberId, item.mutationId].every((id) =>
    typeof id === 'string' && UUID.test(id)) ||
    typeof item.body !== 'string' || !item.body.trim() || item.body !== item.body.trim() ||
    (item.topicCardId != null && !UUID.test(item.topicCardId)) ||
    item.body.length > 2_000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(item.body))
    throw new Error('Saved team project message is invalid.');
  // Keep old sealed attempts replayable regardless of IPC field order or transient request metadata.
  return { workspaceId: item.workspaceId!, projectId: item.projectId!, memberId: item.memberId!,
    mutationId: item.mutationId!, body: item.body, topicCardId: item.topicCardId ?? null };
}

/** A pending message is sealed before its first network send; no background replay. */
export class TeamProjectMessageOutboxStore {
  private readonly file: string;
  private mutation: Promise<void> = Promise.resolve();

  constructor(userDataDirectory: string, private readonly secure: Encryptor) {
    this.file = join(userDataDirectory, 'team-project-message-outbox.bin');
  }

  async list(filter?: { workspaceId: string; projectId: string; memberId: string }): Promise<PendingTeamProjectMessage[]> {
    const result = this.mutation.then(() => this.read(), () => this.read());
    this.mutation = result.then(() => undefined, () => undefined);
    const items = await result;
    return filter ? items.filter((item) => item.workspaceId === filter.workspaceId &&
      item.projectId === filter.projectId && item.memberId === filter.memberId) : items;
  }

  async enqueue(input: PendingTeamProjectMessage): Promise<void> {
    await this.mutate(async () => {
      const item = checked(input);
      const items = await this.read();
      const previous = items.find((saved) => saved.mutationId === item.mutationId);
      if (previous) {
        if (JSON.stringify(previous) !== JSON.stringify(item))
          throw new Error('Team project message ID was already queued for another message.');
        return;
      }
      if (items.some((saved) => saved.workspaceId === item.workspaceId &&
        saved.projectId === item.projectId && saved.memberId === item.memberId))
        throw new Error('Resolve the pending team project message before writing another.');
      if (items.length >= MAX_ITEMS) throw new Error('Team project message outbox is full.');
      await this.write([...items, item]);
    });
  }

  async discard(input: { workspaceId: string; projectId: string; memberId: string; mutationId: string }): Promise<void> {
    await this.mutate(async () => {
      if (![input.workspaceId, input.projectId, input.memberId, input.mutationId].every((id) => UUID.test(id)))
        throw new Error('Invalid team project message outbox target.');
      const items = await this.read();
      const item = items.find((saved) => saved.mutationId === input.mutationId);
      if (!item) return;
      if (item.workspaceId !== input.workspaceId || item.projectId !== input.projectId ||
        item.memberId !== input.memberId) throw new Error('Team project message belongs to another account.');
      await this.write(items.filter((saved) => saved.mutationId !== input.mutationId));
    });
  }

  private mutate(operation: () => Promise<void>): Promise<void> {
    const result = this.mutation.then(operation, operation);
    this.mutation = result.catch(() => undefined);
    return result;
  }

  private async read(): Promise<PendingTeamProjectMessage[]> {
    let sealed: Buffer;
    try { sealed = await readFile(this.file); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error('Saved team project messages could not be read.');
    }
    if (sealed.length > MAX_FILE * 2 || !await this.secure.isAsyncEncryptionAvailable())
      throw new Error('Protected team project message storage is unavailable.');
    try {
      const decrypted = await this.secure.decryptStringAsync(sealed);
      if (Buffer.byteLength(decrypted.result, 'utf8') > MAX_FILE)
        throw new Error('Saved team project messages are too large.');
      const value = JSON.parse(decrypted.result) as unknown;
      if (!Array.isArray(value) || value.length > MAX_ITEMS) throw new Error('Saved team project messages are invalid.');
      const items = value.map(checked);
      if (new Set(items.map((item) => item.mutationId)).size !== items.length)
        throw new Error('Duplicate team project message ID.');
      if (decrypted.shouldReEncrypt) await this.write(items);
      return items;
    } catch { throw new Error('Saved team project messages could not be decrypted.'); }
  }

  private async write(items: PendingTeamProjectMessage[]): Promise<void> {
    if (!items.length) { await rm(this.file, { force: true }); return; }
    if (!await this.secure.isAsyncEncryptionAvailable())
      throw new Error('Protected team project message storage is unavailable.');
    const serialized = JSON.stringify(items);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_FILE)
      throw new Error('Team project message outbox is full.');
    const sealed = await this.secure.encryptStringAsync(serialized);
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, sealed, { mode: 0o600, flag: 'wx' });
      await rename(temporary, this.file);
    } finally { await rm(temporary, { force: true }); }
  }
}
