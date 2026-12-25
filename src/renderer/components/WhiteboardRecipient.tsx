import { useState } from 'react';
import { recipientChanged, type ProjectChatRecipient } from '../../shared/project-chat';
import type { ProjectSnapshot } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import { agentSetup } from './AgentSetup';
import { IdeaAgentSetup } from './IdeaAgentSetup';
import { projectChatText } from './project-chat-language';
import './whiteboard-recipient.css';

/** The agent that answers here is always the one shown. A running conversation moves to another one only on request.
 * A conversation that outlives this view keeps for itself who answered last. */
export function useWhiteboardRecipient(talking: boolean, kept?: { to?: string; keep(key?: string): void }) {
  const t = projectChatText[useUiLanguage()];
  const [recipient, show] = useState<ProjectChatRecipient | null>();
  const [ready, setReady] = useState(false);
  const own = useState<string>();
  const [talkedTo, setTalkedTo] = kept ? [kept.to, kept.keep] : own;
  const [epoch, setEpoch] = useState(0);
  const unconfirmed = !!recipient && talking && talkedTo !== recipient.key;
  return {
    recipient, epoch, unconfirmed, show, setReady,
    key: ready && !unconfirmed ? recipient?.key : undefined,
    accept: () => setTalkedTo(recipient?.key),
    /** The sentence for a question that Main refused, or nothing for every other error. */
    refused(message: string) {
      if (!message.includes(recipientChanged)) return undefined;
      show(null); setReady(false); setEpoch(value => value + 1);
      return t.changedRecipient;
    },
  };
}

export function WhiteboardRecipient({ state, agents, disabled, onOpenAgents }: {
  state: ReturnType<typeof useWhiteboardRecipient>; agents: ProjectSnapshot['agents']; disabled: boolean; onOpenAgents?: () => void;
}) {
  const language = useUiLanguage();
  const t = projectChatText[language];
  return <div className="wb-recipient">
    {state.recipient && <small>{t.recipient} · {agentSetup(state.recipient, language)}</small>}
    <IdeaAgentSetup key={state.epoch} agents={agents} context="project" disabled={disabled}
      onReadyChange={state.setReady} onRecipient={state.show} onOpenAgents={onOpenAgents} />
    {state.unconfirmed && <p role="alert">{t.checkRecipient}{' '}
      <button type="button" className="text-button" disabled={disabled} onClick={state.accept}>{t.confirmRecipient}</button></p>}
  </div>;
}
