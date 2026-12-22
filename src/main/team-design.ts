import type { TeamDesignSnapshot, TeamDesignUpdate } from '../shared/design-guide';
import { currentDesignGuide, decideDesignGuide, designGuide, saveDesignExchange } from './design-guide';
import { assertProjectCanStart, projectPauseRequested } from './project-pause';
import { sharedProjectTitle } from './team-project-profile';
import type { StudioStore } from './store';
import { requireTeamProjectCapability } from './team-workspace';

/** Never send proposals or dialogue to project readers. No CLI is launched on the coordinator. */
export function teamDesign(store: StudioStore, credential: string, projectId: string, value?: Record<string, unknown>): TeamDesignSnapshot {
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, credential, projectId, 'read');
    const workspaceId = actor.workspaceId;
    const owner = actor.role === 'owner';
    let guide = designGuide(store, projectId);
    if (value) {
      if (!owner || value.expectedMemberId !== actor.id || value.workspaceId !== workspaceId || value.projectId !== projectId)
        throw new Error('Team member is not permitted for this project action.');
      const input = value as TeamDesignUpdate;
      if (guide.revision !== input.expectedRevision) throw new Error('Design rules changed. Reserve the card again.');
      try {
        if (input.action === 'exchange') {
          assertProjectCanStart(store, projectId);
          guide = saveDesignExchange(store, currentDesignGuide(store, input), input.question, input.reply, input.draft);
        } else guide = decideDesignGuide(store, input);
      } catch {
        throw new Error('Invalid request body');
      }
    }
    const approved = guide.approved?.workspaceId === workspaceId ? guide.approved : null;
    return { projectId, workspaceId, memberId: actor.id, projectName: sharedProjectTitle(store.project(projectId).name),
      approved, paused: projectPauseRequested(store, projectId), ...(owner ? { ownerGuide: guide } : {}) };
  }).immediate();
}
