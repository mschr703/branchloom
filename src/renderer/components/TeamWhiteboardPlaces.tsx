import { useCallback, useEffect, useRef, useState } from 'react';
import { agentPrograms } from '../../shared/agent-program';
import { recipientChanged, type ProjectChatRecipient } from '../../shared/project-chat';
import { whiteboardManagerChanged } from '../../shared/team-whiteboard-ai';
import { useUiLanguage } from '../ui-language';
import { useWorkspaceText } from '../workspace-language';
import { agentSetup } from './AgentSetup';
import { agentSetupText } from './agent-setup-language';
import { chatAgentText } from './chat-agent-language';
import { projectChatText } from './project-chat-language';
import { sharedGeometry } from './TeamWhiteboardProjection';
import { useWhiteboardManagerText } from './whiteboard-manager-language';
import { useSuggestedPlaces, type PlacesBoard } from './WhiteboardPlaces';
import './whiteboard-recipient.css';

/** The manager of the project answers where this device has one, otherwise the agent this member chose for conversations. */
type Recipient = Pick<ProjectChatRecipient, 'key' | 'name' | 'kind' | 'model' | 'effort'> & { manages: boolean };

export function useTeamWhiteboardPlaces({ workspaceId, projectId, memberId, connected, ...board }: PlacesBoard & { workspaceId: string; projectId: string; memberId: string; connected: boolean }) {
  const language = useUiLanguage(), tx = useWorkspaceText();
  /** Missing while it is being checked. */
  const [recipient, setRecipient] = useState<Recipient | null>();
  const latest = useRef(0);
  const check = useCallback(async () => {
    const at = ++latest.current;
    setRecipient(undefined);
    const manager = await window.studio.whiteboardManager({ workspaceId, projectId, memberId }).then(state => state.manager, () => null);
    const agent = manager ?? await window.studio.workflowAgentSettings('private').then(settings => settings.recipient ?? null, () => null);
    if (latest.current === at) setRecipient(agent && { ...agent, manages: !!manager });
  }, [workspaceId, projectId, memberId]);
  const places = useSuggestedPlaces({ ...board, scope: [workspaceId, projectId, memberId].join('|'),
    request: connected && recipient ? (cardIds, wish) => window.studio.suggestTeamCardPlaces({ workspaceId, projectId, expectedMemberId: memberId, cardIds, wish,
      ...(recipient.manages ? { managerKey: recipient.key } : { recipientKey: recipient.key }) }) : undefined,
    refused(message) {
      const other = message.includes(recipientChanged);
      if (other || message.includes(whiteboardManagerChanged)) void check();
      return other ? projectChatText[language].changedRecipient : undefined;
    },
    look: useCallback(({ title, shape, inColumn }, column) => ({ type: 'sharedBox', data: { label: title, description: '', shape, cardColumn: column },
      className: `team-wb-node shape-${shape} state-draft` + (inColumn ? ' team-wb-column-member has-width has-height' : ' has-width') }), []),
    drawAreas: useCallback((sections, nodes) => sharedGeometry({ sections, nodes }, { label: tx('Spalte'), selectedId: '', locked: new Set(), disabled: true }), [tx]) });
  return { ...places, recipient, provider: recipient ? agentPrograms[recipient.kind].provider : undefined, check };
}

/** Shows who answers before anything is sent. It looks again every time the question is opened. */
export function TeamPlacesRecipient({ places: { recipient, check, busy } }: { places: ReturnType<typeof useTeamWhiteboardPlaces> }) {
  const { language, workflowMissing } = useWhiteboardManagerText();
  useEffect(() => { void check(); }, [check]);
  return <div className="wb-recipient" role="status">
    <small>{recipient ? projectChatText[language].recipient + ' · ' + agentSetup(recipient, language)
      : recipient === null ? workflowMissing : chatAgentText[language].checking}</small>
    {recipient === null && <button type="button" className="text-button" disabled={busy} onClick={() => void check()}>{agentSetupText(language)('recheck')}</button>}
  </div>;
}
