import { spawnSync } from 'node:child_process';

// Kept with the dependency-free scanner so its source worker can run directly in Node.
const prefixedCode = /BL[CS]1\.[a-zA-Z0-9_-]{12,}|BL1\.[a-zA-Z0-9_-]{1,400}\.[a-zA-Z0-9_-]{12,}/;
// Token boundaries exclude UUID fragments. An ungrouped value can also be a short Git hash,
// so require an invitation label or the join page immediately before that form.
const groupedCode = /(?<![A-Z0-9])(?:[0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}(?![A-Z0-9])/;
const invitationLabel = /(?:\b(?:einladung(?:scode)?|kurzcode|invite(?:[ _-]?code)?|invitation(?:[ _-]?code)?)|\/cloud\/join)["' \t\r\n:=]{1,16}/;
const labeledCode = /(?:[0-9A-HJKMNP-TV-Z]{4}[ \t-]?){3}[0-9A-HJKMNP-TV-Z]{4}(?![A-Z0-9])/;
export const branchloomAccessCode = new RegExp([
  prefixedCode.source, groupedCode.source, '(?<=' + invitationLabel.source + ')' + labeledCode.source,
].join('|'), 'i');

const HASH = /^[0-9a-f]{40,64}$/i;
const MAX_COMMITS = 30;
const MAX_TREE_ENTRIES = 20_000;
const MAX_BLOBS = 250;
const MAX_BLOB_BYTES = 512 * 1024;
const MAX_ASSET_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const MAX_GIT_OUTPUT = 4 * 1024 * 1024;
const MAX_DURATION_MS = 30_000;

/** Pictures, sounds and models. `bin` holds the geometry of a glTF model, `rbxl` and `rbxm` come from Roblox Studio. */
export const ASSET = new RegExp('\\.(?:' + [
  'png|jpe?g|gif|webp|avif|bmp|ico|tiff?|tga|dds|ktx2?|exr|hdr|psd|aseprite|svg',
  'mp3|ogg|oga|opus|wav|flac|m4a|aac|aiff?|midi?',
  'glb|gltf|bin|obj|fbx|stl|ply|dae|3ds|3mf|blend|usd[acz]?|vox|rbx[lm]x?',
].join('|') + ')$', 'i');
export const PROGRAM = /\.(?:exe|dll|msi|scr|sys|so|dylib|jar|class)$/i;
/** How programs for Windows, Linux and macOS begin. The last one is a Java class as well. */
export const programStart = /^(?:4d5a|7f454c46|feedfac[ef]|c[ef]faedfe|cafebabe)/;

export type MemberContentBlockerCategory =
  | 'invalid-history' | 'inspection-limit' | 'unsafe-path' | 'sensitive-path'
  | 'symlink' | 'submodule' | 'oversize' | 'large-asset' | 'program' | 'binary' | 'lfs-pointer' | 'credential';

export interface MemberContentBlocker {
  /** Relative Git path only. An unsafe path is replaced rather than echoed. */
  path: string;
  category: MemberContentBlockerCategory;
}

export interface MemberContentScan {
  allowed: boolean;
  blockers: MemberContentBlocker[];
  scannedBlobs: number;
  scannedBytes: number;
  /** Pictures, sounds and models that may travel, although nobody can search them completely. */
  unreadable: number;
  /** This is a known-pattern screen, never a guarantee that a result contains no secrets. */
  caveat: 'Known-pattern screening cannot prove that a result contains no secrets.';
}

interface TreeEntry { mode: string; type: string; oid: string; path: string }

function safePath(path: string): string {
  if (!path || path.length > 300 || branchloomAccessCode.test(path) || path.startsWith('/') || /^[a-z]:/i.test(path) ||
      /[\\\x00-\x1f\x7f\ufffd]/.test(path) ||
      path.split('/').some((part) => !part || part === '.' || part === '..') ||
      /(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16})/.test(path)) {
    return '[unsafe path]';
  }
  return path;
}

export function sensitivePath(path: string): boolean {
  return path.split('/').some((part) =>
    /^(?:\.env(?:\..*)?|\.npmrc|\.pypirc|\.git-credentials|id_(?:rsa|ed25519|ecdsa)(?:\.pub)?|.*\.(?:pem|key|p12|pfx|jks|keystore)|credentials(?:\..*)?|secrets?(?:\..*)?)$/i.test(part));
}

export function containsKnownCredential(text: string): boolean {
  return branchloomAccessCode.test(text) || /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/i.test(text) ||
    /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})\b/.test(text) ||
    /\b(?:OPENROUTER_API_KEY|ANTHROPIC_API_KEY|OPENAI_API_KEY|AWS_SECRET_ACCESS_KEY|GITHUB_TOKEN)\s*[:=]\s*["']?[^\s"'#]{16,}/i.test(text) ||
    /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|secret[_-]?key)\s*["']?\s*[:=]\s*["']?[A-Za-z0-9._~+/-]{20,}/i.test(text) ||
    /\bAuthorization\s*:\s*Bearer\s+[A-Za-z0-9._~+/-]{20,}/i.test(text);
}

/**
 * Read only. Inspect every new blob reachable through each commit after the
 * reserved base, including blobs replaced before HEAD. Nothing is packaged,
 * uploaded, logged or written to the repository.
 */
export function scanTeamMemberCommittedContent(input: {
  worktreePath: string; baseCommit: string; headCommit: string;
  /** The commit is ready, but its branch does not point to it yet. It only will once nothing is found here. */
  notYetHead?: true;
}): MemberContentScan {
  if (!input || !input.worktreePath || !HASH.test(input.baseCommit) || !HASH.test(input.headCommit)) {
    throw new Error('Invalid Git content scan input.');
  }
  const started = Date.now();
  const blockers: MemberContentBlocker[] = [];
  const seen = new Set<string>();
  let scannedBlobs = 0;
  let scannedBytes = 0;
  let unreadable = 0;
  const add = (path: string, category: MemberContentBlockerCategory): void => {
    const clean = safePath(path);
    const key = `${category}\0${clean}`;
    if (!seen.has(key)) { seen.add(key); blockers.push({ path: clean, category }); }
  };
  const finish = (): MemberContentScan => ({ allowed: blockers.length === 0, blockers,
    scannedBlobs, scannedBytes, unreadable,
    caveat: 'Known-pattern screening cannot prove that a result contains no secrets.' });
  const git = (args: string[], maxBuffer = MAX_GIT_OUTPUT): Buffer => {
    const remaining = MAX_DURATION_MS - (Date.now() - started);
    if (remaining <= 0) throw new Error('inspection-limit');
    const result = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], {
      cwd: input.worktreePath, encoding: 'buffer', timeout: Math.max(1, remaining),
      maxBuffer, windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1' },
    });
    if (result.error || result.status !== 0 || !Buffer.isBuffer(result.stdout)) {
      throw new Error('inspection-limit');
    }
    return result.stdout;
  };
  const tree = (commit: string): TreeEntry[] => {
    const raw = git(['ls-tree', '-r', '-z', commit, '--']).toString('utf8');
    const items = raw.split('\0').filter(Boolean);
    if (items.length > MAX_TREE_ENTRIES) throw new Error('inspection-limit');
    return items.map((item) => {
      const match = /^(\d{6}) (blob|commit) ([0-9a-f]{40,64})\t([\s\S]+)$/i.exec(item);
      if (!match) throw new Error('inspection-limit');
      return { mode: match[1]!, type: match[2]!, oid: match[3]!, path: match[4]! };
    });
  };

  try {
    // Resolve both objects before using them; a hash-shaped string alone is not proof.
    git(['cat-file', '-e', `${input.baseCommit}^{commit}`]);
    git(['cat-file', '-e', `${input.headCommit}^{commit}`]);
    const currentHead = git(['rev-parse', '--verify', 'HEAD^{commit}']).toString('ascii').trim();
    if (!input.notYetHead && currentHead.toLowerCase() !== input.headCommit.toLowerCase()) {
      add('[history]', 'invalid-history'); return finish();
    }
    const ancestor = spawnSync('git', ['merge-base', '--is-ancestor', input.baseCommit, input.headCommit], {
      cwd: input.worktreePath, timeout: 5_000, windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1' },
    });
    if (ancestor.status !== 0) { add('[history]', 'invalid-history'); return finish(); }

    const commits = git(['rev-list', '--reverse', `${input.baseCommit}..${input.headCommit}`, '--'])
      .toString('ascii').trim().split('\n').filter(Boolean);
    if (commits.length === 0 || commits.length > MAX_COMMITS || commits.some((id) => !HASH.test(id))) {
      add('[history]', 'inspection-limit'); return finish();
    }

    const baseEntries = tree(input.baseCommit);
    const baseByPath = new Map(baseEntries.map((entry) => [entry.path, `${entry.mode}:${entry.oid}`]));
    const blobPaths = new Map<string, Set<string>>();
    let visitedEntries = baseEntries.length;
    for (const commit of commits) {
      const entries = tree(commit);
      visitedEntries += entries.length;
      if (visitedEntries > MAX_TREE_ENTRIES) throw new Error('inspection-limit');
      for (const entry of entries) {
        if (baseByPath.get(entry.path) === `${entry.mode}:${entry.oid}`) continue;
        if (safePath(entry.path) === '[unsafe path]') add(entry.path, 'unsafe-path');
        if (sensitivePath(entry.path)) add(entry.path, 'sensitive-path');
        if (PROGRAM.test(entry.path)) add(entry.path, 'program');
        if (entry.mode === '120000') add(entry.path, 'symlink');
        if (entry.mode === '160000' || entry.type === 'commit') add(entry.path, 'submodule');
        // A changed path can reuse an older blob object; screen it anyway.
        if (entry.type !== 'blob') continue;
        const paths = blobPaths.get(entry.oid) ?? new Set<string>();
        paths.add(entry.path);
        blobPaths.set(entry.oid, paths);
      }
    }
    if (blobPaths.size > MAX_BLOBS) { add('[content]', 'inspection-limit'); return finish(); }

    const decoder = new TextDecoder('utf-8', { fatal: true });
    for (const [oid, everyPath] of blobPaths) {
      const named = [...everyPath].filter((path) => !PROGRAM.test(path));
      if (!named.length) continue;
      const sizeText = git(['cat-file', '-s', oid], 128).toString('ascii').trim();
      const size = Number(sizeText);
      if (!Number.isSafeInteger(size) || size < 0) throw new Error('inspection-limit');
      const paths = named.filter((path) => {
        const asset = ASSET.test(path);
        if (size <= (asset ? MAX_ASSET_BYTES : MAX_BLOB_BYTES)) return true;
        add(path, asset ? 'large-asset' : 'oversize');
        return false;
      });
      if (!paths.length) continue;
      if (scannedBytes + size > MAX_TOTAL_BYTES) { add('[content]', 'inspection-limit'); return finish(); }
      const bytes = git(['cat-file', 'blob', oid], size + 4096);
      if (bytes.length !== size) throw new Error('inspection-limit');
      scannedBlobs += 1;
      scannedBytes += size;
      let content: string;
      try {
        if (bytes.includes(0)) throw new Error('binary');
        content = decoder.decode(bytes);
      } catch {
        const program = programStart.test(bytes.toString('hex', 0, 4));
        const blocked = program ? paths : paths.filter((path) => !ASSET.test(path));
        for (const path of blocked) add(path, program ? 'program' : 'binary');
        if (blocked.length) continue;
        unreadable += 1;
        // What lies in there as plain text can still be found.
        content = bytes.toString('latin1');
      }
      if (content.startsWith('version https://git-lfs.github.com/spec/v1\n')) {
        for (const path of paths) add(path, 'lfs-pointer');
      }
      if (containsKnownCredential(content)) for (const path of paths) add(path, 'credential');
    }
  } catch {
    add('[content]', 'inspection-limit');
  }
  return finish();
}
