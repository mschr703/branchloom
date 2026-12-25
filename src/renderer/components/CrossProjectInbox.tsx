import { useUiLanguage } from '../ui-language';
import { decisionCopy } from './decision-language';
import { shownFailure } from '../phrase-book';
import { creationPhrases } from '../creations-language';
import { inboxEntry } from './inbox-entry-language';
import { notificationCopy } from './notification-language';
import { useEffect, useRef, useState } from 'react';
import type { GlobalInboxCategory, GlobalInboxItem, GlobalInboxPage } from '../../shared/global-inbox';
import { inboxFirstPageChanged, useVisibleInboxRefresh } from '../inbox-refresh';
import { notifyInboxChanged } from '../decision-navigation';
import { AgentIdentity } from './AgentIdentity';
import { DecisionParts } from './DecisionParts';
import { DecisionRow, DecisionSource } from './DecisionRow';
import { DecisionSearch } from './DecisionSearch';
import { FinishedCards } from './FinishedCards';
import { ListGlide } from './ListGlide';
import { GlobalTeamPlanRequests } from './GlobalTeamPlanRequests';

const reviewKind = (kind: GlobalInboxItem['kind']): kind is 'plan' | 'diff' | 'qa' | 'guest' | 'design' | 'disclosure' =>
  kind === 'plan' || kind === 'diff' || kind === 'qa' || kind === 'guest' || kind === 'design' || kind === 'disclosure';
const errorText = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

/** A separate, explicitly selected view. Every row carries its actual project identity. */
export function CrossProjectInbox({ onOpen, onOpenTeamPlanRequest }: { onOpen: (item: GlobalInboxItem) => void;
  onOpenTeamPlanRequest?: (target: { workspaceId: string; projectId: string; requestId: string }) => void }) {
  const language = useUiLanguage();
  const t = decisionCopy[language];
  const labels = notificationCopy[language];
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<GlobalInboxCategory>('all');
  const [page, setPage] = useState<GlobalInboxPage | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const generation = useRef(0);
  const polling = useRef(false);
  const currentKey = `${category}\0${query.trim()}`;
  const [resultKey, setResultKey] = useState('');
  const visiblePage = resultKey === currentKey ? page : null;

  useEffect(() => {
    const current = ++generation.current;
    setPage(null); setError(''); setNotice(''); setBusy(null); setLoadingMore(false); setUpdateAvailable(false);
    const timer = setTimeout(() => {
      void window.studio.globalInboxItems({ query: query.trim(), category }).then((result) => {
        if (generation.current === current) { setPage(result); setResultKey(currentKey); }
      }).catch((reason: unknown) => { if (generation.current === current) setError(errorText(reason)); });
    }, query.trim() ? 150 : 0);
    return () => { clearTimeout(timer); generation.current++; };
  }, [category, query]);

  useVisibleInboxRefresh(() => {
    if (!visiblePage || busy || loadingMore || updateAvailable || polling.current) return;
    const current = generation.current;
    polling.current = true;
    void window.studio.globalInboxItems({ query: query.trim(), category }).then((fresh) => {
      if (generation.current !== current) return;
      if (visiblePage.items.length > 100) {
        if (inboxFirstPageChanged(visiblePage.items, fresh.items)) setUpdateAvailable(true);
      } else {
        setPage(fresh);
        setUpdateAvailable(false);
      }
      setError('');
    }).catch((reason: unknown) => { if (generation.current === current) setError(errorText(reason)); })
      .finally(() => { polling.current = false; });
  });

  async function reload() {
    if (busy || loadingMore || polling.current) return;
    const current = ++generation.current;
    polling.current = true;
    setError('');
    try {
      const fresh = await window.studio.globalInboxItems({ query: query.trim(), category });
      if (generation.current === current) { setPage(fresh); setResultKey(currentKey); setUpdateAvailable(false); }
    } catch (reason) { if (generation.current === current) setError(errorText(reason)); }
    finally { polling.current = false; }
  }

  async function loadMore() {
    if (!visiblePage?.hasMore || loadingMore || busy || polling.current) return;
    const current = ++generation.current;
    setLoadingMore(true); setError('');
    try {
      const next = await window.studio.globalInboxItems({ query: query.trim(), category, offset: visiblePage.items.length });
      if (generation.current === current) setPage({ items: [...visiblePage.items, ...next.items], hasMore: next.hasMore, limitReached: next.limitReached });
    } catch (reason) { if (generation.current === current) setError(errorText(reason)); }
    finally { if (generation.current === current) setLoadingMore(false); }
  }

  async function acknowledge(item: GlobalInboxItem) {
    if (busy || !reviewKind(item.kind)) return;
    const current = ++generation.current;
    setBusy(item.id); setLoadingMore(false); setError(''); setNotice('');
    try {
      if (item.kind === 'guest') await window.studio.acknowledgeGuestInboxComment({ projectId: item.projectId, commentId: item.id.slice(6) });
      else if (item.kind === 'qa') await window.studio.acknowledgeQaInboxReport({ projectId: item.projectId, reportId: item.id.slice(3) });
      else if (item.kind === 'design') await window.studio.dismissDesignInvitation({
        projectId: item.projectId, cardId: item.sourceId, reportId: item.id.slice('design:'.length),
      });
      else if (item.kind === 'disclosure') await window.studio.dismissDisclosureNotice({
        projectId: item.projectId, cardId: item.sourceId, reviewId: item.id.slice('disclosure:'.length),
      });
      else await window.studio.acknowledgeReviewInboxComment({ projectId: item.projectId, kind: item.kind, commentId: item.id.slice(item.kind.length + 1) });
      const next = await window.studio.globalInboxItems({ query: query.trim(), category });
      if (generation.current === current) {
        setPage(next); setResultKey(currentKey);
        setUpdateAvailable(false);
        setNotice(item.kind === 'design' ? t.designDone
          : item.kind === 'disclosure' ? t.checkDone
          : item.kind === 'guest' ? t.globalGuestDone : t.globalDone);
        notifyInboxChanged();
      }
    } catch (reason) { if (generation.current === current) setError(errorText(reason)); }
    finally { if (generation.current === current) setBusy(null); }
  }

  const finished = visiblePage?.items.filter(item => item.kind === 'look') ?? [], others = visiblePage?.items.filter(item => item.kind !== 'look') ?? [];
  const filtering = category !== 'all' || Boolean(query.trim());
  return <DecisionParts scope="all" own={visiblePage?.items.length || filtering || error || updateAvailable ? 'open' : visiblePage ? 'quiet' : 'loading'}><section className="cross-project-inbox" aria-label={t.across}>
    {(filtering || (visiblePage?.items.length ?? 0) > 4) && <DecisionSearch language={language} label={t.searchAll} hint={t.searchProjects} query={query} onQuery={setQuery} category={category} onCategory={setCategory} />}
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null}
    {notice ? <p className="inline-note" role="status">{notice}</p> : null}
    {updateAvailable ? <p className="inline-note" role="status">{t.changed} <button type="button" className="decision-subaction" onClick={() => void reload()}>{t.reload}</button></p> : null}
    {!visiblePage && !error && filtering ? <p className="section-copy" role="status">{t.loadingAll}</p> : null}
    {onOpenTeamPlanRequest && (category === 'all' || category === 'approval') ? <GlobalTeamPlanRequests query={query} onOpen={onOpenTeamPlanRequest} /> : null}
    {filtering && visiblePage?.items.length === 0 ? <p className="decision-empty" role="status">{t.noResults}</p> : null}
    {others.length ? <div className="decision-list" aria-label={t.openAll}>{others.map((item) => ({ item, text: inboxEntry(language, item) })).map(({ item, text }) => <DecisionRow language={language} icon={item.kind}
      data-global-inbox-id={item.id} key={item.id} title={item.kind === 'session' ? item.title.replace(/^Unterbrochener Agentenlauf: /, '') : text.title} at={item.recordedAt}
      kind={<>{item.projectName} · {item.kind === 'session' ? t.interruptedRun : labels[item.kind]}{item.kind === 'workflow' && ` · ${t[item.category]}`}</>}
      context={item.agentId && <AgentIdentity agentId={item.agentId} />} actions={<>
        {reviewKind(item.kind) ? <button className="decision-subaction" type="button" disabled={Boolean(busy)} onClick={() => void acknowledge(item)}>
          {busy === item.id ? t.saving : item.kind === 'design' || item.kind === 'disclosure' ? t.dismiss : item.kind === 'guest' ? t.read : t.reviewed}
        </button> : null}
        <DecisionSource onClick={() => onOpen(item)}>{item.kind === 'design' ? t.capture : item.kind === 'disclosure' ? t.check : item.kind === 'creation' || item.kind === 'teamResult' || item.kind === 'agentRequest' ? creationPhrases.text(language, 'Ansehen') : t.openSource}</DecisionSource>
      </>}><p>{text.detail}</p></DecisionRow>)}</div> : null}
    <FinishedCards cards={finished.map(item => ({ id: item.id, title: item.title, place: item.projectName, at: item.recordedAt }))}
      onOpen={id => onOpen(finished.find(item => item.id === id)!)} />
    {visiblePage?.hasMore ? <div className="decision-review-more"><p>{t.more}</p><button className="secondary-button" type="button" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? t.loading : t.older}</button></div> : null}
    {visiblePage?.limitReached ? <p className="inline-note" role="status">{t.limit}</p> : null}
    <ListGlide within=".decision-page" on={visiblePage?.items.map(item => item.id).join() ?? ''} />
  </section></DecisionParts>;
}
