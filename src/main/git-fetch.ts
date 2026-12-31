import { spawn, type ChildProcess } from 'node:child_process';
import type { GitFetchProblem, GitFetchState } from '../shared/git-defaults';
import { checkedOutRef, defaultsOf, enabledFetches, fetchStateOf, git, repositoryOf, saveFetchState, SlowGit, type Repository } from './git-defaults';
import { fetchEnvironment } from './git-fetch-environment';
import { settingsOf } from './git-settings';
import { letGoOnceStopped } from './stopped-output';
import type { StudioStore } from './store';
import { gitOptions } from './worktree-inspection';

const TIMEOUT_MS = 90_000;
const LONGEST_WAIT_MS = 6 * 60 * 60_000;
const running = new Map<string, Promise<GitFetchState>>();
const processes = new Set<{ end: () => void }>();

/** The remote behind this branch. With several remotes and no hint, nobody is asked for data by guesswork. */
export function remoteOf({ root }: Repository, ref = checkedOutRef(root) ?? '', settings = settingsOf(root)): string | null {
  const { remotes } = settings, tracked = remotes.filter(name => ref.startsWith(`refs/remotes/${name}/`)).sort((a, b) => b.length - a.length)[0];
  if (tracked) return tracked;
  const upstream = ref.startsWith('refs/heads/') ? settings.get(`branch.${ref.slice(11)}.remote`) : '';
  return remotes.find(name => name === upstream) ?? remotes.find(name => name === 'origin') ?? (remotes.length === 1 ? remotes[0]! : null);
}

/** Git's own message can contain addresses and credentials, so only its meaning is kept. */
export function fetchProblem(message: string): GitFetchProblem {
  if (/repository .*not found|not found.*repository|does not appear to be a git repository|error: 404/i.test(message)) return 'missing';
  if (/transport '[^']*' not allowed/i.test(message)) return 'program';
  if (/could not read (?:username|password)|unable to get password from user|authentication failed|permission denied|terminal prompts disabled|host key verification failed|error: 40[13]/i.test(message)) return 'sign-in';
  if (/could not resolve|connection (?:refused|timed out|reset|closed)|network is unreachable|could ?n.t connect|failed to connect|timed out|unable to access/i.test(message)) return 'offline';
  return 'failed';
}

/** Git starts ssh and its helpers as processes of their own. Ending only Git would leave them waiting. */
function endTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
  else try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
}

/** `ended`: the app closed or somebody stopped it. `late`: no answer in time. Null is the end of Git itself. */
export interface GitTalk { code: number | null; message: string; early: 'ended' | 'late' | null; withheld: boolean }

/** Git with the network, in a process of its own that never asks anything. What Git said can contain addresses and credentials. */
export function talk(repository: Repository, args: string[], { automatic, timeout, stopped }: { automatic: boolean; timeout: number; stopped?: AbortSignal }): Promise<GitTalk> {
  const { env, withheld } = fetchEnvironment(repository.root, automatic);
  return new Promise(resolve => {
    // A group of its own outside Windows, so that it can be ended as a whole.
    const child = spawn('git', args, { cwd: repository.root, env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
    let message = '', early: GitTalk['early'] = null;
    const release = letGoOnceStopped(child, () => early !== null);
    const stop = (reason: 'ended' | 'late') => { early ??= reason; endTree(child); release(); };
    const entry = { end: () => stop('ended') }, limit = setTimeout(() => stop('late'), timeout);
    const finish = (code: number | null) => {
      clearTimeout(limit); processes.delete(entry); stopped?.removeEventListener('abort', entry.end);
      resolve({ code, message, early, withheld });
    };
    processes.add(entry);
    stopped?.addEventListener('abort', entry.end);
    if (stopped?.aborted) entry.end();
    child.stderr.setEncoding('utf8').on('data', (text: string) => { if (message.length < 64 * 1024) message += text; });
    child.on('error', () => finish(null)).on('close', finish);
  });
}

type Outcome = GitFetchProblem | 'ended' | null;
async function run(repository: Repository, remote: string, automatic: boolean): Promise<Outcome> {
  // The explicit target keeps every local branch and tag untouched, whatever the repository has configured.
  const { code, message, early, withheld } = await talk(repository, [...gitOptions, 'fetch', '--quiet', '--no-tags', '--no-prune', '--no-write-fetch-head', '--no-recurse-submodules',
    '--refmap=', '--', remote, `+refs/heads/*:refs/remotes/${remote}/*`], { automatic, timeout: TIMEOUT_MS });
  if (code === 0) return null;
  const problem = early === 'ended' ? early : early ? 'offline' : fetchProblem(message);
  return problem === 'sign-in' && withheld ? 'program' : problem;
}

function nextAt(minutes: number, before: GitFetchState, failed: boolean, now: number): string {
  const usual = minutes * 60_000;
  const last = before.problem && before.nextAt && before.lastAttemptAt ? Date.parse(before.nextAt) - Date.parse(before.lastAttemptAt) : usual;
  return new Date(now + (failed ? Math.min(LONGEST_WAIT_MS, Math.max(usual, last) * 2) : usual)).toISOString();
}

/** Reads new commits of the remote into its remote branches. Never merges, switches or changes a file. */
export function fetchRemote(store: StudioStore, projectId: string, now = new Date(), automatic = false): Promise<GitFetchState> {
  const repository = repositoryOf(store.project(projectId).path);
  const active = running.get(repository.id);
  if (active) return active;
  const attempt = (async () => {
    const remote = remoteOf(repository, defaultsOf(store, repository.id).baseRef ?? undefined);
    const problem = remote ? await run(repository, remote, automatic) : 'no-remote';
    if (problem === 'ended') return fetchStateOf(store, repository.id);
    const before = fetchStateOf(store, repository.id), { autoFetch, fetchMinutes } = defaultsOf(store, repository.id), time = now.toISOString();
    const state: GitFetchState = { remote, lastSuccessAt: problem ? before.lastSuccessAt : time, lastAttemptAt: time, problem,
      nextAt: autoFetch ? nextAt(fetchMinutes, before, problem !== null, now.getTime()) : null };
    saveFetchState(store, repository.id, state);
    return state;
  })().finally(() => running.delete(repository.id));
  running.set(repository.id, attempt);
  return attempt;
}

/** The same for a folder that is only the copy of a team project. Nothing is saved or repeated here. */
export async function fetchCheckout(path: string, automatic = false): Promise<GitFetchProblem | null> {
  const repository = repositoryOf(path), remote = remoteOf(repository);
  await running.get(repository.id)?.catch(() => undefined);
  const problem = remote ? await run(repository, remote, automatic) : 'no-remote';
  return problem === 'ended' ? 'failed' : problem;
}

/** Whether the remote of this folder has the commit, as far as this device knows without asking it. Null without a remote. */
export function uploadedCommit(path: string, commit: string): boolean | null {
  try {
    const repository = repositoryOf(path), remote = remoteOf(repository);
    return remote ? git(repository.root, 'for-each-ref', '--count=1', `--contains=${commit}`, '--format=%(refname)', `refs/remotes/${remote}/`) !== '' : null;
  } catch { return null; }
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
    for (const { end } of processes) end();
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
      let silent = 0;
      for (const project of this.store.projects()) {
        let id: string;
        try { id = repositoryOf(project.path).id; }
        catch (error) {
          // One folder may be slow by itself. After a second one Git answers nobody, and the app waits for every question.
          if (error instanceof SlowGit && ++silent > 1) break;
          continue;
        }
        if (!due.delete(id)) continue;
        this.absent.delete(id);
        try { await this.fetch(this.store, project.id, now, true); } catch { /* The next minute tries again. */ }
        if (this.stopped || !due.size) return;
      }
      for (const id of due) this.absent.set(id, now.getTime() + (silent ? 5 : 60) * 60_000);
    } finally { this.busy = false; }
  }
}
