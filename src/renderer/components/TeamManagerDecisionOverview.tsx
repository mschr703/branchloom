import { useUiLanguage } from '../ui-language';
import { decisionCopy } from './decision-language';
import { languageLocale } from '../language';
import { shownFailure } from '../phrase-book';
import { AgentIdentity } from './AgentIdentity';
import { useDecisionPart } from './DecisionParts';
import { managerReplyLabel } from './manager-reply-language';
import { focusTeamRequest } from './TeamRequestGroup';
import { useEffect, useRef, useState } from 'react';
import { teamManagerDecisionItems, withCardChanges, type TeamManagerDecisionItem } from '../team-manager-decisions';
import { failureText } from '../failure-text';
import { cardChangeText } from './chat-card-change-language';
import { TeamCardChangeRequestView } from './TeamCardChange';
import { teamCardChangeText } from './team-card-change-language';
import { useTeamCardChanges } from './use-team-card-changes';
import type { TeamCardPlanningSource } from '../../main/team-card-planning-requests';
import './team-manager-decisions.css';

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const MAX_VISIBLE = 5;
const RIGHTS_ERROR = 'Current project approval rights are unavailable.';

/** A small, source-backed project view. The existing inboxes remain responsible for decisions. */
export function TeamManagerDecisionOverview({ workspaceId, projectId, memberId, onOpenNode, onOpenCard }: {
  workspaceId: string; projectId: string; memberId?: string; onOpenNode: (nodeId: string) => void;
  onOpenCard: (cardId: string, requestId: string) => boolean;
}) {
  const language = useUiLanguage();
  const t = decisionCopy[language];
  const locale = languageLocale(language);
  const [requests, setItems] = useState<TeamManagerDecisionItem[]>([]);
  const changes = useTeamCardChanges({ workspaceId, projectId, expectedMemberId: memberId ?? '' }, !!memberId);
  const [openChange, setOpenChange] = useState<string>();
  const items = withCardChanges(requests, changes.list?.items ?? [], openChange);
  // An older team server has no such requests.
  const changeProblem = changes.failure !== undefined && failureText(changes.failure) !== 'Bitte den Teamserver aktualisieren.';
  const [expanded, setExpanded] = useState(false);
  const [limited, setLimited] = useState(false);
  const [observedAt, setObservedAt] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sourceReview, setSourceReview] = useState<(TeamCardPlanningSource & { cardId: string }) | null>(null);
  const sequence = useRef(0);
  const sourceReadSequence = useRef(0);
  const requestReadSequence = useRef(0);

  useEffect(() => {
    let active = true;
    let pending = false;
    let rerunWhenIdle = false;
    const generation = ++sequence.current;
    sourceReadSequence.current += 1;
    requestReadSequence.current += 1;
    setExpanded(false); setItems([]); setLimited(false); setObservedAt(''); setLoading(true); setError(''); setNotice(''); setSourceReview(null);
    const load = async () => {
      if (!active || document.hidden) return;
      if (pending) { rerunWhenIdle = true; return; }
      pending = true;
      const requestGeneration = requestReadSequence.current;
      const current = () => active && sequence.current === generation &&
        requestReadSequence.current === requestGeneration && !document.hidden;
      try {
        const workspace = await window.studio.teamWorkspace(workspaceId);
        const project = workspace.projects.find((item) => item.id === projectId);
        if (!['owner', 'admin'].includes(workspace.member.role) || !project?.canAcceptPlan)
          throw new Error(RIGHTS_ERROR);
        const [tasks, bundles, cards] = await Promise.all([
          window.studio.listTeamPlanRequests({ workspaceId, projectId }),
          window.studio.listTeamPlanBundles({ workspaceId, projectId }),
          project.canManageTask ? window.studio.pendingCardPlanningDecisions({ workspaceId, projectId })
            : Promise.resolve({ items: [], truncated: false }),
        ]);
        if (!current()) return;
        const latest = await window.studio.teamWorkspace(workspaceId);
        if (!['owner', 'admin'].includes(latest.member.role) ||
          !latest.projects.some((item) => item.id === projectId && item.canAcceptPlan))
          throw new Error(RIGHTS_ERROR);
        if (current()) {
          // A newer poll result supersedes a decision click that is still awaiting its own read.
          requestReadSequence.current += 1;
          const canReviewCards = latest.projects.some((item) => item.id === projectId && item.canManageTask);
          const nextItems = teamManagerDecisionItems(projectId, tasks, bundles, canReviewCards ? cards.items : []);
          setItems(nextItems);
          setSourceReview((previous) => previous && nextItems.some((item) => item.kind === 'card'
            && item.id === previous.requestId && item.cardId === previous.cardId) ? previous : null);
          setLimited(tasks.length === 100 || bundles.length === 100 || (canReviewCards && cards.truncated));
          setObservedAt(new Date().toISOString()); setError(''); setLoading(false); setNotice('');
        }
      } catch (reason) {
        if (current()) { setItems([]); setSourceReview(null); setLimited(false); setObservedAt('');
          setError(messageOf(reason)); setLoading(false); }
      } finally {
        pending = false;
        if (rerunWhenIdle && active && !document.hidden) { rerunWhenIdle = false; void load(); }
      }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 8_000);
    const visible = () => {
      if (document.hidden) {
        sourceReadSequence.current += 1;
        requestReadSequence.current += 1;
        setItems([]); setLimited(false); setObservedAt(''); setSourceReview(null); setLoading(true); setNotice('');
      } else void load();
    };
    document.addEventListener('visibilitychange', visible);
    return () => { active = false; sequence.current += 1; sourceReadSequence.current += 1;
      requestReadSequence.current += 1; clearInterval(timer);
      document.removeEventListener('visibilitychange', visible); };
  }, [workspaceId, projectId]);

  const openRequest = async (item: Exclude<TeamManagerDecisionItem, { kind: 'change' }>, destination: 'request' | 'source' = 'request') => {
    const generation = sequence.current;
    let request = ++requestReadSequence.current;
    sourceReadSequence.current += 1;
    setSourceReview(null);
    setNotice(t.current);
    const current = () => sequence.current === generation && requestReadSequence.current === request && !document.hidden;
    try {
      const workspace = await window.studio.teamWorkspace(workspaceId);
      if (!current()) return;
      const project = workspace.projects.find((entry) => entry.id === projectId);
      if (!['owner', 'admin'].includes(workspace.member.role) || !project?.canAcceptPlan ||
        (item.kind === 'card' && !project.canManageTask)) throw new Error(RIGHTS_ERROR);
      const pending = item.kind === 'card'
        ? (await window.studio.pendingCardPlanningDecisions({ workspaceId, projectId })).items
          .some((entry) => entry.requestId === item.id && entry.cardId === item.cardId)
        : item.kind === 'task'
          ? (await window.studio.listTeamPlanRequests({ workspaceId, projectId }))
            .some((entry) => entry.id === item.id && entry.projectId === projectId && entry.status === 'pending' &&
              entry.nodeId === item.sourceNodeId)
          : (await window.studio.listTeamPlanBundles({ workspaceId, projectId }))
            .some((entry) => entry.id === item.id && entry.projectId === projectId && entry.status === 'pending' &&
              entry.preview.sourceNodeId === item.sourceNodeId);
      if (!current()) return;
      const latest = await window.studio.teamWorkspace(workspaceId);
      if (!current()) return;
      const latestProject = latest.projects.find((entry) => entry.id === projectId);
      if (!['owner', 'admin'].includes(latest.member.role) || !latestProject?.canAcceptPlan ||
        (item.kind === 'card' && !latestProject.canManageTask)) throw new Error(RIGHTS_ERROR);
      // A polling read started while this click was in flight must not restore older rows.
      request = ++requestReadSequence.current;
      if (!pending) {
        setItems((previous) => previous.filter((entry) => entry.kind !== item.kind || entry.id !== item.id));
        setNotice(t.gone);
        return;
      }
      if (item.kind === 'card') {
        setNotice(onOpenCard(item.cardId, item.id) ? '' : t.missingCard);
        return;
      }
      if (destination === 'source') {
        onOpenNode(item.sourceNodeId);
        setNotice('');
        return;
      }
      const id = item.kind === 'task' ? `team-plan-request-${item.id}` : `team-plan-bundle-request-${item.id}`;
      const target = document.getElementById(id);
      if (target) {
        setNotice('');
        focusTeamRequest(target);
      }
      else setNotice(t.missingReview);
    } catch (reason) {
      if (!current()) return;
      requestReadSequence.current += 1;
      setItems([]); setLimited(false); setObservedAt('');
      setError(messageOf(reason)); setNotice('');
    }
  };
  const inspectCardSource = async (item: Extract<TeamManagerDecisionItem, { kind: 'card' }>) => {
    const generation = sequence.current;
    let requestRead = ++requestReadSequence.current;
    const request = ++sourceReadSequence.current;
    setNotice(''); setSourceReview(null);
    const current = () => sequence.current === generation && sourceReadSequence.current === request
      && requestReadSequence.current === requestRead && !document.hidden;
    try {
      const source = await window.studio.teamCardPlanningSource({ workspaceId, projectId,
        cardId: item.cardId, requestId: item.id });
      if (!current()) return;
      const pending = await window.studio.pendingCardPlanningDecisions({ workspaceId, projectId });
      if (!current()) return;
      const workspace = await window.studio.teamWorkspace(workspaceId);
      if (!current()) return;
      if (!['owner', 'admin'].includes(workspace.member.role) ||
        !workspace.projects.some((project) => project.id === projectId &&
          project.canAcceptPlan && project.canManageTask))
        throw new Error(RIGHTS_ERROR);
      // Discard any older poll that started while this source was being rechecked.
      requestRead = ++requestReadSequence.current;
      if (!pending.items.some((entry) => entry.requestId === item.id && entry.cardId === item.cardId)) {
        setItems((previous) => previous.filter((entry) => entry.kind !== 'card' || entry.id !== item.id));
        setNotice(t.gone);
        return;
      }
      if (source.requestId !== item.id || !source.available)
        throw new Error(t.missingMessage);
      setSourceReview({ ...source, cardId: item.cardId });
    } catch (reason) {
      if (current()) {
        if (messageOf(reason) === RIGHTS_ERROR) {
          setItems([]); setLimited(false); setObservedAt(''); setError(messageOf(reason));
        } else setNotice(`${t.sourceError}: ${shownFailure(language, reason)}`);
      }
    }
  };
  const empty = !loading && !error && !items.length && !limited && !changeProblem;
  const spokenFor = useDecisionPart(empty ? 'quiet' : loading ? 'loading' : 'open');
  return <section className="team-manager-decisions" aria-label={t.myDecisions} data-empty={empty || undefined} data-spoken-for={spokenFor || undefined} hidden={spokenFor && !notice}>
    {!spokenFor && <><header>{!empty && <h3>{t.pending}</h3>}
      {observedAt ? <time dateTime={observedAt}>{t.asOf} {new Date(observedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</time> : null}
    </header>
    {loading ? <p role="status">{t.loadingDecisions}</p> : error ?
      <p className="inline-error" role="alert">{t.unavailable}: {shownFailure(language, error)}</p> :
      items.length ? <><ol>{items.slice(0, expanded ? items.length : MAX_VISIBLE).map((item) => <li key={`${item.kind}:${item.id}`}>
        <div>
          <small>{item.kind === 'change' ? cardChangeText.text(language, 'Änderung an einer Karte') : item.kind === 'card' ? t.cardPlanning : item.kind === 'task' ? t.box : t.linkedTasks} · {item.requesterName}
            {' · '}<time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</time>
          </small>
          <strong>{item.title}</strong>
          {item.kind !== 'change' && <span>{item.kind === 'card' ? item.hasSource ? t.withSource : t.cardChange
            : item.kind === 'task' ? t.addTask : t.connect}</span>}
        </div>
        {item.kind === 'change' ? <><div className="team-manager-decision-actions"><button type="button" aria-expanded={openChange === item.id}
            onClick={() => setOpenChange(openChange === item.id ? undefined : item.id)}>{openChange === item.id ? managerReplyLabel(language)('close') : t.reviewRequest}</button></div>
          {openChange === item.id && <div className="team-card-change"><TeamCardChangeRequestView item={item.request} changes={changes} named /></div>}</>
        : <div className="team-manager-decision-actions"><button type="button" onClick={() => void openRequest(item)}>{t.reviewRequest}</button>
          {item.kind === 'card' ? item.hasSource ? <button type="button"
              aria-expanded={sourceReview?.requestId === item.id && sourceReview.cardId === item.cardId}
              onClick={() => {
                if (sourceReview?.requestId === item.id && sourceReview.cardId === item.cardId) setSourceReview(null);
                else void inspectCardSource(item);
              }}>{sourceReview?.requestId === item.id ? t.closeSource : t.checkSource}</button> : null
            : <button type="button" onClick={() => void openRequest(item, 'source')}>{t.openSource}</button>}</div>}
        {item.kind === 'card' && sourceReview?.requestId === item.id && sourceReview.cardId === item.cardId ? <div className="team-manager-decision-source">
          {sourceReview.message && <>
            <strong>{t.savedMessage} · {sourceReview.message.authorName}</strong>
            {sourceReview.message.createdAt && <time dateTime={sourceReview.message.createdAt}>{new Date(sourceReview.message.createdAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</time>}
            <p>{sourceReview.message.body}</p>
          </>}
          {sourceReview.managerReply ? <><strong>{t.managerAnswer} · <AgentIdentity name={sourceReview.managerReply.agentName} role="management" /></strong>
            <time dateTime={sourceReview.managerReply.createdAt}>{new Date(sourceReview.managerReply.createdAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</time>
            <p className="team-decision-question">{sourceReview.managerReply.question}</p><p>{sourceReview.managerReply.restricted ? managerReplyLabel(language)('restricted') : sourceReview.managerReply.body}</p></> : null}</div> : null}
      </li>)}</ol>
        {items.length > MAX_VISIBLE && <button className="text-button" type="button" aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}>{expanded ? t.less : `${t.moreRequests} (${items.length - MAX_VISIBLE})`}</button>}
        {limited ? <p>{t.limited}</p> : null}
      </> : <p>{limited ? t.noLimited
        : t.noProject}</p>}</>}
    {changeProblem && <p className="inline-error" role="alert">{teamCardChangeText.text(language, 'Die Vorschläge sind gerade nicht erreichbar.')} {shownFailure(language, changes.failure)}</p>}
    {notice ? <p role="status">{notice}</p> : null}
  </section>;
}
