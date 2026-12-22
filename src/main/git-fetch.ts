import { execFile } from 'node:child_process';
import type { GitFetchProblem, GitFetchState } from '../shared/git-defaults';
import { checkedOutRef, defaultsOf, enabledFetches, fetchStateOf, git, repositoryOf, saveFetchState, type Repository } from './git-defaults';
import type { StudioStore } from './store';
import { gitEnvironment, gitOptions } from './worktree-inspection';

const TIMEOUT_MS = 90_000;
const LONGEST_WAIT_MS = 6 * 60 * 60_000;
const running = new Map<string, Promise<GitFetchState>>();

const config = (root: string, key: string) => { try { return git(root, 'config', '--get', key); } catch { return ''; } };

/** The remote behind the base branch. With several remotes and no hint, nobody is asked for data by guesswork. */
function remoteOf(store: StudioStore, repository: Repository): string | null {
  const remotes = git(repository.root, 'remote').split('\n').filter(Boolean);
  const ref = defaultsOf(store, repository.id).baseRef ?? checkedOutRef(repository.root) ?? '';
  const tracked = remotes.filter(name => ref.startsWith(`refs/remotes/${name}/`)).sort((a, b) => b.length - a.length)[0];
  if (tracked) return tracked;
  const upstream = ref.startsWith('refs/heads/') ? config(repository.root, `branch.${ref.slice(11)}.remote`) : '';
  return remotes.find(name => name === upstream) ?? remotes.find(name => name === 'origin') ?? (remotes.length === 1 ? remotes[0]! : null);
}

/** Works in the background, so nothing may open a window or wait for an answer. */
function environment(root: string): NodeJS.ProcessEnv {
  const own = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^GIT_(?:SSH|SSL_|PROXY)/i.test(key)));
  const ownSsh = own.GIT_SSH || own.GIT_SSH_COMMAND || config(root, 'core.sshCommand');
  return { ...gitEnvironment(), ...own, ...(ownSsh ? {} : { GIT_SSH_COMMAND: 'ssh -oBatchMode=yes' }),
    GIT_ALLOW_PROTOCOL: 'file:git:http:https:ssh', GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never', LC_ALL: 'C', LANGUAGE: '' };
}

/** Git's own message can contain addresses and credentials, so only its meaning is kept. */
export function fetchProblem(message: string): GitFetchProblem {
  if (/repository .*not found|not found.*repository|does not appear to be a git repository|error: 404/i.test(message)) return 'missing';
  if (/could not read (?:username|password)|authentication failed|permission denied|terminal prompts disabled|host key verification failed|error: 40[13]/i.test(message)) return 'sign-in';
  if (/could not resolve|connection (?:refused|timed out|reset|closed)|network is unreachable|could ?n.t connect|failed to connect|timed out|unable to access/i.test(message)) return 'offline';
  return 'failed';
}

function run(repository: Repository, remote: string): Promise<GitFetchProblem | null> {
  // The explicit target keeps every local branch and tag untouched, whatever the repository has configured.
  const args = [...gitOptions, '-c', 'credential.interactive=false', 'fetch', '--quiet', '--no-tags', '--no-prune', '--no-write-fetch-head', '--no-recurse-submodules',
    '--refmap=', '--', remote, `+refs/heads/*:refs/remotes/${remote}/*`];
  return new Promise(resolve => execFile('git', args, { cwd: repository.root, env: environment(repository.root), encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024, windowsHide: true },
    (error, _stdout, stderr) => resolve(error ? error.killed ? 'offline' : fetchProblem(stderr) : null)));
}

function nextAt(minutes: number, before: GitFetchState, failed: boolean, now: number): string {
  const usual = minutes * 60_000;
  const last = before.problem && before.nextAt && before.lastAttemptAt ? Date.parse(before.nextAt) - Date.parse(before.lastAttemptAt) : usual;
  return new Date(now + (failed ? Math.min(LONGEST_WAIT_MS, Math.max(usual, last) * 2) : usual)).toISOString();
}

/** Reads new commits of the remote into its remote branches. Never merges, switches or changes a file. */
export function fetchRemote(store: StudioStore, projectId: string, now = new Date()): Promise<GitFetchState> {
  const repository = repositoryOf(store.project(projectId).path);
  const active = running.get(repository.id);
  if (active) return active;
  const attempt = (async () => {
    const remote = remoteOf(store, repository);
    const problem = remote ? await run(repository, remote) : 'no-remote';
    const before = fetchStateOf(store, repository.id), { autoFetch, fetchMinutes } = defaultsOf(store, repository.id), time = now.toISOString();
    const state: GitFetchState = { remote, lastSuccessAt: problem ? before.lastSuccessAt : time, lastAttemptAt: time, problem,
      nextAt: autoFetch ? nextAt(fetchMinutes, before, problem !== null, now.getTime()) : null };
    saveFetchState(store, repository.id, state);
    return state;
  })().finally(() => running.delete(repository.id));
  running.set(repository.id, attempt);
  return attempt;
}

/** Looks once a minute for repositories whose time has come. Runs only while the app is open. */
export class GitFetchSchedule {
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private busy = false;
  /** Repositories without a project right now. Looking for them starts Git once per project. */
  private readonly absent = new Map<string, number>();

  constructor(private readonly store: StudioStore, private readonly fetch: typeof fetchRemote = fetchRemote) {}

  start(): void {
    this.timer ??= setInterval(() => void this.tick(), 60_000);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(now = new Date()): Promise<void> {
    if (this.stopped || this.busy) return;
    this.busy = true;
    try {
      const due = new Set(enabledFetches(this.store).filter(id => {
        const next = fetchStateOf(this.store, id).nextAt;
        return (this.absent.get(id) ?? 0) <= now.getTime() && (!next || Date.parse(next) <= now.getTime());
      }));
      if (!due.size) return;
      for (const project of this.store.projects()) {
        let id: string;
        try { id = repositoryOf(project.path).id; } catch { continue; }
        if (!due.delete(id)) continue;
        this.absent.delete(id);
        try { await this.fetch(this.store, project.id, now); } catch { /* The next minute tries again. */ }
        if (this.stopped || !due.size) return;
      }
      for (const id of due) this.absent.set(id, now.getTime() + 60 * 60_000);
    } finally { this.busy = false; }
  }
}
