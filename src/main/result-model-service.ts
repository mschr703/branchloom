import { draftModelCandidate, studioPathNames, type ModelRequest, type ModelResults, type ModelScope, type StudioBinding,
  type StudioTarget } from '../shared/result-models';
import type { TeamRemoteClient } from './team-remote-client';
import type { StudioStore } from './store';
import type { TeamAgentSetupService } from './team-agent-setup-service';
import { captureStudio, discoverStudios } from './studio-model-bridge';
import { readDraftModel, readProjectModels } from './result-model-files';
import { git, verifiedCardWorktree } from './worktree-inspection';
import { join } from 'node:path';
import { exactRunSave } from './run-saves';

function requireScope(scope: ModelScope) {
  const { projectId, remote } = scope;
  if (!projectId || typeof projectId !== 'string' || (remote !== undefined &&
    (!remote || remote.projectId !== projectId || !remote.workspaceId || !remote.expectedMemberId ||
      typeof remote.workspaceId !== 'string' || typeof remote.expectedMemberId !== 'string'))) throw Error('Project mismatch');
  return JSON.stringify([projectId, remote?.workspaceId, remote?.expectedMemberId]);
}

/** A selected Studio window belongs to exactly one project and device session.
 * Neither a checkout nor an agent response can select a target or supply a program. */
export class ResultModelService {
  private offered?: { key: string; base: string | null; expires: number; choices: StudioTarget[] };
  private selected?: { key: string; base: string | null; target: StudioBinding };
  private reading?: { target: StudioBinding; promise: Promise<ModelResults> };
  private studioSession = new AbortController();

  constructor(private store: Pick<StudioStore, 'project' | 'card' | 'cardWorktree' | 'worktreeBase' | 'db'>,
    private setup: Pick<TeamAgentSetupService, 'localCheckout' | 'ownedWorktree'>,
    private discover = discoverStudios, private capture = captureStudio,
    private enabled: () => boolean = () => false, private team?: Pick<TeamRemoteClient, 'board'>) {}

  clearStudio() {
    this.studioSession.abort();
    this.studioSession = new AbortController();
    this.selected = this.offered = this.reading = undefined;
  }

  private requireEnabled(signal: AbortSignal) {
    if (!this.enabled() || signal.aborted) throw Error('Studio extension unavailable');
  }

  private async checkout(scope: ModelScope) {
    if (!scope.remote) return this.store.project(scope.projectId).path;
    const { checkoutPath, actor } = await this.setup.localCheckout(scope.remote);
    if (actor.memberId !== scope.remote.expectedMemberId) throw Error('Account changed');
    return checkoutPath;
  }

  async list(scope: ModelScope) {
    const key = requireScope(scope);
    const { signal } = this.studioSession;
    this.requireEnabled(signal);
    this.offered = undefined;
    const base = await this.checkout(scope);
    this.requireEnabled(signal);
    const choices = await this.discover(signal);
    if (base !== await this.checkout(scope)) throw Error('Source changed');
    this.requireEnabled(signal);
    this.offered = { key, base, choices, expires: Date.now() + 60_000 };
    return choices;
  }

  private async verifyCard({ projectId, remote }: ModelScope, cardId?: string) {
    if (cardId === undefined) return;
    if (!cardId || typeof cardId !== 'string' || cardId.length > 128) throw Error('Invalid card');
    if (remote) {
      // Only public scope and card identity go to the board. The object path stays local.
      const board = await this.team?.board({ workspaceId: remote.workspaceId, projectId,
        expectedMemberId: remote.expectedMemberId, focusCardId: cardId });
      if (!board?.cards.some(card => card.id === cardId)) throw Error('Card unavailable');
    } else {
      const card = this.store.card(cardId);
      if (card.id !== cardId || card.archivedAt || card.projectId !== projectId) throw Error('Card unavailable');
    }
  }

  private async draftRoot(input: ModelRequest, base: string | null) {
    if (!input.draft) return base;
    const { cardId, runId, file } = input.draft;
    if (file !== undefined && (!draftModelCandidate(file) || !runId || typeof runId !== 'string')) throw Error('Invalid draft file');
    if (!cardId || typeof cardId !== 'string') throw Error('Missing card');
    if (input.remote) {
      if (!runId || typeof runId !== 'string') throw Error('Missing run');
      const target = { ...input.remote, cardId, runId };
      const path = file === undefined ? await this.setup.ownedWorktree(target, this.store.worktreeBase)
        : await this.setup.ownedWorktree(target, this.store.worktreeBase, file);
      if (!path) throw Error('Run unavailable');
      return path;
    }
    const record = this.store.cardWorktree(cardId);
    if (!record || record.projectId !== input.projectId || !base || this.store.card(cardId).archivedAt) throw Error('Invalid draft');
    const deadline = Date.now() + 5000;
    const [root, common, prefix] = (await git(base, ['rev-parse', '--path-format=absolute', '--show-toplevel',
      '--git-common-dir', '--show-prefix'], deadline)).split(/\r?\n/);
    if (!root || !common || prefix?.includes('..')) throw Error('Unavailable checkout');
    const folder = await verifiedCardWorktree(this.store as StudioStore, record, root, common, deadline);
    if (file === undefined) return join(folder, prefix ?? '');
    // The run receipt names paths from the Git root, including the project prefix.
    // The bytes are the current draft. They are never presented as a historical capture.
    if (prefix && !file.startsWith(prefix)) throw Error('Outside project');
    const head = (await git(folder, ['rev-parse', '--verify', 'HEAD'], deadline)).trim();
    // Only a finished independent review of this very revision may follow the author.
    const recorded = this.store.db.prepare(`SELECT r.git_head AS head FROM sessions s JOIN session_run_git_result r ON r.session_id = s.id
      WHERE s.project_id = ? AND s.card_id = ? AND s.id = ? AND s.worktree_path = ?
        AND s.state = 'exited' AND s.exit_code = 0 AND s.ended_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM queue_review_launches WHERE session_id = s.id)
        AND s.id = (SELECT next.id FROM sessions next WHERE next.card_id = s.card_id
          AND NOT EXISTS (SELECT 1 FROM queue_review_launches q WHERE q.session_id = next.id AND q.source_head = ?
            AND next.state = 'exited' AND next.exit_code = 0 AND next.ended_at IS NOT NULL AND next.project_id = s.project_id)
          ORDER BY next.started_at DESC, next.rowid DESC LIMIT 1)
        AND r.git_scope = 'card-worktree'
        AND EXISTS (SELECT 1 FROM json_each(r.files_json) WHERE value = ?)`)
      .get(input.projectId, cardId, runId, folder, head, file) as { head: string } | undefined;
    if (!recorded || (recorded.head !== head && !exactRunSave(this.store.db, runId!, head))) throw Error('Draft changed');
    return folder;
  }

  private snapshot(target: StudioBinding) {
    if (this.reading?.target === target) return this.reading.promise;
    const promise = this.capture(target, this.studioSession.signal).catch((): ModelResults => ({ models: [], rejected: 0, issue: 'offline' }))
      .finally(() => { if (this.reading?.target === target) this.reading = undefined; });
    this.reading = { target, promise };
    return promise;
  }

  async read(input: ModelRequest): Promise<ModelResults> {
    const key = requireScope(input);
    if (input.draft && input.studioId !== undefined) throw Error('Choose a single model source');
    if (typeof input.studioId !== 'string' && (input.studioPath !== undefined || input.studioCardId !== undefined))
      throw Error('Select Studio again');
    if (!this.enabled() || (input.studioId === null && (this.selected?.key === key || this.offered?.key === key)))
      this.clearStudio();
    const { signal } = this.studioSession;
    const base = await this.checkout(input).catch(error => {
      if (this.selected?.key === key) this.clearStudio();
      throw error;
    });
    if (input.studioId != null) {
      this.requireEnabled(signal);
      const offer = this.offered;
      const target = offer?.choices.find(row => row.id === input.studioId);
      if (!target || !offer || offer.key !== key || offer.base !== base || offer.expires < Date.now() ||
        !input.studioPath || !studioPathNames(input.studioPath)) throw Error('Select Studio again');
      this.clearStudio();
      this.selected = { key, base, target: { ...target, objectPath: input.studioPath, cardId: input.studioCardId } };
    }
    const studio = !input.draft && this.selected?.key === key ? this.selected.target : undefined;
    const verify = async () => {
      if (!studio) return;
      try {
        await this.verifyCard(input, studio.cardId);
        if (!this.enabled() || this.selected?.target !== studio || this.selected.base !== base) throw Error('Source changed');
      } catch (error) {
        if (this.selected?.target === studio) this.clearStudio();
        throw error;
      }
    };
    const root = await this.draftRoot(input, base);
    await verify();
    const [project, live] = await Promise.all([
      root && input.draft?.file !== undefined
        ? readDraftModel(root, input.draft.file).then(models => ({ models, rejected: 0 }))
        : root ? readProjectModels(root) : { models: [], rejected: 0 },
      studio ? this.snapshot(studio) : undefined,
    ]);
    if (base !== await this.checkout(input) || (input.draft && root !== await this.draftRoot(input, base))) throw Error('Source changed');
    await verify();
    return { models: [...(live?.models ?? []), ...project.models], rejected: (live?.rejected ?? 0) + project.rejected,
      studio, issue: live?.issue, missingTextures: live?.missingTextures, noCheckout: !root };
  }
}
