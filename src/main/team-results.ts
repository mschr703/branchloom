import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { CardDiffView, DiffPicture, ExpandCardDiff, ExpandedCardDiff } from '../shared/diff-review';
import type { TakeBackConsent, TakeBackLook, TakeBackTest, TakenBack } from '../shared/take-back';
import type { AdoptedTeamResult, AdoptTeamResult, TeamResultLook, TeamResultTarget, TeamResultTest } from '../shared/team-result-adoption';
import { requireRoleChecks } from './custom-roles';
import { configuredScript, integrationScriptDefinition, setIntegrationTestScript } from './integration-evidence';
import { cardFingerprint, enterMemberResult, finishCard } from './integration-queue';
import { contains, gitIn, type Git } from './project-git';
import { assertProjectCanStart } from './project-pause';
import type { StudioStore } from './store';
import { expandTakeBack, lookAtTakeBack, picturesOfTakeBack, takeBack, testTakeBack } from './take-back';
import type { TakeBackRow } from './taken-back';
import type { TeamMemberDevice } from './team-member-device';
import { installMemberResults, noteOwnDecision, ownResults, RESULT_DENIED, RESULT_GONE, type MemberResult } from './team-member-results';
import type { TeamMemberTransferStore } from './team-member-transfer-store';
import type { TeamRemoteClient } from './team-remote-client';
import { TeamResultAdoption, type LeftResult, type ResultBooks, type ResultStep } from './team-result-adoption';
import { folderOccupied, TAKE_BACK_MOVED } from './without-change';

interface Parts {
  store: StudioStore; remote: TeamRemoteClient; device: TeamMemberDevice; transfers: TeamMemberTransferStore;
  /** The team of a project whose server is this device, after a look at the saved credential of its owner. */
  hostedOwner: (projectId: string) => Promise<{ workspaceId: string } | null>;
  /** A card of a project on this device was finished or opened again. */
  changed: (projectId: string, cardId: string) => void;
  /** The branch of a project went from one commit to the other. */
  adopted: (root: string, before: string, after: string) => void;
}
type Seen<T> = TeamResultTarget & T;

/**
 * What colleagues hand over, in every kind of team. Looking, testing and adopting is the same everywhere. A cloud project asks its server.
 * Where this device is the server, the results lie here already, and the line of cards decides as well and keeps the records.
 */
export class TeamResults {
  private readonly cloud: TeamResultAdoption;
  private readonly own: TeamResultAdoption;

  constructor(private readonly parts: Parts) {
    const { store, remote, device, transfers, adopted } = parts, { db } = store;
    installMemberResults(db);
    const given = { appDataDirectory: store.appDataDirectory, worktreeBase: store.worktreeBase, db, adopted, occupied: (root: string) => folderOccupied(db, root),
      busy: (key: string) => !!db.prepare("SELECT 1 FROM integration_items WHERE repository_key = ? AND state = 'integrating'").get(key) };
    this.cloud = new TeamResultAdoption({ ...given, remote, device });
    this.own = new TeamResultAdoption({ ...given, books: this.books(), remote: {
      checkoutSession: (...input) => remote.checkoutSession(...input),
      sessionGuard: workspaceId => remote.sessionGuard?.(workspaceId),
      workspace: async workspaceId => {
        const projects = db.prepare('SELECT project_id AS id FROM team_projects WHERE workspace_id = ?').all(workspaceId) as { id: string }[];
        if (!projects[0] || (await this.owner(projects[0].id)).workspaceId !== workspaceId) throw new Error(RESULT_DENIED);
        return { member: { id: (await remote.checkoutSession(workspaceId)).memberId, role: 'owner' }, projects } as Awaited<ReturnType<TeamRemoteClient['workspace']>>;
      },
      memberResults: async ({ projectId }) => ownResults(db, transfers, projectId),
      memberResultPackage: async (_, { manifest }) => {
        const found = transfers.bundleForImport(manifest.transferId);
        if (!found) throw new Error(RESULT_GONE);
        return readFileSync(found.path);
      },
      // What came into the project and what left it stands in the records already.
      decideMemberResult: async ({ workspaceId, projectId, transferId }, decision) => {
        const result = ownResults(db, transfers, projectId).find(({ manifest }) => manifest.transferId === transferId);
        if (!result) throw new Error(RESULT_GONE);
        if (decision === 'declined') noteOwnDecision(db, result.manifest, decision, (await remote.checkoutSession(workspaceId)).memberId);
        return { transferId, decision: decision === 'adopted' ? decision : 'declined', decidedAt: new Date().toISOString() };
      },
      // The own runs of the owner stand at the card itself. Nobody has to tell a server where the card goes.
      memberRunForCard: async () => null, checkResultAdoption: gone, board: gone, moveCard: gone, releaseTeamCards: gone,
    }, device: { deviceId: () => device.deviceId(), checkout: (_, projectId) => store.project(projectId).path } });
  }

  private hosts(projectId: string): boolean {
    return !!this.parts.store.db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId);
  }
  private async owner(projectId: string): Promise<{ workspaceId: string }> {
    const owner = await this.parts.hostedOwner(projectId);
    if (!owner) throw new Error(RESULT_DENIED);
    return owner;
  }
  private at = ({ projectId }: { projectId: string }): TeamResultAdoption => this.hosts(projectId) ? this.own : this.cloud;

  list(input: { workspaceId: string; projectId: string; expectedMemberId?: string }): Promise<MemberResult[]> {
    if (!this.hosts(input.projectId)) return this.parts.remote.memberResults(input);
    return this.owner(input.projectId).then(() => ownResults(this.parts.store.db, this.parts.transfers, input.projectId));
  }
  look = (input: Seen<{ view?: CardDiffView }>): Promise<TeamResultLook> => this.at(input).look(input);
  expand = (input: Seen<Omit<ExpandCardDiff, 'cardId'>>): Promise<ExpandedCardDiff> => this.at(input).expand(input);
  pictures = (input: Seen<Omit<ExpandCardDiff, 'cardId'>>): Promise<DiffPicture[]> => this.at(input).pictures(input);
  setScript = (input: TeamResultTarget, script: string): Promise<void> => this.at(input).setScript(input, script);
  test = (input: Seen<{ token: string }>): Promise<TeamResultTest> => this.at(input).test(input);
  stopTest(input: { token: string }): void { this.cloud.stopTest(input); this.own.stopTest(input); }
  adopt = (input: Seen<AdoptTeamResult>): Promise<AdoptedTeamResult> => this.at(input).adopt(input);
  shared = (scope: { workspaceId: string; projectId: string }): Promise<void> => this.at(scope).shared(scope);
  decline = (input: Seen<{ transferId: string }>): Promise<void> => this.at(input).decline(input);
  importApproved = (input: TeamResultTarget, verified: import('./team-correction-local').InspectedCorrection, source: string,
    selected?: { head: string; current(): boolean }) =>
    this.at(input).importApproved(input, verified, source, selected);
  recoverTakeBacks(): void { this.cloud.recoverTakeBacks(); }

  /** Cards of this device leave the project on one way, whoever worked on them. Only the newest result of the card can, so this has to be it. */
  private async mine({ projectId, cardId, transferId, expectedMemberId }: TeamResultTarget): Promise<{ projectId: string; cardId: string } | null> {
    const { store: { db }, remote } = this.parts, { workspaceId } = await this.owner(projectId);
    if (expectedMemberId !== undefined && (await remote.checkoutSession(workspaceId)).memberId !== expectedMemberId) throw new Error(RESULT_DENIED);
    return db.prepare("SELECT 1 FROM integration_items WHERE card_id = ? AND project_id = ? AND state = 'integrated' AND transfer_id = ?").get(cardId, projectId, transferId ?? null) ? { projectId, cardId } : null;
  }
  private async known(input: TeamResultTarget) {
    const mine = await this.mine(input);
    if (!mine) throw new Error(TAKE_BACK_MOVED);
    return mine;
  }
  async lookAtTakeBack(input: Seen<{ view?: CardDiffView }>): Promise<TakeBackLook | null> {
    if (!this.hosts(input.projectId)) return this.cloud.lookAtTakeBack(input);
    const mine = await this.mine(input);
    return mine && lookAtTakeBack(this.parts.store, { ...mine, view: input.view });
  }
  async expandTakeBack(input: Seen<Omit<ExpandCardDiff, 'cardId'>>): Promise<ExpandedCardDiff> {
    return this.hosts(input.projectId) ? expandTakeBack(this.parts.store, { ...input, workspaceId: undefined, ...await this.known(input) }) : this.cloud.expandTakeBack(input);
  }
  async picturesOfTakeBack(input: Seen<Omit<ExpandCardDiff, 'cardId'>>): Promise<DiffPicture[]> {
    return this.hosts(input.projectId) ? picturesOfTakeBack(this.parts.store, { ...input, workspaceId: undefined, ...await this.known(input) }) : this.cloud.picturesOfTakeBack(input);
  }
  async testTakeBack(input: Seen<{ token: string }>): Promise<TakeBackTest> {
    return this.hosts(input.projectId) ? testTakeBack(this.parts.store, { ...await this.known(input), token: input.token }) : this.cloud.testTakeBack(input);
  }
  async takeBack(input: Seen<TakeBackConsent>): Promise<TakenBack> {
    if (!this.hosts(input.projectId)) return this.cloud.takeBack(input);
    const { store, adopted, changed } = this.parts, mine = await this.known(input);
    const done = takeBack(store, { ...input, workspaceId: undefined, ...mine }, { moved: adopted });
    changed(mine.projectId, mine.cardId);
    // Every member reads the state of the card from this device.
    return { ...done, told: true };
  }

  /** The line of cards for a result of a colleague: what it asks for, and what the rest of the app reads there afterwards. */
  private books(): ResultBooks {
    const { store, changed } = this.parts, { db } = store;
    const blocker = ({ projectId, cardId }: TeamResultTarget, { manifest }: MemberResult): string | null => {
      try {
        assertProjectCanStart(store, projectId);
        const card = store.card(cardId);
        if (card.projectId !== projectId || card.archivedAt) return 'The member result card is unavailable for integration.';
        if (db.prepare("SELECT 1 FROM team_member_runs WHERE card_id = ? AND state IN ('reserved', 'dispatching', 'running')").get(cardId)) return 'Another member run is active on this card.';
        if (db.prepare("SELECT 1 FROM team_agent_launches WHERE card_id = ? AND state IN ('pending', 'dispatching')").get(cardId)) return 'A host agent launch is pending on this card.';
        // The own work of the owner on this card waits there. It would lose its place.
        if (db.prepare("SELECT 1 FROM integration_items WHERE card_id = ? AND source_kind = 'local-run' AND state <> 'integrated'").get(cardId)) return 'This card is already in the integration queue.';
        // Whether a required test passed is only known once somebody ran it.
        requireRoleChecks(store, projectId, cardId, manifest.headCommit, true, manifest);
        return null;
      } catch (error) { return (error as Error).message; }
    };
    const enter = ({ projectId, cardId }: TeamResultTarget, { receipt: { manifest }, branch, repositoryKey, token, span: [before, after] }: ResultStep) => enterMemberResult(store, { projectId, cardId, transferId: manifest.transferId,
      manifestSha256: createHash('sha256').update(JSON.stringify(manifest)).digest('hex'), repositoryKey, targetBranch: branch, targetHead: before, sourceHead: after, previewToken: token });
    return {
      stamp: ({ cardId }) => cardFingerprint(store, cardId), blocker,
      script: projectId => configuredScript(store, projectId),
      setScript: (projectId, scriptName) => { setIntegrationTestScript(store, { projectId, scriptName }); },
      out: ({ projectId }, git: Git, target) => (db.prepare("SELECT * FROM take_backs WHERE project_id = ? AND state = 'back' ORDER BY id").all(projectId) as TakeBackRow[])
        .filter(row => contains(git, row.left_after, target)).map(({ id, card_id, undone_after, left_before, left_after, item_json }): LeftResult => ({ id, card_id, left_before, left_after,
          // Joined with the project the result has another commit there than the colleague handed over.
          result_head: db.prepare("SELECT json_extract(manifest_json, '$.headCommit') FROM team_member_result_transfers WHERE transfer_id = ?").pluck().get((JSON.parse(item_json) as { transfer_id: string | null }).transfer_id) as string | undefined ?? undone_after })),
      adopt: (input, step, move) => {
        const { cardId, projectId } = input, { receipt, root, span: [before, after], back, test } = step;
        // The write lock spans the last look, Git and the records, so another window of the app cannot change the card in between.
        const finished = db.transaction(() => {
          const reason = blocker(input, receipt);
          if (reason) throw new Error(reason);
          if (db.prepare("SELECT 1 FROM integration_items WHERE repository_key = ? AND state = 'integrating'").get(step.repositoryKey)) throw new Error('Another card is going into this target branch right now.');
          requireRoleChecks(store, projectId, cardId, receipt.manifest.headCommit, !!test, receipt.manifest);
          const row = enter(input, step), bound = [row.id, cardId, after, before, row.card_fingerprint, row.transfer_id, row.manifest_sha256];
          db.prepare('INSERT INTO integration_reviews (item_id, card_id, source_head, target_head, card_fingerprint, transfer_id, manifest_sha256, reviewed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(...bound, row.updated_at);
          for (const { id } of back) db.prepare("UPDATE take_backs SET state = 'again', next_before = ?, next_after = ?, owner_pid = NULL WHERE id = ?").run(before, after, id);
          move();
          if (test) db.prepare(`INSERT INTO integration_test_runs (item_id, card_id, source_head, target_head, card_fingerprint, transfer_id, manifest_sha256, script_name, script_hash, state, exit_code, output_tail, started_at, ended_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'passed', 0, ?, ?, ?)`).run(...bound, test.script, integrationScriptDefinition(gitIn(root)(['show', `${after}:package.json`]).output, test.script).lifecycleHash, test.output, test.startedAt, test.endedAt);
          return finishCard(store, row);
        }).immediate();
        changed(projectId, cardId);
        return finished ? store.column(store.card(cardId).columnId).name : null;
      },
      arrived: (input, step) => {
        // Newer work of the card stands in the line already, so this only gets a note.
        if (db.prepare("SELECT 1 FROM integration_items WHERE card_id = ? AND state IN ('integrated', 'integrating')").get(input.cardId)) return noteOwnDecision(db, step.receipt.manifest, 'adopted', input.expectedMemberId ?? '');
        db.transaction(() => { finishCard(store, enter(input, step)); }).immediate();
        changed(input.projectId, input.cardId);
      },
    };
  }
}
const gone = () => Promise.reject(new Error(RESULT_GONE));
