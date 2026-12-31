import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, readFileSync } from 'node:fs';
import type { GitUploadProblem, GitUploadTarget, GitUploadView } from '../shared/git-upload';
import { checkedOutRef, commitOf, findRepository, git, readSetting, repositoryOf, SlowGit, unlessSlow, writeSetting, type Repository } from './git-defaults';
import { fetchCheckout, fetchProblem, remoteOf, talk } from './git-fetch';
import { settingsOf } from './git-settings';
import { repositoryKey } from './git-worktree';
import type { StudioStore } from './store';
import { disabledHooks, gitEnvironment, gitOptions } from './worktree-inspection';

export const UPLOAD_MOVED = 'The upload target changed since it was shown.';
const NOTHING_CHOSEN = 'This folder has no single place to upload to.';
const LOOK_MS = 5_000;
/** Pictures and models take their time on a slow line. */
const TIMEOUT_MS = 15 * 60_000;
const FIRST_WAIT_MS = 60_000, LONGEST_WAIT_MS = 60 * 60_000;
const MAX_COMMITS = 20_000, MAX_SPANS = 500;
/** Whatever else is wrong needs a person, and trying again changes nothing about it. */
const passing: (GitUploadProblem | null)[] = ['offline', 'failed'];

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const lines = (output: string) => output.split('\n').filter(Boolean);

/** One adoption: where the branch stood before and after it. */
type Span = [before: string, after: string];
interface Saved {
  on: boolean;
  root: string;
  /** The address and the branch that the person agreed to. */
  place: string | null;
  /** Adopted here and not seen on the remote yet. */
  spans: Span[];
  /** The last adoption in a project of this device that is already among them. */
  seen: [at: string, id: number];
  problem: GitUploadProblem | null;
  own: number;
  wait: number;
  nextAt: string | null;
  lastSuccessAt: string | null;
}
const fresh: Saved = { on: false, root: '', place: null, spans: [], seen: ['', 0], problem: null, own: 0, wait: 0, nextAt: null, lastSuccessAt: null };
const PREFIX = 'git_upload:';

interface Target extends GitUploadTarget { remote: string; ref: string; url: string }

/** What people call the address, and where a browser would find it. Never with the name or password that can stand in it. */
export function publicAddress(url: string): { address: string; web: string | null } {
  const plain = (host: string, path: string) => `${host}/${path.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '')}`;
  const full = /^([a-z][a-z+.-]*):\/\/(?:[^/@]*@)?([^/]+)\/(.*)$/i.exec(url), scheme = full?.[1]!.toLowerCase();
  const short = full || /^[a-z]:[\\/]/i.test(url) ? null : /^(?:[^/@:]+@)?([^/:]+):(.+)$/.exec(url);
  const [host, path] = full && scheme !== 'file' ? [full[2]!, full[3]!] : short ? [short[1]!, short[2]!] : [];
  if (!host || !path) return { address: url, web: null };
  // The same repository is reached both ways only where that is known.
  const web = scheme === 'https' || (short || scheme === 'ssh') && /^(?:github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)$/i.test(host);
  return { address: plain(host, path), web: web ? `https://${host}/${path.replace(/^\/+/, '')}` : null };
}

/** Exactly where `git push` of this folder would go. Never a guess between several places. */
function targetOf(repository: Repository): Target | null {
  const { root } = repository, head = checkedOutRef(root);
  if (!head?.startsWith('refs/heads/')) return null;
  const name = head.slice(11), settings = settingsOf(root);
  const remote = settings.get(`branch.${name}.pushRemote`) || settings.get('remote.pushDefault') || remoteOf(repository, head, settings);
  if (!remote || !settings.remotes.includes(remote)) return null;
  const valuesOf = (key: string) => settings.all.flatMap(([found, value]) => found === `remote.${remote}.${key}` ? [value] : []), own = valuesOf('pushurl');
  let [url, another] = own.length ? own : valuesOf('url');
  // Git may put another beginning before the address, and an empty one takes back those before it.
  if (another !== undefined || !url || settings.all.some(([key, value]) => key.startsWith('url.') && url!.startsWith(value)))
    try { [url, another] = lines(git(root, 'remote', 'get-url', '--push', '--all', '--', remote)); } catch (error) { return unlessSlow(error, null); }
  if (!url || another) return null;
  const followed = settings.get(`branch.${name}.remote`) === remote ? settings.get(`branch.${name}.merge`) : '';
  const ref = followed.startsWith('refs/heads/') ? followed : head;
  return { place: sha([url, ref, head]), address: publicAddress(url).address, branch: ref.slice(11), remote, ref, url };
}

/** Git's own message can contain addresses and credentials, so only its meaning is kept. */
export function uploadProblem(message: string): GitUploadProblem {
  if (/! \[rejected\]/.test(message)) return 'behind';
  if (/\bGH001\b|file size limit|pack exceeds maximum/i.test(message)) return 'large';
  if (/! \[remote rejected\]|\bGH0\d\d\b/.test(message)) return 'refused';
  if (/permission to .* denied to|write access to repository not granted|error: 403/i.test(message)) return 'denied';
  const problem = fetchProblem(message);
  return problem === 'no-remote' ? 'missing' : problem;
}

/** The check of the project before a push. Its code can come from anybody who works on the project. Git LFS uses the same place only for its own files. */
function pushCheck(root: string): 'none' | 'lfs' | 'own' {
  // Without the usual options, which leave out every check.
  const found = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-path', 'hooks/pre-push'], { cwd: root, env: gitEnvironment(), encoding: 'utf8', timeout: 10_000, windowsHide: true });
  if ((found.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') throw new SlowGit();
  const file = found.stdout?.trim();
  if (found.status !== 0 || !file) return 'own';
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'none' : 'own'; }
  if (process.platform !== 'win32') try { accessSync(file, constants.X_OK); } catch { return 'none'; }
  const steps = text.split(/\r?\n/).filter(line => line.trim() && !line.startsWith('#'));
  return steps.length > 0 && steps.at(-1) === 'git lfs pre-push "$@"'
    && steps.slice(0, -1).every(line => /^command -v git-lfs >\/dev\/null 2>&1 \|\| \{ (?:printf|echo) >&2 (?:"[^"`$]*"\s*)+; exit 2; \}$/.test(line)) ? 'lfs' : 'own';
}

interface Plan { /** Nothing without a reason to upload. */ commit: string | null; /** Commits that nobody adopted and that would go along. */ own: number }
/** What may go up. Commits that only join two states belong to what they join. */
function planOf(root: string, remote: string, spans: readonly Span[]): Plan & { head: string | null } {
  const head = commitOf(root, 'HEAD');
  if (!head) return { commit: null, own: 0, head };
  const missing = new Map(lines(git(root, 'rev-list', '--parents', `--max-count=${MAX_COMMITS}`, head, '--not', `--remotes=${remote}`)).map(line => {
    const [commit, ...parents] = line.split(' ');
    return [commit!, parents] as const;
  }));
  if (!missing.size) return { commit: null, own: 0, head };
  const from = (start: string, without = new Set<string>()) => {
    const found = new Set<string>(), open = [start];
    for (let commit = open.pop(); commit; commit = open.pop()) if (missing.has(commit) && !found.has(commit) && !without.has(commit)) { found.add(commit); open.push(...missing.get(commit)!); }
    return found;
  };
  const adopted = new Set(spans.filter(([, after]) => missing.has(after)).flatMap(([before, after]) => [...from(after, from(before))]));
  const foreign = (tip: string) => [...from(tip)].filter(commit => !adopted.has(commit) && missing.get(commit)!.length < 2).length;
  const all = missing.size < MAX_COMMITS ? foreign(head) : missing.size, last = [...spans].reverse().find(([, after]) => missing.has(after))?.[1];
  if (all && last && !foreign(last) && missing.size < MAX_COMMITS) return { commit: last, own: 0, head };
  // An adoption that is in no branch any more was rewritten, for example by `git pull --rebase`. Nobody can tell its commits from own ones.
  if (all && !last && spans.every(([, after]) => inside(root, after, head))) return { commit: null, own: 0, head };
  return { commit: head, own: all, head };
}
const inside = (root: string, commit: string, head: string) => { try { git(root, 'merge-base', '--is-ancestor', commit, head); return true; } catch (error) { return unlessSlow(error, false); } };

type Push = (repository: Repository, target: { remote: string; ref: string }, commit: string, options: { automatic: boolean; check: 'none' | 'lfs' | 'own'; stopped: AbortSignal }) => Promise<GitUploadProblem | 'ended' | null>;
/** One commit to one branch, and only forwards. Without a plus sign and without any force the remote refuses everything else. */
const push: Push = async (repository, { remote, ref }, commit, { automatic, check, stopped }) => {
  const none = gitOptions.indexOf(disabledHooks), options = check === 'none' ? gitOptions : gitOptions.filter((_, index) => index !== none && index !== none - 1);
  const { code, message, early, withheld } = await talk(repository, [...options, '-c', `remote.${remote}.mirror=false`, 'push', '--no-follow-tags', '--no-signed', '--recurse-submodules=no', '--no-progress',
    '--', remote, `${commit}:${ref}`], { automatic, timeout: TIMEOUT_MS, stopped });
  if (code === 0) return null;
  if (early) return early === 'ended' ? early : 'offline';
  if (check === 'own' && /failed to push some refs/.test(message) && !/rejected\]/.test(message)) return 'check-failed';
  const problem = uploadProblem(message);
  return problem === 'sign-in' && withheld ? 'program' : problem;
};
const ask = async (url: string) => (await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(8_000) })).status;

interface Work { done: Promise<void>; stop: AbortController }

/**
 * Brings adopted work to the remote of its project folder, once the person switched that on. Everything about it stays on this device.
 * It uploads nothing but what was adopted, never by force, and stops with a reason as soon as something needs a person.
 */
export class GitUploads {
  private readonly working = new Map<string, Work>();
  /** The app waits for every question, so a Git that does not answer is left alone until then. */
  private readonly quiet = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(private readonly store: StudioStore, private readonly changed: (repositoryId: string) => void, private readonly given: { push?: Push; ask?: (url: string) => Promise<number> } = {}) {}

  private read(id: string): Saved { return { ...fresh, ...readSetting(this.store, PREFIX + id) as Partial<Saved> | null }; }
  private save(id: string, change: Partial<Saved>): Saved {
    const next = { ...this.read(id), ...change };
    // The app may have been closed while Git was still waiting for the network.
    if (this.store.db.open) writeSetting(this.store, PREFIX + id, next);
    return next;
  }

  /** Adoptions in projects of this device, whichever way they happened. The queue writes them down, and nothing has to tell this class. */
  private collect({ id, commonDir }: Repository): Saved {
    const state = this.read(id), [at, last] = state.seen;
    const rows = this.store.db.prepare(`SELECT id, target_head AS before, source_head AS after, updated_at AS at FROM integration_items
      WHERE repository_key = ? AND state = 'integrated' AND (updated_at > ? OR updated_at = ? AND id > ?) ORDER BY updated_at, id`)
      .all(repositoryKey(commonDir), at, at, last) as { id: number; before: string; after: string; at: string }[];
    if (!rows.length) return state;
    const newest = rows.at(-1)!;
    // Due at once, and still due if the app closes right now.
    return this.save(id, { spans: rows.reduce((spans, { before, after }) => joined(spans, [before, after]), state.spans), seen: [newest.at, newest.id], ...state.on && { nextAt: newest.at } });
  }

  /** For what no queue knows: an adoption in the folder of a team project, and one that was taken back. What the queue knows came before it. */
  note(path: string, before: string, after: string): void {
    const repository = repositoryOf(path), state = this.collect(repository);
    this.save(repository.id, { root: repository.root, spans: joined(state.spans, [before, after]), ...state.on && { nextAt: new Date().toISOString() } });
    if (state.on) this.begin(repository, { automatic: true });
  }

  async view(path: string, look = false): Promise<GitUploadView> { return this.viewOf(repositoryOf(path), look); }
  private async viewOf(repository: Repository, look = false): Promise<GitUploadView> {
    const { id } = repository, target = targetOf(repository), busy = this.working.has(id);
    let state = this.collect(repository);
    // Somebody may have uploaded it another way in the meantime.
    if (!busy && target && (state.spans.length || state.problem) && !planOf(repository.root, target.remote, state.spans).commit) state = this.save(id, settled);
    const open = look && target ? { open: await this.open(target.url) } : {};
    const moved = state.on && !busy && target?.place !== state.place;
    return { repositoryId: id, on: state.on, target: target && { place: target.place, address: target.address, branch: target.branch }, ...open, busy: busy || this.working.has(id),
      problem: moved ? 'moved' : state.problem, own: moved ? 0 : state.own, waiting: state.spans.length > 0, lastSuccessAt: state.lastSuccessAt, nextAt: state.nextAt };
  }

  /** For a line that stands above every page. Most projects do not upload anything, and nobody waits for Git there. */
  async news(path: string | null): Promise<GitUploadView | null> {
    // A team member can plan before choosing a checkout on this device.
    if (!path) return null;
    const repository = findRepository(path);
    return repository && this.read(repository.id).on ? this.viewOf(repository) : null;
  }

  /** Whether everybody can read it there without a name. Nothing about the person or the project goes along but its address. */
  private async open(url: string): Promise<boolean | null> {
    const { web } = publicAddress(url);
    if (!web) return null;
    try {
      const status = await (this.given.ask ?? ask)(`${web}/info/refs?service=git-upload-pack`);
      return status === 200 ? true : [401, 403, 404].includes(status) ? false : null;
    } catch { return null; }
  }

  /** `place` is what the person saw when they agreed. */
  async set(path: string, on: boolean, place?: string): Promise<GitUploadView> {
    const repository = repositoryOf(path), { id, root } = repository;
    if (!on) {
      this.working.get(id)?.stop.abort();
      await this.working.get(id)?.done;
      this.save(id, { on: false, problem: null, own: 0, nextAt: null, wait: 0 });
      this.changed(id);
      return this.viewOf(repository);
    }
    const target = targetOf(repository);
    if (!target) throw new Error(NOTHING_CHOSEN);
    if (target.place !== place) throw new Error(UPLOAD_MOVED);
    this.save(id, { on: true, root, place, problem: null, own: 0, wait: 0, nextAt: new Date().toISOString() });
    return this.upload(path);
  }

  /** The click of a person. `own` also takes along what nobody adopted. */
  async upload(path: string, own = false): Promise<GitUploadView> {
    const repository = repositoryOf(path);
    await this.working.get(repository.id)?.done;
    if (this.read(repository.id).on) await this.begin(repository, { automatic: false, own });
    return this.viewOf(repository);
  }

  /** Until nothing is on its way any more. */
  async settled(path: string): Promise<void> { await this.working.get(repositoryOf(path).id)?.done; }

  private begin(repository: Repository, how: { automatic: boolean; own?: boolean; now?: Date }): Promise<void> {
    const { id } = repository, active = this.working.get(id);
    // What comes in the meantime is still in the list afterwards.
    if (active || this.stopped) return active?.done ?? Promise.resolve();
    const stop = new AbortController();
    const done = (async () => {
      try { while (await this.attempt(repository, how, stop.signal)) { /* Something was adopted meanwhile. */ } }
      catch { this.fail(id, 'failed', how.now); }
      finally { this.working.delete(id); if (!this.stopped) this.changed(id); }
    })();
    this.working.set(id, { done, stop });
    this.changed(id);
    return done;
  }

  private fail(id: string, problem: GitUploadProblem, now = new Date(), own = 0): false {
    const wait = passing.includes(problem) ? Math.min(LONGEST_WAIT_MS, this.read(id).wait * 2 || FIRST_WAIT_MS) : 0;
    this.save(id, { problem, own, wait, nextAt: wait ? new Date(now.getTime() + wait).toISOString() : null });
    return false;
  }

  /** Says whether there is more to do right away. */
  private async attempt(repository: Repository, { automatic, own = false, now = new Date() }: { automatic: boolean; own?: boolean; now?: Date }, stopped: AbortSignal): Promise<boolean> {
    // One turn later, so that nobody waits for Git who only wanted to say that something was adopted.
    await new Promise(resolve => setImmediate(resolve));
    const { id, root } = repository, state = this.collect(repository), target = targetOf(repository);
    if (stopped.aborted || !state.on) return false;
    if (!state.spans.length && !state.problem) { this.save(id, settled); return false; }
    if (!target || target.place !== state.place) return this.fail(id, 'moved', now);
    let plan = planOf(root, target.remote, state.spans);
    if (plan.own && !own) {
      // The remote may already have them, and only this folder does not know.
      await fetchCheckout(root, automatic);
      if (stopped.aborted) return false;
      plan = planOf(root, target.remote, state.spans);
      if (plan.own) return this.fail(id, 'own-commits', now, plan.own);
    }
    const commit = own ? plan.commit && plan.head : plan.commit;
    if (commit) {
      const check = pushCheck(root);
      if (check === 'own' && automatic) return this.fail(id, 'check', now);
      const problem = await (this.given.push ?? push)(repository, target, commit, { automatic, check, stopped });
      if (problem === 'ended') return false;
      if (problem) return this.fail(id, problem, now);
    }
    const known = new Set(state.spans.map(([, after]) => after)), left = this.read(id).spans.filter(([, after]) => !known.has(after));
    this.save(id, { ...settled, spans: left, ...commit && { lastSuccessAt: new Date().toISOString() } });
    return left.length > 0;
  }

  start(): void {
    this.timer ??= setInterval(() => void this.tick(), LOOK_MS);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const { stop } of this.working.values()) stop.abort();
  }

  /** New adoptions, and what did not work before and may work now. Runs only while the app is open. */
  async tick(now = new Date()): Promise<void> {
    if (this.stopped || !this.store.db.open) return;
    const keys = this.store.db.prepare(`SELECT key FROM settings WHERE key GLOB '${PREFIX}*' ORDER BY key`).pluck().all() as string[];
    await Promise.all(keys.map(async key => {
      const id = key.slice(PREFIX.length), { on, root } = this.read(id);
      if (!on || this.working.has(id) || (this.quiet.get(id) ?? 0) > now.getTime()) return;
      let repository: Repository;
      // A folder that is gone may come back, for example on another drive.
      try { repository = repositoryOf(root); }
      catch (error) { if (error instanceof SlowGit) this.quiet.set(id, now.getTime() + FIRST_WAIT_MS); return; }
      if (repository.id !== id) return;
      const { nextAt } = this.collect(repository);
      if (nextAt && Date.parse(nextAt) <= now.getTime()) await this.begin(repository, { automatic: true, now });
    }));
  }
}

/** Adoptions one after another are one. */
function joined(spans: readonly Span[], [before, after]: Span): Span[] {
  const last = spans.at(-1);
  return last?.[1] === before ? [...spans.slice(0, -1), [last[0], after]] : [...spans, [before, after] as Span].slice(-MAX_SPANS);
}
const settled: Partial<Saved> = { spans: [], problem: null, own: 0, wait: 0, nextAt: null };
