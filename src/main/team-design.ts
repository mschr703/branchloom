import type { TeamDesignSnapshot, TeamDesignUpdate } from '../shared/design-guide';
import type { TeamStyleChange } from '../shared/project-style';
import { currentDesignGuide, decideDesignGuide, designGuide, saveDesignExchange } from './design-guide';
import { assertProjectCanStart, projectPauseRequested } from './project-pause';
import { decideProjectStyle, setCardStyle, sharedStyle, STYLE_CHANGED } from './project-style';
import { sharedProjectTitle } from './team-project-profile';
import type { StudioStore } from './store';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

const NOT_PERMITTED = 'Team member is not permitted for this project action.';
const styleActions: readonly unknown[] = ['useStyle', 'stopStyle', 'cardStyle'];

/** The owner chooses the style for everybody. Whoever starts agents or manages cards may let one card work without it. */
function changeStyle(store: StudioStore, credential: string, actor: { id: string; role: string; workspaceId: string }, projectId: string, value: Record<string, unknown>): void {
  const input = value as unknown as TeamStyleChange;
  if (input.expectedMemberId !== actor.id || input.workspaceId !== actor.workspaceId || input.projectId !== projectId) throw new Error(NOT_PERMITTED);
  if (input.action === 'cardStyle') {
    if (!teamMemberHasProjectCapability(store.db, actor.id, projectId, 'start_agent')) requireTeamProjectCapability(store.db, credential, projectId, 'manage_task');
    try {
      const card = store.card(input.cardId);
      if (card.projectId !== projectId || card.archivedAt) throw new Error();
      setCardStyle(store, card.id, input.on);
    } catch { throw new Error('Invalid request body'); }
    return;
  }
  if (actor.role !== 'owner') throw new Error(NOT_PERMITTED);
  try { decideProjectStyle(store, input); }
  catch (reason) { throw new Error((reason as Error).message === STYLE_CHANGED ? 'Design rules changed. Reserve the card again.' : 'Invalid request body'); }
}

/** Never send proposals or dialogue to project readers. No CLI is launched on the coordinator. */
export function teamDesign(store: StudioStore, credential: string, projectId: string, value?: Record<string, unknown>): TeamDesignSnapshot {
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, credential, projectId, 'read');
    const workspaceId = actor.workspaceId;
    const owner = actor.role === 'owner';
    let guide = designGuide(store, projectId);
    if (value && styleActions.includes(value.action)) changeStyle(store, credential, actor, projectId, value);
    else if (value) {
      if (!owner || value.expectedMemberId !== actor.id || value.workspaceId !== workspaceId || value.projectId !== projectId)
        throw new Error(NOT_PERMITTED);
      const input = value as TeamDesignUpdate;
      if (guide.revision !== input.expectedRevision) throw new Error('Design rules changed. Reserve the card again.');
      try {
        if (input.action === 'exchange') {
          assertProjectCanStart(store, projectId);
          guide = saveDesignExchange(store, currentDesignGuide(store, input), input.question, input.reply, input.draft, input);
        } else guide = decideDesignGuide(store, input);
      } catch {
        throw new Error('Invalid request body');
      }
    }
    const approved = guide.approved?.workspaceId === workspaceId ? guide.approved : null;
    return { projectId, workspaceId, memberId: actor.id, projectName: sharedProjectTitle(store.project(projectId).name),
      approved, paused: projectPauseRequested(store, projectId), style: sharedStyle(store, projectId), creations: true as const, ...(owner ? { ownerGuide: guide } : {}) };
  }).immediate();
}
