import { useCallback, useEffect, useRef, useState } from 'react';
import { agentPrograms } from '../../shared/agent-program';
import { recipientChanged, type ProjectChatRecipient } from '../../shared/project-chat';
import { whiteboardManagerChanged } from '../../shared/team-whiteboard-ai';
import { useUiLanguage } from '../ui-language';
import { agentSetup } from './AgentSetup';
import { agentSetupText } from './agent-setup-language';
import { chatAgentText } from './chat-agent-language';
import { projectChatText } from './project-chat-language';
import { useWhiteboardManagerText } from './whiteboard-manager-language';
import './whiteboard-recipient.css';

export type TeamMemberScope = { workspaceId: string; projectId: string; memberId: string };
/** The manager of the project answers where this device has one, otherwise the agent this member chose for conversations. */
type Recipient = Pick<ProjectChatRecipient, 'key' | 'name' | 'kind' | 'model' | 'effort'> & { manages: boolean };

/** With `conversation`, a running one moves to somebody else only on request. */
export function useTeamWhiteboardRecipient({ workspaceId, projectId, memberId }: TeamMemberScope, conversation?: { talking: boolean; to?: string; keep(key?: string): void }) {
  const t = projectChatText[useUiLanguage()];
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
  const unconfirmed = !!recipient && !!conversation?.talking && conversation.to !== recipient.key;
  return {
    recipient, check, unconfirmed, provider: recipient ? agentPrograms[recipient.kind].provider : undefined,
    accept: () => conversation?.keep(recipient?.key),
    /** How Main finds the same one again. Missing while nobody may be asked. */
    to: recipient && !unconfirmed ? recipient.manages ? { managerKey: recipient.key } : { recipientKey: recipient.key } : undefined,
    /** The sentence for a question that Main refused, or nothing where its own says enough. */
    refused(message: string) {
      const other = message.includes(recipientChanged);
      if (other || message.includes(whiteboardManagerChanged)) void check();
      return other ? t.changedRecipient : undefined;
    },
  };
}

/** Shows who answers before anything is sent. It looks again every time the question is opened. */
export function TeamWhiteboardRecipient({ state: { recipient, check, unconfirmed, accept }, busy }: { state: ReturnType<typeof useTeamWhiteboardRecipient>; busy: boolean }) {
  const { language, workflowMissing } = useWhiteboardManagerText(), t = projectChatText[language];
  useEffect(() => { void check(); }, [check]);
  return <div className="wb-recipient" role="status">
    <small>{recipient ? t.recipient + ' · ' + agentSetup(recipient, language)
      : recipient === null ? workflowMissing : chatAgentText[language].checking}</small>
    {recipient === null && <button type="button" className="text-button" disabled={busy} onClick={() => void check()}>{agentSetupText(language)('recheck')}</button>}
    {unconfirmed && <p role="alert">{t.checkRecipient}{' '}<button type="button" className="text-button" disabled={busy} onClick={accept}>{t.confirmRecipient}</button></p>}
  </div>;
}
