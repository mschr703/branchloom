import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, RefreshCw, Search } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import type { ProjectMemoryHit, ProjectMemoryIndexStatus, ProjectMemorySourceDetail, ProjectMemorySourceKind } from '../../shared/project-memory-index';
import { ProjectKnowledgeMap } from './ProjectKnowledgeMap';
import { LocalKnowledgeSearch } from './LocalKnowledgeSearch';
import { failureText } from '../failure-text';
import { languageLocale } from '../language';
import { shownExcerpt } from '../marked-text-language';
import { useMemoryText, type MemoryPhrase } from './memory-phrases-language';
import './project-knowledge-index.css';

const kindLabels = {
  task: 'Aufgabe', conversation: 'Agentenlauf', commit: 'Commit', code: 'Code',
} as const satisfies Record<ProjectMemorySourceKind, MemoryPhrase>;
const filters: Array<ProjectMemorySourceKind | 'all'> = ['all', 'task', 'conversation', 'commit', 'code'];

interface Props {
  snapshot: ProjectSnapshot;
  onOpenCard?: (cardId: string) => void;
  onOpenSession?: (sessionId: string) => void;
  onOpenNote?: (noteId: string) => void;
}

export function ProjectKnowledgeIndex({ snapshot, onOpenCard, onOpenSession, onOpenNote }: Props) {
  const t = useMemoryText();
  const projectId = snapshot.project.id;
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<ProjectMemorySourceKind | 'all'>('all');
  const [view, setView] = useState<'map' | 'sources'>('map');
  const [reveal, setReveal] = useState<(ProjectMemoryHit & { token: number }) | null>(null);
  const [status, setStatus] = useState<ProjectMemoryIndexStatus | null>(null);
  const revokeComparison = useCallback(() => {
    setStatus(current => current?.projectId === projectId && current.localTaskComparison
      ? { ...current, localTaskComparison: false } : current);
  }, [projectId]);
  const [hits, setHits] = useState<ProjectMemoryHit[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<ProjectMemorySourceDetail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const refreshId = useRef(0);
  const [error, setError] = useState('');
  const revision = useMemo(() => `${snapshot.cards.length}:${snapshot.cards.reduce((latest, card) => card.updatedAt > latest ? card.updatedAt : latest, '')}:${snapshot.sessions.filter((session) => session.state !== 'running').length}`, [snapshot.cards, snapshot.sessions]);
  const selected = hits.find((hit) => `${hit.kind}:${hit.sourceId}` === selectedId) ?? null;

  useEffect(() => { setQuery(''); setKind('all'); setView('map'); setReveal(null); setSelectedId(''); setDetail(null); setStatus(null); setHits([]); setLoading(true); }, [projectId]);

  useEffect(() => {
    let active = true;
    setDetail(null); setDetailError('');
    if (selected?.kind !== 'code' && selected?.kind !== 'commit') return () => { active = false; };
    void window.studio.readProjectMemorySource({ projectId, kind: selected.kind, sourceId: selected.sourceId })
      .then((value) => { if (active) { setDetail(value); if (!value) setDetailError('Diese Quelle ist im aktuellen Index nicht mehr vorhanden.'); } })
      .catch((reason: unknown) => { if (active) setDetailError(failureText(reason)); });
    return () => { active = false; };
  }, [projectId, selected?.kind, selected?.sourceId]);

  useEffect(() => {
    void refresh(false);
    return () => { refreshId.current++; };
  }, [projectId, revision]);

  useEffect(() => {
    if (view !== 'sources') return;
    let active = true;
    const timer = window.setTimeout(() => {
      void window.studio.searchProjectMemoryIndex({ projectId, query, kind })
        .then((result) => { if (active) { setStatus(result.status); setHits(result.hits); setLoading(false); } })
        .catch((reason: unknown) => { if (active) { setError(failureText(reason)); setLoading(false); } });
    }, query ? 140 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [projectId, query, kind, refreshing, view]);

  async function refresh(force = true) {
    if (force && refreshing) return;
    const id = ++refreshId.current;
    setRefreshing(true); setError('');
    try {
      const next = await (force ? window.studio.refreshProjectMemoryIndex(projectId, true)
        : window.studio.refreshProjectMemoryIndex(projectId));
      if (id === refreshId.current) setStatus(next.projectId === projectId ? next : null);
    } catch (reason) {
      if (id === refreshId.current) { setStatus(null); setError(failureText(reason)); }
    } finally { if (id === refreshId.current) setRefreshing(false); }
  }

  function sourceAction(hit: ProjectMemoryHit) {
    if (hit.kind === 'conversation' && hit.sessionId && onOpenSession) onOpenSession(hit.sessionId);
    else if (hit.kind === 'task' && hit.cardId && onOpenCard) onOpenCard(hit.cardId);
  }

  return <section className="project-knowledge-index" aria-label={t('Automatischer Projektindex')}>
    <div className="knowledge-index-head"><p>{t('Lokale Quellen aus Aufgaben, Agentenläufen und Git')}{status?.indexedAt && view === 'map' ? <small> · {t('Stand {0}', t.date(status.indexedAt))}</small> : null}</p><div className="knowledge-index-head-actions"><div className="knowledge-index-view-tabs" role="group" aria-label={t('Projektwissen anzeigen')}><button type="button" aria-pressed={view === 'map'} onClick={() => setView('map')}>{t('Beziehungen')}</button><button type="button" aria-pressed={view === 'sources'} onClick={() => setView('sources')}>{t('Quellen durchsuchen')}</button></div><button className="text-button" type="button" disabled={refreshing} title={t('Index aktualisieren')} aria-label={t('Index aktualisieren')} onClick={() => void refresh()}><RefreshCw size={16} aria-hidden="true" /> {refreshing ? t('Index wird aktualisiert…') : t('Index aktualisieren')}</button></div></div>
    {status && view === 'sources' ? <div className="knowledge-index-sources" aria-label={t('Indexierte Quellen')}><span>{t('{0} Aufgaben', status.counts.task)}</span><span>{t('{0} Agentenläufe', status.counts.conversation)}</span><span>{t('{0} Commits', status.counts.commit)}</span><span>{t('{0} Codepassagen', status.counts.code)}</span><small>{status.indexedAt ? t('Stand {0}', t.date(status.indexedAt)) : t('Noch nicht indexiert')}</small></div> : null}
    {status?.warning ? <p className="knowledge-index-warning" role="status">{t.message(status.warning)}</p> : null}
    {status?.state === 'partial' ? <p className="knowledge-index-limit">{t('{0} von {1} geeigneten Codedateien erfasst. Nicht erfasste Inhalte liefern keine Treffer.', status.codeFilesIndexed, status.codeFilesSeen)}</p> : null}
    {error ? <p className="knowledge-index-warning error" role="alert">{t.message(error)}</p> : null}
    {view === 'map' ? <>
      <LocalKnowledgeSearch key={projectId} projectId={projectId} revision={JSON.stringify([revision, status?.indexedAt])}
        localTaskComparison={!refreshing && status?.projectId === projectId && status.localTaskComparison === true}
        onComparisonRevoked={revokeComparison}
        onOpenCard={onOpenCard} onOpenSession={onOpenSession} onReveal={hit => setReveal({ ...hit, token: Date.now() })} />
      <ProjectKnowledgeMap snapshot={snapshot} indexRevision={status?.indexedAt} reveal={reveal}
        onOpenCard={onOpenCard} onOpenSession={onOpenSession} onOpenNote={onOpenNote} />
    </> : <>
    <div className="knowledge-index-controls"><label><Search size={17} aria-hidden="true" /><input value={query} maxLength={160} onChange={(event) => { setQuery(event.target.value); setSelectedId(''); }} aria-label={t('Projektwissen durchsuchen')} placeholder={t('Was wurde zu … gemacht?')} /></label><div role="group" aria-label={t('Quelle filtern')}>{filters.map((item) => <button key={item} type="button" aria-pressed={kind === item} onClick={() => { setKind(item); setSelectedId(''); }}>{item === 'all' ? t('Alle') : t(kindLabels[item])}</button>)}</div></div>
    <div className="knowledge-index-body"><div className="knowledge-index-results" aria-label={t('Quellentreffer')}>{loading ? <p>{t('Quellen werden geladen…')}</p> : hits.length ? hits.map((hit) => <button key={`${hit.kind}:${hit.sourceId}`} type="button" className={selectedId === `${hit.kind}:${hit.sourceId}` ? 'knowledge-index-result selected' : 'knowledge-index-result'} aria-current={selectedId === `${hit.kind}:${hit.sourceId}` ? 'true' : undefined} onClick={() => setSelectedId(`${hit.kind}:${hit.sourceId}`)}><span>{t(kindLabels[hit.kind])} · {new Date(hit.updatedAt).toLocaleDateString(languageLocale(t.language))}</span><strong>{hit.title}</strong><small>{shownExcerpt(t.language, hit) || t('Kein Textauszug verfügbar.')}</small></button>) : <p>{query ? t('Keine passenden Quellen gefunden.') : t('Noch keine indexierten Quellen. Aufgaben und Agentenläufe erscheinen nach dem ersten gespeicherten Schritt.')}</p>}</div>
      <aside className="knowledge-index-detail" aria-label={t('Quellbeleg')}>{selected ? <><span>{t(kindLabels[selected.kind])}</span><h3>{selected.title}</h3>{selected.path ? <code>{selected.path}</code> : null}{selected.gitRef ? <small>{t('Commitstand {0}', selected.gitRef.slice(0, 12))} · {t('Arbeitsdateien können inzwischen anders aussehen.')}</small> : null}{selected.kind === 'code' || selected.kind === 'commit' ? detail ? <pre>{detail.body}</pre> : <p>{t.message(detailError) || t('Gespeicherter Quellausschnitt wird geladen…')}</p> : <p>{shownExcerpt(t.language, selected) || t('Kein Textauszug verfügbar.')}</p>}{(selected.kind === 'task' && onOpenCard || selected.kind === 'conversation' && onOpenSession) ? <button className="secondary-button" type="button" onClick={() => sourceAction(selected)}>{t('Quelle öffnen')} <ArrowUpRight size={15} aria-hidden="true" /></button> : null}<button className="secondary-button knowledge-index-reveal" type="button" onClick={() => { setReveal({ ...selected, token: Date.now() }); setView('map'); }}>{selected.kind === 'conversation' ? t('Aufgabenbezug im Graphen zeigen') : t('Im Graphen zeigen')} <ArrowUpRight size={15} aria-hidden="true" /></button></> : <><h3>{t('Quellen statt Vermutungen')}</h3><p>{t('Wähle einen Treffer. Jede Aussage hier verweist auf eine gespeicherte Aufgabe, einen Agentenlauf oder einen konkreten Git-Stand.')}</p></>}</aside></div>
    <p className="knowledge-index-foot">{t('Die Suche läuft lokal und sucht Wörter. Semantische Ähnlichkeit und automatische Zusammenfassungen sind noch nicht aktiv.')}</p></>}
  </section>;
}
