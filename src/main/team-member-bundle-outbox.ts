import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, realpathSync } from 'node:fs';
import { lstat, open, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { MemberTransferManifest } from './team-member-transfer-store';

interface Encryptor {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(value: string): Promise<Buffer>;
  decryptStringAsync(value: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

export interface PendingTeamMemberBundle {
  manifest: MemberTransferManifest;
  /** Private app-data path. Never serialize this object through IPC or HTTP. */
  bundlePath: string;
}

export interface MemberBundleIdentity {
  transferId: string;
  workspaceId: string;
  projectId: string;
  cardId: string;
  runId: string;
  memberId: string;
  deviceId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const MAX_ITEMS = 20;
const MAX_FILE = 100_000;
const MAX_BUNDLE_BYTES = 32 * 1024 * 1024;
const MANIFEST_KEYS = ['baseCommit', 'bundleBytes', 'bundleSha256', 'cardId', 'changedPaths',
  'createdAt', 'deviceId', 'headCommit', 'memberId', 'projectId', 'protocolVersion', 'runId',
  'transferId', 'workspaceId'] as const;

function checkedIdentity(value: MemberBundleIdentity): void {
  if (!value || ![value.transferId, value.workspaceId, value.projectId, value.cardId,
    value.runId, value.memberId, value.deviceId].every((id) => typeof id === 'string' && UUID.test(id))) {
    throw new Error('Invalid pending member bundle identity.');
  }
}

function sameIdentity(item: PendingTeamMemberBundle, input: MemberBundleIdentity): boolean {
  const manifest = item.manifest;
  return manifest.transferId === input.transferId && manifest.workspaceId === input.workspaceId &&
    manifest.projectId === input.projectId && manifest.cardId === input.cardId &&
    manifest.runId === input.runId && manifest.memberId === input.memberId &&
    manifest.deviceId === input.deviceId;
}

function checkedManifest(value: unknown): MemberTransferManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    JSON.stringify(Object.keys(value).sort()) !== JSON.stringify([...MANIFEST_KEYS].sort())) {
    throw new Error('Saved member bundle manifest is invalid.');
  }
  const item = value as Record<string, unknown>;
  const ids = ['transferId', 'workspaceId', 'projectId', 'cardId', 'runId', 'memberId', 'deviceId'];
  if (item.protocolVersion !== 1 || ids.some((key) => typeof item[key] !== 'string' || !UUID.test(item[key] as string)) ||
    typeof item.baseCommit !== 'string' || !HASH.test(item.baseCommit) ||
    typeof item.headCommit !== 'string' || !HASH.test(item.headCommit) ||
    item.baseCommit === item.headCommit ||
    !Number.isSafeInteger(item.bundleBytes) || Number(item.bundleBytes) < 1 || Number(item.bundleBytes) > MAX_BUNDLE_BYTES ||
    typeof item.bundleSha256 !== 'string' || !SHA256.test(item.bundleSha256) ||
    typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt)) ||
    new Date(item.createdAt).toISOString() !== item.createdAt ||
    !Array.isArray(item.changedPaths) || item.changedPaths.length < 1 || item.changedPaths.length > 100 ||
    item.changedPaths.some((path: unknown) => typeof path !== 'string' || !path || path.length > 300 ||
      path.startsWith('/') || path.startsWith('\\') || /^[a-z]:/i.test(path) ||
      /[\\\x00-\x1f\x7f\ufffd]/.test(path) ||
      path.split('/').some((part) => !part || part === '.' || part === '..'))) {
    throw new Error('Saved member bundle manifest is invalid.');
  }
  return item as unknown as MemberTransferManifest;
}

function sameManifest(a: MemberTransferManifest, b: MemberTransferManifest): boolean {
  return MANIFEST_KEYS.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));
}

/** Local encrypted record of one deliberate upload, never an automatic CLI rerun. */
export class TeamMemberBundleOutboxStore {
  private readonly file: string;
  private readonly packageDirectory: string;
  private mutation: Promise<void> = Promise.resolve();

  constructor(userDataDirectory: string, private readonly secure: Encryptor) {
    if (typeof userDataDirectory !== 'string' || !isAbsolute(userDataDirectory)) {
      throw new Error('Pending member bundles need an absolute app-data directory.');
    }
    // Match prepareTeamMemberBundle even for a short path or a profile junction.
    const root = realpathSync.native(resolve(userDataDirectory));
    this.file = join(root, 'team-member-bundle-outbox.bin');
    this.packageDirectory = join(root, 'team-member-bundles');
  }

  async list(filter: Pick<MemberBundleIdentity, 'workspaceId' | 'projectId' | 'memberId' | 'deviceId'>):
    Promise<PendingTeamMemberBundle[]> {
    if (!filter || ![filter.workspaceId, filter.projectId, filter.memberId, filter.deviceId]
      .every((id) => typeof id === 'string' && UUID.test(id))) throw new Error('Invalid pending member bundle filter.');
    return (await this.read()).filter((item) => item.manifest.workspaceId === filter.workspaceId &&
      item.manifest.projectId === filter.projectId && item.manifest.memberId === filter.memberId &&
      item.manifest.deviceId === filter.deviceId);
  }

  async get(identity: MemberBundleIdentity): Promise<PendingTeamMemberBundle | null> {
    checkedIdentity(identity);
    const item = (await this.read()).find((candidate) => sameIdentity(candidate, identity));
    if (!item) return null;
    await this.checkedBundle(item, true);
    return item;
  }

  async enqueue(input: PendingTeamMemberBundle): Promise<void> {
    await this.mutate(async () => {
      const item = await this.checked(input, true);
      const items = await this.read();
      const previous = items.find((saved) => saved.manifest.transferId === item.manifest.transferId ||
        saved.manifest.runId === item.manifest.runId);
      if (previous) {
        if (!sameManifest(previous.manifest, item.manifest) || previous.bundlePath !== item.bundlePath) {
          throw new Error('This member run already has a different pending bundle.');
        }
        return;
      }
      if (items.length >= MAX_ITEMS) throw new Error('Member bundle outbox is full. Resolve a pending transfer first.');
      await this.write([...items, item]);
    });
  }

  async acknowledge(identity: MemberBundleIdentity): Promise<void> {
    checkedIdentity(identity);
    await this.mutate(async () => {
      const items = await this.read();
      const remaining = items.filter((item) => !sameIdentity(item, identity));
      if (remaining.length !== items.length) await this.write(remaining);
    });
  }

  private async checked(input: unknown, verifyHash = false): Promise<PendingTeamMemberBundle> {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
      JSON.stringify(Object.keys(input).sort()) !== JSON.stringify(['bundlePath', 'manifest'])) {
      throw new Error('Saved member bundle is invalid.');
    }
    const item = input as Record<string, unknown>;
    const manifest = checkedManifest(item.manifest);
    if (typeof item.bundlePath !== 'string') throw new Error('Saved member bundle is invalid.');
    const bundle = { manifest, bundlePath: item.bundlePath };
    this.checkedPath(bundle.bundlePath);
    if (verifyHash) await this.checkedBundle(bundle, true);
    return bundle;
  }

  private checkedPath(target: string): void {
    if (!isAbsolute(target) || basename(target) !== 'result.bundle' ||
      !/^bundle-[A-Za-z0-9_-]+$/.test(basename(dirname(target)))) {
      throw new Error('Pending member bundle path is unsafe.');
    }
    const expected = join(this.packageDirectory, basename(dirname(target)), 'result.bundle');
    const normalized = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
    if (normalized(target) !== normalized(expected)) throw new Error('Pending member bundle path is unsafe.');
  }

  private async checkedBundle(item: PendingTeamMemberBundle, verifyHash: boolean): Promise<void> {
    const target = item.bundlePath;
    this.checkedPath(target);
    try {
      const appRoot = await realpath(dirname(this.packageDirectory));
      const base = await realpath(this.packageDirectory);
      const real = await realpath(target);
      const leaf = relative(base, real);
      if (relative(appRoot, base) !== 'team-member-bundles' ||
        (await lstat(this.packageDirectory)).isSymbolicLink() ||
        !leaf || leaf.startsWith(`..${sep}`) || isAbsolute(leaf) ||
        leaf !== join(basename(dirname(target)), 'result.bundle') ||
        (await lstat(target)).isSymbolicLink() || (await lstat(dirname(target))).isSymbolicLink()) {
        throw new Error('Pending member bundle path is unsafe.');
      }
      const info = await stat(target);
      if (!info.isFile() || info.size !== item.manifest.bundleBytes || info.size > MAX_BUNDLE_BYTES) {
        throw new Error('Pending member bundle is missing or changed.');
      }
      if (verifyHash) {
        const hash = createHash('sha256');
        for await (const chunk of createReadStream(target)) hash.update(chunk);
        if (hash.digest('hex') !== item.manifest.bundleSha256) {
          throw new Error('Pending member bundle is missing or changed.');
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Pending member bundle')) throw error;
      throw new Error('Pending member bundle is missing or changed.');
    }
  }

  private mutate(operation: () => Promise<void>): Promise<void> {
    const result = this.mutation.then(operation, operation);
    this.mutation = result.catch(() => undefined);
    return result;
  }

  private async read(): Promise<PendingTeamMemberBundle[]> {
    let sealed: Buffer;
    try { sealed = await readFile(this.file); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error('Saved member bundles could not be read.');
    }
    if (sealed.length > MAX_FILE * 2 || !await this.secure.isAsyncEncryptionAvailable()) {
      throw new Error('Protected member bundle storage is unavailable.');
    }
    try {
      const decrypted = await this.secure.decryptStringAsync(sealed);
      if (decrypted.result.length > MAX_FILE) throw new Error('Saved member bundles are too large.');
      const parsed: unknown = JSON.parse(decrypted.result);
      if (!Array.isArray(parsed) || parsed.length > MAX_ITEMS) throw new Error('Saved member bundles are invalid.');
      const items = await Promise.all(parsed.map((item) => this.checked(item)));
      if (new Set(items.map((item) => item.manifest.transferId)).size !== items.length ||
        new Set(items.map((item) => item.manifest.runId)).size !== items.length) {
        throw new Error('Duplicate pending member bundle.');
      }
      if (decrypted.shouldReEncrypt) await this.write(items);
      return items;
    } catch { throw new Error('Saved member bundles could not be decrypted or validated.'); }
  }

  private async write(items: PendingTeamMemberBundle[]): Promise<void> {
    if (!items.length) { await rm(this.file, { force: true }); return; }
    if (!await this.secure.isAsyncEncryptionAvailable()) {
      throw new Error('Protected member bundle storage is unavailable.');
    }
    const serialized = JSON.stringify(items);
    if (serialized.length > MAX_FILE) throw new Error('Member bundle outbox is full. Resolve a pending transfer first.');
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
