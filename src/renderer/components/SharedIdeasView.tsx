import { useLayoutEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { BRAINSTORM_QUESTION } from '../../shared/brainstorm';
import type { AgentPreset } from '../../shared/types';
import { BrainstormConversation, BrainstormDisclosure, useBrainstorm } from './BrainstormConversation';
import { ConversationAgentSetup } from './ConversationAgentSetup';
import { useTeamConversationAccess, type ConversationAccessProps } from './useTeamConversationAccess';
import './ideas.css';

interface Props extends ConversationAccessProps {
  onOpenAgents?: () => void;
  onOpenWhiteboard?: (nodeId: string) => void;
}
interface Access { memberId: string; writable: boolean; agents: AgentPreset[] }
const questions = new Map<string, string>();

function PrivateTeamIdeas({ workspaceId, projectId, onOpenAgents, onOpenWhiteboard, access, registerLeaveGuard }: Props & { access: Access }) {
  const key = JSON.stringify([workspaceId, projectId, access.memberId]);
  const [message, setMessage] = useState(questions.get(key) ?? '');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => registerLeaveGuard?.(() => !busy && (!message.trim() ||
    window.confirm('Ideenraum verlassen? Die ungesendete Nachricht bleibt vorerst in diesem Fenster.'))),
  [registerLeaveGuard, busy, message]);
  const team = { workspaceId, expectedMemberId: access.memberId };
  const chat = useBrainstorm({ projectId, team }, setBusy, feature =>
    window.studio.shareBrainstormFeature({ ...team, projectId, title: feature.title.trim(), body: feature.body.trim(), mutationId: feature.id }));
  function remember(text: string) {
    setMessage(text);
    questions.delete(key);
    if (questions.size >= 24) questions.delete(questions.keys().next().value!);
    if (text) questions.set(key, text);
  }
  async function send() {
    if (!ready || busy || !message.trim()) return;
    if (await chat.ask(message)) remember('');
  }
  return <section className="shared-ideas" aria-label="Privater Ideenraum">
    <h2>Privates Ideengespräch</h2>
    <p>{access.writable ? 'Dein Team sieht nur Vorschläge, die du im Whiteboard teilst.' :
      'Du kannst Ideen privat besprechen. Für einen gemeinsamen Entwurf brauchst du Schreibrechte im Whiteboard.'}</p>
    <ConversationAgentSetup scope={{ role: 'ideas', projectId, team }} agents={access.agents} onReadyChange={setReady}
      onOpenAgents={onOpenAgents} disabled={busy} />
    <BrainstormConversation chat={chat} busy={busy} onOpen={onOpenWhiteboard} canSave={access.writable} />
    <form className="ideas-ask" onSubmit={event => { event.preventDefault(); void send(); }}>
      <label>Nachricht<textarea rows={3} value={message} maxLength={BRAINSTORM_QUESTION} onChange={event => remember(event.target.value)}
        placeholder="Welche Funktionen könnten wir noch ergänzen?" disabled={busy} /></label>
      <button type="submit" className="secondary-button" disabled={!ready || busy || !message.trim()}>
        <Send size={16} aria-hidden />{busy ? 'Bitte warten…' : 'Privat besprechen'}
      </button>
    </form>
    <BrainstormDisclosure team />
  </section>;
}

export function SharedIdeasView(props: Props) {
  const { workspaceId, projectId } = props;
  const { value: access, error, refresh } = useTeamConversationAccess(props, async () => {
    const [workspace, agents] = await Promise.all([window.studio.teamWorkspace(workspaceId), window.studio.agents()]);
    const project = workspace.projects.find(item => item.id === projectId);
    if (!project || workspace.member.workspaceId !== workspaceId) throw new Error();
    return { agents, memberId: workspace.member.id, writable: project.canEditDraft };
  });
  if (error) return <div className="shared-ideas" role="alert">{error}
    <button type="button" className="text-button" onClick={refresh}>Erneut prüfen</button>
  </div>;
  if (!access) return <p className="shared-ideas" role="status">Projektzugriff prüfen…</p>;
  return <PrivateTeamIdeas key={JSON.stringify([workspaceId, projectId, access.memberId])} {...props} access={access} />;
}
