import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AgentCaption } from './AgentCaption';
import { ArrowRight, Inbox } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import type { ReviewInboxItem, ReviewInboxPage } from '../../shared/review-inbox';
import type { GlobalInboxItem } from '../../shared/global-inbox';
import type { TeamPlanRequest } from '../../shared/team-whiteboard';
import { decisionItems, filterDecisionItems, type DecisionFilter } from '../decision-inbox';
import { CrossProjectInbox } from './CrossProjectInbox';
import { RequirementConflictsPanel } from './RequirementConflictsPanel';
import { AgentQuestions } from './AgentQuestions';
import { inboxFirstPageChanged, useVisibleInboxRefresh } from '../inbox-refresh';
import { notifyInboxChanged } from '../decision-navigation';
import '../decision-inbox.css';

interface Props {
  teamReviews?: ReactNode;
  snapshot: ProjectSnapshot;
  onOpenWorkflow: (id: string) => void;
  onOpenQueue: () => void;
  onOpenSession: (id: string) => void;
  onOpenCard: (id: string) => void;
  onOpenDiffComment: (cardId: string, commentId: string) => void;
  onOpenQaReport: (cardId: string, reportId: string, intent?: 'design' | 'disclosure') => void;
  onAcknowledgeSession: (id: string) => void;
  onOpenPlan: (id: string) => void;
  onOpenGlobalItem?: (item: GlobalInboxItem) => void;
  onOpenTeamPlanRequest?: (target: { workspaceId: string; projectId: string; requestId: string }) => void;
}

function pauseTime(value: string | null): string | null {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
}
const messageOfTeamRequest = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

export function ReviewInboxList({ items, hasMore, busy, loadingMore, onOpenPlan, onOpenDiffComment, onOpenQaReport, onOpenCard, onAcknowledge, onLoadMore }: {
  items: ReviewInboxItem[]; hasMore: boolean; busy: string | null; loadingMore: boolean;
  onOpenPlan: (id: string) => void; onOpenDiffComment: (cardId: string, commentId: string) => void; onOpenQaReport: Props['onOpenQaReport']; onOpenCard: (id: string) => void;
  onAcknowledge: (item: ReviewInboxItem) => void; onLoadMore: () => void;
}) {
  const actions = {
    plan: { label: 'Plan-Review', action: 'Plan öffnen', open: (item: ReviewInboxItem) => onOpenPlan(item.sourceId) },
    diff: { label: 'Code-Review', action: 'Kommentar öffnen', open: (item: ReviewInboxItem) => onOpenDiffComment(item.sourceId, item.id) },
    guest: { label: 'Gastfeedback', action: 'Karte öffnen', open: (item: ReviewInboxItem) => onOpenCard(item.sourceId) },
    qa: { label: 'Browser-QA', action: 'Bericht öffnen', open: (item: ReviewInboxItem) => onOpenQaReport(item.sourceId, item.id) },
    design: { label: 'Designprüfung möglich', action: 'Aufnahme ansehen', open: (item: ReviewInboxItem) => onOpenQaReport(item.sourceId, item.id, 'design') },
    disclosure: { label: 'Lokaler Datenschutzcheck', action: 'Prüfung ansehen', open: (item: ReviewInboxItem) => onOpenQaReport(item.sourceId, item.id, 'disclosure') },
  };
  return <section className="decision-review-section" aria-label="Reviews und Feedback"><h3>Reviews und Feedback</h3><p>Eine Bestätigung hier gibt keinen Arbeitsschritt frei.</p>
    <div className="decision-list">{items.map((item) => <article className="decision-item decision-review-item"
      data-disclosure-id={item.kind === 'disclosure' ? item.id : undefined}
      data-qa-report-id={item.kind === 'qa' ? item.id : undefined} data-design-report-id={item.kind === 'design' ? item.id : undefined} key={`${item.kind}:${item.id}`}>
      <div className="decision-item-body"><div className="decision-meta"><span className="decision-kind">
        {actions[item.kind].label}{item.kind === 'qa' && (item.qaStatus === 'failed' ? ' · Fehler' : ' · Abbruch')}
      </span><time dateTime={item.createdAt}>{pauseTime(item.createdAt)}</time></div>
        <h4>{item.sourceTitle}</h4><p className="decision-context">{item.location}</p><p>{item.body}</p></div>
      <div className="decision-actions">
        <button className="secondary-button" type="button" onClick={() => actions[item.kind].open(item)}>{actions[item.kind].action} <ArrowRight size={15} aria-hidden="true" /></button>
        <button className="decision-subaction" type="button"
          aria-label={item.kind === 'design' || item.kind === 'disclosure' ? `Hinweis für ${item.sourceTitle} ausblenden`
            : `${actions[item.kind].label} · ${item.location} als ${item.kind === 'guest' ? 'gelesen' : 'geprüft'} markieren`}
          disabled={Boolean(busy)} onClick={() => onAcknowledge(item)}>
          {busy === `${item.kind}:${item.id}` ? 'Speichert…' : item.kind === 'design' || item.kind === 'disclosure' ? 'Hinweis ausblenden' : item.kind === 'guest' ? 'Als gelesen markieren' : 'Als geprüft markieren'}
        </button>
      </div>
    </article>)}</div>{hasMore ? <div className="decision-review-more"><p>Weitere passende Einträge sind vorhanden.</p><button className="secondary-button" type="button" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? 'Lade…' : 'Ältere Einträge laden'}</button></div> : null}
  </section>;
}

export function DecisionInbox({ snapshot, teamReviews, onOpenWorkflow, onOpenQueue, onOpenSession, onOpenCard, onOpenDiffComment, onOpenQaReport, onAcknowledgeSession, onOpenPlan, onOpenGlobalItem, onOpenTeamPlanRequest }: Props) {
  const [scope, setScope] = useState<'project' | 'all'>('project');
  const [category, setCategory] = useState<DecisionFilter>('all');
  const [query, setQuery] = useState('');
  const [reviewResult, setReviewResult] = useState<{ key: string; page: ReviewInboxPage } | null>(null);
  const [reviewError, setReviewError] = useState('');
  const [reviewBusy, setReviewBusy] = useState<string | null>(null);
  const [reviewLoadingMore, setReviewLoadingMore] = useState(false);
  const [reviewNotice, setReviewNotice] = useState('');
  const [reviewUpdateAvailable, setReviewUpdateAvailable] = useState(false);
  const [teamRequests, setTeamRequests] = useState<TeamPlanRequest[]>([]);
  const [teamWorkspaceId, setTeamWorkspaceId] = useState('');
  const [teamRequestError, setTeamRequestError] = useState('');
  // The embedded team view already lists these approvals. Only load a second, searchable
  // projection when the local filter needs it or no full team view is available.
  const teamRequestEnabled = Boolean(onOpenTeamPlanRequest && (!teamReviews || query.trim() || category === 'approval'));
  const teamFetchSequence = useRef(0);
  const reviewPolling = useRef(false);
  const activeProject = useRef(snapshot.project.id);
  activeProject.current = snapshot.project.id;
  const reviewKey = `${snapshot.project.id}\0${query.trim()}`;
  const activeReviewKey = useRef(reviewKey);
  activeReviewKey.current = reviewKey;
  const reviewRevision = useRef(0);
  const reviews = reviewResult?.key === reviewKey ? reviewResult.page : null;
  useEffect(() => { setCategory('all'); setQuery(''); }, [snapshot.project.id]);
  useEffect(() => {
    let active = true;
    setTeamRequests([]); setTeamWorkspaceId(''); setTeamRequestError('');
    if (!teamRequestEnabled || scope !== 'project') return () => { active = false; };
    let pending = false;
    const load = async () => {
      if (pending) return;
      pending = true;
      const sequence = ++teamFetchSequence.current;
      try {
        const link = await window.studio.teamProjectLink(snapshot.project.id);
        if (!active || teamFetchSequence.current !== sequence) return;
        if (!link) { setTeamRequests([]); setTeamWorkspaceId(''); return; }
        const workspace = await window.studio.teamWorkspace(link.workspaceId);
        if (!active || teamFetchSequence.current !== sequence) return;
        if (!workspace.projects.find((project) => project.id === snapshot.project.id)?.canAcceptPlan) {
          setTeamRequests([]); setTeamWorkspaceId(''); return;
        }
        const requests = await window.studio.listTeamPlanRequests({ workspaceId: link.workspaceId, projectId: snapshot.project.id });
        if (active && teamFetchSequence.current === sequence) { setTeamWorkspaceId(link.workspaceId); setTeamRequests(requests.filter((request) => request.status === 'pending')); setTeamRequestError(''); }
      } catch (reason) { if (active && teamFetchSequence.current === sequence) { setTeamRequests([]); setTeamRequestError(messageOfTeamRequest(reason)); } }
      finally { pending = false; }
    };
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 5_000);
    return () => { active = false; clearInterval(timer); };
  }, [snapshot.project.id, scope, teamRequestEnabled]);
  useEffect(() => {
    if (scope === 'all') return;
    let active = true;
    const revision = ++reviewRevision.current;
    setReviewResult(null); setReviewError(''); setReviewNotice(''); setReviewBusy(null); setReviewLoadingMore(false); setReviewUpdateAvailable(false);
    const timer = setTimeout(() => { void window.studio.reviewInboxItems({ projectId: snapshot.project.id, query: query.trim() }).then((page) => { if (active && reviewRevision.current === revision) setReviewResult({ key: reviewKey, page }); },
      (reason: unknown) => { if (active) setReviewError(reason instanceof Error ? reason.message : String(reason)); });
    }, query.trim() ? 150 : 0);
    return () => { active = false; reviewRevision.current++; clearTimeout(timer); };
  }, [snapshot.project.id, query, scope]);
  const items = decisionItems(snapshot);
  const visible = filterDecisionItems(items, category, query);
  const visibleReviews = category === 'all' || category === 'review' ? reviews?.items ?? [] : [];
  const visibleTeamRequests = category === 'all' || category === 'approval' ? teamRequests.filter((request) =>
    `${request.title} ${request.requesterName} ${request.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) : [];
  const hasItems = items.length > 0 || Boolean(reviews?.items.length) || teamRequests.length > 0;
  useVisibleInboxRefresh(() => {
    if (scope !== 'project' || !reviews || reviewBusy || reviewLoadingMore || reviewUpdateAvailable || reviewPolling.current) return;
    const key = reviewKey;
    const revision = ++reviewRevision.current;
    reviewPolling.current = true;
    void window.studio.reviewInboxItems({ projectId: snapshot.project.id, query: query.trim() }).then((fresh) => {
      if (activeReviewKey.current !== key || reviewRevision.current !== revision) return;
      if (reviews.items.length > 100) {
        if (inboxFirstPageChanged(reviews.items, fresh.items)) setReviewUpdateAvailable(true);
      } else {
        setReviewResult({ key, page: fresh });
        setReviewUpdateAvailable(false);
      }
      setReviewError('');
    }).catch((reason: unknown) => { if (activeReviewKey.current === key && reviewRevision.current === revision) setReviewError(reason instanceof Error ? reason.message : String(reason)); })
      .finally(() => { reviewPolling.current = false; });
  });
  async function reloadReviews() {
    if (reviewBusy || reviewLoadingMore || reviewPolling.current) return;
    const key = reviewKey;
    const revision = ++reviewRevision.current;
    reviewPolling.current = true;
    setReviewError('');
    try {
      const page = await window.studio.reviewInboxItems({ projectId: snapshot.project.id, query: query.trim() });
      if (activeReviewKey.current === key && reviewRevision.current === revision) { setReviewResult({ key, page }); setReviewUpdateAvailable(false); }
    } catch (reason) { if (activeReviewKey.current === key && reviewRevision.current === revision) setReviewError(reason instanceof Error ? reason.message : String(reason)); }
    finally { reviewPolling.current = false; }
  }
  async function loadMore() {
    if (!reviews?.hasMore || reviewLoadingMore || reviewPolling.current) return;
    const key = reviewKey;
    const revision = ++reviewRevision.current;
    setReviewLoadingMore(true); setReviewError('');
    try {
      const next = await window.studio.reviewInboxItems({ projectId: snapshot.project.id, query: query.trim(), offset: reviews.items.length });
      if (activeReviewKey.current === key && reviewRevision.current === revision) setReviewResult({ key, page: { items: [...reviews.items, ...next.items], hasMore: next.hasMore } });
    } catch (reason) { if (activeReviewKey.current === key) setReviewError(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (activeReviewKey.current === key) setReviewLoadingMore(false); }
  }
  async function acknowledge(item: ReviewInboxItem) {
    if (reviewBusy) return;
    const projectId = snapshot.project.id;
    const revision = ++reviewRevision.current;
    setReviewLoadingMore(false);
    setReviewBusy(`${item.kind}:${item.id}`); setReviewError(''); setReviewNotice('');
    try {
      if (item.kind === 'guest') await window.studio.acknowledgeGuestInboxComment({ projectId, commentId: item.id });
      else if (item.kind === 'qa') await window.studio.acknowledgeQaInboxReport({ projectId, reportId: item.id });
      else if (item.kind === 'design') await window.studio.dismissDesignInvitation({ projectId, cardId: item.sourceId, reportId: item.id });
      else if (item.kind === 'disclosure') await window.studio.dismissDisclosureNotice({ projectId, cardId: item.sourceId, reviewId: item.id });
      else await window.studio.acknowledgeReviewInboxComment({ projectId, kind: item.kind, commentId: item.id });
      const page = await window.studio.reviewInboxItems({ projectId, query: query.trim() });
      if (activeProject.current === projectId && activeReviewKey.current === reviewKey && reviewRevision.current === revision) {
        setReviewResult({ key: reviewKey, page });
        setReviewUpdateAvailable(false);
        setReviewNotice(item.kind === 'design' ? 'Hinweis ausgeblendet. Die Aufnahme bleibt auf der Karte.'
          : item.kind === 'disclosure' ? 'Hinweis ausgeblendet. Das Prüfergebnis bleibt auf der Karte.'
          : item.kind === 'qa' ? 'QA-Hinweis als geprüft markiert. Der Kartenbericht bleibt erhalten.'
          : item.kind === 'guest' ? 'Gastfeedback als gelesen markiert. Der Kommentar bleibt in den Projekteinstellungen erhalten.'
          : 'Kommentar als geprüft markiert. Der Originalkommentar bleibt an seiner Quelle.');
        notifyInboxChanged();
      }
    } catch (reason) { if (activeProject.current === projectId) setReviewError(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (activeProject.current === projectId) setReviewBusy(null); }
  }

  return <div className="standard-page decision-page">
    <div className="view-header"><div><h2>Entscheidungen</h2>
      {scope === 'all' && <p>Offene Hinweise aus allen lokalen Projekten.</p>}</div></div>
    {onOpenGlobalItem ? <div className="decision-scope" role="group" aria-label="Projektumfang">
      <button type="button" aria-pressed={scope === 'project'} onClick={() => setScope('project')}>Dieses Projekt</button>
      <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>Alle Projekte</button>
    </div> : null}
    {scope === 'all' && onOpenGlobalItem && <CrossProjectInbox onOpen={onOpenGlobalItem}
      onOpenTeamPlanRequest={onOpenTeamPlanRequest ? target => { setScope('project'); onOpenTeamPlanRequest(target); } : undefined} />}
    <div hidden={scope === 'all' && Boolean(onOpenGlobalItem)}>
    <AgentQuestions key={snapshot.project.id} projectId={snapshot.project.id} onOpenCard={onOpenCard} onOpenSession={onOpenSession} />
    {teamReviews}
    {teamRequestError ? <p className="inline-error" role="alert">Team-Anträge konnten nicht geladen werden: {teamRequestError}</p> : null}
    {visibleTeamRequests.length ? <section className="decision-review-section" aria-label="Team-Planungsanträge">
      <h3>Team-Planungsanträge</h3><p>Ein Projekt-Admin prüft den gespeicherten Whiteboard-Entwurf vor einer neuen Karte. Ein Antrag allein startet keinen Agenten.</p>
      <div className="decision-list">{visibleTeamRequests.map((request) => <article className="decision-item" key={request.id}>
        <div className="decision-item-body"><div className="decision-meta"><span className="decision-kind">Freigabe · {request.requesterName}</span><time dateTime={request.createdAt}>{pauseTime(request.createdAt)}</time></div>
          <h4>{request.title}</h4><p>{request.description || 'Keine Beschreibung'}</p><p className="decision-context">Whiteboard-Box · Revision {request.sourceRevision}</p></div>
        <div className="decision-actions"><button type="button" className="secondary-button" onClick={() => onOpenTeamPlanRequest?.({ workspaceId: teamWorkspaceId, projectId: snapshot.project.id, requestId: request.id })}>Antrag prüfen <ArrowRight size={15} aria-hidden="true" /></button></div>
      </article>)}</div></section> : null}

    {!reviews && !reviewError ? <p className="section-copy" role="status">Reviews und Feedback werden geladen…</p> : null}
    {reviewError ? <p className="inline-error" role="alert">Reviews und Feedback konnten nicht geladen werden: {reviewError}</p> : null}
    {reviewNotice ? <p className="inline-note" role="status">{reviewNotice}</p> : null}
    {reviewUpdateAvailable && scope === 'project' ? <p className="inline-note" role="status">Die ersten Inbox-Einträge haben sich geändert. <button type="button" className="decision-subaction" onClick={() => void reloadReviews()}>Liste aktualisieren</button></p> : null}
    {!hasItems && reviews && !query.trim() ? <div className="decision-empty"><Inbox size={18} aria-hidden="true" />Keine ausstehenden Reviews oder pausierten Abläufe.</div>
      : <>
        {items.length + (reviews?.items.length ?? 0) > 4 || category !== 'all' || query ? <div className="decision-controls">
          <label>Entscheidung suchen<input type="search" maxLength={200} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Workflow, Karte oder Grund" /></label>
          <label>Grund<select value={category} onChange={(event) => setCategory(event.target.value as DecisionFilter)}>
            <option value="all">Alle</option><option value="approval">Freigabe</option><option value="review">Prüfung</option><option value="manual">Manueller Schritt</option><option value="paused">Pausiert</option>
          </select></label>
        </div> : null}
        {visible.length === 0 && visibleReviews.length === 0 && visibleTeamRequests.length === 0 && reviews ? <p className="decision-no-match" role="status">Keine Entscheidung passt zur Suche. Passe Suchwort oder Grund an.</p>
          : visible.length ? <div className="decision-list" aria-label="Offene Entscheidungen">{visible.map((item) => <article className="decision-item" key={item.id}>
            <div className="decision-item-body">
              <div className="decision-meta"><span className="decision-kind">{item.kind === 'queue' ? 'Warteschlange' : item.kind === 'session' ? 'Agentenlauf' : 'Workflow'}</span>{pauseTime(item.updatedAt) ? <time dateTime={item.updatedAt ?? undefined}>Aktualisiert {pauseTime(item.updatedAt)}</time> : null}</div>
              <h3>{item.title}</h3>{item.context ? <p className="decision-context">{item.agentCaption ? <AgentCaption caption={item.agentCaption} /> : item.context}</p> : null}
              <p>{item.reason}</p>
              <p className="decision-next"><strong>Nächster Schritt:</strong> {item.nextAction}</p>
            </div>
            <div className="decision-actions">
              <button className="secondary-button" type="button" onClick={() => { if (item.kind === 'queue') onOpenQueue(); else if (item.kind === 'session' && item.sessionId) onOpenSession(item.sessionId); else if (item.workflowId) onOpenWorkflow(item.workflowId); }}>{item.kind === 'queue' ? 'Zur Warteschlange' : item.kind === 'session' ? 'Verlauf prüfen' : 'Zum Workflow'} <ArrowRight size={15} aria-hidden="true" /></button>
              {item.kind === 'queue' && item.workflowId ? <button className="decision-subaction" type="button" onClick={() => onOpenWorkflow(item.workflowId!)}>Aktiven Workflow öffnen</button> : null}
              {item.kind === 'session' && item.cardId ? <button className="decision-subaction" type="button" onClick={() => onOpenCard(item.cardId!)}>Karte und Dateien öffnen</button> : null}
              {item.kind === 'session' && item.sessionId ? <button className="decision-subaction" type="button" onClick={() => onAcknowledgeSession(item.sessionId!)}>Prüfung abgeschlossen</button> : null}
            </div>
          </article>)}</div> : null}
        {visibleReviews.length ? <ReviewInboxList items={visibleReviews} hasMore={Boolean(reviews?.hasMore)} busy={reviewBusy} loadingMore={reviewLoadingMore}
          onOpenPlan={onOpenPlan} onOpenDiffComment={onOpenDiffComment} onOpenQaReport={onOpenQaReport} onOpenCard={onOpenCard} onAcknowledge={(item) => void acknowledge(item)} onLoadMore={() => void loadMore()} /> : null}
      </>}
    <RequirementConflictsPanel projectId={snapshot.project.id} cards={snapshot.cards} onOpenCard={onOpenCard} />
    </div>
  </div>;
}
