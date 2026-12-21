import type { ModelRequest, ModelResults, ModelScope, StudioTarget } from '../shared/result-models';
import type { StudioStore } from './store';
import type { TeamAgentSetupService } from './team-agent-setup-service';
import { captureStudio, discoverStudios } from './studio-model-bridge';
import { readProjectModels } from './result-model-files';
import { git, verifiedCardWorktree } from './worktree-inspection';
import { join } from 'node:path';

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
  private offered?: { key: string; expires: number; choices: StudioTarget[] };
  private selected?: { key: string; target: StudioTarget };
  private reading?: { target: StudioTarget; promise: Promise<ModelResults> };

  constructor(private store: Pick<StudioStore, 'project' | 'card' | 'cardWorktree' | 'worktreeBase'>,
    private setup: Pick<TeamAgentSetupService, 'localCheckout' | 'ownedWorktree'>,
    private discover = discoverStudios, private capture = captureStudio) {}

  private async checkout(scope: ModelScope) {
    if (!scope.remote) return this.store.project(scope.projectId).path;
    const { checkoutPath, actor } = await this.setup.localCheckout(scope.remote);
    if (actor.memberId !== scope.remote.expectedMemberId) throw Error('Account changed');
    return checkoutPath;
  }

  async list(scope: ModelScope) {
    const key = requireScope(scope);
    await this.checkout(scope);
    const choices = await this.discover();
    await this.checkout(scope);
    this.offered = { key, choices, expires: Date.now() + 60_000 };
    return choices;
  }

  private async draftRoot(input: ModelRequest, base: string | null) {
    if (!input.draft) return base;
    const { cardId, runId } = input.draft;
    if (!cardId || typeof cardId !== 'string') throw Error('Missing card');
    if (input.remote) {
      if (!runId || typeof runId !== 'string') throw Error('Missing run');
      const path = await this.setup.ownedWorktree({ ...input.remote, cardId, runId }, this.store.worktreeBase);
      if (!path) throw Error('Run unavailable');
      return path;
    }
    const record = this.store.cardWorktree(cardId);
    if (!record || record.projectId !== input.projectId || !base || this.store.card(cardId).archivedAt) throw Error('Invalid draft');
    const deadline = Date.now() + 5000;
    const [root, common, prefix] = (await git(base, ['rev-parse', '--path-format=absolute', '--show-toplevel',
      '--git-common-dir', '--show-prefix'], deadline)).split(/\r?\n/);
    if (!root || !common || prefix?.includes('..')) throw Error('Unavailable checkout');
    return join(await verifiedCardWorktree(this.store as StudioStore, record, root, common, deadline), prefix ?? '');
  }

  private snapshot(target: StudioTarget) {
    if (this.reading?.target === target) return this.reading.promise;
    const promise = this.capture(target).catch((): ModelResults => ({ models: [], rejected: 0, issue: 'offline' }))
      .finally(() => { if (this.reading?.target === target) this.reading = undefined; });
    this.reading = { target, promise };
    return promise;
  }

  async read(input: ModelRequest): Promise<ModelResults> {
    const key = requireScope(input);
    if (input.draft && input.studioId !== undefined) throw Error('Choose a single model source');
    const base = await this.checkout(input);
    if (input.studioId === null) {
      if (this.selected?.key === key) this.selected = undefined;
    } else if (input.studioId !== undefined) {
      const offer = this.offered;
      const target = offer?.choices.find(row => row.id === input.studioId);
      if (!target || !offer || offer.key !== key || offer.expires < Date.now()) throw Error('Select Studio again');
      this.offered = undefined;
      this.selected = { key, target };
    }
    const root = await this.draftRoot(input, base);
    const studio = !input.draft && this.selected?.key === key ? this.selected.target : undefined;
    const [project, live] = await Promise.all([
      root ? readProjectModels(root) : { models: [], rejected: 0 },
      studio ? this.snapshot(studio) : undefined,
    ]);
    if (base !== await this.checkout(input) || (studio && this.selected?.target !== studio) ||
      (input.draft && root !== await this.draftRoot(input, base))) throw Error('Source changed');
    return { models: [...(live?.models ?? []), ...project.models], rejected: (live?.rejected ?? 0) + project.rejected,
      studio, issue: live?.issue, missingTextures: live?.missingTextures, noCheckout: !root };
  }
}
