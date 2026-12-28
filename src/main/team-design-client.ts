import { DESIGN_HISTORY_LIMIT, DESIGN_QUESTION_LIMIT, type DesignReply, type TeamDesignDiscussion,
  type TeamDesignScope, type TeamDesignSnapshot } from '../shared/design-guide';
import { checkedSharedStyle, styleBrief } from '../shared/project-style';
import { proposeDesign } from './design-discussion';
import { checkedRules } from './design-guide';
import { PROJECT_PAUSE_MESSAGE } from './project-pause';
import { STYLE_CHANGED } from './project-style';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';
import type { PlannerExecutor } from './workflow-planner';

const invalid = 'Ungültige Designregeln vom Teamserver.';
function safeRevision(value: number) { return Number.isSafeInteger(value) && value >= 0; }

export function checkedTeamDesign(value: unknown, scope: TeamDesignScope, memberId: string): TeamDesignSnapshot {
  const snapshot = value as TeamDesignSnapshot;
  if (!snapshot || snapshot.projectId !== scope.projectId || snapshot.workspaceId !== scope.workspaceId ||
    snapshot.memberId !== memberId || typeof snapshot.paused !== 'boolean' || typeof snapshot.projectName !== 'string'
    || snapshot.projectName.length > 160) throw new Error(invalid);
  const approved = snapshot.approved;
  if (approved !== null) {
    if (!approved || approved.workspaceId !== scope.workspaceId || !safeRevision(approved.revision)) throw new Error(invalid);
    checkedRules(approved);
  }
  if (snapshot.style !== undefined) snapshot.style = checkedSharedStyle(snapshot.style);
  if (snapshot.creations !== undefined && snapshot.creations !== true) throw new Error(invalid);
  const guide = snapshot.ownerGuide;
  if (guide !== undefined) {
    if (!guide || guide.projectId !== scope.projectId || guide.workspaceId !== scope.workspaceId ||
      !safeRevision(guide.revision) || !Array.isArray(guide.history) || guide.history.length > DESIGN_HISTORY_LIMIT ||
      guide.history.some(turn => typeof turn?.question !== 'string' || turn.question.length > DESIGN_QUESTION_LIMIT ||
        typeof turn.reply !== 'string' || turn.reply.length > 1800)) throw new Error(invalid);
    checkedRules(guide.draft);
    if (guide.approved !== null) {
      if (!guide.approved || !safeRevision(guide.approved.revision) || guide.approved.revision > guide.revision ||
        guide.approved.workspaceId !== null && guide.approved.workspaceId !== scope.workspaceId) throw new Error(invalid);
      checkedRules(guide.approved);
    }
    if (JSON.stringify(guide.approved?.workspaceId === scope.workspaceId ? guide.approved : null) !== JSON.stringify(approved))
      throw new Error(invalid);
  }
  return snapshot;
}

/** The server answers for the style with the words of the design rules. */
export function styleFailure(reason: unknown): unknown {
  const message = reason instanceof Error ? reason.message : '';
  return message.startsWith('Designregeln abgelehnt') ? new Error('Der Teamserver hat die Stilkarte abgelehnt.')
    : message.startsWith('Die Designregeln haben sich geändert') ? new Error(STYLE_CHANGED) : reason;
}

/** Run only on the owner's device, without reading files from any local project. */
export async function discussTeamDesign(store: StudioStore, remote: TeamRemoteClient, input: TeamDesignDiscussion,
  execute?: PlannerExecutor): Promise<DesignReply> {
  const session = await remote.checkoutSession(input.workspaceId);
  const current = await remote.teamDesign(input, undefined, session);
  if (!current.ownerGuide || current.memberId !== input.expectedMemberId) throw new Error('Nur der Owner kann Designregeln vorschlagen lassen.');
  if (current.paused) throw new Error(PROJECT_PAUSE_MESSAGE);
  if (input.expectedRevision !== current.ownerGuide.revision) throw new Error('Die Designregeln haben sich geändert. Bitte neu laden.');
  const askedAt = new Date().toISOString();
  const result = await proposeDesign(store, input, current.ownerGuide, { id: input.projectId, name: current.projectName, ...(current.style?.card && { style: styleBrief(current.style.card) }),
    team: { workspaceId: input.workspaceId, expectedMemberId: current.memberId } }, execute);
  const updated = await remote.teamDesign(input, { workspaceId: input.workspaceId, projectId: input.projectId,
    expectedMemberId: current.memberId, expectedRevision: current.ownerGuide.revision, action: 'exchange',
    askedAt, repliedAt: new Date().toISOString(),
    question: result.question, reply: result.reply, draft: input.previewChanges ? current.ownerGuide.draft : result.draft }, session);
  if (!updated.ownerGuide) throw new Error(invalid);
  return { ...updated.ownerGuide, ...(result.usage && { usage: result.usage }),
    ...(input.previewChanges && { suggestedText: result.draft.text }) };
}
