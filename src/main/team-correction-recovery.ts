import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import type { CorrectionRecovery, RecoverTeamCorrection, TeamAgentBase } from '../shared/team-agent-setup';
import type { TeamResultTarget } from '../shared/team-result-adoption';
import { validManagerId as uuid } from '../shared/team-manager-check-validation';
import { reviewBaseMessages } from '../shared/team-review-base';
import { readTeamCheckoutHead, stillAtTeamCheckout } from './team-agent-checkout';
import { correctionStage, inspectCorrection, prepareCorrectionStage, sameInspection,
  type CorrectionStage, type InspectedCorrection } from './team-correction-local';
import { hasLocalReviewCommit, reviewCheckoutPath } from './team-joint-checkout';
import { COMMIT, jointHash } from './team-joint-files';
import type { TeamMemberDevice } from './team-member-device';
import type { TeamRemoteClient } from './team-remote-client';
import { stageKey } from './team-review-base-local';

interface Local {
  remote: Pick<TeamRemoteClient, 'workspace' | 'checkoutSession' | 'teamAgentBase' | 'checkResultAdoption'>
    & Partial<Pick<TeamRemoteClient, 'inspectMemberCorrection' | 'shareMemberCorrection' | 'currentOwnerCopy' | 'sessionGuard'>>;
  device: Pick<TeamMemberDevice, 'checkout' | 'setCheckout' | 'deviceId'>;
  db: Database.Database;
  appData: string;
  pickFolder(): Promise<string | null>;
  requireIdle(input: RecoverTeamCorrection, memberId: string): void;
  importApproved(target: TeamResultTarget, verified: InspectedCorrection, source: string,
    selected?: { head: string; current(): boolean }): Promise<string>;
}

type Choice = {
  id: string;
  key: string;
  source: string;
  selectedHead: string | null;
  picked?: { head: string; stamp: string };
  current(): boolean;
  expires: number;
  verified: InspectedCorrection;
  stage: CorrectionStage;
};

const { changed, denied, missing } = reviewBaseMessages;

function identity(path: string | null) {
  if (!path) return null;
  try {
    const stat = lstatSync(path, { bigint: true });
    return jointHash([path, String(stat.dev), String(stat.ino), String(stat.birthtimeNs)]);
  } catch { return 'absent'; }
}

// A picked root with a different HEAD may only supply an existing commit. Reject
// linked object stores and other managed folders, even if they contain that SHA.
function sourceStamp(path: string, appData: string, selected: string | null) {
  try {
    const inside = (parent: string, child: string) => {
      const part = relative(parent, child);
      return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
    };
    const root = realpathSync.native(path), home = realpathSync.native(appData);
    if (inside(root, home) || (path !== selected && inside(home, root))) return null;
    const git = join(root, '.git'), objects = join(git, 'objects');
    const entries = [root, git, objects].map(dir => {
      const stat = lstatSync(dir, { bigint: true });
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error(missing);
      return [dir, String(stat.dev), String(stat.ino), String(stat.birthtimeNs)];
    });
    if (lstatSync(join(git, 'commondir'), { throwIfNoEntry: false }) ||
        lstatSync(join(objects, 'info'), { throwIfNoEntry: false })?.isSymbolicLink() ||
        lstatSync(join(objects, 'info', 'alternates'), { throwIfNoEntry: false })) return null;
    return jointHash(entries);
  } catch { return null; }
}

/** Rebuild an approved correction for its owner or an explicitly named recipient, even if the card is archived
 * or its previous checkout was moved. Neither the picker nor a server response may set a folder.
 * Only one explicit confirmation for the reviewed private copy may change the device binding. */
export class TeamCorrectionRecovery {
  private readonly choices = new Map<string, Choice>();
  private readonly active = new Set<string>();

  constructor(private readonly local: Local) {}

  async handle(input: RecoverTeamCorrection): Promise<CorrectionRecovery | null> {
    if (!input || typeof input !== 'object') throw Error(changed);
    for (const [slot, choice] of this.choices) if (choice.expires < Date.now()) this.choices.delete(slot);
    const { workspaceId, projectId, expectedMemberId, transferId, commit, expectedRevision } = input;
    if (![workspaceId, projectId, expectedMemberId, transferId].every(uuid) || typeof commit !== 'string' ||
      !COMMIT.test(commit) || (input.grantId !== undefined && !uuid(input.grantId)) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 2 ||
      (input.action === 'prepare' ? typeof input.pickPrevious !== 'boolean'
        : input.action !== 'use' || !uuid(input.choiceId) || input.confirmed !== true)) throw Error(changed);
    const slot = jointHash([workspaceId, projectId, expectedMemberId]);
    if (this.active.has(slot)) throw Error(changed);
    this.active.add(slot);
    try {
      return await this.run(slot, input);
    } finally { this.active.delete(slot); }
  }

  private async run(slot: string, input: RecoverTeamCorrection): Promise<CorrectionRecovery | null> {
    const { remote, device, db, appData } = this.local;
    const { workspaceId, projectId, expectedMemberId: memberId, transferId, commit, expectedRevision } = input;
    const scope = { workspaceId, projectId, expectedMemberId: memberId };
    const previous = this.choices.get(slot);
    if (input.action === 'prepare') this.choices.delete(slot);
    else if (!previous || previous.id !== input.choiceId || !previous.current()) throw Error(changed);
    const { grantId } = input;
    if (previous && input.action === 'use' && previous.verified.grantId !== grantId) throw Error(changed);
    const session = await remote.checkoutSession(workspaceId);
    if (session.memberId !== memberId) throw Error(denied);
    const deviceId = device.deviceId(), selected = device.checkout(workspaceId, projectId, memberId);
    const sameSession = remote.sessionGuard?.(workspaceId);
    const original = identity(selected);
    const current = () => sameSession?.() !== false && device.deviceId() === deviceId &&
      device.checkout(workspaceId, projectId, memberId) === selected && identity(selected) === original;
    const key = stageKey({ workspaceId, projectId, memberId }, deviceId, session.fingerprint, commit, expectedRevision);
    const authorize = async (): Promise<TeamAgentBase> => {
      const workspace = await remote.workspace(workspaceId, session);
      const project = workspace.projects.find(item => item.id === projectId);
      if (workspace.member.id !== memberId || workspace.member.revokedAt ||
        (grantId ? !workspace.ownerCorrectionPickup || workspace.member.role === 'owner' : workspace.member.role !== 'owner') ||
        !(workspace.memberCorrections || project?.memberCorrections) || !project?.canReadCode || !project.canStartAgent || project.archived) throw Error(denied);
      const base = await remote.teamAgentBase(scope, memberId);
      if (base.kind !== 'commit' || !base.corrected || base.repositoryRequired ||
        base.commit !== commit || base.revision !== expectedRevision ||
        (grantId ? base.canManage || base.correctionSource : !base.canManage || base.correctionSource?.transferId !== transferId))
        throw Error(changed);
      await remote.checkoutSession(workspaceId, session);
      if (!current()) throw Error(changed);
      return base;
    };
    const base = await authorize();
    const released = async (): Promise<InspectedCorrection> => {
      if (!grantId || !remote.currentOwnerCopy) throw Error(denied);
      const result = await remote.currentOwnerCopy(scope);
      if (!result || result.grantId !== grantId || result.receipt.manifest.transferId !== transferId ||
        result.correction.expectedRevision + 1 !== expectedRevision || result.correction.headCommit !== commit) throw Error(denied);
      return result;
    };
    const { cardId, runId, baseCommit } = grantId ? (await released()).receipt.manifest : base.correctionSource!;
    const target = { ...scope, transferId, cardId };
    const inspect = async () => {
      const result = grantId ? await released() : await inspectCorrection(remote, target, memberId);
      const { manifest, decision } = result.receipt;
      if (decision !== 'adopted' || manifest.cardId !== cardId || manifest.runId !== runId || manifest.headCommit !== commit ||
        manifest.baseCommit !== baseCommit || result.correction.expectedRevision + 1 !== expectedRevision ||
        !manifest.changedPaths.length || !current()) throw Error(changed);
      return result;
    };
    // The folder being replaced can differ from the picked source. A commit
    // in the former leaves the folder identity intact and cancels this choice.
    const readSelection = () => selected && original !== 'absent'
      ? readTeamCheckoutHead(selected).catch(() => null) : null;
    const selectedHead = input.action === 'use' ? previous!.selectedHead
      : input.pickPrevious ? await readSelection() : null;
    let picked = input.action === 'use' ? previous!.picked : undefined;
    const sourceCurrent = (source: string) => current() && (!picked ||
      (!!grantId && sourceStamp(source, appData, selected) === picked.stamp));
    const assertSource = (source: string) => {
      if (!sourceCurrent(source)) throw Error(changed);
      if (!stillAtTeamCheckout(source, picked?.head ?? baseCommit)) throw Error(missing);
      if (selectedHead && selected !== source && (!selected || !stillAtTeamCheckout(selected, selectedHead)))
        throw Error(changed);
    };
    if (input.action === 'prepare') {
      if (!current()) throw Error(changed);
      const source = input.pickPrevious ? await this.local.pickFolder() : selected;
      if (!source && input.pickPrevious) return null;
      if (!current()) throw Error(changed);
      if (!source) throw Error(missing);
      // The OS dialog can outlive a team session. Recheck the named grant before inspecting a picked root.
      await remote.checkoutSession(workspaceId, session);
      const reviewed = input.pickPrevious && grantId ? await inspect() : undefined;
      const head = await readTeamCheckoutHead(source).catch(() => null);
      if (!head) throw Error(missing);
      if (head !== baseCommit) {
        if (!input.pickPrevious || !grantId || reviewed?.grantId !== grantId || head === commit) throw Error(missing);
        if (selected === source && selectedHead !== head) throw Error(changed);
        const stamp = sourceStamp(source, appData, selected);
        if (!stamp || !await hasLocalReviewCommit(source, baseCommit)) throw Error(missing);
        picked = { head, stamp };
      }
      assertSource(source);
      const verified = reviewed ?? await inspect();
      // After a restart a complete, verified local copy may outlive the review import.
      const reviewPath = async () => {
        await remote.checkoutSession(workspaceId, session);
        if (!sourceCurrent(source)) throw Error(changed);
        return picked
          ? this.local.importApproved(target, verified, source, { head, current: () => sourceCurrent(source) })
          : this.local.importApproved(target, verified, source);
      };
      const { stage } = await prepareCorrectionStage(db, appData, {
        workspaceId, projectId, memberId, fingerprint: session.fingerprint, deviceId, transferId, cardId, runId,
        path: source, head, reviewPath, ...verified.correction,
      });
      const id = randomUUID();
      await authorize();
      if (!sameInspection(verified, await inspect())) throw Error(changed);
      assertSource(source);
      const files = verified.receipt.manifest.changedPaths;
      // Only a short-lived preview is kept. The durable copy has its own receipt.
      while (this.choices.size >= 24) this.choices.delete(this.choices.keys().next().value!);
      this.choices.set(slot, { id, key, source, selectedHead, ...(picked && { picked }), current, verified, stage, expires: Date.now() + 15 * 60_000 });
      return { step: 'review', choiceId: id, baseCommit, commit, revision: expectedRevision,
        sourceName: basename(source), ...(picked && { sourceHead: head }), files: files.slice(0, 8), fileCount: files.length };
    }
    const choice = previous!;
    if (choice.key !== key || !choice.current() || !sameInspection(choice.verified, await inspect())) throw Error(changed);
    this.local.requireIdle(input, memberId);
    const saved = () => {
      if (choice.expires < Date.now() || this.choices.get(slot) !== choice || !choice.current() ||
        JSON.stringify(correctionStage(db, key, commit)) !== JSON.stringify(choice.stage))
        throw Error(changed);
    };
    saved();
    const directory = await reviewCheckoutPath(appData, choice.stage.checkout);
    const latest = await authorize();
    if (!grantId) {
      const proof = await remote.checkResultAdoption({ ...target, runId });
      if (!proof?.accepted || proof.baseCommit !== baseCommit || proof.headCommit !== commit ||
        proof.revision + 1 !== expectedRevision) throw Error(changed);
    }
    await remote.checkoutSession(workspaceId, session);
    // A previously unreadable folder can be replaced, but a newly readable
    // HEAD needs another preview. A missing folder reappearing also fails current().
    if (!selectedHead && selected !== choice.source && await readSelection()) throw Error(changed);
    // Even a fully prepared copy is not authority to switch after a revocation.
    if (grantId) {
      if (!sameInspection(choice.verified, await inspect())) throw Error(denied);
      await remote.checkoutSession(workspaceId, session);
    }
    if (picked && (!sourceCurrent(choice.source) || !await hasLocalReviewCommit(choice.source, baseCommit))) throw Error(changed);
    // The final authorization request may have outlived a local edit, even with HEAD unchanged.
    if (await reviewCheckoutPath(appData, choice.stage.checkout) !== directory) throw Error(changed);
    assertSource(choice.source);
    if (!stillAtTeamCheckout(directory, commit)) throw Error(changed);
    db.transaction(() => {
      saved();
      this.local.requireIdle(input, memberId);
      device.setCheckout(workspaceId, projectId, memberId, directory);
      db.prepare('DELETE FROM local_correction_stages WHERE id = ?').run(key);
    }).immediate();
    this.choices.delete(slot);
    return { step: 'active', setup: { ...latest, checkoutPath: directory, localCommit: commit, ready: true } };
  }
}
