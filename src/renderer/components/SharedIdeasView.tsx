import { useUiLanguage } from '../ui-language';
import { ideasCopy } from './ideas-language';
import { useEffect, useLayoutEffect, useState } from 'react';
import { ArrowUpRight, PenLine, Send } from 'lucide-react';
import { BRAINSTORM_QUESTION } from '../../shared/brainstorm';
import type { AgentPreset } from '../../shared/types';
import { BrainstormConversation, BrainstormDisclosure, useBrainstorm } from './BrainstormConversation';
import { ConversationAgentSetup } from './ConversationAgentSetup';
import { HostedDraftPreview } from './HostedDraftPreview';
import { SharedIdeaList } from './SharedIdeaList';
import { useTeamConversationAccess, type ConversationAccessProps } from './useTeamConversationAccess';
import './ideas.css';

interface Props extends ConversationAccessProps {
  onOpenAgents?: () => void;
  onOpenWhiteboard?: (nodeId: string) => void;
  onOpenCard?: (cardId: string) => void;
}
interface Access { memberId: string; writable: boolean }
const questions = new Map<string, string>();

function TeamIdeas({ workspaceId, projectId, onOpenAgents, onOpenWhiteboard, onOpenCard, access, registerLeaveGuard }: Props & { access: Access }) {
  const t = ideasCopy[useUiLanguage()];
  const key = JSON.stringify([workspaceId, projectId, access.memberId]);
  const [message, setMessage] = useState(questions.get(key) ?? '');
  const [agents, setAgents] = useState<AgentPreset[] | null>();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [shared, setShared] = useState<{ id: string; title: string }>();
  const [published, setPublished] = useState('');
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
    window.confirm(t.leave))),
  [registerLeaveGuard, busy, writing, message, t]);
  const team = { workspaceId, expectedMemberId: access.memberId };
  const chat = useBrainstorm({ projectId, team }, setBusy, async feature => {
    const id = await window.studio.shareBrainstormFeature({ ...team, projectId, title: feature.title.trim(), body: feature.body.trim(), mutationId: feature.id });
    setPublished(id);
    return id;
  });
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
  return <section className="shared-ideas" aria-label={t.ideas}>
    {access.writable && <div className="shared-idea-entry">
      <button type="button" className="secondary-button shared-idea-new" aria-haspopup="dialog" disabled={busy}
        onClick={() => setWriting(true)}><PenLine size={16} aria-hidden />{t.write}</button>
      {shared ? <div className="shared-idea-saved" role="status" data-node-id={shared.id}>
        <span><bdi>{shared.title}</bdi> {t.shared}</span>
        {onOpenWhiteboard && <button type="button" className="text-button" disabled={busy}
          onClick={() => onOpenWhiteboard(shared.id)}>{t.openDraft}<ArrowUpRight size={14} aria-hidden /></button>}
      </div> : <span>{t.noAgent}</span>}
      {writing && <HostedDraftPreview source="manual" {...team} projectId={projectId}
        onDismiss={() => setWriting(false)} onShared={(id, title) => { setShared({ id, title }); setPublished(id); setWriting(false); }} />}
    </div>}
    {onOpenWhiteboard && typeof window.studio.teamWhiteboard === 'function' &&
      <SharedIdeaList key={published} {...team} projectId={projectId} disabled={busy || writing}
        onOpenWhiteboard={onOpenWhiteboard} onOpenCard={onOpenCard} />}
    <h2>{t.private}</h2>
    <p>{access.writable ? t.privacy :
      t.readOnly}</p>
    {agents ? <ConversationAgentSetup scope={{ role: 'ideas', projectId, team }} agents={agents} onReadyChange={setReady}
      onOpenAgents={onOpenAgents} disabled={busy} /> : <p role="status">{agents === null
        ? t.agentError : t.loadingAgents}</p>}
    <BrainstormConversation chat={chat} busy={busy} onOpen={onOpenWhiteboard} canSave={access.writable} />
    <form className="ideas-ask" onSubmit={event => { event.preventDefault(); void send(); }}>
      <label>{t.message}<textarea rows={3} value={message} maxLength={BRAINSTORM_QUESTION} onChange={event => remember(event.target.value)}
        placeholder={t.brainstorm} disabled={busy} /></label>
      <button type="submit" className="secondary-button" disabled={!ready || busy || !message.trim()}>
        <Send size={16} aria-hidden />{busy ? t.wait : t.askPrivate}
      </button>
    </form>
    <BrainstormDisclosure team />
  </section>;
}

export function SharedIdeasView(props: Props) {
  const t = ideasCopy[useUiLanguage()];
  const { workspaceId, projectId } = props;
  const { value: access, error, refresh } = useTeamConversationAccess(props, async () => {
    const workspace = await window.studio.teamWorkspace(workspaceId);
    const project = workspace.projects.find(item => item.id === projectId);
    if (!project || workspace.member.workspaceId !== workspaceId || workspace.member.revokedAt) throw new Error();
    return { memberId: workspace.member.id, writable: project.canEditDraft };
  });
  if (error) return <div className="shared-ideas" role="alert">{error}
    <button type="button" className="text-button" onClick={refresh}>{t.retry}</button>
  </div>;
  if (!access) return <p className="shared-ideas" role="status">{t.access}</p>;
  return <TeamIdeas key={JSON.stringify([workspaceId, projectId, access.memberId])} {...props} access={access} />;
}
