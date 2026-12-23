import { randomUUID } from 'node:crypto';
import { open, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkedCardDetails, type TeamCardDetails } from '../shared/new-card';

interface Encryptor {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(value: string): Promise<Buffer>;
  decryptStringAsync(value: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

export interface PendingTeamCardCreate {
  workspaceId: string;
  projectId: string;
  memberId: string;
  mutationId: string;
  columnId: string;
  title: string;
  cardId: string | null;
  before?: { childCardId: string; expectedChildRevision: number };
  details?: TeamCardDetails;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_ITEMS = 100;
/** Room for a few of the longest descriptions. A single open command per project is the rule. */
const MAX_FILE = 400_000;

function checked(value: unknown): PendingTeamCardCreate {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Saved team card creation is invalid.');
  const item = value as Partial<PendingTeamCardCreate>;
  if (![item.workspaceId, item.projectId, item.memberId, item.mutationId, item.columnId].every((id) =>
    typeof id === 'string' && UUID.test(id)) ||
    typeof item.title !== 'string' || item.title !== item.title.trim() || !item.title ||
    item.title.length > 160 || /[\x00-\x1f\x7f]/.test(item.title) ||
    (item.cardId !== null && (typeof item.cardId !== 'string' || !UUID.test(item.cardId))))
    throw new Error('Saved team card creation is invalid.');
  const target = item.before;
  if (target !== undefined && (!target || typeof target.childCardId !== 'string' || !UUID.test(target.childCardId)
    || !Number.isSafeInteger(target.expectedChildRevision) || target.expectedChildRevision < 0))
    throw new Error('Saved team card predecessor is invalid.');
  return { workspaceId: item.workspaceId!, projectId: item.projectId!, memberId: item.memberId!,
    ...(target && { before: { childCardId: target.childCardId, expectedChildRevision: target.expectedChildRevision } }),
    ...(item.details !== undefined && { details: checkedCardDetails(item.details) }),
    mutationId: item.mutationId!, columnId: item.columnId!, title: item.title, cardId: item.cardId };
}

/** Seal one command per member/project before its first POST. No automatic replay. */
export class TeamCardCreateOutboxStore {
  private readonly file: string;
  private mutation: Promise<void> = Promise.resolve();

  constructor(userDataDirectory: string, private readonly secure: Encryptor) {
    this.file = join(userDataDirectory, 'team-card-create-outbox.bin');
  }

  async get(scope: { workspaceId: string; projectId: string; memberId: string }): Promise<PendingTeamCardCreate | null> {
    const result = this.mutation.then(() => this.read(), () => this.read());
    this.mutation = result.then(() => undefined, () => undefined);
    return (await result).find((item) => item.workspaceId === scope.workspaceId &&
      item.projectId === scope.projectId && item.memberId === scope.memberId) ?? null;
  }

  async enqueue(input: PendingTeamCardCreate): Promise<void> {
    await this.mutate(async () => {
      const item = checked(input);
      const items = await this.read();
      const previous = items.find((saved) => saved.workspaceId === item.workspaceId &&
        saved.projectId === item.projectId && saved.memberId === item.memberId);
      if (previous) {
        if (previous.mutationId !== item.mutationId || previous.columnId !== item.columnId ||
          previous.title !== item.title || previous.before?.childCardId !== item.before?.childCardId ||
          previous.before?.expectedChildRevision !== item.before?.expectedChildRevision ||
          previous.details?.description !== item.details?.description || previous.details?.priority !== item.details?.priority ||
          previous.details?.labelIds?.join() !== item.details?.labelIds?.join())
          throw new Error('Resolve the pending team card before creating another.');
        return;
      }
      if (items.some((saved) => saved.mutationId === item.mutationId))
        throw new Error('Team card creation ID belongs to another project or member.');
      if (items.length >= MAX_ITEMS) throw new Error('Team card creation outbox is full.');
      await this.write([...items, item]);
    });
  }

  async confirm(scope: { workspaceId: string; projectId: string; memberId: string;
    mutationId: string }, cardId: string): Promise<void> {
    if (!UUID.test(cardId)) throw new Error('Invalid team card confirmation.');
    await this.mutate(async () => {
      const items = await this.read();
      const index = items.findIndex((item) => item.workspaceId === scope.workspaceId &&
        item.projectId === scope.projectId && item.memberId === scope.memberId &&
        item.mutationId === scope.mutationId);
      if (index < 0) throw new Error('Pending team card creation was not found.');
      if (items[index]!.cardId && items[index]!.cardId !== cardId)
        throw new Error('Team card confirmation does not match the saved command.');
      items[index] = { ...items[index]!, cardId };
      await this.write(items);
    });
  }

  async acknowledge(scope: { workspaceId: string; projectId: string; memberId: string;
    mutationId: string; cardId: string }): Promise<void> {
    await this.mutate(async () => {
      const items = await this.read();
      const item = items.find((saved) => saved.workspaceId === scope.workspaceId &&
        saved.projectId === scope.projectId && saved.memberId === scope.memberId);
      if (!item || item.mutationId !== scope.mutationId || item.cardId !== scope.cardId)
        throw new Error('Team card creation has not been confirmed.');
      await this.write(items.filter((saved) => saved !== item));
    });
  }

  async reject(scope: { workspaceId: string; projectId: string; memberId: string;
    mutationId: string }): Promise<void> {
    await this.mutate(async () => {
      const items = await this.read();
      const item = items.find((saved) => saved.workspaceId === scope.workspaceId &&
        saved.projectId === scope.projectId && saved.memberId === scope.memberId &&
        saved.mutationId === scope.mutationId);
      if (!item || item.cardId) throw new Error('Pending team card creation cannot be rejected.');
      await this.write(items.filter((saved) => saved !== item));
    });
  }

  private mutate(operation: () => Promise<void>): Promise<void> {
    const result = this.mutation.then(operation, operation);
    this.mutation = result.catch(() => undefined);
    return result;
  }

  private async read(): Promise<PendingTeamCardCreate[]> {
    let sealed: Buffer;
    try { sealed = await readFile(this.file); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error('Saved team card creations could not be read.');
    }
    if (sealed.length > MAX_FILE * 2 || !await this.secure.isAsyncEncryptionAvailable())
      throw new Error('Protected team card creation storage is unavailable.');
    try {
      const decrypted = await this.secure.decryptStringAsync(sealed);
      if (Buffer.byteLength(decrypted.result, 'utf8') > MAX_FILE)
        throw new Error('Saved team card creations are too large.');
      const value = JSON.parse(decrypted.result) as unknown;
      if (!Array.isArray(value) || value.length > MAX_ITEMS) throw new Error('Saved team card creations are invalid.');
      const items = value.map(row => {
        if (row && typeof row === 'object' && Object.hasOwn(row, 'detailed')) {
          const item = checked(row.detailed);
          if (!item.details) throw Error('Missing details.');
          return item;
        }
        if (!row || typeof row !== 'object' || !Object.hasOwn(row, 'predecessor')) return checked(row);
        const item = checked(row.predecessor);
        if (!item.before) throw Error('Missing target.');
        return item;
      });
      if (new Set(items.map((item) => item.mutationId)).size !== items.length ||
        new Set(items.map((item) => `${item.workspaceId}:${item.projectId}:${item.memberId}`)).size !== items.length)
        throw new Error('Duplicate team card creation.');
      if (decrypted.shouldReEncrypt) await this.write(items);
      return items;
    } catch { throw new Error('Saved team card creations could not be decrypted.'); }
  }

  private async write(items: PendingTeamCardCreate[]): Promise<void> {
    if (!items.length) { await rm(this.file, { force: true }); return; }
    if (!await this.secure.isAsyncEncryptionAvailable())
      throw new Error('Protected team card creation storage is unavailable.');
    // Older clients must fail closed instead of retrying an ordered or detailed request as a bare creation.
    const serialized = JSON.stringify(items.map(item => item.details ? { detailed: item } : item.before ? { predecessor: item } : item));
    if (Buffer.byteLength(serialized, 'utf8') > MAX_FILE) throw new Error('Team card creation outbox is full.');
    const sealed = await this.secure.encryptStringAsync(serialized);
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      try { await handle.writeFile(sealed); await handle.sync(); }
      finally { await handle.close(); }
      await rename(temporary, this.file);
    } finally { await rm(temporary, { force: true }); }
  }
}
