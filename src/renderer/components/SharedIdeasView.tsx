import { useUiLanguage } from '../ui-language';
import { ideasCopy } from './ideas-language';
import { useEffect, useLayoutEffect, useState } from 'react';
import { ArrowUpRight, PenLine } from 'lucide-react';
import { BRAINSTORM_QUESTION, type FeatureRequest } from '../../shared/brainstorm';
import type { TeamWhiteboardSnapshot } from '../../shared/team-whiteboard';
import { readConfirmedProject } from './useTeamProjectRead';
import { TeamWhiteboardBatch } from './TeamWhiteboardBatch';
import type { AgentPreset } from '../../shared/types';
import { BrainstormConversation, useBrainstorm } from './BrainstormConversation';
import { IdeaComposer } from './IdeaComposer';
import { HostedDraftPreview } from './HostedDraftPreview';
import { IdeaTaskPlan, type StarterPlan } from './IdeaTaskPlan';
import { ProjectPlanningButton, planningLimitation } from './ProjectPlanning';
import { TeamTrelloImport, type TeamTrelloReceipt } from './TeamTrelloImport';
import { planningText } from './project-planning-language';
import { teamTrelloText } from './team-trello-import-language';
import { SharedIdeaList } from './SharedIdeaList';
import { TeamIdeaCollection } from './TeamIdeaCollection';
import { useTeamConversationAccess, type ConversationAccessProps } from './useTeamConversationAccess';
import './ideas.css';

interface Props extends ConversationAccessProps {
  starterPlan?: StarterPlan;
  onOpenAgents?: () => void;
  onOpenWhiteboard?: (nodeId: string) => void;
  onOpenCard?: (cardId: string) => void;
  /** Changes with every refresh of the whole app. */
  refreshed?: number;
}
interface Access { memberId: string; destination: string; writable: boolean; propose: boolean; plan: boolean;
  archived: boolean; limitation: ReturnType<typeof planningLimitation> }
const questions = new Map<string, string>();

function TeamIdeas({ starterPlan, workspaceId, projectId, onOpenAgents, onOpenWhiteboard, onOpenCard, refreshed = 0, access, offline, registerLeaveGuard }: Props & { access: Access; offline: boolean }) {
  const t = ideasCopy[useUiLanguage()];
  const trello = teamTrelloText(useUiLanguage()), planning = planningText(useUiLanguage(), true);
  const [receipt, setReceipt] = useState<TeamTrelloReceipt>();
  const [imports, setImports] = useState(0);
  const [reloads, setReloads] = useState(0);
  const [transferred, setTransferred] = useState(false);
  const [chosen, setChosen] = useState<string[]>();
  const key = JSON.stringify([workspaceId, projectId, access.memberId]);
  const [message, setMessage] = useState(questions.get(key) ?? '');
  const [agents, setAgents] = useState<AgentPreset[] | null>();
  const [saving, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [shared, setShared] = useState<{ id: string; title: string }>();
  const [published, setPublished] = useState('');
  const [proposal, setProposal] = useState<{ snapshot: TeamWhiteboardSnapshot; id: string }>();
  const [problem, setProblem] = useState(false);
  // A slow profile lookup must not block writing or delay a change in project access.
  useEffect(() => {
    let active = true;
    async function loadAgents() {
      try {
        const value = await window.studio.agents();
        if (active) setAgents(value);
      } catch {
        if (active) setAgents(null);
      }
    }
    void loadAgents();
    return () => { active = false; };
  }, [access]);
  useLayoutEffect(() => {
    if (!access.writable) { setWriting(false); setShared(undefined); }
  }, [access.writable]);
  const team = { workspaceId, expectedMemberId: access.memberId };
  const chat = useBrainstorm({ projectId, team }, setBusy, async feature => {
    const id = await window.studio.shareBrainstormFeature({ ...team, projectId, title: feature.title.trim(), body: feature.body.trim(), mutationId: feature.id });
    setPublished(id);
    return id;
  });
  const busy = saving || chat.question.pending;
  useLayoutEffect(() => registerLeaveGuard?.(() => !saving && !chat.question.choosing && !writing && !proposal && (!message.trim() ||
    window.confirm(t.leave))),
  [registerLeaveGuard, saving, chat.question.choosing, writing, proposal, message, t]);
  function remember(text: string) {
    setMessage(text);
    questions.delete(key);
    if (questions.size >= 24) questions.delete(questions.keys().next().value!);
    if (text) questions.set(key, text);
  }
  async function propose(item: FeatureRequest & { savedId: string }) {
    if (busy || !access.propose) return;
    setBusy(true); setProblem(false);
    try {
      const { data } = await readConfirmedProject({ projectId, ...team }, async (scope, { project }) => {
        if (project.archived || !project.canProposePlan) throw Error();
        return window.studio.teamWhiteboard({ ...scope, levels: true });
      });
      const node = data.nodes.find(row => row.id === item.savedId);
      if (data.projectId !== projectId || node?.projectId !== projectId || node.title !== item.title ||
        node.description !== item.body || node.planState !== 'draft') throw Error();
      setProposal({ snapshot: data, id: item.savedId });
    } catch { setProblem(true); }
    finally { setBusy(false); }
  }
  const planBlocked = busy || writing || !!proposal || !!message.trim();
  const planner = !access.archived && <>
    {access.plan && !access.limitation && <IdeaTaskPlan scope={{ projectId, team }} chosen={chosen} handoff={chat.handoff} starterPlan={starterPlan}
      roomHasEntry={!chosen}
      disabled={planBlocked} onOpenCard={onOpenCard} onApplied={() => setPublished(crypto.randomUUID())} />}
    <ProjectPlanningButton scope={{ projectId, team, source: 'ideas' }} ideaPicker
    disabled={planBlocked} limitation={access.limitation} className="text-button" chosen={chosen}
    onApplied={() => { setShared(undefined); setTransferred(true); setPublished(crypto.randomUUID()); }} onOpenCard={onOpenCard} />
  </>;
  // While somebody chooses, the way into the planning stands beside the choice.
  const entry = !chosen && planner;
  return <section className="shared-ideas" aria-label={t.ideas} hidden={offline} inert={offline}>
    {!access.writable && entry}
    {access.writable && <header className="shared-idea-entry">
      <h2>{t.ideas}</h2>
      <button type="button" className="text-button shared-idea-new" title={t.noAgent} aria-haspopup="dialog" disabled={busy}
        onClick={() => setWriting(true)}><PenLine size={16} aria-hidden />{t.write}</button>
      {access.plan && <TeamTrelloImport scope={{ ...team, projectId }} destination={access.destination}
        disabled={busy || writing || !!proposal} onShared={result => { setShared(undefined); setReceipt(result); setImports(value => value + 1); }} />}
      {!receipt && entry}
      {shared ? <div className="shared-idea-saved" role="status" data-node-id={shared.id}>
        <span><bdi>{shared.title}</bdi> {t.shared}</span>
        {onOpenWhiteboard && <button type="button" className="text-button" disabled={busy}
          onClick={() => onOpenWhiteboard(shared.id)}>{t.openDraft}<ArrowUpRight size={14} aria-hidden /></button>}
      </div> : null}
      {receipt && <div className="tt-result">
        <div role="status">
          <strong>{trello('created')} · {receipt.created} / {trello('skipped')} · {receipt.skipped}</strong>
          <p>{trello('next')}</p>
        </div>
        {entry}
      </div>}
      {writing && <HostedDraftPreview source="manual" {...team} projectId={projectId}
        onDismiss={() => setWriting(false)} onShared={(id, title) => { setReceipt(undefined); setShared({ id, title }); setPublished(id); setWriting(false); }} />}
    </header>}
    <div className="shared-idea-content"><div className="shared-idea-shelf">
    <TeamIdeaCollection version={[imports, reloads, refreshed, published].join()} {...team} projectId={projectId} onOpenCard={onOpenCard}
      undo={access.plan ? { justTransferred: transferred, disabled: busy || writing || !!proposal, onBusy: setBusy, onUndone: () => setPublished(crypto.randomUUID()) } : undefined}
      choice={access.plan ? { ids: chosen, set: setChosen } : undefined} />
    {chosen && <div className="team-idea-chosen">
      <strong role="status">{planning('selected')} · {chosen.length}</strong>
      <button type="button" className="text-button" disabled={busy} onClick={() => setChosen(undefined)}>{t.clear}</button>
      {planner}
    </div>}
    {onOpenWhiteboard && typeof window.studio.teamWhiteboard === 'function' &&
      <SharedIdeaList key={published} {...team} projectId={projectId} disabled={busy || writing} refreshed={refreshed} onReload={() => setReloads(value => value + 1)}
        onOpenWhiteboard={onOpenWhiteboard} onOpenCard={onOpenCard} />}
    </div>
    <aside className="shared-idea-chat" aria-label={t.private}>
    <h2>{t.private}</h2>
    <p>{access.writable ? t.privacy :
      t.readOnly}</p>
    <BrainstormConversation chat={chat} busy={busy} hasQuestion={!!message.trim()} chosen={chosen} planBlocked={planBlocked} onOpen={onOpenWhiteboard} canSave={access.writable}
      canPlan={access.plan && !access.archived && !access.limitation} onOpenCard={onOpenCard} onPlanApplied={() => setPublished(crypto.randomUUID())} onPropose={access.propose ? item => void propose(item) : undefined}>
      {agents ? <IdeaComposer key={chat.conversation} agents={agents} scope={{ role: 'ideas', projectId, team }} value={message} limit={BRAINSTORM_QUESTION} label={t.message}
        placeholder={t.brainstorm} send={t.askPrivate} busy={busy} onChange={remember} question={chat.question} onSend={chat.ask} continues={!!chat.rounds.length} onOpenAgents={onOpenAgents} />
        : <p role="status">{agents === null ? t.agentError : t.loadingAgents}</p>}
    </BrainstormConversation>
    {problem && <p role="alert">{t.missing}</p>}
    </aside></div>
    {proposal && access.propose && <TeamWhiteboardBatch workspaceId={workspaceId} projectId={projectId}
      memberId={access.memberId} snapshot={proposal.snapshot} ids={[proposal.id]} accept={false} disabled={false}
      onClose={() => setProposal(undefined)} onBusyChange={setBusy} refresh={async () => setPublished(crypto.randomUUID())} />}
  </section>;
}

export function SharedIdeasView(props: Props) {
  const t = ideasCopy[useUiLanguage()];
  const { workspaceId, projectId } = props;
  const { value, kept, error, refresh } = useTeamConversationAccess(props, async () => {
    const workspace = await window.studio.teamWorkspace(workspaceId);
    const project = workspace.projects.find(item => item.id === projectId);
    if (!project || workspace.member.workspaceId !== workspaceId || workspace.member.revokedAt) throw new Error();
    const plan = !project.archived && (workspace.member.role === 'owner' || workspace.member.role === 'admin')
      && project.canAcceptPlan && project.canManageTask;
    return { memberId: workspace.member.id, destination: [workspace.workspaceName, project.name].filter(Boolean).join(' · '),
      writable: !project.archived && project.canEditDraft, plan,
      archived: !!project.archived, limitation: planningLimitation(plan, project),
      propose: !plan && !project.archived && project.canProposePlan };
  });
  // Nobody refused anything while the team server is silent. An idea somebody is writing then stays open.
  const access = value ?? kept;
  return <>
    {error ? <div className="shared-ideas" role="alert">{error}
      <button type="button" className="text-button" onClick={refresh}>{t.retry}</button>
    </div> : !access && <p className="shared-ideas" role="status">{t.access}</p>}
    {access && <TeamIdeas key={JSON.stringify([workspaceId, projectId, access.memberId, access.propose, access.plan])} {...props} access={access} offline={!value} />}
  </>;
}
