import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validManagerProof } from '../shared/team-manager-check-validation';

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
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_REPORTS = 100;
const MAX_FILE = 80_000;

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
    ...(item.managerProof ? { managerProof: item.managerProof } : {}) };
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

  async enqueue(input: PendingTeamMemberReport): Promise<void> {
    await this.mutate(async () => {
      const item = checked(input);
      const items = await this.read();
      const previous = items.find((saved) => saved.runId === item.runId);
      if (previous) {
        if (JSON.stringify(previous) !== JSON.stringify(item))
          throw new Error('Member run already has a different terminal report.');
        return;
      }
      if (items.length >= MAX_REPORTS) throw new Error('Member report outbox is full. Reconnect before starting more work.');
      await this.write([...items, item]);
    });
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

  private async read(): Promise<PendingTeamMemberReport[]> {
    let sealed: Buffer;
    try { sealed = await readFile(this.file); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error('Saved member reports could not be read.');
    }
    if (sealed.length > MAX_FILE * 2 || !await this.secure.isAsyncEncryptionAvailable())
      throw new Error('Protected member report storage is unavailable.');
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
    if (!await this.secure.isAsyncEncryptionAvailable())
      throw new Error('Protected member report storage is unavailable.');
    const serialized = JSON.stringify(items);
    if (serialized.length > MAX_FILE) throw new Error('Member report outbox is full. Reconnect before starting more work.');
    const sealed = await this.secure.encryptStringAsync(serialized);
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, sealed, { mode: 0o600, flag: 'wx' });
      await rename(temporary, this.file);
    } finally { await rm(temporary, { force: true }); }
  }
}
