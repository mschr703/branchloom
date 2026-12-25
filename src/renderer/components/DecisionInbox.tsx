import { useUiLanguage } from '../ui-language';
import { decisionCopy } from './decision-language';
import { languageLocale } from '../language';
import { shownFailure } from '../phrase-book';
import { reviewEntry } from './inbox-entry-language';
import { notificationCopy } from './notification-language';
import { queueCardsText } from './queue-cards-language';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AgentCaption } from './AgentCaption';
import { ArrowRight } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import type { ReviewInboxItem, ReviewInboxPage } from '../../shared/review-inbox';
import type { GlobalInboxItem } from '../../shared/global-inbox';
import type { QueueRetry } from '../../shared/queue-cards';
import type { TeamPlanRequest } from '../../shared/team-whiteboard';
import { decisionItems, filterDecisionItems, type DecisionFilter } from '../decision-inbox';
import { CrossProjectInbox } from './CrossProjectInbox';
import { RequirementConflictsPanel } from './RequirementConflictsPanel';
import { AgentQuestions } from './AgentQuestions';
import { DecisionParts } from './DecisionParts';
import { FinishedCards } from './FinishedCards';
import { ListGlide } from './ListGlide';
import { inboxFirstPageChanged, useVisibleInboxRefresh } from '../inbox-refresh';
import { notifyInboxChanged } from '../decision-navigation';
import '../decision-inbox.css';

interface Props {
  focusQuestion?: string;
  onFocusConsumed?: () => void;
  teamReviews?: ReactNode;
  snapshot: ProjectSnapshot;
  onOpenWorkflow: (id: string) => void;
  onOpenQueue: () => void;
  onOpenSession: (id: string) => void;
  onOpenCard: (id: string) => void;
  onOpenDiffComment: (cardId: string, commentId: string) => void;
  onOpenQaReport: (cardId: string, reportId: string, intent?: 'design' | 'disclosure') => void;
  onAcknowledgeSession: (id: string) => void;
  onRetryQueueCard?: (input: QueueRetry) => Promise<unknown>;
  onOpenPlan: (id: string) => void;
  onOpenGlobalItem?: (item: GlobalInboxItem) => void;
  onOpenTeamPlanRequest?: (target: { workspaceId: string; projectId: string; requestId: string }) => void;
}

function pauseTime(value: string | null, locale: string): string | null {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}
const messageOfTeamRequest = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

export function ReviewInboxList({ items, hasMore, busy, loadingMore, onOpenPlan, onOpenDiffComment, onOpenQaReport, onOpenCard, onAcknowledge, onLoadMore }: {
  items: ReviewInboxItem[]; hasMore: boolean; busy: string | null; loadingMore: boolean;
  onOpenPlan: (id: string) => void; onOpenDiffComment: (cardId: string, commentId: string) => void; onOpenQaReport: Props['onOpenQaReport']; onOpenCard: (id: string) => void;
  onAcknowledge: (item: ReviewInboxItem) => void; onLoadMore: () => void;
}) {
  const language = useUiLanguage();
  const t = decisionCopy[language];
  const locale = languageLocale(language);
  const labels = notificationCopy[language];
  const actions = {
    plan: { label: labels.plan, action: t.openPlan, open: (item: ReviewInboxItem) => onOpenPlan(item.sourceId) },
    diff: { label: labels.diff, action: t.openComment, open: (item: ReviewInboxItem) => onOpenDiffComment(item.sourceId, item.id) },
    guest: { label: labels.guest, action: t.openCard, open: (item: ReviewInboxItem) => onOpenCard(item.sourceId) },
    qa: { label: labels.qa, action: t.report, open: (item: ReviewInboxItem) => onOpenQaReport(item.sourceId, item.id) },
    design: { label: labels.design, action: t.capture, open: (item: ReviewInboxItem) => onOpenQaReport(item.sourceId, item.id, 'design') },
    disclosure: { label: labels.disclosure, action: t.check, open: (item: ReviewInboxItem) => onOpenQaReport(item.sourceId, item.id, 'disclosure') },
  };
  return <section className="decision-review-section" aria-label={t.reviews}><h3 data-glide>{t.reviews}</h3><p>{t.noApproval}</p>
    <div className="decision-list">{items.map((item) => ({ item, text: reviewEntry(language, item) })).map(({ item, text }) => <article data-glide className="decision-item decision-review-item"
      data-disclosure-id={item.kind === 'disclosure' ? item.id : undefined}
      data-qa-report-id={item.kind === 'qa' ? item.id : undefined} data-design-report-id={item.kind === 'design' ? item.id : undefined} key={`${item.kind}:${item.id}`}>
      <div className="decision-item-body"><div className="decision-meta"><span className="decision-kind">
        {actions[item.kind].label}{item.kind === 'qa' && (item.qaStatus === 'failed' ? t.failure : t.aborted)}
      </span><time dateTime={item.createdAt}>{pauseTime(item.createdAt, locale)}</time></div>
        <h4>{item.sourceTitle}</h4><p className="decision-context">{text.location}</p><p>{text.body}</p></div>
      <div className="decision-actions">
        <button className="secondary-button" type="button" onClick={() => actions[item.kind].open(item)}>{actions[item.kind].action} <ArrowRight size={15} aria-hidden="true" /></button>
        <button className="decision-subaction" type="button"
          aria-label={item.kind === 'design' || item.kind === 'disclosure' ? t.hideFor.replace('{title}', () => item.sourceTitle)
            : (item.kind === 'guest' ? t.ackRead : t.ackReview).replace('{item}', () => `${actions[item.kind].label} · ${text.location}`)}
          disabled={Boolean(busy)} onClick={() => onAcknowledge(item)}>
          {busy === `${item.kind}:${item.id}` ? t.saving : item.kind === 'design' || item.kind === 'disclosure' ? t.dismiss : item.kind === 'guest' ? t.read : t.reviewed}
        </button>
      </div>
    </article>)}</div>{hasMore ? <div className="decision-review-more"><p>{t.more}</p><button className="secondary-button" type="button" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? t.loading : t.older}</button></div> : null}
  </section>;
}

export function DecisionInbox({ snapshot, focusQuestion, onFocusConsumed, teamReviews, onOpenWorkflow, onOpenQueue, onOpenSession, onOpenCard, onOpenDiffComment, onOpenQaReport, onAcknowledgeSession, onRetryQueueCard, onOpenPlan, onOpenGlobalItem, onOpenTeamPlanRequest }: Props) {
  const language = useUiLanguage();
  const t = decisionCopy[language];
  const locale = languageLocale(language);
  const labels = notificationCopy[language];
  const [scope, setScope] = useState<'project' | 'all'>('project');
  const [category, setCategory] = useState<DecisionFilter>('all');
  const [query, setQuery] = useState('');
  const [retrying, setRetrying] = useState(false);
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
  const items = decisionItems(snapshot, language);
  const visible = filterDecisionItems(items, category, query);
  const visibleReviews = category === 'all' || category === 'review' ? reviews?.items ?? [] : [];
  const visibleTeamRequests = category === 'all' || category === 'approval' ? teamRequests.filter((request) =>
    `${request.title} ${request.requesterName} ${request.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) : [];
  const itemCount = items.length + (reviews?.items.length ?? 0) + teamRequests.length;
  const filtering = category !== 'all' || Boolean(query.trim());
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
        setReviewNotice(item.kind === 'design' ? t.designDone
          : item.kind === 'disclosure' ? t.checkDone
          : item.kind === 'qa' ? t.qaDone
          : item.kind === 'guest' ? t.guestDone
          : t.commentDone);
        notifyInboxChanged();
      }
    } catch (reason) { if (activeProject.current === projectId) setReviewError(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (activeProject.current === projectId) setReviewBusy(null); }
  }

  const finished = visible.filter(item => item.kind === 'look'), others = visible.filter(item => item.kind !== 'look');
  const shown = visible.length + visibleReviews.length + visibleTeamRequests.length;
  const nothingFound = filtering && Boolean(reviews) && !shown;
  return <div className="standard-page decision-page">
    <div className="view-header"><h2>{t.decisions}</h2></div>
    {onOpenGlobalItem ? <div className="decision-scope" role="group" aria-label={t.scope}>
      <button type="button" aria-pressed={scope === 'project'} onClick={() => setScope('project')}>{t.project}</button>
      <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>{t.projects}</button>
    </div> : null}
    {scope === 'all' && onOpenGlobalItem && <CrossProjectInbox onOpen={onOpenGlobalItem}
      onOpenTeamPlanRequest={onOpenTeamPlanRequest ? target => { setScope('project'); onOpenTeamPlanRequest(target); } : undefined} />}
    <div hidden={scope === 'all' && Boolean(onOpenGlobalItem)}>
    <DecisionParts key={snapshot.project.id} own={shown || filtering || reviewError || teamRequestError || reviewUpdateAvailable ? 'open' : reviews ? 'quiet' : 'loading'}>
    <AgentQuestions key={snapshot.project.id} projectId={snapshot.project.id} focusQuestion={focusQuestion} onFocusConsumed={onFocusConsumed} onOpenCard={onOpenCard} onOpenSession={onOpenSession} />
    {teamReviews}
    {itemCount > 4 || filtering || query ? <div className="decision-controls">
      <label>{t.search}<input type="search" maxLength={200} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t.searchHint} /></label>
      <label>{t.reason}<select value={category} onChange={(event) => setCategory(event.target.value as DecisionFilter)}>
        <option value="all">{t.all}</option><option value="approval">{t.approval}</option><option value="review">{t.review}</option><option value="manual">{t.manual}</option><option value="paused">{t.paused}</option>
      </select></label>
    </div> : null}
    {teamRequestError ? <p className="inline-error" role="alert">{t.teamFailed}: {shownFailure(language, teamRequestError)}</p> : null}
    {visibleTeamRequests.length ? <section className="decision-review-section" aria-label={t.teamPlans}>
      <h3 data-glide>{t.teamPlans}</h3><p>{t.teamHint}</p>
      <div className="decision-list">{visibleTeamRequests.map((request) => <article data-glide className="decision-item" key={request.id}>
        <div className="decision-item-body"><div className="decision-meta"><span className="decision-kind">{t.approval} · {request.requesterName}</span><time dateTime={request.createdAt}>{pauseTime(request.createdAt, locale)}</time></div>
          <h4>{request.title}</h4>{request.description && <p>{request.description}</p>}<p className="decision-context">{t.boxVersion} {request.sourceRevision}</p></div>
        <div className="decision-actions"><button type="button" className="secondary-button" onClick={() => onOpenTeamPlanRequest?.({ workspaceId: teamWorkspaceId, projectId: snapshot.project.id, requestId: request.id })}>{t.reviewRequest} <ArrowRight size={15} aria-hidden="true" /></button></div>
      </article>)}</div></section> : null}

    {reviewError ? <p className="inline-error" role="alert">{t.reviewFailed}: {shownFailure(language, reviewError)}</p> : null}
    {reviewNotice ? <p className="inline-note" role="status">{reviewNotice}</p> : null}
    {reviewUpdateAvailable && scope === 'project' ? <p className="inline-note" role="status">{t.changed} <button type="button" className="decision-subaction" onClick={() => void reloadReviews()}>{t.reload}</button></p> : null}
    {nothingFound && !reviewError && !teamRequestError && <p className="decision-empty" role="status">{t.noResults}</p>}
    {others.length ? <section className="decision-list" aria-label={t.open}>{others.map((item) => <article data-glide className="decision-item" key={item.id}>
            <div className="decision-item-body">
              <div className="decision-meta"><span className="decision-kind">{labels[item.kind]}</span>{pauseTime(item.updatedAt, locale) ? <time dateTime={item.updatedAt ?? undefined}>{t.updated} {pauseTime(item.updatedAt, locale)}</time> : null}</div>
              <h3>{item.title}</h3>{item.context ? <p className="decision-context">{item.agentCaption ? <AgentCaption caption={item.agentCaption} /> : item.context}</p> : null}
              {item.reason && <p>{item.reason}</p>}
              {item.nextAction && <p className="decision-next">{item.reason && <strong>{t.next}: </strong>}{item.nextAction}</p>}
            </div>
            <div className="decision-actions">
              {item.retry && onRetryQueueCard ? <button className="secondary-button" type="button" disabled={retrying} onClick={() => {
                setRetrying(true);
                void onRetryQueueCard(item.retry!).finally(() => setRetrying(false));
              }}>{queueCardsText.text(language, 'Noch einmal versuchen')}</button> : null}
              <button className={item.retry && onRetryQueueCard ? 'decision-subaction' : 'secondary-button'} type="button" onClick={() => { if (item.kind === 'queue') onOpenQueue(); else if ((item.kind === 'card' || item.kind === 'managerCard') && item.cardId) onOpenCard(item.cardId); else if (item.kind === 'session' && item.sessionId) onOpenSession(item.sessionId); else if (item.workflowId) onOpenWorkflow(item.workflowId); }}>{item.kind === 'queue' ? t.goQueue : item.kind === 'card' || item.kind === 'managerCard' ? t.openCard : item.kind === 'session' ? t.history : t.goFlow} <ArrowRight size={15} aria-hidden="true" /></button>
              {item.kind === 'queue' && item.workflowId ? <button className="decision-subaction" type="button" onClick={() => onOpenWorkflow(item.workflowId!)}>{t.activeFlow}</button> : null}
              {item.kind === 'session' && item.cardId ? <button className="decision-subaction" type="button" onClick={() => onOpenCard(item.cardId!)}>{t.cardFiles}</button> : null}
              {item.kind === 'session' && item.sessionId ? <button className="decision-subaction" type="button" onClick={() => onAcknowledgeSession(item.sessionId!)}>{t.complete}</button> : null}
            </div>
          </article>)}</section> : null}
    <FinishedCards cards={finished.map(item => ({ id: item.cardId!, title: item.title, place: item.context ?? '', at: item.updatedAt }))} onOpen={onOpenCard} />
        {visibleReviews.length ? <ReviewInboxList items={visibleReviews} hasMore={Boolean(reviews?.hasMore)} busy={reviewBusy} loadingMore={reviewLoadingMore}
          onOpenPlan={onOpenPlan} onOpenDiffComment={onOpenDiffComment} onOpenQaReport={onOpenQaReport} onOpenCard={onOpenCard} onAcknowledge={(item) => void acknowledge(item)} onLoadMore={() => void loadMore()} /> : null}
    <RequirementConflictsPanel projectId={snapshot.project.id} cards={snapshot.cards} onOpenCard={onOpenCard} />
    <ListGlide within=".decision-page" on={[...visibleTeamRequests, ...visible, ...visibleReviews].map(item => item.id).join()} />
    </DecisionParts>
    </div>
  </div>;
}
