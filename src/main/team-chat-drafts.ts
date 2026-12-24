import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TeamChatDraft, TeamChatDraftScope } from '../shared/team-project-discussion';
import { TEAM_MESSAGE_LIMIT } from '../shared/team-message';
import type { TeamConnectionStore } from './team-connection-store';
import { TeamRemoteAccessDeniedError } from './team-remote-client';

interface Encryptor {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(value: string): Promise<Buffer>;
  decryptStringAsync(value: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}
type Connections = Pick<TeamConnectionStore, 'watch'> & { get(workspaceId: string): Promise<{ memberId: string } | null> };
type Saved = TeamChatDraftScope & TeamChatDraft;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_ITEMS = 100;

function checked(value: unknown): Saved {
  const item = value as Partial<Saved> | null;
  if (!item || typeof item !== 'object' ||
    ![item.workspaceId, item.projectId, item.expectedMemberId].every(id => typeof id === 'string' && UUID.test(id)) ||
    (item.topicCardId !== null && !(typeof item.topicCardId === 'string' && UUID.test(item.topicCardId))) ||
    typeof item.inCard !== 'boolean' || typeof item.body !== 'string' || item.body.length > TEAM_MESSAGE_LIMIT)
    throw new Error('Started team message is invalid.');
  return { workspaceId: item.workspaceId!, projectId: item.projectId!, expectedMemberId: item.expectedMemberId!,
    topicCardId: item.topicCardId!, inCard: item.inCard, body: item.body };
}

/** Started messages stay on this device, sealed, until they are sent, emptied or the sign-in goes. Nothing is sent from here. */
export class TeamChatDrafts {
  private readonly file: string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(userDataDirectory: string, private readonly secure: Encryptor, private readonly connections: Connections) {
    this.file = join(userDataDirectory, 'team-chat-drafts.bin');
    connections.watch(workspaceId => { void this.connectionChanged(workspaceId).catch(() => undefined); });
  }

  read(scope: TeamChatDraftScope): Promise<TeamChatDraft[]> {
    return this.next(async () => {
      await this.allow(scope);
      return (await this.load()).filter(item => item.workspaceId === scope.workspaceId && item.projectId === scope.projectId &&
        item.expectedMemberId === scope.expectedMemberId).map(({ topicCardId, inCard, body }) => ({ topicCardId, inCard, body }));
    });
  }

  save(input: TeamChatDraftScope & TeamChatDraft): Promise<void> {
    return this.next(async () => {
      const item = checked(input);
      await this.allow(item);
      const saved = await this.load();
      const others = saved.filter(other => other.workspaceId !== item.workspaceId || other.projectId !== item.projectId ||
        other.expectedMemberId !== item.expectedMemberId || other.topicCardId !== item.topicCardId || other.inCard !== item.inCard);
      if (item.body.trim()) await this.write([...others, item].slice(-MAX_ITEMS));
      else if (others.length < saved.length) await this.write(others);
    });
  }

  private connectionChanged(workspaceId: string): Promise<void> {
    return this.next(async () => {
      const memberId = (await this.connections.get(workspaceId))?.memberId;
      const saved = await this.load();
      const kept = saved.filter(item => item.workspaceId !== workspaceId || item.expectedMemberId === memberId);
      if (kept.length < saved.length) await this.write(kept);
    });
  }

  private async allow({ workspaceId, projectId, expectedMemberId }: TeamChatDraftScope): Promise<void> {
    if (![workspaceId, projectId, expectedMemberId].every(id => typeof id === 'string' && UUID.test(id)) ||
      (await this.connections.get(workspaceId))?.memberId !== expectedMemberId) throw new TeamRemoteAccessDeniedError(403);
  }

  private next<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async load(): Promise<Saved[]> {
    let sealed: Buffer;
    try { sealed = await readFile(this.file); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error('Started team messages could not be read.');
    }
    if (!await this.secure.isAsyncEncryptionAvailable()) throw new Error('Protected team message storage is unavailable.');
    // A damaged file costs the started texts, never the chat.
    try {
      const items = JSON.parse((await this.secure.decryptStringAsync(sealed)).result) as unknown;
      return Array.isArray(items) ? items.slice(-MAX_ITEMS).map(checked) : [];
    } catch { return []; }
  }

  private async write(items: Saved[]): Promise<void> {
    if (!items.length) { await rm(this.file, { force: true }); return; }
    if (!await this.secure.isAsyncEncryptionAvailable()) throw new Error('Protected team message storage is unavailable.');
    const sealed = await this.secure.encryptStringAsync(JSON.stringify(items));
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, sealed, { mode: 0o600, flag: 'wx' });
      await rename(temporary, this.file);
    } finally { await rm(temporary, { force: true }); }
  }
}
