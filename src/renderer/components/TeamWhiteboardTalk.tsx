import { boardTalks } from '../whiteboard-talks';
import { useSharedAreas } from './TeamWhiteboardPlaces';
import { useTeamWhiteboardRecipient, type TeamMemberScope } from './TeamWhiteboardRecipient';
import { useWhiteboardTalk } from './WhiteboardTalk';

type Place = Pick<Parameters<typeof useWhiteboardTalk>[0], 'boardId' | 'where' | 'board' | 'titleOf' | 'look' | 'goTo'>;

/** The conversation of one member about the shared Whiteboard. An agent on this device answers, and the team sees nothing of it. */
export function useTeamWhiteboardTalk({ workspaceId, projectId, memberId, connected, ...place }: Place & TeamMemberScope & { connected: boolean }) {
  const scope = [workspaceId, projectId, memberId].join('|');
  const { exchanges, recipientKey } = boardTalks.use(scope);
  const recipient = useTeamWhiteboardRecipient({ workspaceId, projectId, memberId },
    { talking: exchanges.length > 0, to: recipientKey, keep: key => boardTalks.change(scope, { recipientKey: key }) });
  const { to } = recipient;
  const talk = useWhiteboardTalk({ ...place, scope, drawAreas: useSharedAreas(), refused: recipient.refused, send: connected && to ? question => {
    recipient.accept();
    return window.studio.discussTeamWhiteboardLevel({ workspaceId, projectId, expectedMemberId: memberId, ...to, ...question });
  } : undefined });
  return { ...talk, recipient };
}
