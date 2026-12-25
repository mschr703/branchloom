import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { validManagerProof } from '../shared/team-manager-check-validation';
import { checkedRunNotes, type TeamRunNotes } from '../shared/team-earlier-run';

interface Encryptor {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(value: string): Promise<Buffer>;
  decryptStringAsync(value: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

export interface PendingTeamMemberReport {
  workspaceId: string;
  projectId: string;
  cardId: string;
  runId: string;
  actorId: string;
  deviceId: string;
  state: 'succeeded' | 'failed';
  exitCode: number | null;
  changedPaths: string[];
  managerProof?: import('../shared/team-manager-coordination').TeamManagerProof;
  handoff?: TeamRunNotes;
  /** The member stopped the own agent. Without this the team would read the end as a failure. */
  stopped?: true;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_REPORTS = 100;
const MAX_FILE = 80_000;

class StorageUnavailable extends Error {
  constructor() { super('Protected member report storage is unavailable.'); }
}

function checked(value: unknown): PendingTeamMemberReport {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Saved member report is invalid.');
  const item = value as Partial<PendingTeamMemberReport>;
  if (![item.workspaceId, item.projectId, item.cardId, item.runId, item.actorId, item.deviceId]
    .every((id) => typeof id === 'string' && UUID.test(id)) ||
    !['succeeded', 'failed'].includes(String(item.state)) ||
    (item.managerProof !== undefined && (item.state !== 'succeeded' || item.exitCode !== 0 || !validManagerProof(item.managerProof))) ||
    (item.exitCode !== null && (!Number.isSafeInteger(item.exitCode) || Number(item.exitCode) < 0 ||
      Number(item.exitCode) > 255)) ||
    !Array.isArray(item.changedPaths) || item.changedPaths.length > 100 ||
    item.changedPaths.some((path) => typeof path !== 'string' || !path || path.length > 300 ||
      path.startsWith('/') || path.startsWith('\\') || /^[a-z]:/i.test(path) || /[\x00-\x1f\x7f]/.test(path) ||
      path.split(/[\\/]/).some((part) => !part || part === '.' || part === '..')) ||
    new Set(item.changedPaths).size !== item.changedPaths.length) {
    throw new Error('Saved member report is invalid.');
  }
  return { workspaceId: item.workspaceId!, projectId: item.projectId!, cardId: item.cardId!,
    runId: item.runId!, actorId: item.actorId!, deviceId: item.deviceId!, state: item.state!,
    exitCode: item.exitCode!, changedPaths: [...item.changedPaths],
    ...(item.managerProof ? { managerProof: { ...item.managerProof, keys: [...item.managerProof.keys] } } : {}),
    ...(item.handoff && { handoff: checkedRunNotes(item.handoff) }), ...(item.stopped === true && item.state === 'failed' && { stopped: true as const }) };
}

/** Local, encrypted terminal-report intent. It has no reserve, claim, or CLI launch operation. */
export class TeamMemberReportOutboxStore {
  private readonly file: string;
  private mutation: Promise<void> = Promise.resolve();

  constructor(userDataDirectory: string, private readonly secure: Encryptor) {
    this.file = join(userDataDirectory, 'team-member-report-outbox.bin');
  }

  async list(filter?: { workspaceId: string; projectId: string; actorId: string; deviceId: string }):
    Promise<PendingTeamMemberReport[]> {
    const items = await this.read();
    return filter ? items.filter((item) => item.workspaceId === filter.workspaceId &&
      item.projectId === filter.projectId && item.actorId === filter.actorId &&
      item.deviceId === filter.deviceId) : items;
  }

  async enqueue(input: PendingTeamMemberReport, beforeRetry?: () => Promise<void>): Promise<void> {
    const item = checked(input);
    await this.mutate(async () => {
      try { await this.append(item); }
      catch (error) {
        if (!(error instanceof StorageUnavailable)) throw error;
        // Keep the writer lock and recheck the run ID on disk in case the first rename took effect.
        await delay(200);
        await beforeRetry?.();
        await this.append(item);
      }
    });
  }

  private async append(item: PendingTeamMemberReport): Promise<void> {
    const items = await this.read();
    const previous = items.find((saved) => saved.runId === item.runId);
    if (previous) {
      if (JSON.stringify(previous) !== JSON.stringify(item))
        throw new Error('Member run already has a different terminal report.');
      return;
    }
    if (items.length >= MAX_REPORTS) throw new Error('Member report outbox is full. Reconnect before starting more work.');
    await this.write([...items, item]);
  }

  async acknowledge(input: { workspaceId: string; projectId: string; runId: string;
    actorId: string; deviceId: string }): Promise<void> {
    await this.mutate(async () => {
      if (![input.workspaceId, input.projectId, input.runId, input.actorId, input.deviceId]
        .every((id) => UUID.test(id))) throw new Error('Invalid member report acknowledgement.');
      const items = await this.read();
      await this.write(items.filter((item) => item.workspaceId !== input.workspaceId ||
        item.projectId !== input.projectId || item.runId !== input.runId ||
        item.actorId !== input.actorId || item.deviceId !== input.deviceId));
    });
  }

  private mutate(operation: () => Promise<void>): Promise<void> {
    const result = this.mutation.then(operation, operation);
    this.mutation = result.catch(() => undefined);
    return result;
  }

  private async requireEncryption(): Promise<void> {
    if (!await this.secure.isAsyncEncryptionAvailable().catch(() => false)) throw new StorageUnavailable();
  }

  private async read(): Promise<PendingTeamMemberReport[]> {
    let sealed: Buffer;
    try { sealed = await readFile(this.file); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error('Saved member reports could not be read.');
    }
    if (!sealed.length || sealed.length > MAX_FILE * 2) throw new Error('Saved member report size is invalid.');
    await this.requireEncryption();
    try {
      const decrypted = await this.secure.decryptStringAsync(sealed);
      if (decrypted.result.length > MAX_FILE) throw new Error('Saved member reports are too large.');
      const value: unknown = JSON.parse(decrypted.result);
      if (!Array.isArray(value) || value.length > MAX_REPORTS) throw new Error('Saved member reports are invalid.');
      const items = value.map(checked);
      if (new Set(items.map((item) => item.runId)).size !== items.length)
        throw new Error('Duplicate member report run ID.');
      if (decrypted.shouldReEncrypt) await this.write(items);
      return items;
    } catch { throw new Error('Saved member reports could not be decrypted.'); }
  }

  private async write(items: PendingTeamMemberReport[]): Promise<void> {
    if (!items.length) { await rm(this.file, { force: true }); return; }
    const serialized = JSON.stringify(items);
    if (serialized.length > MAX_FILE) throw new Error('Member report outbox is full. Reconnect before starting more work.');
    await this.requireEncryption();
    let sealed: Buffer;
    try { sealed = await this.secure.encryptStringAsync(serialized); }
    catch { throw new StorageUnavailable(); }
    if (!Buffer.isBuffer(sealed) || !sealed.length || sealed.length > MAX_FILE * 2)
      throw new Error('Protected member report size is invalid.');
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    let written = false;
    try {
      await writeFile(temporary, sealed, { mode: 0o600, flag: 'wx' });
      written = true;
      await rename(temporary, this.file);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (written || code !== 'EEXIST') await rm(temporary, { force: true });
      if (code && ['EBUSY', 'EAGAIN', 'EINTR', 'EPERM', 'EMFILE', 'ENFILE', 'ETIMEDOUT'].includes(code))
        throw new StorageUnavailable();
      throw error;
    }
  }
}
