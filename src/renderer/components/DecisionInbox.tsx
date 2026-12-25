import { useUiLanguage } from '../ui-language';
import { decisionCopy } from './decision-language';
import { shownFailure } from '../phrase-book';
import { reviewEntry } from './inbox-entry-language';
import { notificationCopy } from './notification-language';
import { queueCardsText } from './queue-cards-language';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AgentCaption } from './AgentCaption';
import { NotebookPen } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import type { ReviewInboxItem, ReviewInboxPage } from '../../shared/review-inbox';
import type { GlobalInboxItem } from '../../shared/global-inbox';
import type { QueueRetry } from '../../shared/queue-cards';
import type { TeamPlanRequest } from '../../shared/team-whiteboard';
import { decisionItems, filterDecisionItems, type DecisionFilter } from '../decision-inbox';
import { CrossProjectInbox } from './CrossProjectInbox';
import { RequirementConflictsPanel } from './RequirementConflictsPanel';
import { DecisionDrafts } from './DecisionDrafts';
import { RuleSuggestions } from './RuleSuggestions';
import { AgentQuestions } from './AgentQuestions';
import { DecisionParts } from './DecisionParts';
import { DecideButton, DecisionRow, DecisionSource, LimitDecision, directDecision } from './DecisionRow';
import { DecisionSearch } from './DecisionSearch';
import { decisionRowText } from './decision-row-language';
import { FinishedCards } from './FinishedCards';
import { ListGlide } from './ListGlide';
import { OwnDecisionForm, OwnDecisionList, useOwnDecision } from './OwnDecisions';
import { QueueSwitchDialog } from './QueueSwitch';
import type { Mutate } from './shared';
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
  /** With it a person can decide here. Without it every entry only leads to its source. */
  mutate?: Mutate;
  onOpenNote?: (id: string) => void;
  onOpenRules?: () => void;
}

const messageOfTeamRequest = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

export function ReviewInboxList({ items, hasMore, busy, loadingMore, onOpenPlan, onOpenDiffComment, onOpenQaReport, onOpenCard, onAcknowledge, onLoadMore }: {
  items: ReviewInboxItem[]; hasMore: boolean; busy: string | null; loadingMore: boolean;
  onOpenPlan: (id: string) => void; onOpenDiffComment: (cardId: string, commentId: string) => void; onOpenQaReport: Props['onOpenQaReport']; onOpenCard: (id: string) => void;
  onAcknowledge: (item: ReviewInboxItem) => void; onLoadMore: () => void;
}) {
  const language = useUiLanguage();
  const t = decisionCopy[language];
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
    <div className="decision-list">{items.map((item) => ({ item, text: reviewEntry(language, item) })).map(({ item, text }) => <DecisionRow language={language} icon={item.kind} heading="h4" className="decision-review-item"
      data-disclosure-id={item.kind === 'disclosure' ? item.id : undefined}
      data-qa-report-id={item.kind === 'qa' ? item.id : undefined} data-design-report-id={item.kind === 'design' ? item.id : undefined} key={`${item.kind}:${item.id}`}
      title={item.sourceTitle} kind={<>{actions[item.kind].label}{item.kind === 'qa' && (item.qaStatus === 'failed' ? t.failure : t.aborted)}</>} context={text.location} at={item.createdAt}
      actions={<>
        <button className="decision-subaction" type="button"
          aria-label={item.kind === 'design' || item.kind === 'disclosure' ? t.hideFor.replace('{title}', () => item.sourceTitle)
            : (item.kind === 'guest' ? t.ackRead : t.ackReview).replace('{item}', () => `${actions[item.kind].label} · ${text.location}`)}
          disabled={Boolean(busy)} onClick={() => onAcknowledge(item)}>
          {busy === `${item.kind}:${item.id}` ? t.saving : item.kind === 'design' || item.kind === 'disclosure' ? t.dismiss : item.kind === 'guest' ? t.read : t.reviewed}
        </button>
        <DecisionSource onClick={() => actions[item.kind].open(item)}>{actions[item.kind].action}</DecisionSource>
      </>}><p>{text.body}</p></DecisionRow>)}</div>{hasMore ? <div className="decision-review-more"><p>{t.more}</p><button className="secondary-button" type="button" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? t.loading : t.older}</button></div> : null}
  </section>;
}

export function DecisionInbox({ snapshot, focusQuestion, onFocusConsumed, teamReviews, onOpenWorkflow, onOpenQueue, onOpenSession, onOpenCard, onOpenDiffComment, onOpenQaReport, onAcknowledgeSession, onRetryQueueCard, onOpenPlan, onOpenGlobalItem, onOpenTeamPlanRequest, mutate, onOpenNote, onOpenRules }: Props) {
  const language = useUiLanguage();
  const t = decisionCopy[language];
  const labels = notificationCopy[language];
  const [scope, setScope] = useState<'project' | 'all'>('project');
  const [category, setCategory] = useState<DecisionFilter>('all');
  const [query, setQuery] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const own = useOwnDecision(snapshot.project.id), d = decisionRowText.speak(language);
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
    <div className="view-header"><h2>{t.decisions}</h2>
      {mutate && !snapshot.team && scope === 'project' && !own.open && <button type="button" className="secondary-button decision-record" onClick={own.start}><NotebookPen size={16} aria-hidden="true" />{d('Entscheidung festhalten')}</button>}</div>
    {onOpenGlobalItem ? <div className="decision-scope" role="group" aria-label={t.scope}>
      <button type="button" aria-pressed={scope === 'project'} onClick={() => setScope('project')}>{t.project}</button>
      <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>{t.projects}</button>
    </div> : null}
    {scope === 'all' && onOpenGlobalItem && <CrossProjectInbox onOpen={item => { if (item.kind === 'creation' || item.kind === 'agentRequest') setScope('project'); onOpenGlobalItem(item); }}
      onOpenTeamPlanRequest={onOpenTeamPlanRequest ? target => { setScope('project'); onOpenTeamPlanRequest(target); } : undefined} />}
    <div hidden={scope === 'all' && Boolean(onOpenGlobalItem)}>
    {mutate && !snapshot.team && own.open && <OwnDecisionForm key={`own-${snapshot.project.id}`} projectId={snapshot.project.id} mutate={mutate} onClose={own.close} />}
    {own.saved && <p className="inline-note own-decision-saved" role="status">{d('Festgehalten: {0}', own.saved)}</p>}
    <DecisionParts key={snapshot.project.id} own={shown || filtering || reviewError || teamRequestError || reviewUpdateAvailable ? 'open' : reviews ? 'quiet' : 'loading'}>
    <AgentQuestions key={snapshot.project.id} projectId={snapshot.project.id} focusQuestion={focusQuestion} onFocusConsumed={onFocusConsumed} onOpenCard={onOpenCard} onOpenSession={onOpenSession} />
    {teamReviews}
    {itemCount > 4 || filtering || query ? <DecisionSearch language={language} label={t.search} hint={t.searchHint} query={query} onQuery={setQuery} category={category} onCategory={setCategory} /> : null}
    {teamRequestError ? <p className="inline-error" role="alert">{t.teamFailed}: {shownFailure(language, teamRequestError)}</p> : null}
    {visibleTeamRequests.length ? <section className="decision-review-section" aria-label={t.teamPlans}>
      <h3 data-glide>{t.teamPlans}</h3><p>{t.teamHint}</p>
      <div className="decision-list">{visibleTeamRequests.map((request) => <DecisionRow language={language} icon="team" heading="h4" key={request.id} title={request.title}
        kind={t.approval} context={<>{request.requesterName} · {t.boxVersion} {request.sourceRevision}</>} at={request.createdAt}
        actions={<DecisionSource onClick={() => onOpenTeamPlanRequest?.({ workspaceId: teamWorkspaceId, projectId: snapshot.project.id, requestId: request.id })}>{t.reviewRequest}</DecisionSource>}>
        {request.description && <p>{request.description}</p>}</DecisionRow>)}</div></section> : null}

    {reviewError ? <p className="inline-error" role="alert">{t.reviewFailed}: {shownFailure(language, reviewError)}</p> : null}
    {reviewNotice ? <p className="inline-note" role="status">{reviewNotice}</p> : null}
    {reviewUpdateAvailable && scope === 'project' ? <p className="inline-note" role="status">{t.changed} <button type="button" className="decision-subaction" onClick={() => void reloadReviews()}>{t.reload}</button></p> : null}
    {nothingFound && !reviewError && !teamRequestError && <p className="decision-empty" role="status">{t.noResults}</p>}
    {others.length ? <section className="decision-list" aria-label={t.open}>{others.map((item) => {
      const direct = mutate && directDecision(snapshot, item, language), title = item.subject ?? item.title;
      const limit = mutate && item.kind === 'card' && item.sessionId, onSwitch = mutate && item.kind === 'queue';
      const decides = direct || limit || onSwitch || item.retry && onRetryQueueCard;
      // What a button of the row says already is not told a second time.
      const text = [item.reason, direct?.text ?? (onSwitch && !item.workflowId || item.kind === 'session' ? '' : item.nextAction)].filter(Boolean).join(' ');
      return <DecisionRow language={language} icon={item.kind} key={item.id} title={title} kind={item.label ?? labels[item.kind]} at={item.updatedAt}
        context={item.agentCaption ? <AgentCaption caption={item.agentCaption} /> : item.context} actions={<>
          {item.kind === 'session' && item.cardId ? <DecisionSource quiet onClick={() => onOpenCard(item.cardId!)}>{t.openCard}</DecisionSource> : null}
          {item.kind === 'queue' && item.workflowId ? <DecisionSource quiet onClick={() => onOpenWorkflow(item.workflowId!)}>{t.activeFlow}</DecisionSource> : null}
          <DecisionSource quiet={Boolean(decides) || item.kind === 'session'} onClick={() => {
            if (item.kind === 'queue') onOpenQueue(); else if ((item.kind === 'card' || item.kind === 'managerCard') && item.cardId) onOpenCard(item.cardId);
            else if (item.kind === 'session' && item.sessionId) onOpenSession(item.sessionId); else if (item.workflowId) onOpenWorkflow(item.workflowId);
          }}>{item.kind === 'queue' ? t.goQueue : item.kind === 'card' || item.kind === 'managerCard' ? t.openCard : item.kind === 'session' ? t.history : t.goFlow}</DecisionSource>
          {item.kind === 'session' && item.sessionId ? <button className="secondary-button" type="button" onClick={() => onAcknowledgeSession(item.sessionId!)}>{t.complete}</button> : null}
          {item.retry && onRetryQueueCard ? <button className="secondary-button" type="button" disabled={retrying} onClick={() => {
            setRetrying(true);
            void onRetryQueueCard(item.retry!).finally(() => setRetrying(false));
          }}>{queueCardsText.text(language, 'Noch einmal versuchen')}</button> : null}
          {direct && mutate ? <DecideButton decision={direct} title={title} mutate={mutate} /> : null}
          {limit ? <LimitDecision snapshot={snapshot} item={item} language={language} mutate={mutate} /> : null}
          {onSwitch ? <button className="primary-button" type="button" aria-haspopup="dialog" onClick={() => setSwitchOpen(true)}>{d('Automatik fortsetzen')}</button> : null}
        </>}>{text && <p>{text}</p>}</DecisionRow>;
    })}</section> : null}
    {switchOpen && mutate ? <QueueSwitchDialog key={snapshot.project.id} snapshot={snapshot} mutate={mutate} language={language} onOpenCard={onOpenCard} onOpenRules={onOpenRules} onClose={() => setSwitchOpen(false)} /> : null}
    <FinishedCards cards={finished.map(item => ({ id: item.cardId!, title: item.title, place: item.context ?? '', at: item.updatedAt }))} onOpen={onOpenCard} />
        {visibleReviews.length ? <ReviewInboxList items={visibleReviews} hasMore={Boolean(reviews?.hasMore)} busy={reviewBusy} loadingMore={reviewLoadingMore}
          onOpenPlan={onOpenPlan} onOpenDiffComment={onOpenDiffComment} onOpenQaReport={onOpenQaReport} onOpenCard={onOpenCard} onAcknowledge={(item) => void acknowledge(item)} onLoadMore={() => void loadMore()} /> : null}
    {!filtering && <DecisionDrafts projectId={snapshot.project.id} onOpenCard={onOpenCard} />}
    {!filtering && <RuleSuggestions projectId={snapshot.project.id} onOpenCard={onOpenCard} />}
    {onOpenNote && !filtering && <OwnDecisionList projectId={snapshot.project.id} notes={snapshot.notes} mutate={mutate} onOpen={onOpenNote} />}
    <RequirementConflictsPanel projectId={snapshot.project.id} cards={snapshot.cards} onOpenCard={onOpenCard} />
    <ListGlide within=".decision-page" on={[...visibleTeamRequests, ...visible, ...visibleReviews].map(item => item.id).join()} />
    </DecisionParts>
    </div>
  </div>;
}
