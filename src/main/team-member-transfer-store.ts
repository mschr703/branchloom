import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync,
  realpathSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type Database from 'better-sqlite3';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COMMIT = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const MAX_BUNDLE_BYTES = 32 * 1024 * 1024;
const MAX_STORED_BYTES = 256 * 1024 * 1024;
const MAX_TRANSFERS_PER_RUN = 3;
const MAX_LISTED_RECEIPTS = 50;
const MAX_QUARANTINE_FILES = 10_000;
/** For everything this coordinator keeps, so for all projects of a cloud team together. */
export const RESULTS_FULL = 'Member result quarantine is full. Review or remove older transfers first.';
export const RESULTS_OF_RUN_FULL = 'This member run already has too many shared results.';
/** Folder next to the coordinator database. Backups take it along. */
export const MEMBER_TRANSFER_DIRECTORY = 'member-result-transfers';
const MAX_PATHS = 100;
const MAX_PATH_LENGTH = 300;
const MANIFEST_KEYS = ['baseCommit', 'bundleBytes', 'bundleSha256', 'cardId', 'changedPaths',
  'createdAt', 'deviceId', 'headCommit', 'memberId', 'projectId', 'protocolVersion', 'runId',
  'transferId', 'workspaceId'] as const;

/** A deliberate member handoff, never an agent log or a local checkout path. */
export interface MemberTransferManifest {
  protocolVersion: 1;
  transferId: string;
  workspaceId: string;
  projectId: string;
  cardId: string;
  runId: string;
  memberId: string;
  deviceId: string;
  baseCommit: string;
  headCommit: string;
  bundleBytes: number;
  bundleSha256: string;
  changedPaths: string[];
  createdAt: string;
}

export interface MemberTransferReceipt {
  manifest: MemberTransferManifest;
  state: 'quarantined';
  receivedAt: string;
}

interface TransferRow { manifest_json: string; manifest_hash: string; received_at: string }

/** Validate immutable quarantine metadata without reading a bundle or revealing a local path. */
export function validatedTransferReceipt(row: TransferRow, transferId: string): MemberTransferReceipt {
  const manifest = checkedManifest(JSON.parse(row.manifest_json) as unknown);
  if (manifest.transferId !== transferId || digest(JSON.stringify(manifest)) !== row.manifest_hash ||
    !Number.isFinite(Date.parse(row.received_at))) throw new Error('Quarantined member result receipt is invalid.');
  return { manifest, state: 'quarantined', receivedAt: row.received_at };
}

const digest = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');

function validPath(path: unknown): path is string {
  return typeof path === 'string' && path.length > 0 && path.length <= MAX_PATH_LENGTH &&
    !path.startsWith('/') && !path.startsWith('\\') && !/^[a-z]:/i.test(path) &&
    !/[\\\x00-\x1f\x7f\ufffd]/.test(path) &&
    // Only where a word begins, as in the scan before sending.
    !/(?<![A-Za-z0-9])(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16})/.test(path) &&
    path.split('/').every((part) => part.length > 0 && part !== '.' && part !== '..') &&
    !path.split('/').some((part) => /^(?:\.env(?:\..*)?|\.npmrc|\.pypirc|\.git-credentials|id_(?:rsa|ed25519|ecdsa)(?:\.pub)?|.*\.(?:pem|key|p12|pfx|jks|keystore)|credentials(?:\..*)?|secrets?(?:\..*)?)$/i.test(part));
}

function checkedManifest(value: unknown): MemberTransferManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    JSON.stringify(Object.keys(value).sort()) !== JSON.stringify([...MANIFEST_KEYS].sort())) {
    throw new Error('Invalid member transfer manifest.');
  }
  const item = value as Record<string, unknown>;
  const ids = ['transferId', 'workspaceId', 'projectId', 'cardId', 'runId', 'memberId', 'deviceId'];
  if (item.protocolVersion !== 1 || ids.some((key) => typeof item[key] !== 'string' || !UUID.test(item[key] as string)) ||
    typeof item.baseCommit !== 'string' || !COMMIT.test(item.baseCommit) ||
    typeof item.headCommit !== 'string' || !COMMIT.test(item.headCommit) ||
    item.baseCommit.length !== item.headCommit.length || item.baseCommit.toLowerCase() === item.headCommit.toLowerCase() ||
    !Number.isSafeInteger(item.bundleBytes) || Number(item.bundleBytes) < 1 || Number(item.bundleBytes) > MAX_BUNDLE_BYTES ||
    typeof item.bundleSha256 !== 'string' || !SHA256.test(item.bundleSha256) ||
    !Array.isArray(item.changedPaths) || item.changedPaths.length < 1 || item.changedPaths.length > MAX_PATHS ||
    item.changedPaths.some((path: unknown) => !validPath(path)) ||
    new Set(item.changedPaths.map((path: string) => path.toLowerCase())).size !== item.changedPaths.length ||
    typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt)) ||
    new Date(item.createdAt).toISOString() !== item.createdAt) {
    throw new Error('Invalid member transfer manifest.');
  }
  return {
    protocolVersion: 1, transferId: (item.transferId as string).toLowerCase(), workspaceId: (item.workspaceId as string).toLowerCase(),
    projectId: (item.projectId as string).toLowerCase(), cardId: (item.cardId as string).toLowerCase(), runId: (item.runId as string).toLowerCase(),
    memberId: (item.memberId as string).toLowerCase(), deviceId: (item.deviceId as string).toLowerCase(),
    baseCommit: (item.baseCommit as string).toLowerCase(), headCommit: (item.headCommit as string).toLowerCase(),
    bundleBytes: item.bundleBytes as number, bundleSha256: item.bundleSha256 as string,
    changedPaths: item.changedPaths as string[], createdAt: item.createdAt as string,
  };
}

const CLEANING = 'team_member_result_cleaning';
const has = (db: Database.Database, table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);

/** Every confirmed package as the database names it, for offline copies. The caller compares the files. One that was deleted on purpose is not asked for. */
export function confirmedMemberTransfers(db: Database.Database): Array<{ file: string; bytes: number; sha256: string }> {
  if (!has(db, 'team_member_result_transfers')) return [];
  const kept = has(db, CLEANING) ? `WHERE transfer_id NOT IN (SELECT transfer_id FROM ${CLEANING} WHERE removed_at IS NOT NULL)` : '';
  const rows = db.prepare(`SELECT transfer_id, manifest_json, manifest_hash FROM team_member_result_transfers ${kept} ORDER BY transfer_id`)
    .all() as Array<{ transfer_id: string; manifest_json: string; manifest_hash: string }>;
  return rows.map((row) => {
    const manifest = checkedManifest(JSON.parse(row.manifest_json) as unknown);
    if (manifest.transferId !== row.transfer_id || digest(row.manifest_json) !== row.manifest_hash)
      throw new Error('Quarantined member result receipt is invalid.');
    return { file: `${row.transfer_id}.bundle`, bytes: manifest.bundleBytes, sha256: manifest.bundleSha256 };
  });
}

/** The newest package of every run in this project, by the run. A member can hand over more than one state of the same run. */
export function newestHandovers(db: Database.Database, projectId: string, cardId?: string): Map<string, { transferId: string; receivedAt: string }> {
  if (!has(db, 'team_member_result_transfers')) return new Map();
  const rows = db.prepare(`SELECT transfer_id AS transferId, received_at AS receivedAt, json_extract(manifest_json, '$.runId') AS runId FROM team_member_result_transfers
    WHERE json_extract(manifest_json, '$.projectId') = ? AND (? IS NULL OR json_extract(manifest_json, '$.cardId') = ?) ORDER BY received_at, transfer_id`)
    .all(projectId, cardId ?? null, cardId ?? null) as { transferId: string; receivedAt: string; runId: string }[];
  return new Map(rows.map(({ runId, ...handover }) => [runId, handover]));
}

/** An upload that stopped before its receipt. The member's device keeps the package and sends it again. */
export function unconfirmedMemberTransfer(name: string): boolean {
  const match = /^(?:([0-9a-f-]{36})\.bundle|\.([0-9a-f-]{36})\.[0-9a-f-]{36}\.partial)$/i.exec(name);
  return !!match && UUID.test(match[1] ?? match[2]!);
}

/**
 * Persists accepted bytes outside the Git project. Callers must check the live
 * project grant, run ownership/state and revocation both before and after body
 * receipt. This class never grants network access or imports a bundle.
 */
export class TeamMemberTransferStore {
  private readonly directory: string;
  private readonly canonicalDirectory: string;
  private readonly maxStoredBytes: number;
  private readonly maxTransfersPerRun: number;

  constructor(private readonly db: Database.Database, quarantineRoot: string,
    limits: { maxStoredBytes?: number; maxTransfersPerRun?: number } = {}) {
    if (typeof quarantineRoot !== 'string' || !isAbsolute(quarantineRoot)) {
      throw new Error('Member transfer quarantine needs an absolute app-data path.');
    }
    const root = resolve(quarantineRoot);
    mkdirSync(root, { recursive: true, mode: 0o700 });
    if (lstatSync(root).isSymbolicLink()) throw new Error('Member transfer quarantine cannot be a symlink.');
    const directory = join(root, MEMBER_TRANSFER_DIRECTORY);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (lstatSync(directory).isSymbolicLink()) throw new Error('Member transfer quarantine cannot be a symlink.');
    const actualRoot = realpathSync.native(root);
    const actualDirectory = realpathSync.native(directory);
    const child = relative(actualRoot, actualDirectory);
    if (child !== MEMBER_TRANSFER_DIRECTORY || !child || child.startsWith('..') || isAbsolute(child)) {
      throw new Error('Member transfer quarantine escaped app data.');
    }
    this.directory = directory;
    this.canonicalDirectory = actualDirectory;
    if (limits.maxStoredBytes !== undefined && (!Number.isSafeInteger(limits.maxStoredBytes) ||
      limits.maxStoredBytes < 1 || limits.maxStoredBytes > MAX_STORED_BYTES) ||
      limits.maxTransfersPerRun !== undefined && (!Number.isSafeInteger(limits.maxTransfersPerRun) ||
        limits.maxTransfersPerRun < 1 || limits.maxTransfersPerRun > MAX_TRANSFERS_PER_RUN)) {
      throw new Error('Invalid member transfer storage limits.');
    }
    this.maxStoredBytes = limits.maxStoredBytes ?? MAX_STORED_BYTES;
    this.maxTransfersPerRun = limits.maxTransfersPerRun ?? MAX_TRANSFERS_PER_RUN;
    db.exec(`CREATE TABLE IF NOT EXISTS team_member_result_transfers (
      transfer_id TEXT PRIMARY KEY, manifest_json TEXT NOT NULL, manifest_hash TEXT NOT NULL,
      received_at TEXT NOT NULL
    )`);
    // How long the service kept a decided package, and when it deleted the file on purpose. Without that note a file that is gone is lost.
    db.exec(`CREATE TABLE IF NOT EXISTS ${CLEANING} (
      transfer_id TEXT PRIMARY KEY REFERENCES team_member_result_transfers(transfer_id) ON DELETE CASCADE,
      decided_at TEXT NOT NULL, kept_ms INTEGER NOT NULL, removed_at TEXT
    )`);
  }

  private file(transferId: string): string {
    if (!UUID.test(transferId)) throw new Error('Invalid member transfer id.');
    if (lstatSync(this.directory).isSymbolicLink() || realpathSync.native(this.directory) !== this.canonicalDirectory) {
      throw new Error('Member transfer quarantine is unavailable.');
    }
    return join(this.directory, `${transferId}.bundle`);
  }

  private checkedFile(path: string, expectedBytes: number, expectedHash: string): void {
    this.checkedFileMetadata(path, expectedBytes);
    if (digest(readFileSync(path)) !== expectedHash) throw new Error('Quarantined member result is missing or changed.');
  }

  private checkedFileMetadata(path: string, expectedBytes: number): void {
    if (!existsSync(path) || !lstatSync(path).isFile() || statSync(path).size !== expectedBytes) {
      throw new Error('Quarantined member result is missing or changed.');
    }
  }

  private diskBytes(): number {
    const files = readdirSync(this.directory);
    if (files.length > MAX_QUARANTINE_FILES) throw new Error(RESULTS_FULL);
    let bytes = 0;
    for (const file of files) {
      const item = lstatSync(join(this.directory, file));
      if (!item.isFile() || !Number.isSafeInteger(item.size)) {
        throw new Error('Member result quarantine contains an unsupported file.');
      }
      bytes += item.size;
      if (!Number.isSafeInteger(bytes)) throw new Error(RESULTS_FULL);
    }
    return bytes;
  }

  private row(transferId: string): TransferRow | undefined {
    return this.db.prepare('SELECT manifest_json, manifest_hash, received_at FROM team_member_result_transfers WHERE transfer_id = ?')
      .get(transferId) as TransferRow | undefined;
  }

  /** The package was deleted on purpose some time after the decision. */
  removed(transferId: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM ${CLEANING} WHERE transfer_id = ? AND removed_at IS NOT NULL`).get(transferId);
  }

  /** Deletes the files of all packages that are noted as removed. One that cannot be deleted now is left to the next pass. */
  deleteRemoved(): void {
    for (const name of readdirSync(this.directory)) {
      const id = /^([0-9a-f-]{36})\.bundle$/.exec(name)?.[1];
      if (!id || !UUID.test(id) || !this.removed(id)) continue;
      try { rmSync(this.file(id), { force: true }); } catch { /* Somebody may still be reading it. */ }
    }
  }

  private checkedReceipt(row: TransferRow, transferId: string, verifyHash = true): MemberTransferReceipt {
    const receipt = validatedTransferReceipt(row, transferId);
    // The receipt outlives the package.
    if (this.removed(transferId)) return receipt;
    const { manifest } = receipt;
    // Inbox discovery is metadata-only: hashing 50 * 32 MiB synchronously would
    // block the coordinator. Explicit receipt lookup and import still rehash.
    if (verifyHash) this.checkedFile(this.file(transferId), manifest.bundleBytes, manifest.bundleSha256);
    else this.checkedFileMetadata(this.file(transferId), manifest.bundleBytes);
    return receipt;
  }

  /** Return metadata only. Never serialize the private quarantine filename to a member. */
  receipt(transferId: string): MemberTransferReceipt | null {
    if (!UUID.test(transferId)) throw new Error('Invalid member transfer id.');
    const normalized = transferId.toLowerCase();
    const row = this.row(normalized);
    return row ? this.checkedReceipt(row, normalized) : null;
  }

  /** Bounded owner-side discovery. Metadata and size only; each listed package
   * remains unverified until an explicit receipt lookup or review import.
   * The caller must authorize project access. */
  listProjectReceipts(projectId: string): MemberTransferReceipt[] {
    if (!UUID.test(projectId)) throw new Error('Invalid member transfer project.');
    const rows = this.db.prepare(`SELECT transfer_id, manifest_json, manifest_hash, received_at
      FROM team_member_result_transfers
      WHERE json_extract(manifest_json, '$.projectId') = ?
      ORDER BY received_at DESC, transfer_id DESC LIMIT ?`)
      .all(projectId.toLowerCase(), MAX_LISTED_RECEIPTS) as Array<TransferRow & { transfer_id: string }>;
    return rows.map((row) => this.checkedReceipt(row, row.transfer_id, false));
  }

  /** One receipt for a list. A package that is gone is named instead of hiding all the others. */
  listed(transferId: string): MemberTransferReceipt & { missing?: true; removed?: true } {
    const row = this.row(transferId);
    if (!row) throw new Error('Invalid member transfer id.');
    // A missing file can be declined. Corrupt metadata must never authorize a decision.
    const receipt = validatedTransferReceipt(row, transferId);
    if (this.removed(transferId)) return { ...receipt, missing: true, removed: true };
    try { this.checkedFileMetadata(this.file(transferId), receipt.manifest.bundleBytes); }
    catch { return { ...receipt, missing: true }; }
    return receipt;
  }

  /** Trusted host-only consumer for a later, explicitly authorized isolated import. */
  bundleForImport(transferId: string): { receipt: MemberTransferReceipt; path: string } | null {
    const receipt = this.receipt(transferId);
    return receipt && !this.removed(receipt.manifest.transferId) ? { receipt, path: this.file(receipt.manifest.transferId) } : null;
  }

  /** Idempotent exact receipt. Changed bytes or metadata under one ID are rejected. */
  receive(untrustedManifest: unknown, bundle: Buffer): MemberTransferReceipt {
    const manifest = checkedManifest(untrustedManifest);
    if (!Buffer.isBuffer(bundle) || bundle.length !== manifest.bundleBytes ||
      bundle.length > MAX_BUNDLE_BYTES || digest(bundle) !== manifest.bundleSha256) {
      throw new Error('Member result bundle does not match its manifest.');
    }
    const serialized = JSON.stringify(manifest);
    const manifestHash = digest(serialized);
    const existing = this.row(manifest.transferId);
    if (existing) {
      if (existing.manifest_hash !== manifestHash || existing.manifest_json !== serialized) {
        throw new Error('Member transfer ID already refers to a different result.');
      }
      return this.checkedReceipt(existing, manifest.transferId);
    }
    const runCount = this.db.prepare(`SELECT COUNT(*) AS count FROM team_member_result_transfers
      WHERE json_extract(manifest_json, '$.runId') = ?`).get(manifest.runId) as { count: number };
    if (!Number.isSafeInteger(runCount.count) || runCount.count >= this.maxTransfersPerRun) {
      throw new Error(RESULTS_OF_RUN_FULL);
    }
    const destination = this.file(manifest.transferId);
    const alreadyOnDisk = existsSync(destination);
    const diskBytes = this.diskBytes();
    if (diskBytes + (alreadyOnDisk ? 0 : manifest.bundleBytes) > this.maxStoredBytes) {
      throw new Error(RESULTS_FULL);
    }
    if (alreadyOnDisk) {
      // The bytes may have been committed to disk just before a process crash.
      this.checkedFile(destination, manifest.bundleBytes, manifest.bundleSha256);
    } else {
      const temporary = join(this.directory, `.${manifest.transferId}.${randomUUID()}.partial`);
      let fd: number | null = null;
      try {
        fd = openSync(temporary, 'wx', 0o600);
        let offset = 0;
        while (offset < bundle.length) {
          const written = writeSync(fd, bundle, offset, bundle.length - offset);
          if (written < 1) throw new Error('Could not persist member result bundle.');
          offset += written;
        }
        fsyncSync(fd);
        closeSync(fd); fd = null;
        renameSync(temporary, destination);
      } finally {
        if (fd !== null) closeSync(fd);
        if (existsSync(temporary)) rmSync(temporary, { force: true });
      }
    }
    const receivedAt = new Date().toISOString();
    this.db.prepare(`INSERT INTO team_member_result_transfers
      (transfer_id, manifest_json, manifest_hash, received_at) VALUES (?, ?, ?, ?)`)
      .run(manifest.transferId, serialized, manifestHash, receivedAt);
    return this.receipt(manifest.transferId)!;
  }
}
