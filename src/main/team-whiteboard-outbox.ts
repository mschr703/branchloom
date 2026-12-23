import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TeamWhiteboardOperation } from '../shared/team-whiteboard';
import { MAX_WHITEBOARD_CHANGES_BYTES } from '../shared/whiteboard-changes';
import { MAX_WHITEBOARD_NODES } from '../shared/whiteboard-board-map';

interface Encryptor {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(value: string): Promise<Buffer>;
  decryptStringAsync(value: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

export interface PendingTeamWhiteboardMutation {
  workspaceId: string;
  projectId: string;
  memberId: string;
  mutationId: string;
  operation: TeamWhiteboardOperation;
  state: 'pending' | 'uncertain' | 'conflict';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Administrative project settings require a live confirmation and must never be replayed as drafts.
const KINDS = new Set<TeamWhiteboardOperation['kind']>(['sync-board-cards', 'hide-cards', 'create-node', 'update-node', 'delete-node',
  'create-edge', 'update-edge', 'delete-edge', 'create-column', 'update-column', 'delete-column', 'place-node', 'change-set', 'delete-board', 'move-items', 'take-back']);
const MAX_ITEMS = 100;
const MAX_FILE = 1_500_000;
const MAX_OPERATION = 16_000;
/** A card selection names every box a Whiteboard can hold. */
const MAX_CARD_SELECTION = 24_000;

function checked(value: unknown): PendingTeamWhiteboardMutation {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Saved team Whiteboard mutation is invalid.');
  const item = value as Partial<PendingTeamWhiteboardMutation>;
  if (typeof item.workspaceId !== 'string' || !UUID.test(item.workspaceId) ||
    typeof item.projectId !== 'string' || !UUID.test(item.projectId) ||
    typeof item.memberId !== 'string' || !UUID.test(item.memberId) ||
    typeof item.mutationId !== 'string' || !UUID.test(item.mutationId) ||
    !['pending', 'uncertain', 'conflict'].includes(String(item.state)) ||
    !item.operation || typeof item.operation !== 'object' || Array.isArray(item.operation) ||
    !KINDS.has(item.operation.kind) || Buffer.byteLength(JSON.stringify(item.operation), 'utf8') >
      (item.operation.kind === 'change-set' || item.operation.kind === 'move-items' ? MAX_WHITEBOARD_CHANGES_BYTES
        : item.operation.kind === 'sync-board-cards' || item.operation.kind === 'hide-cards' ? MAX_CARD_SELECTION : MAX_OPERATION))
    throw new Error('Saved team Whiteboard mutation is invalid.');
  if (item.operation.kind === 'sync-board-cards' || item.operation.kind === 'hide-cards') {
    const { cardIds } = item.operation;
    if (!Array.isArray(cardIds) || !cardIds.length || cardIds.length > MAX_WHITEBOARD_NODES ||
      !cardIds.every(id => typeof id === 'string' && UUID.test(id)) || new Set(cardIds).size !== cardIds.length)
      throw new Error('Saved team Whiteboard mutation is invalid.');
  }
  return { workspaceId: item.workspaceId, projectId: item.projectId, memberId: item.memberId,
    mutationId: item.mutationId, operation: item.operation, state: item.state! };
}

/** Stores the original mutation ID and command before sending it over the network. */
export class TeamWhiteboardOutboxStore {
  private readonly file: string;
  private mutation: Promise<void> = Promise.resolve();

  constructor(userDataDirectory: string, private readonly secure: Encryptor) {
    this.file = join(userDataDirectory, 'team-whiteboard-outbox.bin');
  }

  async list(filter?: { workspaceId: string; projectId: string; memberId: string }): Promise<PendingTeamWhiteboardMutation[]> {
    const pending = this.mutation.then(() => this.read(), () => this.read());
    this.mutation = pending.then(() => undefined, () => undefined);
    const items = await pending;
    return filter ? items.filter((item) => item.workspaceId === filter.workspaceId &&
      item.projectId === filter.projectId && item.memberId === filter.memberId) : items;
  }

  async enqueue(input: Omit<PendingTeamWhiteboardMutation, 'state'>): Promise<void> {
    await this.mutate(async () => {
      const item = checked({ ...input, state: 'pending' });
      const items = await this.read();
      const previous = items.find((saved) => saved.mutationId === item.mutationId);
      if (previous) {
        if (previous.workspaceId !== item.workspaceId || previous.projectId !== item.projectId ||
          previous.memberId !== item.memberId ||
          JSON.stringify(previous.operation) !== JSON.stringify(item.operation))
          throw new Error('Team Whiteboard mutation ID was already queued for another change.');
        return;
      }
      if (items.length >= MAX_ITEMS) throw new Error('Team Whiteboard outbox is full. Reconnect before editing more.');
      await this.write([...items, item]);
    });
  }

  async mark(input: { workspaceId: string; projectId: string; memberId: string; mutationId: string;
    state: PendingTeamWhiteboardMutation['state'] }): Promise<void> {
    await this.mutate(async () => {
      if (![input.workspaceId, input.projectId, input.memberId, input.mutationId].every((id) => UUID.test(id)) ||
        !['pending', 'uncertain', 'conflict'].includes(input.state)) throw new Error('Invalid Whiteboard outbox target.');
      const items = await this.read();
      const item = items.find((saved) => saved.mutationId === input.mutationId);
      if (!item) return;
      if (item.workspaceId !== input.workspaceId || item.projectId !== input.projectId ||
        item.memberId !== input.memberId)
        throw new Error('Whiteboard outbox target belongs to another project.');
      if (item.state !== input.state) {
        item.state = input.state;
        await this.write(items);
      }
    });
  }

  async discard(input: { workspaceId: string; projectId: string; memberId: string; mutationId: string }): Promise<void> {
    await this.mutate(async () => {
      if (![input.workspaceId, input.projectId, input.memberId, input.mutationId].every((id) => UUID.test(id)))
        throw new Error('Invalid Whiteboard outbox target.');
      const items = await this.read();
      const item = items.find((saved) => saved.mutationId === input.mutationId);
      if (!item) return;
      if (item.workspaceId !== input.workspaceId || item.projectId !== input.projectId ||
        item.memberId !== input.memberId)
        throw new Error('Whiteboard outbox target belongs to another project.');
      await this.write(items.filter((saved) => saved.mutationId !== input.mutationId));
    });
  }

  private mutate(operation: () => Promise<void>): Promise<void> {
    const result = this.mutation.then(operation, operation);
    this.mutation = result.catch(() => undefined);
    return result;
  }

  private async read(): Promise<PendingTeamWhiteboardMutation[]> {
    let sealed: Buffer;
    try { sealed = await readFile(this.file); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error('Saved team Whiteboard changes could not be read.');
    }
    if (sealed.length > MAX_FILE * 2 || !await this.secure.isAsyncEncryptionAvailable())
      throw new Error('Protected team Whiteboard storage is unavailable.');
    try {
      const decrypted = await this.secure.decryptStringAsync(sealed);
      if (Buffer.byteLength(decrypted.result, 'utf8') > MAX_FILE)
        throw new Error('Saved team Whiteboard changes are too large.');
      const value = JSON.parse(decrypted.result) as unknown;
      if (!Array.isArray(value) || value.length > MAX_ITEMS) throw new Error('Saved team Whiteboard changes are invalid.');
      const items = value.map(checked);
      if (new Set(items.map((item) => item.mutationId)).size !== items.length)
        throw new Error('Duplicate team Whiteboard mutation ID.');
      if (decrypted.shouldReEncrypt) await this.write(items);
      return items;
    } catch { throw new Error('Saved team Whiteboard changes could not be decrypted.'); }
  }

  private async write(items: PendingTeamWhiteboardMutation[]): Promise<void> {
    if (!items.length) { await rm(this.file, { force: true }); return; }
    if (!await this.secure.isAsyncEncryptionAvailable())
      throw new Error('Protected team Whiteboard storage is unavailable.');
    const serialized = JSON.stringify(items);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_FILE)
      throw new Error('Team Whiteboard outbox is full. Reconnect before editing more.');
    const sealed = await this.secure.encryptStringAsync(serialized);
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, sealed, { mode: 0o600, flag: 'wx' });
      await rename(temporary, this.file);
    } finally { await rm(temporary, { force: true }); }
  }
}
