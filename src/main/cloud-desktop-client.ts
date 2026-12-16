import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, open, unlink, type FileHandle } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, parse } from 'node:path';
import type { CloudCoreInfo, CloudDesktopDownload, CloudDesktopProgress, CloudUpdateScope } from '../shared/cloud-account';
import { cloudAccountOrigin } from './cloud-account-origin';
import { cloudJson } from './cloud-json';
import type { TeamConnectionSecret, TeamConnectionStore } from './team-connection-store';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/;
const revision = /^[0-9a-f]{40}$/;
const maxBytes = 512 * 1024 * 1024;
type ChooseFile = (name: string) => Promise<string | null>;
type Report = (progress: CloudDesktopProgress) => void;

function checkedInfo(value: unknown): CloudCoreInfo {
  const info = value as Partial<CloudCoreInfo> | null;
  if (!info || typeof info.coreRevision !== 'string' || !revision.test(info.coreRevision) ||
      !Number.isSafeInteger(info.apiVersion) || !info.apiVersion || info.apiVersion < 1) throw Error('CLOUD_UNAVAILABLE');
  const result: CloudCoreInfo = { coreRevision: info.coreRevision, apiVersion: info.apiVersion };
  if (info.windows !== undefined) {
    const file = info.windows;
    if (!file || typeof file.sha256 !== 'string' || !digest.test(file.sha256) ||
        !Number.isSafeInteger(file.size) || file.size < 4 || file.size > maxBytes) throw Error('CLOUD_UNAVAILABLE');
    result.windows = { size: file.size, sha256: file.sha256 };
  }
  return result;
}

function safeError(error: unknown): Error {
  const message = error instanceof Error ? error.message : '';
  if (/^CLOUD_(EXPIRED|LOCKED|CONFLICT|LIMIT|UPDATE|BUSY|CHANGED|DAMAGED|SAVE|EXISTS)$/.test(message)) return new Error(message);
  return new Error('CLOUD_UNAVAILABLE');
}

/** Fixed origin, existing session, explicit save. The renderer never chooses a URL or sees the credential or file path. */
export class CloudDesktopClient {
  private transfer?: { id: string; abort: AbortController };

  constructor(private readonly connections: Pick<TeamConnectionStore, 'get'>,
    private readonly origin: string | null, private readonly request: typeof fetch = fetch,
    private readonly changingSession: () => boolean = () => false) {}

  private async session(scope: CloudUpdateScope, initial?: TeamConnectionSecret): Promise<TeamConnectionSecret | null> {
    if (this.changingSession() || typeof scope?.workspaceId !== 'string' || !uuid.test(scope.workspaceId) ||
        typeof scope.expectedMemberId !== 'string' || !uuid.test(scope.expectedMemberId)) throw Error('CLOUD_CONFLICT');
    const entry = await this.connections.get(scope.workspaceId);
    if (!entry || entry.coordinatorUrl !== this.origin + '/cloud') {
      if (initial) throw Error('CLOUD_CONFLICT');
      return null;
    }
    if (this.changingSession() || entry.workspaceId !== scope.workspaceId || entry.memberId !== scope.expectedMemberId ||
        (initial && entry.credential !== initial.credential)) throw Error('CLOUD_CONFLICT');
    return entry;
  }

  private async get(path: 'core-info' | 'desktop', entry: TeamConnectionSecret, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!this.origin || this.origin !== cloudAccountOrigin(this.origin)) throw Error('CLOUD_UNAVAILABLE');
    const response = await this.request(this.origin + '/cloud/' + path, {
      method: 'GET', signal, credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + entry.credential, 'Accept-Encoding': 'identity' },
    });
    if (response.status !== 200 || response.redirected) {
      await response.body?.cancel().catch(() => undefined);
      throw Error(response.status === 401 ? 'CLOUD_EXPIRED' : response.status === 403 ? 'CLOUD_LOCKED' :
        response.status === 404 ? (path === 'core-info' ? 'CLOUD_UPDATE' : 'CLOUD_CHANGED') :
        response.status === 429 ? 'CLOUD_LIMIT' : 'CLOUD_UNAVAILABLE');
    }
    return response;
  }

  private async current(scope: CloudUpdateScope, entry: TeamConnectionSecret, abort?: AbortSignal) {
    const timeout = AbortSignal.timeout(15_000);
    const signal = abort ? AbortSignal.any([abort, timeout]) : timeout;
    const info = checkedInfo(await cloudJson(await this.get('core-info', entry, signal)));
    await this.session(scope, entry);
    return info;
  }

  async info(scope: CloudUpdateScope): Promise<CloudCoreInfo | null> {
    if (!this.origin) return null;
    try {
      const session = await this.session(scope);
      return session ? await this.current(scope, session) : null;
    } catch (error) { throw safeError(error); }
  }

  cancel(id: string) {
    if (this.transfer && this.transfer.id === id) this.transfer.abort.abort();
  }

  async save(input: CloudDesktopDownload, choose: ChooseFile, report: Report): Promise<'saved' | 'cancelled'> {
    if (this.transfer) throw Error('CLOUD_BUSY');
    if (!this.origin || typeof input?.requestId !== 'string' || !uuid.test(input.requestId) ||
        typeof input.coreRevision !== 'string' || !revision.test(input.coreRevision) ||
        typeof input.sha256 !== 'string' || !digest.test(input.sha256)) throw Error('CLOUD_CONFLICT');
    const abort = new AbortController();
    const { requestId } = input;
    this.transfer = { id: requestId, abort };
    try {
      const session = await this.session(input);
      if (!session) throw Error('CLOUD_CONFLICT');
      const check = async () => {
        const info = await this.current(input, session, abort.signal);
        if (!info.windows || info.coreRevision !== input.coreRevision || info.windows.sha256 !== input.sha256)
          throw Error('CLOUD_CHANGED');
        return info.windows.size;
      };
      const size = await check();
      abort.signal.throwIfAborted();
      const output = await choose('Branchloom-Windows-' + input.coreRevision.slice(0, 12) + '.zip');
      if (!output || abort.signal.aborted) return 'cancelled';
      if (!isAbsolute(output) || extname(output).toLowerCase() !== '.zip' || !basename(output, '.zip') ||
          output.slice(parse(output).root.length).includes(':')) throw Error('CLOUD_SAVE');
      const occupied = await lstat(output).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw Error('CLOUD_SAVE');
      });
      if (occupied) throw Error('CLOUD_EXISTS');
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(15 * 60_000)]);
      await saveVerified(() => this.get('desktop', session, signal), output, size, input.sha256, signal,
        received => report({ received, size, requestId }),
        async () => {
          // A sign-out during the stream must not dispatch another request with the old session.
          await this.session(input, session);
          if (await check() !== size) throw Error('CLOUD_CHANGED');
        }, () => this.session(input, session));
      return 'saved';
    } catch (error) {
      if (abort.signal.aborted) return 'cancelled';
      throw safeError(error);
    } finally { this.transfer = undefined; }
  }
}

async function receive(response: Response, file: FileHandle, size: number, sha256: string, signal: AbortSignal,
  onProgress: (received: number) => void) {
  const reader = response.body?.getReader();
  if (!reader) throw Error('CLOUD_DAMAGED');
  const stop = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    signal.throwIfAborted();
    if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/zip' ||
        response.headers.get('content-length') !== String(size) ||
        ![null, 'identity'].includes(response.headers.get('content-encoding'))) throw Error('CLOUD_DAMAGED');
    const hash = createHash('sha256');
    const header = [0x50, 0x4b, 0x03, 0x04];
    let received = 0, last = 0;
    while (true) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      for (let i = 0; i < value.byteLength && received + i < header.length; i++) {
        if (value[i] !== header[received + i]) throw Error('CLOUD_DAMAGED');
      }
      received += value.byteLength;
      if (received > size) throw Error('CLOUD_DAMAGED');
      hash.update(value);
      await file.writeFile(value).catch(() => { throw Error('CLOUD_SAVE'); });
      if (received === size || Date.now() - last >= 200) { last = Date.now(); onProgress(received); }
    }
    if (received !== size || hash.digest('hex') !== sha256) throw Error('CLOUD_DAMAGED');
    await file.sync().catch(() => { throw Error('CLOUD_SAVE'); });
  } finally {
    signal.removeEventListener('abort', stop);
    await reader.cancel().catch(() => undefined);
  }
}

async function verifySavedBytes(file: FileHandle, size: number, sha256: string, signal: AbortSignal) {
  const hash = createHash('sha256');
  const bytes = Buffer.allocUnsafe(Math.min(512 * 1024, size));
  let offset = 0;
  while (offset < size) {
    signal.throwIfAborted();
    const length = Math.min(bytes.length, size - offset);
    const { bytesRead } = await file.read(bytes, 0, length, offset);
    if (!bytesRead) throw Error('CLOUD_DAMAGED');
    hash.update(bytes.subarray(0, bytesRead));
    offset += bytesRead;
  }
  if (hash.digest('hex') !== sha256) throw Error('CLOUD_DAMAGED');
}

async function saveVerified(fetchArchive: () => Promise<Response>, output: string, size: number, sha256: string, signal: AbortSignal,
  onProgress: (received: number) => void, recheck: () => Promise<void>, confirmAccount: () => Promise<unknown>) {
  const partial = join(dirname(output), '.branchloom-' + randomUUID() + '.part');
  const file = await open(partial, 'wx+', 0o600).catch(() => { throw Error('CLOUD_SAVE'); });
  const identity = await file.stat({ bigint: true }).catch(() => null);
  const ownPartial = async () => {
    const current = await lstat(partial, { bigint: true }).catch(() => null);
    return identity && current?.isFile() && current.ino === identity.ino && current.dev === identity.dev ? current : null;
  };
  try {
    if (!identity) throw Error('CLOUD_SAVE');
    // Check support for exclusive publication before requesting a large archive. Never use
    // rename-over-existing or a non-atomic copy as a fallback on removable media.
    const probe = partial + '.probe';
    await link(partial, probe).catch(() => { throw Error('CLOUD_SAVE'); });
    await unlink(probe).catch(() => { throw Error('CLOUD_SAVE'); });
    signal.throwIfAborted();
    await confirmAccount();
    await receive(await fetchArchive(), file, size, sha256, signal, onProgress);
    signal.throwIfAborted();
    await recheck();
    // A sync tool may have replaced or rewritten the partial while checking the release.
    // Read back from the original open handle, then check the name still identifies that file.
    await verifySavedBytes(file, size, sha256, signal);
    await confirmAccount();
    const current = await ownPartial();
    if (!current || current.size !== BigInt(size) || current.nlink !== 1n) throw Error('CLOUD_DAMAGED');
    signal.throwIfAborted();
    // An exclusive hard link publishes only a completed file. It cannot replace a pre-existing archive.
    await link(partial, output).catch((error: NodeJS.ErrnoException) => {
      throw Error(error.code === 'EEXIST' ? 'CLOUD_EXISTS' : 'CLOUD_SAVE');
    });
  } finally {
    const owned = await ownPartial();
    await file.close().catch(() => undefined);
    if (owned) await unlink(partial).catch(() => undefined);
  }
}
