import { execFile } from 'node:child_process';
import { lstat, mkdir, realpath, rmdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { resolveExecutable } from './agent-launcher';
import { folderTooDeep } from './git-long-paths';
import { inspectOutgoing, type PublicPushPreview } from './project-git-local-preview';
import { validSlug } from './project-repository-data';

export type { PublicPushPreview } from './project-git-local-preview';
/** The caller resolves the GitHub identity, grants and branch tip via its authenticated API. */
export type ProjectGitSource = { fullName: string; branch: string; commit?: string };
export type ProjectCheckout = { path: string; commit: string };
export type ProjectCloneTransport = (target: string, url: string, branch: string) => Promise<void>;
const windows = process.platform === 'win32';
const empty = windows ? 'NUL' : '/dev/null';
const hash = /^[a-f0-9]{40}$/;
const binary = (name: string) => resolveExecutable(windows ? name + '.exe' : name, {
  PATH: (process.env.PATH ?? '').split(delimiter).filter(dir => isAbsolute(dir) && relative(process.cwd(), dir)).join(delimiter),
});
class LocalGitError extends Error {}
class PathTooLong extends LocalGitError {
  readonly code = 'GIT_PATH_TOO_LONG';
  constructor() { super('Der Git-Pfad ist zu lang. Bitte wähle einen kürzeren Zielordner.'); }
}
export function isProjectGitPathTooLong(error: unknown): boolean {
  return error instanceof PathTooLong;
}

function check(ok: unknown, reason = 'Die Git-Arbeitskopie konnte nicht sicher geprüft werden.'): asserts ok {
  if (!ok) throw new LocalGitError(reason);
}

function validate(source: ProjectGitSource) {
  check(source && validSlug(source.fullName) && !source.fullName.endsWith('.') &&
    typeof source.branch === 'string' && /^[\w][\w./-]{0,199}$/.test(source.branch) &&
    !/\.{2}|\/\/|\/\.|[./]$|\.lock(?:\/|$)/i.test(source.branch) && source.branch !== 'HEAD' &&
    (source.commit === undefined || (typeof source.commit === 'string' && hash.test(source.commit))),
    'Repository, Zweig oder Versionsstand ist ungültig.');
  return 'https://github.com/' + source.fullName + '.git';
}

// A clone is the only permitted network operation. Never expose a credential to Git via
// arguments, inherit a user URL rewrite or execute a command resolved inside the checkout.
function runGit(directory: string, args: string[], input = '', clone = false): Promise<Buffer> {
  const git = binary('git');
  check(git, 'Git wurde nicht gefunden.');
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|XDG_CONFIG_HOME|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS)$/i.test(name)));
  return new Promise((accept, reject) => {
    const child = execFile(git, ['-C', directory, '--no-pager', ...(windows ? ['-c', 'core.longpaths=true'] : []),
      '-c', 'core.fsmonitor=false',
      '-c', 'core.hooksPath=' + empty, '-c', 'submodule.recurse=false', '-c', 'core.symlinks=false', ...args], {
      encoding: 'buffer', cwd: homedir(), windowsHide: true, timeout: clone ? 180_000 : 10_000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1',
        GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1',
        GIT_ATTR_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: clone ? 'https' : '' },
    }, (error, stdout, stderr) => {
      if (error && (folderTooDeep(stderr?.toString()) || /file(?:name| name) too long/i.test(stderr?.toString() ?? ''))) {
        reject(new PathTooLong());
      } else if (error) reject(new LocalGitError(clone
        ? 'GitHub konnte nicht geladen werden. Prüfe Anmeldung, Zugriff und Zweig.'
        : 'Die lokale Git-Prüfung ist fehlgeschlagen.'));
      else accept(stdout);
    });
    child.stdin?.on('error', () => {}).end(input);
  });
}

async function cloneGitHub(target: string, url: string, branch: string) {
  const gh = binary('gh');
  check(gh && !/['\r\n]/.test(gh), 'GitHub CLI wurde nicht gefunden.');
  const executable = windows ? gh.replaceAll('\\', '/') : gh;
  const helper = "credential.https://github.com.helper=!'" + executable + "' auth git-credential";
  await runGit(dirname(target), ['-c', 'credential.helper=', '-c', helper, '-c', 'http.followRedirects=false',
    '-c', 'http.sslVerify=true', ...(windows ? ['-c', 'http.sslBackend=schannel'] : []),
    '-c', 'transfer.fsckObjects=true', 'clone', '--quiet', '--template=', '--no-checkout', '--single-branch',
    '--no-recurse-submodules', '--no-tags', '--origin', 'origin', '--branch', branch, '--', url, target], '', true);
}

async function entry(path: string) {
  try { return await lstat(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}

async function localFolder(path: string) {
  check(typeof path === 'string' && isAbsolute(path) && !/[\p{Cc}\p{Bidi_Control}]/u.test(path) &&
    !path.split(/[\\/]/).includes('..') && (!windows || /^[a-z]:[\\/][^:]*$/i.test(path)),
    'Bitte wähle einen lokalen Ordner.');
  const folder = resolve(path);
  let current = parse(folder).root;
  check(folder !== current);
  for (const part of folder.slice(current.length).split(sep)) {
    current = join(current, part);
    const info = await entry(current);
    check(info?.isDirectory() && !info.isSymbolicLink() && part.toLowerCase() !== '.git',
      'Der lokale Ordner fehlt oder enthält eine Verknüpfung.');
  }
  return realpath(folder);
}

async function isolated(parent: string) {
  for (let dir = parent; ; dir = dirname(dir)) {
    check(!await entry(join(dir, '.git')) && !(await entry(join(dir, 'HEAD')) && await entry(join(dir, 'objects'))),
      'Bitte wähle einen Ordner außerhalb anderer Git-Repositories.');
    if (dirname(dir) === dir) break;
  }
}

function text(bytes: Buffer) {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r?\n$/, '');
}

async function verifyConfig(path: string, source: ProjectGitSource) {
  const meta = join(path, '.git');
  check((await entry(meta))?.isDirectory() && (await entry(join(meta, 'config')))?.isFile() &&
    (await entry(join(meta, 'HEAD')))?.isFile(), 'Bitte wähle den Stammordner einer eigenständigen Git-Arbeitskopie.');
  for (const item of ['commondir', 'config.worktree', 'shallow', 'info/grafts', 'objects/info/alternates']) {
    check(!await entry(join(meta, item)));
  }
  const lines = text(await runGit(homedir(), ['config', '--no-includes', '--null', '--list', '--file', join(meta, 'config')]));
  const urls: string[] = [];
  for (const item of lines.split('\0').filter(Boolean)) {
    const [option] = item.split('\n', 1);
    const key = option!.toLowerCase();
    const value = item.slice(key.length + 1);
    // Block alternate transports and anything that could run a helper while inspecting files.
    check(!/^(?:include(?:if)?|credential|filter|protocol|url|http|extensions|submodule|diff|alias)\./.test(key) &&
      !/^core\.(?:worktree|hookspath|sshcommand|sparsecheckout|fsmonitor|attributesfile|excludesfile)$/.test(key) &&
      !/^remote\..*\.(?:pushurl|vcs|proxy|uploadpack|receivepack|push|mirror|promisor|partialclonefilter)$/.test(key) &&
      !/^(?:remote\.pushdefault|branch\..*\.pushremote)$/.test(key));
    if (option === 'remote.origin.url') urls.push(value.toLowerCase());
    if (option === 'branch.' + source.branch + '.remote') check(value === 'origin');
    if (option === 'branch.' + source.branch + '.merge') check(value === 'refs/heads/' + source.branch);
  }
  const name = source.fullName.toLowerCase();
  check(urls.length === 1 && ['https://github.com/' + name, 'git@github.com:' + name, 'ssh://git@github.com/' + name]
    .some(origin => urls[0] === origin || urls[0] === origin + '.git'), 'Der Git-Ursprung passt nicht zum freigegebenen Repository.');
}

async function inspect(path: string, source: ProjectGitSource,
  options: { beforeCheckout?: boolean; allowAhead?: boolean } = {}): Promise<ProjectCheckout> {
  validate(source);
  const root = await localFolder(path);
  await isolated(dirname(root));
  await verifyConfig(root, source);
  const [top, meta, shallow, ref, ...extra] = text(await runGit(root, ['rev-parse', '--show-toplevel',
    '--absolute-git-dir', '--is-shallow-repository', '--symbolic-full-name', 'HEAD'])).split(/\r?\n/);
  check(top && meta && !relative(root, top) && !relative(join(root, '.git'), meta) &&
    shallow === 'false' && !extra.length && ref === 'refs/heads/' + source.branch,
    'Bitte prüfe den gewählten Git-Zweig und den Stammordner.');
  const commit = text(await runGit(root, ['rev-parse', '--verify', 'HEAD^{commit}']));
  check(hash.test(commit));
  if (source.commit && source.commit !== commit) {
    check(options.allowAhead, 'Der lokale Stand stimmt nicht mit dem bestätigten Commit überein.');
    await runGit(root, ['merge-base', '--is-ancestor', source.commit, commit]);
  }
  if (!options.beforeCheckout) {
    const files = text(await runGit(root, ['ls-files', '-v', '-z', '--cached', '--stage']));
    // A lowercase or S tag may suppress change detection. Gitlinks and symlinks are
    // outside the scope of a single, self-contained checkout.
    check(files.split('\0').every(row => !row || /^H 100(?:644|755) [a-f0-9]{40} 0\t/.test(row)),
      'Die Arbeitskopie enthält verborgene Änderungen, Verknüpfungen oder Submodule.');
    const status = await runGit(root, ['status', '--porcelain=v1', '-z', '--ignore-submodules=all', '--untracked-files=normal']);
    check(!status.length, 'Die Arbeitskopie enthält lokale Änderungen. Sie bleibt unverändert.');
  }
  return { path: root, commit };
}

async function safely(action: () => Promise<ProjectCheckout>): Promise<ProjectCheckout> {
  try { return await action(); }
  catch (error) {
    if (error instanceof LocalGitError) throw error;
    if ((error as NodeJS.ErrnoException)?.code === 'ENAMETOOLONG') throw new PathTooLong();
    throw new LocalGitError('Die lokale Arbeitskopie konnte nicht eingerichtet werden.');
  }
}

/** User-selected existing copy. Never fetch, switch branches, reset, clean or rewrite configuration. */
export function inspectProjectRepository(path: string, source: ProjectGitSource, options?: { allowAhead?: boolean }) {
  return safely(() => inspect(path, source, { allowAhead: options?.allowAhead === true }));
}

/** The destination is allocated exclusively. An interrupted clone must never erase an existing checkout. */
export function provisionProjectRepository(parent: string, source: ProjectGitSource, clone: ProjectCloneTransport = cloneGitHub) {
  return safely(async () => {
    const url = validate(source);
    check(source.commit, 'Bitte prüfe zuerst den aktuellen Stand des GitHub-Zweigs.');
    const folder = await localFolder(parent);
    await isolated(folder);
    const target = join(folder, source.fullName.replace('/', '--'));
    if (await entry(target)) return inspect(target, source);
    // Git for Windows passes an absolute GIT_DIR to index-pack. Its discovery
    // check (setup.c) uses PATH_MAX - 40 bytes even with core.longpaths enabled.
    if (windows && Buffer.byteLength(join(target, '.git')) > 260 - 40) throw new PathTooLong();
    await mkdir(target, { mode: 0o700 });
    const allocated = await lstat(target);
    try { await clone(target, url, source.branch); }
    catch (error) {
      // Permit retries after a failed sign-in. rmdir only accepts an empty directory.
      const current = await entry(target);
      if (current?.isDirectory() && current.dev === allocated.dev && current.ino === allocated.ino) {
        await rmdir(target).catch(() => undefined);
      }
      throw error;
    }
    const verified = await inspect(target, source, { beforeCheckout: true });
    check(!relative(target, verified.path));
    // Reject links, Git links and duplicate case-folded names before materializing any files.
    const tree = text(await runGit(target, ['ls-tree', '-r', '-z', verified.commit, '--']));
    const names = new Set<string>();
    for (const row of tree.split('\0').filter(Boolean)) {
      const match = /^100(?:644|755) blob [a-f0-9]{40}\t([^\p{Cc}\\]+)$/u.exec(row);
      const name = match?.[1]?.normalize('NFC').toLowerCase();
      check(name && !names.has(name), 'Dieser Stand enthält Verknüpfungen, Submodule oder mehrdeutige Pfade.');
      names.add(name);
    }
    await runGit(target, ['read-tree', verified.commit]);
    await runGit(target, ['checkout-index', '--all']);
    return inspect(target, { ...source, commit: verified.commit });
  });
}

/** Read-only. Call with a freshly authenticated public GitHub branch tip. This does not police a user's shell. */
export async function previewPublicPush(path: string, source: ProjectGitSource, privatePaths: readonly string[]): Promise<PublicPushPreview> {
  const fail: PublicPushPreview = { allowed: false, reason: 'unverified', commit: null, base: null, commits: 0, files: [] };
  try {
    if (!source?.commit || !hash.test(source.commit)) return fail;
    const current = await inspect(path, { ...source, commit: undefined });
    const result = await inspectOutgoing(source.commit, current.commit, privatePaths, (args, input) => runGit(current.path, args, input));
    if (result.allowed) await inspect(current.path, { ...source, commit: current.commit });
    return result;
  } catch { return fail; }
}
