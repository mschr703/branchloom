import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { AgentPreset } from '../shared/types';
import { boardPreferenceStorage } from './board-view-preference';
import { readMemberAgentPreference } from './member-agent-preference';
import { memberStart, teamAgentOf } from './team-card-agent-view';
import { readsOnly } from './team-phase-view';
import { areaConflict } from './team-work-areas';
import type { LanguagePreference } from './language';

export interface ChatStartScope { workspaceId: string; projectId: string; memberId: string }
type Card = CollaborativeTeamBoard['cards'][number];

/** The agent that a click in the chat starts, or nothing where the person has to look at the card first. */
export function chatStartAgent(board: CollaborativeTeamBoard, card: Card, agents: readonly AgentPreset[], preferred: string | null) {
  if (card.workflowStep || readsOnly(board.columns, card.columnId)) return;
  const start = memberStart(agents.filter(agent => agent.enabled), preferred, null, teamAgentOf(board, card));
  return start.profile && !start.missing && !start.several && !start.differs
    ? { agentId: start.profile.id, ...(start.profile.kind !== 'custom' && start.model && { model: start.model }), ...(start.effort && { effort: start.effort }) } : undefined;
}

/** What this device already knows about starting an agent in this project. Folder and agent are chosen once, on a card. */
export async function readChatStart({ workspaceId, projectId, memberId }: ChatStartScope) {
  const [setup, agents] = await Promise.all([window.studio.teamAgentSetup({ workspaceId, projectId, expectedMemberId: memberId }), window.studio.agents()]);
  return { folder: setup.ready && !!setup.checkoutPath, agents, preferred: readMemberAgentPreference(boardPreferenceStorage(), workspaceId, projectId, memberId) };
}

/** Starts the agent of this device on a card. `look` means that the card shows something the person should see before. */
export async function startFromChat({ workspaceId, projectId, memberId }: ChatStartScope, board: CollaborativeTeamBoard, card: Card, language: LanguagePreference,
  onStarted: (ended: Promise<unknown>) => void): Promise<'started' | 'look'> {
  const known = await readChatStart({ workspaceId, projectId, memberId });
  const choice = known.folder && chatStartAgent(board, card, known.agents, known.preferred);
  if (!choice) return 'look';
  const request = { workspaceId, projectId, cardId: card.id, expectedRevision: card.revision, expectedMemberId: memberId, agentId: choice.agentId };
  const [preview, overview, notes] = await Promise.all([window.studio.previewTeamMemberStart(request),
    window.studio.teamManagerCoordination({ workspaceId, projectId, expectedMemberId: memberId, includeWorkAreas: true }),
    window.studio.teamCardReferences({ workspaceId, expectedMemberId: memberId, request: { action: 'list', projectId } })]);
  // A note is no task. Otherwise code of an earlier card may be missing, the text may be too long or somebody else may work in the same place.
  if (notes?.items.some(item => item.id === card.id)) return 'look';
  if (preview && (preview.surplus > 0 || preview.missingCode.some(item => !item.accepted))) return 'look';
  const areas = overview.workAreas;
  if (areas?.lists.some(list => areaConflict(list, board, language, areas.canManage)?.cards.some(item => item.id === card.id))) return 'look';
  onStarted(window.studio.startTeamMemberAgent({ ...request, ...choice }));
  return 'started';
}
