import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { TeamAgentScope } from '../shared/team-agent-setup';
import { checkedTeamCardRelease, checkedTeamCardReleaseResult, TEAM_RELEASE_ANSWERS, TEAM_RELEASE_CHANGED, TEAM_RELEASE_DENIED, TEAM_RELEASE_UNSUPPORTED,
  TEAM_RENEWAL_CHECKOUT, type TeamCardRelease, type TeamCardReleaseResult } from '../shared/team-card-releases';
import { stillAtTeamCheckout } from './team-agent-checkout';
import { correctionObjectTarget } from './team-joint-checkout';
import { disjointPaths, portableTreePath } from './team-joint-files';
import type { TeamMemberDevice } from './team-member-device';
import type { TeamRemoteClient } from './team-remote-client';
import { gitOptions, localGitEnvironment } from './worktree-inspection';

type Remote = Pick<TeamRemoteClient, 'workspace' | 'teamAgentBase' | 'checkoutSession' | 'sessionGuard' | 'releaseTeamCards'>;
type Session = Awaited<ReturnType<Remote['checkoutSession']>>;
type Basis = NonNullable<TeamCardReleaseResult['renewal']>;
type Choice = {
  scope: Required<TeamAgentScope>; folder: string; device: string; expectedRevision: number; active: () => boolean;
  stamp: string; approving?: boolean;
  review?: { actor: Session; directory: string; basis: Basis; token: string };
};

// A folder can be replaced under the same name while the connection check is pending.
function checkoutStamp(folder: string) {
  try {
    const root = realpathSync.native(folder);
    const id = (path: string) => {
      const file = lstatSync(path, { bigint: true });
      if (!file.isDirectory() && !file.isFile()) throw Error();
      return [file.dev, file.ino, file.birthtimeNs, file.isFile() ? file.ctimeNs : ''].join('/');
    };
    return JSON.stringify([root, id(root), id(join(root, '.git'))]);
  } catch { return null; }
}

/** Git can report a clean status while entries are hidden, sparse or no longer readable.
 * The team copy can be shallow, but it must have the complete current index and file contents. */
function cleanCopy(folder: string, commit: string, paths: string[]) {
  const stop = Date.now() + 10_000;
  const git = (args: string[], input?: string) => {
    const timeout = stop - Date.now();
    if (timeout <= 0) throw Error();
    const reply = spawnSync('git', [...gitOptions, ...args], { cwd: folder, env: localGitEnvironment(),
      input, windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' });
    if (reply.error || reply.status !== 0 || reply.stderr.trim()) throw Error();
    return reply.stdout;
  };
  try {
    if (!stillAtTeamCheckout(folder, commit)) return false;
    const keys = git(['config', '--list', '--name-only', '-z']).split('\0');
    if (keys.some(key => /^filter\.(?!lfs\.)|^core\.worktree$/.test(key)) ||
        (keys.includes('core.sparsecheckout') && git(['config', '--type=bool', '--get', 'core.sparseCheckout']).trim() !== 'false')) return false;
    const index = git(['ls-files', '-v', '--stage', '-z', '--sparse']).split('\0');
    if (index.pop() !== '') return false;
    const files = new Map<string, string>();
    for (const row of index) {
      const item = /^H 100(?:644|755) ([0-9a-f]+) 0\t(.+)$/u.exec(row);
      if (!item || item[1]!.length !== commit.length || !portableTreePath(item[2]!)) return false;
      files.set(item[2]!, item[1]!);
    }
    if (files.size !== index.length || !disjointPaths([...files.keys()])) return false;
    const ids = [...new Set(files.values())];
    if (git(['cat-file', '--batch-check=%(objectname) %(objecttype)'], ids.join('\n') + '\n') !==
        ids.map(id => id + ' blob\n').join('')) return false;
    const root = realpathSync.native(folder);
    for (const path of paths) {
      const file = join(root, path);
      if (!files.has(path) || !lstatSync(file).isFile() || relative(root, realpathSync.native(file)) !== path.split('/').join(sep)) return false;
    }
    // Hash only the listed files, without -w. This also detects a same-size edit with unchanged index timestamps.
    if (git(['hash-object', '--stdin-paths'], paths.join('\n') + '\n').trim().split(/\r?\n/).join('\n') !==
        paths.map(path => files.get(path)).join('\n')) return false;
    const status = git(['-c', 'core.untrackedCache=false', 'status', '--porcelain=v2', '--branch', '--no-ahead-behind',
      '--untracked-files=all', '--no-renames', '--ignore-submodules=none', '-z']).split('\0');
    return status.pop() === '' && status.includes('# branch.oid ' + commit) && status.every(line => line.startsWith('# '));
  } catch { return false; }
}

/** The renderer only gets a local handle. A server token by itself is never evidence of a reviewed local copy. */
export class LocalTeamInputRenewals {
  private readonly choices = new Map<string, Choice>();
  constructor(private readonly remote: Remote, private readonly device: Pick<TeamMemberDevice, 'checkout' | 'deviceId'>,
    private readonly changingSession: () => boolean) {}

  checkoutChanged(scope: Required<TeamAgentScope>) {
    for (const [key, choice] of this.choices) if (scope.workspaceId === choice.scope.workspaceId &&
      scope.projectId === choice.scope.projectId && scope.expectedMemberId === choice.scope.expectedMemberId) this.choices.delete(key);
  }

  async release(value: TeamCardRelease): Promise<TeamCardReleaseResult> {
    const input = checkedTeamCardRelease(value);
    const { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, cardIds, renewal } = input;
    const edge = (child: string) => JSON.stringify([workspaceId, projectId, expectedMemberId, cardId, child]);
    if (!renewal) {
      if (!input.released) for (const child of cardIds) this.choices.delete(edge(child));
      return this.remote.releaseTeamCards(input);
    }
    const key = edge(cardIds[0]!), scope = { workspaceId, projectId, expectedMemberId };
    const selected = () => this.device.checkout(workspaceId, projectId, expectedMemberId);
    if (renewal.action === 'inspect') {
      this.choices.delete(key);
      const active = this.remote.sessionGuard(workspaceId), folder = selected();
      if (!active || this.changingSession()) throw Error(TEAM_RELEASE_DENIED);
      const stamp = folder && checkoutStamp(folder);
      if (!folder || !stamp) throw Error(TEAM_RENEWAL_CHECKOUT);
      if (this.choices.size >= 64) this.choices.delete(this.choices.keys().next().value!);
      this.choices.set(key, { scope, folder, stamp, device: this.device.deviceId(), active, expectedRevision });
    }
    const choice = this.choices.get(key), review = choice?.review;
    if (!choice || choice.approving || choice.expectedRevision !== expectedRevision ||
      (renewal.action === 'approve' && (!review || review.token !== renewal.token))) throw Error(TEAM_RELEASE_CHANGED);
    if (review) choice.approving = true;
    const current = () => this.choices.get(key) === choice && choice.active() && !this.changingSession() &&
      this.device.deviceId() === choice.device && selected() === choice.folder && checkoutStamp(choice.folder) === choice.stamp;
    const remove = () => { if (this.choices.get(key) === choice) this.choices.delete(key); };
    let submitted = false, invalid = false;
    try {
      if (!current()) throw Error(TEAM_RELEASE_CHANGED);
      const actor = await this.remote.checkoutSession(workspaceId, review?.actor);
      if (!current() || actor.memberId !== expectedMemberId) throw Error(TEAM_RELEASE_DENIED);
      const { member, projects } = await this.remote.workspace(workspaceId, actor);
      const project = projects.find(row => row.id === projectId);
      if (!current() || member.id !== actor.memberId || member.workspaceId !== workspaceId || member.role !== 'owner' ||
          member.revokedAt || member.codePaused || member.planningOnly || !project?.canReadCode || !project.canAcceptPlan || project.archived)
        throw Error(TEAM_RELEASE_DENIED);
      const base = await this.remote.teamAgentBase(scope, actor.memberId);
      if (!current() || !base.canManage || base.kind !== 'commit' || !base.commit || !base.corrected || base.repositoryRequired ||
          (review && (review.basis.revision !== base.revision || review.basis.commit !== base.commit))) throw Error(TEAM_RELEASE_CHANGED);
      const directory = await correctionObjectTarget(choice.folder, base.commit).catch(() => null);
      if (!directory || review && review.directory !== directory) throw Error(TEAM_RENEWAL_CHECKOUT);
      if (!current()) throw Error(TEAM_RELEASE_CHANGED);
      if (review) {
        // The connection read and a tailnet probe can both outlive the local choice.
        // Recheck synchronously next to dispatch, without repeating Git twice in the same tick.
        let checked = false;
        const beforeSend = () => {
          if (!current() || invalid) return false;
          if (!checked) {
            invalid = !cleanCopy(choice.folder, review.basis.commit, review.basis.paths);
            checked = true;
            queueMicrotask(() => { checked = false; });
          }
          submitted = !invalid && current();
          return submitted;
        };
        const answer = await this.remote.releaseTeamCards({ ...input, renewal: { action: 'approve', token: review.basis.token } }, actor, beforeSend);
        if (!submitted || !current()) throw Error(TEAM_RELEASE_CHANGED);
        remove();
        return answer;
      }
      const answer = checkedTeamCardReleaseResult(await this.remote.releaseTeamCards(input, actor, current), input);
      const basis = answer.renewal!;
      if (!current() || basis.commit !== base.commit || basis.revision !== base.revision) throw Error(TEAM_RELEASE_CHANGED);
      if (directory !== await correctionObjectTarget(choice.folder, basis.commit).catch(() => null) ||
          !cleanCopy(choice.folder, basis.commit, basis.paths)) throw Error(TEAM_RENEWAL_CHECKOUT);
      if (!current()) throw Error(TEAM_RELEASE_CHANGED);
      const token = randomBytes(32).toString('hex');
      choice.review = { actor, directory, basis, token };
      return { ...answer, renewal: { ...basis, paths: [...basis.paths], token } };
    } catch (error) {
      // An uncertain answer may be retried with the identical proof, never with a new one.
      if (!submitted || invalid || !current() || error instanceof Error && (error.name === 'TeamRemoteAccessDeniedError' ||
          TEAM_RELEASE_ANSWERS.includes(error.message) || error.message === TEAM_RELEASE_UNSUPPORTED || error.message === TEAM_RELEASE_DENIED)) remove();
      if (invalid) throw Error(TEAM_RENEWAL_CHECKOUT);
      throw error;
    } finally { choice.approving = false; }
  }
}
