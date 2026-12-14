import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface Encryptor {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(value: string): Promise<Buffer>;
  decryptStringAsync(value: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

export interface TeamDraftTarget {
  workspaceId: string;
  projectId: string;
  cardId: string;
}

export interface PendingTeamDraftUpdate extends TeamDraftTarget {
  mutationId: string;
  update: string;
}

export type TeamDraftScope = TeamDraftTarget & { memberId: string };
export type OwnedTeamDraftUpdate = PendingTeamDraftUpdate & TeamDraftScope;

export interface StagedTeamDraftUpdate extends PendingTeamDraftUpdate {
  supersedes?: string;
  predecessors?: Pick<PendingTeamDraftUpdate, 'mutationId' | 'update'>[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_OUTBOX = 100;
const MAX_FILE = 1_500_000;

function sameDraft(a: TeamDraftScope, b: TeamDraftScope): boolean {
  return a.workspaceId === b.workspaceId && a.memberId === b.memberId &&
    a.projectId === b.projectId && a.cardId === b.cardId;
}

function checked(value: unknown): OwnedTeamDraftUpdate {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Saved team draft update is invalid.');
  const item = value as Partial<OwnedTeamDraftUpdate>;
  if (typeof item.workspaceId !== 'string' || !UUID.test(item.workspaceId) ||
    typeof item.memberId !== 'string' || !UUID.test(item.memberId) ||
    typeof item.projectId !== 'string' || !UUID.test(item.projectId) ||
    typeof item.cardId !== 'string' || !UUID.test(item.cardId) ||
    typeof item.mutationId !== 'string' || !UUID.test(item.mutationId) ||
    typeof item.update !== 'string' || !item.update || item.update.length > 90_000 ||
    Buffer.from(item.update, 'base64').toString('base64') !== item.update) {
    throw new Error('Saved team draft update is invalid.');
  }
  return { workspaceId: item.workspaceId, memberId: item.memberId, projectId: item.projectId, cardId: item.cardId,
    mutationId: item.mutationId, update: item.update };
}

/** Persist incremental Yjs updates before the network request; retries keep the mutation ID. */
export class TeamDraftOutboxStore {
  private readonly file: string;
  private mutation: Promise<void> = Promise.resolve();
  private readonly staged = new Set<string>();

  constructor(userDataDirectory: string, private readonly secure: Encryptor) {
    // The original team-draft-outbox.bin has no evidence of authorship. Leave its
    // encrypted bytes untouched, even if only one member is currently signed in.
    this.file = join(userDataDirectory, 'team-draft-outbox-v2.bin');
  }

  async list(scope: TeamDraftScope, forReplay = false): Promise<OwnedTeamDraftUpdate[]> {
    if (![scope.workspaceId, scope.memberId, scope.projectId, scope.cardId].every((id) => typeof id === 'string' && UUID.test(id)))
      throw new Error('Invalid team draft scope.');
    // A card can be reopened while the previous editor's last write is still being sealed.
    return this.mutate(async () => {
      const items = await this.read();
      const selected = items.filter((item) => sameDraft(item, scope));
      if (forReplay) for (const item of selected) this.staged.delete(item.mutationId);
      return selected;
    });
  }

  enqueue(input: OwnedTeamDraftUpdate): Promise<void> {
    return this.save(input, false);
  }

  /** The editor can compact its own queued tail, never the mutation awaiting a network reply. */
  stage(input: StagedTeamDraftUpdate & TeamDraftScope): Promise<void> {
    return this.save(input, true);
  }

  private async save(input: StagedTeamDraftUpdate & TeamDraftScope, stage: boolean): Promise<void> {
    await this.mutate(async () => {
      const item = checked(input);
      const supersedes = stage ? input.supersedes : undefined;
      if (supersedes !== undefined && (!UUID.test(supersedes) || supersedes === item.mutationId)) {
        throw new Error('Invalid previous draft mutation.');
      }
      const items = await this.read();
      // If the first write failed locally, the next incremental Yjs update alone cannot
      // restore the text. Seal every missing predecessor in the same atomic replacement.
      if (stage && input.predecessors !== undefined) {
        if (!Array.isArray(input.predecessors) || input.predecessors.length >= MAX_OUTBOX) {
          throw new Error('Invalid draft update chain.');
        }
        for (const delta of input.predecessors) {
          if (!delta || typeof delta !== 'object' || !sameDraft(item, { ...item, ...delta }))
            throw new Error('Invalid draft update chain.');
          const prior = checked({ ...item, mutationId: delta.mutationId, update: delta.update });
          const saved = items.find((entry) => entry.mutationId === prior.mutationId);
          if (prior.mutationId === item.mutationId || prior.mutationId === supersedes ||
            (saved && JSON.stringify(saved) !== JSON.stringify(prior))) throw new Error('Invalid draft update chain.');
          if (!saved) items.push(prior);
        }
      }
      const previous = items.find((saved) => saved.mutationId === item.mutationId);
      if (previous) {
        if (JSON.stringify(previous) !== JSON.stringify(item)) throw new Error('Team draft mutation ID was already queued for another update.');
        if (!stage) this.staged.delete(item.mutationId);
        return;
      }
      const replaced = supersedes && items.find((saved) => saved.mutationId === supersedes);
      if (replaced && !sameDraft(replaced, item)) throw new Error('Cannot replace a draft update for another card or member.');
      if (replaced && this.staged.has(replaced.mutationId)) {
        items.splice(items.indexOf(replaced), 1);
      }
      if (items.length >= MAX_OUTBOX) throw new Error('Team draft outbox is full. Reconnect before editing more.');
      await this.write([...items, item]);
      if (supersedes) this.staged.delete(supersedes);
      if (stage) this.staged.add(item.mutationId);
    });
  }

  async acknowledge(input: OwnedTeamDraftUpdate): Promise<void> {
    await this.mutate(async () => {
      const acknowledged = checked(input);
      const items = await this.read();
      const match = items.find((item) => item.mutationId === acknowledged.mutationId);
      if (!match) return;
      if (!sameDraft(match, acknowledged) || match.update !== acknowledged.update)
        throw new Error('Cannot acknowledge a different draft update.');
      await this.write(items.filter((item) => item !== match));
      this.staged.delete(match.mutationId);
    });
  }

  private mutate<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.mutation.then(operation, operation);
    this.mutation = result.then(() => undefined, () => undefined);
    return result;
  }

  private async read(): Promise<OwnedTeamDraftUpdate[]> {
    let sealed: Buffer;
    try { sealed = await readFile(this.file); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error('Saved team draft updates could not be read.');
    }
    if (sealed.length > MAX_FILE * 2 || !await this.secure.isAsyncEncryptionAvailable()) {
      throw new Error('Protected team draft storage is unavailable.');
    }
    try {
      const decrypted = await this.secure.decryptStringAsync(sealed);
      if (decrypted.result.length > MAX_FILE) throw new Error('Saved team draft updates are too large.');
      const value = JSON.parse(decrypted.result) as unknown;
      if (!Array.isArray(value) || value.length > MAX_OUTBOX) throw new Error('Saved team draft updates are invalid.');
      const items = value.map(checked);
      if (new Set(items.map((item) => item.mutationId)).size !== items.length) throw new Error('Duplicate team draft mutation ID.');
      if (decrypted.shouldReEncrypt) await this.write(items);
      return items;
    } catch { throw new Error('Saved team draft updates could not be decrypted.'); }
  }

  private async write(items: OwnedTeamDraftUpdate[]): Promise<void> {
    if (!items.length) { await rm(this.file, { force: true }); return; }
    if (!await this.secure.isAsyncEncryptionAvailable()) throw new Error('Protected team draft storage is unavailable.');
    const serialized = JSON.stringify(items);
    if (serialized.length > MAX_FILE) throw new Error('Team draft outbox is full. Reconnect before editing more.');
    const sealed = await this.secure.encryptStringAsync(serialized);
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, sealed, { mode: 0o600, flag: 'wx' });
      await rename(temporary, this.file);
    } finally { await rm(temporary, { force: true }); }
  }
}
