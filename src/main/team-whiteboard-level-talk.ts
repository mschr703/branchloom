import { answerTime } from '../shared/device-manager';
import type { TeamWhiteboardTalkInput, WhiteboardTalkReply } from '../shared/whiteboard-talk';
import type { StudioStore } from './store';
import { patiently } from './team-patience';
import type { TeamRemoteClient } from './team-remote-client';
import { askAgent, workflowProfile } from './team-whiteboard-ai';
import { requireWhiteboardManager, type WhiteboardManagerSource } from './team-whiteboard-manager';
import { localWhiteboardAttachment } from './team-whiteboard-projection';
import { whiteboardNodePlanningText } from './whiteboard';
import { checkedTalk, talkAboutLevel } from './whiteboard-level-talk';

type Remote = Pick<TeamRemoteClient, 'workspace' | 'whiteboard' | 'board'>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The shared Whiteboard. An agent on the device of this member reads it, and the team sees nothing of it before the member saves a proposal. */
export async function discussTeamWhiteboardLevel(remote: Remote, input: TeamWhiteboardTalkInput, deps: { store: StudioStore; whiteboardProfiles?: WhiteboardManagerSource }): Promise<WhiteboardTalkReply> {
  const { workspaceId, projectId, expectedMemberId, boardId, question, plan, history, managerKey, recipientKey } = input ?? {};
  if (![workspaceId, projectId, expectedMemberId].every(id => typeof id === 'string' && UUID.test(id))) throw new Error('Invalid team project.');
  const { previous } = checkedTalk(input);
  const access = async () => {
    const { member, projects } = await remote.workspace(workspaceId);
    if (member.id !== expectedMemberId || member.revokedAt || member.workspaceId !== workspaceId) throw new Error('Das Teamkonto oder der Projektzugriff hat sich geändert.');
    const project = projects.find(item => item.id === projectId);
    if (!project || project.archived) throw new Error('Current team project access does not permit this action.');
    return project;
  };
  const project = await access();
  const manager = () => requireWhiteboardManager(deps.whiteboardProfiles, { workspaceId, projectId, memberId: expectedMemberId }, managerKey!);
  const profile = managerKey === undefined ? workflowProfile(deps.store, recipientKey) : await manager();
  const scope = { workspaceId, projectId, expectedMemberId };
  const whole = await remote.whiteboard({ ...scope, levels: true });
  const board = plan ? await remote.board({ ...scope, cards: 'all' }) : null;
  const names = new Map(board?.columns.map(column => [column.id, column.name]));
  // Without a name of the team or the project, as for every question about this Whiteboard.
  const reply = await talkAboutLevel({ whole, boardId, question, plan, history, previous, columnsOnly: true,
    describe: node => ({ title: node.title, text: whiteboardNodePlanningText(node, 600), card: node.linkedTask?.columnName }),
    kept: node => node.projectId !== projectId || ('localAttachment' in node && !!node.localAttachment) || localWhiteboardAttachment(node),
    // A sub-board has nothing to approve.
    fixed: item => item.planState === 'accepted' && !('subBoard' in item && item.subBoard),
    edits: project.canEditDraft && whole.changeSetsEnabled ? { boards: !!whole.boardSetsEnabled } : undefined,
    cards: board?.cards.filter(card => !card.completedAt).map(card => ({ title: card.title, column: names.get(card.columnId) ?? '' })) }, (prompt, answer) => askAgent(profile, prompt, answer, answerTime('xhigh')));
  // The answer is ready. A silent team server says nothing against it.
  await patiently(access);
  if (managerKey !== undefined) await patiently(manager);
  return reply;
}
