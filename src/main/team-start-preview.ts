import { REPLAY_CHANGED, replayPreview, type ReadReplay } from './team-replay-selection';
import type { CardQuestion } from '../shared/card-questions';
import type { ProjectRepository } from '../shared/project-repositories';
import type { MemberStartRequest, StartPackagePreview } from '../shared/start-package';
import type { AgentPreset } from '../shared/types';
import { cardRoleContext } from './custom-roles';
import { composeStart } from './start-package';
import { runRights } from '../shared/agent-run-rights';
import { claudeCommands } from './claude-commands';
import { memberUsesStudio, studioPlace } from './roblox-studio';
import { startSkills } from './agent-skills';
import { startBlocks } from './building-blocks';
import { startPictures, type StartPictures } from './card-feedback';
import type { CardModelsWay } from './card-models';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';
import { chosenRunKnowledge } from './team-run-knowledge';
import { resolveAgentLauncher } from './agent-launcher';
import { memberRunAgent } from './team-member-agent';
import { memberMaterialVersions, memberTaskStamp, missingTeamResult, requirePredecessorReports, seenPredecessorCode } from './team-predecessor-code';
import { memberStartParts, type MemberStart } from './team-start-package';

type Scope = Pick<MemberStartRequest, 'workspaceId' | 'projectId' | 'expectedMemberId'>;

/** What a start of this team card would hand over right now. It reads the same sources as the start and reserves nothing.
 * A team agreement is only read with the start, because it counts in the version of that moment. */
export async function previewMemberStart(store: StudioStore, remote: Pick<TeamRemoteClient, 'cardBrief' | 'runKnowledge'> & Partial<Pick<TeamRemoteClient, 'memberRunForCard'>>, input: MemberStartRequest,
  selectedRepository: (scope: Scope) => Promise<ProjectRepository | undefined>, checkout: (scope: Scope) => Promise<string | null>,
  fromChat: (scope: Scope) => Promise<boolean> = async () => false,
  creations: (scope: Scope, cardId: string, kind: AgentPreset['kind']) => Promise<StartPictures & { models?: CardModelsWay }> = async () => ({ part: null, args: [] }),
  decisions: (scope: Scope) => Promise<MemberStart['decisions']> = async () => undefined,
  asked: (scope: Scope, words: { title: string; description: string }) => readonly CardQuestion[] = () => [],
  readReplay?: ReadReplay): Promise<StartPackagePreview | null> {
  const { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, knowledge = [], workflowStep: step } = input;
  const scope = { workspaceId, projectId, expectedMemberId };
  const brief = await remote.cardBrief({ ...scope, cardId, expectedRevision, withTask: true });
  if (!brief || brief.task === undefined) return null;
  if (!brief.task || brief.description === null) throw new Error('No preview: the card may name credentials or private paths.');
  const { title, ...task } = brief.task;
  const repository = step ? undefined : await selectedRepository(scope);
  const path = repository ? null : await checkout(scope);
  const folder = path ? { path, ...(brief.base && { at: brief.base }) } : undefined;
  const text = await chosenRunKnowledge(remote, scope, cardId, knowledge);
  const { agent, effort } = memberRunAgent(store.agent(input.agentId), input);
  if (!agent) throw Error('The selected local agent CLI is unavailable.');
  const studio = memberUsesStudio(store.db, input, agent, input.readOnly) ? studioPlace(store.db, projectId)?.name : undefined;
  const commands = !input.readOnly && runRights(agent, claudeCommands(store.db, projectId).allowed).type === 'commands';
  const seen = folder && await seenPredecessorCode(remote, scope, task.predecessors, folder);
  requirePredecessorReports(seen);
  if (input.replayRunId !== undefined && (!readReplay || !path || !brief.base || studio || step || input.readOnly || input.allowSupplements))
    throw Error(REPLAY_CHANGED);
  const replay = input.replayRunId !== undefined ? await readReplay!(path!, brief.base!) : undefined;
  const made = await creations(scope, cardId, agent.kind);
  const drafts = memberStartParts({ replay: replay?.status === 'ready', cardId, title, description: brief.description, task, decisions: await decisions(scope), ...(repository ? { repository } : { receive: input.allowSupplements }),
    roleContext: cardRoleContext(store, { projectId, team: { workspaceId, expectedMemberId } }, input.agentId, cardId, !step),
    skills: startSkills(store, { projectId, team: { workspaceId, expectedMemberId } }, agent, false).part, pictures: startPictures(store, { cardId, workspaceId }, agent.kind).part, creations: made.part, models: made.models,
    blocks: input.readOnly ? null : startBlocks(store, { cardId, workspaceId }, agent.kind, { write: false, inGame: studio !== undefined }).part,
    ...(text && { knowledge: { text, count: knowledge.length } }), step, ...(!input.readOnly && { asked: asked(scope, { title, description: brief.description }) }), readOnly: input.readOnly, chat: !step && await fromChat(scope),
    commands, studio, agentKind: agent.kind, folder, seen });
  const preview = composeStart(drafts, input.leaveOut);
  if (replay) {
    preview.replay = replayPreview(replay);
    if (replay.status !== 'ready') return { ...preview, attachments: 0, memberCodeBlocked: true };
  }
  const memberTask = memberTaskStamp({ ...input, memberId: expectedMemberId, title, description: brief.description, task,
    base: brief.base, repository, seen, agent, launcher: resolveAgentLauncher(agent.command), effort, commands,
    replayToken: replay?.token, materials: memberMaterialVersions(preview.parts, drafts) });
  if (!repository && missingTeamResult(task.predecessors, seen)) {
    const mayChoose = !replay && task.canStartApart && !step && brief.base && preview.missingCode.some(item => !item.accepted) &&
      preview.parts.some(part => part.id === 'predecessors');
    return { ...preview, attachments: 0, ...(mayChoose ? { memberApartTask: memberTask } : { memberCodeBlocked: true as const, memberTask }) };
  }
  return { ...preview, attachments: 0, memberTask };
}
