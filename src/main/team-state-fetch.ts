import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import type { TeamAgentScope, TeamAgentSetup, TeamStateFollow } from '../shared/team-agent-setup';
import { reviewBaseMessages } from '../shared/team-review-base';
import { validManagerId } from '../shared/team-manager-check-validation';
import type { TeamRemoteClient } from './team-remote-client';
import { heldMemberRuns, heldReviews, heldStarts } from './device-runs';
import { checkedOutRef, commitOf, readSetting, repositoryOf, SlowGit, writeSetting } from './git-defaults';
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
    try { return repositoryOf(store.project(id).path).id === repositoryId; } catch (error) { return error instanceof SlowGit; /* Then it may be this one. */ }
  });
}

// Named repositories and unconfirmed folder choices have their own update path.
// A correction can be fetched for future runs, but it never advances the current working tree.
const separate = (setup: TeamAgentSetup) => setup.repositoryRequired || !!setup.repositoryName || !!setup.choiceId;
const places = ({ revision, commit, checkoutPath, localCommit, corrected }: TeamAgentSetup) =>
  JSON.stringify([revision, commit, checkoutPath, localCommit, !!corrected]);
// A failed attempt or an in-flight reply belongs to exactly one version and grant.
const requestId = (setup: TeamAgentSetup) => createHash('sha256').update(JSON.stringify([
  places(setup), setup.kind, !!separate(setup), setup.ready, setup.canManage, !!setup.canFetch, !!setup.correctionReady,
  setup.packetTarget, setup.incomingCorrection?.transferId, setup.incomingCorrection?.grantId,
])).digest('hex');
const validTarget = (value: unknown): value is string => typeof value === 'string' && value.length === 64 && /^[a-f0-9]+$/.test(value);
function folder(setup: TeamAgentSetup) {
  return !separate(setup) && setup.kind === 'commit' && setup.canManage === false && setup.checkoutPath &&
    setup.localCommit && validTarget(setup.packetTarget) ? setup.packetTarget : undefined;
}
function offered(setup: TeamAgentSetup) {
  const packetTarget = folder(setup), source = setup.incomingCorrection;
  if (!packetTarget || setup.corrected !== true || setup.ready !== false || setup.correctionReady || setup.correctionSource ||
      !source?.transferId || !source.runId || !source.cardId || !source.baseCommit ||
      typeof source.grantId !== 'string' || !source.grantId.trim() ||
      !setup.commit || setup.commit === setup.localCommit) return;
  return { packetTarget, grantId: source.grantId };
}
// A manual pickup can carry a grant. Never pass it through to an automatic Git request.
const identity = ({ workspaceId, projectId, expectedMemberId }: TeamAgentScope) => ({ workspaceId, projectId, expectedMemberId });
interface Saved {
  on: boolean; packetConsent?: string | null; packetSelection?: string;
  attempt: string | null; problem: string | null; wait: number; nextAt: string | null;
}
const idle = { attempt: null, problem: null, wait: 0, nextAt: null };
interface Request { id: string; cancelled: boolean; receivedId?: string }
type Service = Pick<TeamAgentSetupService, 'read' | 'fetchShared'> & Partial<Pick<TeamAgentSetupService, 'followGuard' | 'followSession'>>;

/** Verify the current local connection before changing any preference. This makes no request to a server. */
export async function withFollowMember<T>(remote: Pick<TeamRemoteClient, 'sessionGuard' | 'checkoutSession'>,
  scope: TeamAgentScope, change: () => T | Promise<T>): Promise<T> {
  if (!scope || ![scope.workspaceId, scope.projectId, scope.expectedMemberId].every(validManagerId))
    throw Error(reviewBaseMessages.changed);
  const same = remote.sessionGuard(scope.workspaceId);
  const member = await remote.checkoutSession(scope.workspaceId);
  if (member.memberId !== scope.expectedMemberId || same?.() === false) throw Error(reviewBaseMessages.changed);
  const result = await change();
  if (same?.() === false) throw Error(reviewBaseMessages.changed);
  return result;
}

/** Gets a new shared state by itself for everybody who switched that on, on this device and in one project. It never changes anything that is not saved yet. */
export class TeamStateFetch {
  private readonly working = new Map<string, { request: Request; work: Promise<TeamAgentSetup> }>();
  private readonly changing = new Map<string, { target?: string; enabling: boolean; cancelled: boolean }>();
  /** Why a folder stayed where it is, and for which two commits. The next minute finds out again. */
  private readonly stays = new Map<string, { why: Stays; at: string }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(private readonly store: StudioStore, private readonly service: Service,
    private readonly busy: (projectId: string, path: string) => boolean = (projectId, path) => agentWorksIn(store, projectId, repositoryOf(path).id)) {}

  private key({ workspaceId, projectId, expectedMemberId }: TeamAgentScope): string | null {
    return expectedMemberId ? PREFIX + [workspaceId, projectId, expectedMemberId].join(':') : null;
  }
  private read(key: string): Saved {
    const saved = readSetting(this.store, key) as Partial<Saved> | null;
    return { ...idle, ...saved, on: saved?.on === true,
      packetConsent: validTarget(saved?.packetConsent) ? saved.packetConsent : null };
  }
  private save(key: string, change: Partial<Saved>): void { if (this.store.db.open) writeSetting(this.store, key, { ...this.read(key), ...change }); }

  /** A switch away and back can happen between polls. Invalidate a pending opt-in
   * in SQLite too, so a failed outer transaction leaves the original choice intact. */
  checkoutChanged(scope: Required<TeamAgentScope>): void {
    const key = this.key(scope);
    if (!key || !this.store.db.inTransaction) throw Error(reviewBaseMessages.changed);
    if (this.read(key).packetConsent || this.changing.get(key)?.target)
      this.save(key, { packetConsent: null, packetSelection: randomUUID(), ...idle });
  }

  /** What the window learns about it, for a folder that has something to get. */
  private shown(key: string, setup: TeamAgentSetup): TeamAgentSetup {
    if (separate(setup) || setup.kind !== 'commit' || !this.store.db.open) return setup;
    const saved = this.read(key), { on, problem } = saved, stays = this.stays.get(key);
    const packetTarget = folder(setup), packets = !!packetTarget && packetTarget === saved.packetConsent;
    return { ...setup, follow: {
      on, ...packetTarget && { packetTarget, packets },
      ...(on || packets) && !setup.ready && problem && saved.attempt === requestId(setup) && { problem },
      ...on && setup.ready && stays?.at === places(setup) && { stays: stays.why },
    } };
  }

  /** An explicit opt-in can still be waiting for its last check when the team view goes offline. */
  canStopFollowing(scope: Required<TeamAgentScope>): boolean {
    const key = this.key(scope);
    if (!key || this.stopped || !this.store.db.open) return false;
    const saved = this.read(key);
    const pending = this.changing.get(key);
    return saved.on || !!saved.packetConsent || (!!pending?.enabling && !pending.cancelled);
  }

  /** Revoke both choices locally even when the last online team check failed. */
  stopFor(scope: Required<TeamAgentScope>): void {
    const key = this.key(scope);
    if (!key || this.stopped || !this.store.db.open) throw Error(reviewBaseMessages.changed);
    const active = this.working.get(key), pending = this.changing.get(key);
    if (active) active.request.cancelled = true;
    if (pending) pending.cancelled = true;
    this.stays.delete(key);
    const saved = this.read(key);
    if (saved.on || saved.packetConsent) this.save(key, { on: false, packetConsent: null, ...idle });
  }

  async set(input: TeamAgentScope, on: boolean, packets?: boolean, packetTarget?: string): Promise<TeamAgentSetup> {
    const scope = identity(input), key = this.key(scope);
    if (!key) {
      if (packets !== undefined) throw Error(reviewBaseMessages.changed);
      return this.service.read(scope);
    }
    const same = this.service.followSession?.(scope.workspaceId);
    const token = { target: packets ? packetTarget : undefined, enabling: (packets ?? on) === true, cancelled: false }, active = this.working.get(key);
    if (active) active.request.cancelled = true;
    this.changing.set(key, token);
    let setup: TeamAgentSetup;
    try {
      const selection = packets === true && this.store.db.open ? this.read(key).packetSelection : undefined;
      // Stopping a local download must survive an offline server or lost project access.
      // The following read refreshes the UI only. It must not be a condition for revocation.
      if (packets === false && packetTarget === undefined && typeof on === 'boolean' &&
          !this.stopped && this.store.db.open && this.read(key).packetConsent)
        this.save(key, { packetConsent: null, ...idle });
      if (on === false && packets === undefined && packetTarget === undefined && !this.stopped && this.store.db.open &&
          this.changing.get(key) === token && !token.cancelled && same?.() !== false && this.read(key).on)
        this.save(key, { on: false, ...idle });
      setup = await this.service.read(scope);
      if (this.changing.get(key) !== token || token.cancelled || same?.() === false || this.stopped || !this.store.db.open ||
          typeof on !== 'boolean' || (packets !== undefined && typeof packets !== 'boolean') ||
          (packets !== true && packetTarget !== undefined) ||
          (packets === true && (selection !== this.read(key).packetSelection ||
            !validTarget(packetTarget) || packetTarget !== offered(setup)?.packetTarget)))
        throw Error(reviewBaseMessages.changed);
      // A packet toggle never changes a Git setting from another window, or vice versa.
      this.save(key, packets === undefined ? { on, ...idle } : { packetConsent: packets ? packetTarget : null, ...idle });
    } finally {
      if (this.changing.get(key) === token) this.changing.delete(key);
    }
    return (packets ?? on) ? this.after(scope, setup) : this.shown(key, setup);
  }

  /** Goes on from what was just read about the project. Without the switch it only says that there is one. */
  async after(input: TeamAgentScope, setup: TeamAgentSetup, now = new Date(), again = false): Promise<TeamAgentSetup> {
    const scope = identity(input), key = this.key(scope), { commit, checkoutPath, localCommit } = setup;
    if (!key || this.stopped || !this.store.db.open) return setup;
    const changing = this.changing.get(key);
    if (changing?.target && changing.target !== offered(setup)?.packetTarget) changing.cancelled = true;
    const active = this.working.get(key), id = requestId(setup);
    // A concurrent read can see C in the object store before the final grant check returns.
    // It may observe that exact local result, but never completes or reauthorizes the pickup.
    if (active && active.request.id !== id &&
        (active.request.receivedId !== id || setup.incomingCorrection || setup.correctionSource)) active.request.cancelled = true;
    if (separate(setup) || setup.kind !== 'commit' || !commit || !checkoutPath || !localCommit) return setup;
    if (changing) return this.shown(key, setup);
    const saved = this.read(key), target = folder(setup);
    if (saved.packetConsent && target && target !== saved.packetConsent) {
      // A confirmed change of folder ends the former folder's permission.
      this.save(key, { packetConsent: null, ...idle });
    }
    const packet = saved.packetConsent && saved.packetConsent === target ? offered(setup) : undefined;
    const git = saved.on && !setup.correctionReady && (setup.ready ? !setup.corrected : !!setup.canFetch);
    if (localCommit === commit || (!git && !packet) || active?.request.cancelled) return this.shown(key, setup);
    if (active) return this.shown(key, await active.work);
    // A window asks every few seconds, and nothing is different by then.
    if (setup.ready ? !again && this.stays.get(key)?.at === places(setup) : saved.attempt === id && saved.nextAt && Date.parse(saved.nextAt) > now.getTime()) return this.shown(key, setup);
    const request: Request = { id, cancelled: false };
    if (packet) request.receivedId = requestId({ ...setup, ready: true, canFetch: undefined, incomingCorrection: undefined });
    const work = this.bring(key, scope, setup, now, request, git, packet).finally(() => {
      request.cancelled = true;
      this.working.delete(key);
    });
    this.working.set(key, { request, work });
    return this.shown(key, await work);
  }

  private async bring(key: string, scope: TeamAgentScope, setup: TeamAgentSetup, now: Date, request: Request,
    git: boolean, packet: ReturnType<typeof offered>): Promise<TeamAgentSetup> {
    if (!scope.expectedMemberId || !setup.checkoutPath || this.stopped) return setup;
    const same = this.service.followSession?.(scope.workspaceId);
    const live = () => !request.cancelled && !this.stopped && this.store.db.open && same?.() !== false;
    const allowed = () => {
      if (!live()) return false;
      const saved = this.read(key);
      return (!git || saved.on) && (!packet || saved.packetConsent === packet.packetTarget);
    };
    const current = !setup.corrected ? this.service.followGuard?.(scope, setup.checkoutPath) : undefined;
    const matches = (value: TeamAgentSetup) => !setup.corrected && !value.corrected &&
      value.kind === 'commit' && !separate(value) && value.ready && places(value) === places(setup);
    let next = setup;
    if (!next.ready) {
      try {
        next = packet ? await this.service.fetchShared(scope, true, { ...packet, git, current: allowed })
          : await this.service.fetchShared(scope, true);
      } catch (reason) {
        if (!allowed()) throw Error(reviewBaseMessages.changed);
        const before = this.read(key), wait = Math.min(LONGEST_WAIT_MS, before.attempt === request.id && before.wait * 2 || LOOK_MS);
        const text = reason instanceof Error ? reason.message : String(reason);
        const problem = packet && !Object.values(reviewBaseMessages).some(value => value === text)
          ? reviewBaseMessages.unconfirmed : text;
        this.save(key, { attempt: request.id, problem, wait, nextAt: new Date(now.getTime() + wait).toISOString() });
        return setup;
      }
      if (!allowed() || packet && (!next.ready || folder(next) !== packet.packetTarget || places(next) !== places(setup) ||
          next.incomingCorrection && (next.incomingCorrection.grantId !== packet.grantId ||
            next.incomingCorrection.transferId !== setup.incomingCorrection?.transferId))) throw Error(reviewBaseMessages.changed);
      this.save(key, idle);
    }
    const { checkoutPath: path, localCommit } = next;
    const enabled = () => live() && this.read(key).on;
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
      if (this.stopped) return;
      const saved = this.read(key);
      if (!saved.on && !saved.packetConsent) continue;
      const [workspaceId, projectId, expectedMemberId] = key.slice(PREFIX.length).split(':') as [string, string, string], scope = { workspaceId, projectId, expectedMemberId };
      // Signed out, offline or no longer a member: the next minute asks again.
      try { await this.after(scope, await this.service.read(scope), now, true); } catch { /* Nothing to say without a window. */ }
    }
  }
}
