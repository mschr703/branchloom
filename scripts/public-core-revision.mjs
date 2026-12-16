import { execFileSync } from 'node:child_process';
import { isAbsolute } from 'node:path';

const official = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)mschr703\/branchloom(?:\.git)?$/i;

/** Match the release workflow's main ancestry check using only locally available objects.
 * The only metadata passed to the renderer is the commit ID, or null if unconfirmed. */
export function publicCoreRevision(root) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const git = (...args) => execFileSync('git', [
    '--no-optional-locks', '--no-replace-objects', '-c', 'core.fsmonitor=false', ...args,
  ], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...env, GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
  }).replace(/\r?\n$/, '');

  try {
    // A Windows runner can give Node an 8.3 path while Git expands the same
    // directory. Ask Git directly whether the build is at the worktree root.
    if (!isAbsolute(root) || git('rev-parse', '--show-prefix') !== '') return null;
    // Check both the stored URL and Git's effective URL after any insteadOf rewrites.
    const origin = git('remote', 'get-url', '--all', 'origin');
    if (!official.test(origin) || git('config', '--local', '--null', '--get-all', 'remote.origin.url') !== origin + '\0') return null;
    const head = git('rev-parse', '--verify', 'HEAD^{commit}');
    const main = git('show-ref', '--verify', '--hash', 'refs/remotes/origin/main');
    if (![head, main].every(id => /^[a-f0-9]{40}$/.test(id))) return null;
    if (head !== main) git('merge-base', '--is-ancestor', head, main);

    // A clean status can hide files marked assume-unchanged or skip-worktree.
    const files = git('ls-files', '-v', '-z').split('\0');
    if (!files.includes('H vite.config.mts') || !files.includes('H src/renderer/index.html') ||
        files.some(file => file && !file.startsWith('H '))) return null;
    if (git('status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignore-submodules=none')) return null;
    return git('rev-parse', '--verify', 'HEAD') === head ? head : null;
  } catch {
    return null;
  }
}
