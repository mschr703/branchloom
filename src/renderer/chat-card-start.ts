import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import { runRights } from '../shared/agent-run-rights';
import { openQuestions } from '../shared/card-questions';
import { ruleVersions } from '../shared/start-package';
import type { TeamMemberWorkerResult } from '../main/team-member-worker';
import type { AgentPreset } from '../shared/types';
import { askBeforeStart } from './ask-before-start';
import { boardPreferenceStorage } from './board-view-preference';
import { readMemberAgentPreference } from './member-agent-preference';
import { pressStartElsewhere, questionStartKey, startAsker } from './start-asker';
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
  const [setup, agents, commands] = await Promise.all([window.studio.teamAgentSetup({ workspaceId, projectId, expectedMemberId: memberId }), window.studio.agents(),
    typeof window.studio.claudeCommands === 'function' ? window.studio.claudeCommands(projectId) : null]);
  return { folder: setup.ready && !!setup.checkoutPath, agents, preferred: readMemberAgentPreference(boardPreferenceStorage(), workspaceId, projectId, memberId), commands };
}

const askedKey = ({ workspaceId, projectId, memberId }: ChatStartScope) => `branchloom:chat-commands:${[workspaceId, projectId, memberId].map(encodeURIComponent).join(':')}`;
/** In a team Claude Code only changes files until this person decides otherwise. Without a word about it they would wonder why it never tests anything. */
export function asksForCommands(scope: ChatStartScope, { agents, commands }: Pick<Awaited<ReturnType<typeof readChatStart>>, 'agents' | 'commands'>, agentId: string): boolean {
  const agent = agents.find(item => item.id === agentId);
  if (!agent || !commands?.shared || commands.allowed || runRights(agent, true).type !== 'commands') return false;
  try { return !boardPreferenceStorage()?.getItem(askedKey(scope)); } catch { return false; }
}
/** Saves the decision for this project on this computer. It can be changed in the project options. */
export async function decideCommands(scope: ChatStartScope, allowed: boolean): Promise<void> {
  if (allowed) await window.studio.setClaudeCommands({ projectId: scope.projectId, shared: true, allowed });
  // The manager would only repeat the question.
  else await window.studio.settleSetupHint?.({ projectId: scope.projectId, kind: 'commands', how: 'dismissed' }).catch(() => undefined);
  try { boardPreferenceStorage()?.setItem(askedKey(scope), 'asked'); } catch { /* Then the question comes once more. */ }
}

/** Whether the card has a question for the person. One that says little is read once by the manager, exactly as on the card itself. */
async function asksFirst({ workspaceId, projectId, memberId }: ChatStartScope, card: Card, agent: AgentPreset | undefined, language: LanguagePreference): Promise<boolean> {
  if (typeof window.studio.cardQuestions !== 'function') return false;
  const about = { projectId, cardId: card.id, team: { workspaceId, expectedMemberId: memberId, expectedRevision: card.revision } };
  // Without an answer the start means what it always meant.
  try {
    const { questions, unsure } = await window.studio.cardQuestions({ action: 'read', ...about });
    if (openQuestions(questions).length) return true;
    if (!unsure || !askBeforeStart()) return false;
    const asker = await startAsker(agent);
    return !!asker && openQuestions((await window.studio.cardQuestions({ action: 'ask', ...about, ...asker.by, language })).questions).length > 0;
  } catch { return false; }
}

/** Starts the agent that this device has chosen now, also when that changed since the chat was opened. `look` means that the card shows something the person
 * should see before, `ask` that the one decision about commands is missing. */
export async function startFromChat({ workspaceId, projectId, memberId }: ChatStartScope, board: CollaborativeTeamBoard, card: Card, language: LanguagePreference,
  decided: boolean, onStarted: (ended: Promise<Pick<TeamMemberWorkerResult, 'startError'>>) => void): Promise<'started' | 'look' | 'ask'> {
  const known = await readChatStart({ workspaceId, projectId, memberId });
  const choice = known.folder && chatStartAgent(board, card, known.agents, known.preferred);
  if (!choice) return 'look';
  if (!decided && asksForCommands({ workspaceId, projectId, memberId }, known, choice.agentId)) return 'ask';
  const request = { workspaceId, projectId, cardId: card.id, expectedRevision: card.revision, expectedMemberId: memberId, ...choice };
  const [preview, overview, notes] = await Promise.all([window.studio.previewTeamMemberStart(request),
    window.studio.teamManagerCoordination({ workspaceId, projectId, expectedMemberId: memberId, includeWorkAreas: true }),
    window.studio.teamCardReferences({ workspaceId, expectedMemberId: memberId, request: { action: 'list', projectId } })]);
  // A note is no task. Otherwise code of an earlier card may be missing, the text may be too long or somebody else may work in the same place.
  if (notes?.items.some(item => item.id === card.id)) return 'look';
  if (preview && (preview.memberCodeBlocked || preview.memberApartTask || preview.surplus > 0 || preview.missingCode.some(item => !item.accepted))) return 'look';
  const areas = overview.workAreas;
  if (areas?.lists.some(list => areaConflict(list, board, language, areas.canManage)?.cards.some(item => item.id === card.id))) return 'look';
  const approved = { ...request, ...(preview && { expectedRules: ruleVersions(preview.parts) }),
    ...(preview?.memberTask && { expectedMemberTask: preview.memberTask }) };
  if (await asksFirst({ workspaceId, projectId, memberId }, card, known.agents.find(agent => agent.id === choice.agentId), language)) {
    pressStartElsewhere(card.id, questionStartKey(approved));
    return 'look';
  }
  onStarted(window.studio.startTeamMemberAgent(approved));
  return 'started';
}
