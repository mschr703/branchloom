import { createHash } from 'node:crypto';
import type { JointFileInfo, JointScope } from '../shared/team-joint-result';
import { validManagerId } from '../shared/team-manager-check-validation';
import { scanModelContext } from './sensitive-content';
import { containsKnownCredential } from './team-member-content-scan';

export const JOINT_LIMIT = 512 * 1024;
export const JOINT_MAX_FILES = 24;
export const JOINT_MAX_BODY = 768 * 1024;
export const JOINT_CHANGED = 'Team coordination changed. Reload before retrying.';
export const JOINT_DENIED = 'Team coordination is not permitted.';
export const JOINT_INVALID = 'Invalid request body';
export const SHA = /^[a-f0-9]{64}$/;
export const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

export type JointFile = { path: string; data: string | null };
export type JointContribution = { runId: string; files: JointFile[] };
export const jointHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const pathKey = (name: string) => name.normalize('NFC').toLowerCase();

export function jointScope(value: JointScope): JointScope {
  if (!value || ![value.workspaceId, value.projectId, value.groupId, value.memberId].every(validManagerId) ||
    !Number.isSafeInteger(value.revision) || value.revision < 1) throw Error(JOINT_INVALID);
  const { workspaceId, projectId, memberId, groupId, revision } = value;
  return { workspaceId, projectId, memberId, groupId, revision };
}

export function portableTreePath(name: string): boolean {
  return typeof name === 'string' && name.length > 0 && name.length <= 300 && name.normalize('NFC') === name &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufffd\\:*?"<>|]/.test(name) &&
    name.split('/').every(part => !!part && part.length <= 255 && !/[. ]$/.test(part) &&
      !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(part) &&
      !/^(?:\.git|git~\d+|desktop\.ini|autorun\.inf)$/i.test(part) && !/\.(?:lnk|url|scf|library-ms|search-ms)$/i.test(part));
}

export function jointPath(path: string): boolean {
  return portableTreePath(path) && !containsKnownCredential(path) &&
    path.split('/').every(part => !part.startsWith('.') && !/^(?:appdata|users|home|node_modules|profiles?)$/i.test(part)
      && !/^(?:id_(?:rsa|ed25519|ecdsa)|credentials?|secrets?|tokens?|service[-_]?account|private[-_]?key|env)(?:[. _-]|$)/i.test(part)
      && !/\.(?:p12|pfx|pem|cer|key|keystore|jks|crt|dll|exe|sys|msi|ps1|cmd|com|bat|reg|hta)$/i.test(part));
}

/** File/directory conflicts and case aliases must not become silent replacements on Windows. */
export function disjointPaths(paths: string[]): boolean {
  const files = new Set<string>(), directories = new Map<string, string>();
  for (const name of paths) {
    const key = pathKey(name);
    if (files.has(key) || directories.has(key)) return false;
    files.add(key);
    for (let i = name.indexOf('/'); i >= 0; i = name.indexOf('/', i + 1)) {
      const prefix = name.slice(0, i), id = pathKey(prefix);
      if (files.has(id) || (directories.has(id) && directories.get(id) !== prefix)) return false;
      directories.set(id, prefix);
    }
  }
  return true;
}

/** Decode the exact bytes (including a BOM or CRLF). Never pass through unknown fields. */
export function jointFiles(raw: unknown): JointFile[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > JOINT_MAX_FILES) throw Error(JOINT_INVALID);
  let total = 0;
  const files = raw.map((entry): JointFile => {
    if (!entry || typeof entry !== 'object' || Object.keys(entry).length !== 2 ||
      !jointPath(entry.path) || !Object.hasOwn(entry, 'data')) throw Error(JOINT_INVALID);
    const { path, data } = entry;
    if (data !== null) {
      if (typeof data !== 'string' || data.length > 350_000) throw Error(JOINT_INVALID);
      const bytes = Buffer.from(data, 'base64');
      total += bytes.length;
      if (bytes.length > 256 * 1024 || total > JOINT_LIMIT || bytes.toString('base64') !== data || bytes.includes(0))
        throw Error(JOINT_INVALID);
      let text: string;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw Error(JOINT_INVALID); }
      if (scanModelContext([{ field: 'file', text }]).length ||
        /(?:pwd|password|passwort|kennwort|private[_-]?key|secret|token)["']?\s*[:=]\s*["']?[^\s"']{3,}/i.test(text) ||
        /\bbearer\s+\S+|\b[a-z][a-z0-9+.-]*:\/\/[^\s/]+:[^\s/]+@/i.test(text) ||
        /(?:^|[^a-z0-9_-])[a-z0-9_-]{43}(?![a-z0-9_-])/i.test(text)) throw Error(JOINT_INVALID);
      if (/^version https:\/\/git-lfs.github.com\/spec\/v1\r?\n/.test(text) || containsKnownCredential(text))
        throw Error(JOINT_INVALID);
    }
    return { path, data };
  });
  if (!disjointPaths(files.map(file => file.path))) throw Error(JOINT_INVALID);
  return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

export const jointInfo = ({ path, data }: JointFile): JointFileInfo =>
  ({ path, deleted: data === null, bytes: data === null ? 0 : Buffer.byteLength(data, 'base64') });

/** Bind every contribution to this project, group revision, card, actor, base and run. */
export function jointDigest(scope: JointScope, base: string, cardId: string, runId: string,
  actorId: string, files: JointFile[]): string {
  return jointHash([scope.workspaceId, scope.projectId, scope.groupId, scope.revision, base, cardId, runId, actorId, files]);
}
