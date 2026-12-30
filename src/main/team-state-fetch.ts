import { execFile } from 'node:child_process';
import type { TeamAgentScope, TeamAgentSetup, TeamStateFollow } from '../shared/team-agent-setup';
import { reviewBaseMessages } from '../shared/team-review-base';
import { heldMemberRuns, heldReviews, heldStarts } from './device-runs';
import { checkedOutRef, commitOf, readSetting, repositoryOf, writeSetting } from './git-defaults';
import { linkedFolders } from './linked-folders';
import type { StudioStore } from './store';
import { stillAtTeamCheckout } from './team-agent-checkout';
import type { TeamAgentSetupService } from './team-agent-setup-service';
import { gitEnvironment, gitOptions } from './worktree-inspection';

const LOOK_MS = 60_000, LONGEST_WAIT_MS = 60 * 60_000;
const PREFIX = 'team_state_fetch:';

type Stays = NonNullable<TeamStateFollow['stays']>;
interface AdvanceGuard {
  head: string;
  recheck(): Promise<boolean>;
  blocked(): Stays | null;
}

/** Git without the network and without a time limit, because a checkout must not end halfway. */
const run = (cwd: string, ...args: string[]) => new Promise<{ code: number; output: string }>(resolve => {
  execFile('git', [...gitOptions, '-c', 'core.quotePath=false', ...args], { cwd, env: gitEnvironment(), encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
    (error, output) => resolve({ code: error ? typeof error.code === 'number' ? error.code : -1 : 0, output }));
});

/** Moves the branch and the files of a folder on to a commit that Git already has there. Only forwards, and only if nothing of the person is in the way. */
export async function goForward(path: string, commit: string, guard?: AdvanceGuard): Promise<Stays | null> {
  const { root, id } = repositoryOf(path);
  const branch = checkedOutRef(root), head = guard?.head ?? 'HEAD';
  if (!branch?.startsWith('refs/heads/')) return 'own';
  if ((await run(root, 'merge-base', '--is-ancestor', commit, head)).code === 0) return null;
  if ((await run(root, 'merge-base', '--is-ancestor', head, commit)).code !== 0) return 'own';
  // Such files need a program of the person, for example Git LFS with a sign-in. Without it only a stand-in would lie there.
  for (const state of [head, commit]) if ((await run(root, 'grep', '-q', 'filter=', state, '--', ':(glob)**/.gitattributes')).code !== 1) return 'filter';
  const diff = await run(root, 'diff', '--name-only', '--no-renames', '-z', head, commit);
  if (diff.code !== 0) return 'changes';
  // The team may have accepted a correction while Git inspected the ordinary update.
  if (guard && !await guard.recheck()) return 'changes';
  const status = await run(root, 'status', '--porcelain=v2', '--branch', '--no-ahead-behind', '--untracked-files=all', '-z');
  const rows = status.output.split('\0').filter(Boolean);
  if (status.code !== 0 || rows.some(row => !row.startsWith('# '))) return 'changes';
  if (!rows.includes('# branch.head ' + branch.slice('refs/heads/'.length))) return 'own';
  if (guard && !rows.includes('# branch.oid ' + head)) return 'changes';
  // No await between checking the original checkout, device and session and starting Git.
  try {
    const now = repositoryOf(path);
    if (now.id !== id || now.root !== root || linkedFolders(root, { coming: diff.output.split('\0').filter(Boolean) }).size) return 'changes';
  } catch { return 'changes'; }
  if (guard) {
    const blocked = guard.blocked();
    if (blocked) return blocked;
    if (!stillAtTeamCheckout(path, head)) return 'changes';
  }
  const { code } = await run(root, 'merge', '--quiet', '--ff-only', '--no-overwrite-ignore', '--no-autostash', commit);
  return code === 0 && commitOf(root, 'HEAD') === commit ? null : 'changes';
}

/** Whether an agent of this device works in this team project, or in another project with the same repository. */
export function agentWorksIn(store: StudioStore, projectId: string, repositoryId: string): boolean {
  if (heldMemberRuns(store.db).some(held => held.projectId === projectId)) return true;
  const running = store.db.prepare("SELECT DISTINCT project_id FROM sessions WHERE state = 'running'").pluck().all() as string[];
  return [...new Set([...running, ...heldStarts(store.db).map(held => held.projectId), ...heldReviews(store.db).map(held => held.projectId)])].some(id => {
    if (id === projectId) return true;
    try { return repositoryOf(store.project(id).path).id === repositoryId; } catch { return false; }
  });
}

// A correction belongs in a separate copy. Named repositories have their own selection and update path.
const separate = (setup: TeamAgentSetup) => setup.corrected || setup.repositoryRequired || !!setup.repositoryName || !!setup.choiceId;
const places = ({ revision, commit, checkoutPath, localCommit }: TeamAgentSetup) => JSON.stringify([revision, commit, checkoutPath, localCommit]);
interface Saved { on: boolean; commit: string | null; problem: string | null; wait: number; nextAt: string | null }
const idle: Omit<Saved, 'on'> = { commit: null, problem: null, wait: 0, nextAt: null };
type Service = Pick<TeamAgentSetupService, 'read' | 'fetchShared'> & Partial<Pick<TeamAgentSetupService, 'followGuard'>>;

/** Gets a new shared state by itself for everybody who switched that on, on this device and in one project. It never changes anything that is not saved yet. */
export class TeamStateFetch {
  private readonly working = new Map<string, Promise<TeamAgentSetup>>();
  /** Why a folder stayed where it is, and for which two commits. The next minute finds out again. */
  private readonly stays = new Map<string, { why: Stays; at: string }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(private readonly store: StudioStore, private readonly service: Service,
    private readonly busy: (projectId: string, path: string) => boolean = (projectId, path) => agentWorksIn(store, projectId, repositoryOf(path).id)) {}

  private key({ workspaceId, projectId, expectedMemberId }: TeamAgentScope): string | null {
    return expectedMemberId ? PREFIX + [workspaceId, projectId, expectedMemberId].join(':') : null;
  }
  private read(key: string): Saved { return { on: false, ...idle, ...readSetting(this.store, key) as Partial<Saved> | null }; }
  private save(key: string, change: Partial<Saved>): void { if (this.store.db.open) writeSetting(this.store, key, { ...this.read(key), ...change }); }

  /** What the window learns about it, for a folder that has something to get. */
  private shown(key: string, setup: TeamAgentSetup): TeamAgentSetup {
    if (separate(setup) || setup.kind !== 'commit' || !this.store.db.open) return setup;
    const { on, problem } = this.read(key), stays = this.stays.get(key);
    return { ...setup, follow: { on, ...on && !setup.ready && problem && { problem }, ...on && setup.ready && stays?.at === places(setup) && { stays: stays.why } } };
  }

  async set(scope: TeamAgentScope, on: boolean): Promise<TeamAgentSetup> {
    const key = this.key(scope), setup = await this.service.read(scope);
    if (!key) return setup;
    this.save(key, { on, ...idle });
    return this.after(scope, setup);
  }

  /** Goes on from what was just read about the project. Without the switch it only says that there is one. */
  async after(scope: TeamAgentScope, setup: TeamAgentSetup, now = new Date(), again = false): Promise<TeamAgentSetup> {
    const key = this.key(scope), { commit, checkoutPath, localCommit } = setup;
    if (!key || separate(setup) || setup.kind !== 'commit' || !commit || !checkoutPath || !localCommit) return setup;
    const saved = this.read(key);
    if (!saved.on || localCommit === commit || !setup.ready && !setup.canFetch) return this.shown(key, setup);
    const active = this.working.get(key);
    if (active) return active.then(next => this.shown(key, next));
    // A window asks every few seconds, and nothing is different by then.
    if (setup.ready ? !again && this.stays.get(key)?.at === places(setup) : saved.commit === commit && saved.nextAt && Date.parse(saved.nextAt) > now.getTime()) return this.shown(key, setup);
    const work = this.bring(key, scope, setup, now).finally(() => this.working.delete(key));
    this.working.set(key, work);
    return this.shown(key, await work);
  }

  private async bring(key: string, scope: TeamAgentScope, setup: TeamAgentSetup, now: Date): Promise<TeamAgentSetup> {
    const { commit } = setup;
    if (!scope.expectedMemberId || !setup.checkoutPath || this.stopped) return setup;
    const current = this.service.followGuard?.(scope, setup.checkoutPath);
    const matches = (value: TeamAgentSetup) => value.kind === 'commit' && !separate(value) && value.ready && places(value) === places(setup);
    let next = setup;
    if (!next.ready) {
      try { next = await this.service.fetchShared(scope, true); this.save(key, idle); }
      catch (reason) {
        const before = this.read(key), wait = Math.min(LONGEST_WAIT_MS, before.commit === commit && before.wait * 2 || LOOK_MS);
        this.save(key, { commit, problem: reason instanceof Error ? reason.message : String(reason), wait, nextAt: new Date(now.getTime() + wait).toISOString() });
        return setup;
      }
    }
    const { checkoutPath: path, localCommit } = next;
    const enabled = () => !this.stopped && this.store.db.open && this.read(key).on;
    if (!matches(next) || !path || !next.commit || !localCommit || localCommit === next.commit || !enabled()) return next;
    const blocked = (): Stays | null => {
      if (!enabled()) return 'changes';
      if (this.busy(scope.projectId, path)) return 'agent';
      if (current?.() === false) throw Error(reviewBaseMessages.changed);
      return null;
    };
    const why = blocked() ?? await goForward(path, next.commit, {
      head: localCommit, blocked,
      recheck: async () => {
        next = await this.service.read(scope);
        return enabled() && matches(next);
      },
    });
    if (!matches(next) || !enabled()) return next;
    if (why) { this.stays.set(key, { why, at: places(next) }); return next; }
    this.stays.delete(key);
    return { ...next, localCommit: commitOf(path, 'HEAD') ?? localCommit };
  }

  start(): void {
    this.timer ??= setInterval(() => void this.tick(), LOOK_MS);
    this.timer.unref?.();
  }
  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Without a window that shows the project. Runs only while the app is open. */
  async tick(now = new Date()): Promise<void> {
    if (this.stopped || !this.store.db.open) return;
    const keys = this.store.db.prepare(`SELECT key FROM settings WHERE key GLOB '${PREFIX}*' ORDER BY key`).pluck().all() as string[];
    for (const key of keys) {
      if (this.stopped || !this.read(key).on) continue;
      const [workspaceId, projectId, expectedMemberId] = key.slice(PREFIX.length).split(':') as [string, string, string], scope = { workspaceId, projectId, expectedMemberId };
      // Signed out, offline or no longer a member: the next minute asks again.
      try { await this.after(scope, await this.service.read(scope), now, true); } catch { /* Nothing to say without a window. */ }
    }
  }
}
