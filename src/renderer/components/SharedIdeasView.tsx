import { useEffect, useLayoutEffect, useState } from 'react';
import { ArrowUpRight, PenLine, Send } from 'lucide-react';
import { BRAINSTORM_QUESTION } from '../../shared/brainstorm';
import type { AgentPreset } from '../../shared/types';
import { BrainstormConversation, BrainstormDisclosure, useBrainstorm } from './BrainstormConversation';
import { ConversationAgentSetup } from './ConversationAgentSetup';
import { HostedDraftPreview } from './HostedDraftPreview';
import { useTeamConversationAccess, type ConversationAccessProps } from './useTeamConversationAccess';
import './ideas.css';

interface Props extends ConversationAccessProps {
  onOpenAgents?: () => void;
  onOpenWhiteboard?: (nodeId: string) => void;
}
interface Access { memberId: string; writable: boolean }
const questions = new Map<string, string>();

function TeamIdeas({ workspaceId, projectId, onOpenAgents, onOpenWhiteboard, access, registerLeaveGuard }: Props & { access: Access }) {
  const key = JSON.stringify([workspaceId, projectId, access.memberId]);
  const [message, setMessage] = useState(questions.get(key) ?? '');
  const [agents, setAgents] = useState<AgentPreset[] | null>();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [shared, setShared] = useState<{ id: string; title: string }>();
  // A slow profile lookup must not block writing or delay a change in project access.
  useEffect(() => {
    let active = true;
    async function loadAgents() {
      try {
        const value = await window.studio.agents();
        if (active) setAgents(value);
      } catch {
        if (active) { setReady(false); setAgents(null); }
      }
    }
    void loadAgents();
    return () => { active = false; };
  }, [access]);
  useLayoutEffect(() => {
    if (!access.writable) { setWriting(false); setShared(undefined); }
  }, [access.writable]);
  useLayoutEffect(() => registerLeaveGuard?.(() => !busy && !writing && (!message.trim() ||
    window.confirm('Ideenraum verlassen? Die ungesendete Nachricht bleibt vorerst in diesem Fenster.'))),
  [registerLeaveGuard, busy, writing, message]);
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
  return <section className="shared-ideas" aria-label="Ideenraum">
    {access.writable && <div className="shared-idea-entry">
      <button type="button" className="secondary-button shared-idea-new" aria-haspopup="dialog" disabled={busy}
        onClick={() => setWriting(true)}><PenLine size={16} aria-hidden />Eigene Idee schreiben</button>
      {shared ? <div className="shared-idea-saved" role="status" data-node-id={shared.id}>
        <span>„<bdi>{shared.title}</bdi>“ als Entwurf geteilt.</span>
        {onOpenWhiteboard && <button type="button" className="text-button" disabled={busy}
          onClick={() => onOpenWhiteboard(shared.id)}>Entwurf im Whiteboard öffnen<ArrowUpRight size={14} aria-hidden /></button>}
      </div> : <span>Für Entwürfe im Team-Whiteboard brauchst du keinen Agenten.</span>}
      {writing && <HostedDraftPreview source="manual" {...team} projectId={projectId}
        onDismiss={() => setWriting(false)} onShared={(id, title) => { setShared({ id, title }); setWriting(false); }} />}
    </div>}
    <h2>Privates Ideengespräch</h2>
    <p>{access.writable ? 'Dein Team sieht nur Vorschläge, die du im Whiteboard teilst.' :
      'Du kannst Ideen privat besprechen. Für einen gemeinsamen Entwurf brauchst du Schreibrechte im Whiteboard.'}</p>
    {agents ? <ConversationAgentSetup scope={{ role: 'ideas', projectId, team }} agents={agents} onReadyChange={setReady}
      onOpenAgents={onOpenAgents} disabled={busy} /> : <p role="status">{agents === null
        ? 'Agentenprofile konnten nicht geladen werden.' : 'Agentenprofile laden…'}</p>}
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
    const workspace = await window.studio.teamWorkspace(workspaceId);
    const project = workspace.projects.find(item => item.id === projectId);
    if (!project || workspace.member.workspaceId !== workspaceId || workspace.member.revokedAt) throw new Error();
    return { memberId: workspace.member.id, writable: project.canEditDraft };
  });
  if (error) return <div className="shared-ideas" role="alert">{error}
    <button type="button" className="text-button" onClick={refresh}>Erneut prüfen</button>
  </div>;
  if (!access) return <p className="shared-ideas" role="status">Projektzugriff prüfen…</p>;
  return <TeamIdeas key={JSON.stringify([workspaceId, projectId, access.memberId])} {...props} access={access} />;
}
