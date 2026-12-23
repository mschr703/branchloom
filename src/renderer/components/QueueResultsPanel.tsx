import { AgentIdentity } from './AgentIdentity';
import { useEffect, useRef, useState } from 'react';
import type { QueueResultItem, QueueResultStatus, QueueResults } from '../../shared/queue-results';
import { queueResultsMarkdown } from '../../shared/queue-results-markdown';
import { useHistoryText } from './history-phrases-language';
import './queue-results.css';

const labels = {
  done: 'Abgeschlossen',
  'needs-attention': 'Prüfung nötig',
  running: 'Läuft',
  skipped: 'Zurückgestellt',
  pending: 'Noch nicht gestartet',
} as const satisfies Record<QueueResultStatus, string>;
const testLabels = { running: 'läuft', passed: 'bestanden', failed: 'fehlgeschlagen',
  interrupted: 'unterbrochen', stale: 'veraltet' } as const;
const integrationLabels = { queued: 'vorgemerkt', ready: 'bereit', blocked: 'blockiert',
  integrating: 'wird übernommen', integrated: 'übernommen' } as const;
const qaLabels = { passed: 'bestanden', failed: 'mit Fehlern', error: 'nicht prüfbar' } as const;

function ResultItems({ items, onOpenCard, onOpenSession }: {
  items: QueueResultItem[]; onOpenCard?: (cardId: string) => void; onOpenSession?: (sessionId: string) => void;
}) {
  const t = useHistoryText();
  return <ol>{items.map((item) => {
    const session = item.lastSession;
    return <li key={item.workflowId}>
      <div>
        <span className={`queue-result-signal ${item.status}`} aria-hidden="true" />
        {onOpenCard
          ? <button type="button" className="queue-result-link" onClick={() => onOpenCard(item.cardId)}>{item.cardTitle}</button>
          : <strong>{item.cardTitle}</strong>}
        <span>{t(labels[item.status])}</span>
      </div>
      <small>
        <a href={`#workflow-${item.workflowId}`}>{item.workflowName}</a> · <time dateTime={item.updatedAt}>{t.date(item.updatedAt)}</time>
        {session
          ? <> · {onOpenSession
            ? <button type="button" className="queue-result-link" onClick={() => onOpenSession(session.id)}>{t('Sitzung ansehen')}</button>
            : t('Sitzung {0}', session.state)}</>
          : ` · ${t('Noch keine Sitzung')}`}
      </small>
      {item.hold ? <small>{t('Zur Seite gelegt: {0}', t.message(item.hold))}</small> : null}
      {item.routeApprovals?.length ? <small>
        {t('Agentenschritte vorab freigegeben:')} {item.routeApprovals.map((approval) => approval.stepIndex + 1).join(', ')}
        {' · '}{t('Queue-Start {0}', item.routeApprovals[0]!.activationId.slice(0, 8))}
      </small> : null}
      {item.test ? <small title={`${t('Testbeleg #{0}', item.test.id)} · ${t('Quell-Commit {0}', item.test.sourceHead)} · ${t('Ziel-Commit {0}', item.test.targetHead)}`}>
        {t('Gespeicherter Test #{0}: npm run {1}', item.test.id, item.test.scriptName)} · {t(testLabels[item.test.state])}
        {item.test.endedAt ? <> · <time dateTime={item.test.endedAt}>{t.date(item.test.endedAt)}</time></> : null}
        {' · '}{item.test.queueActivationId
          ? item.test.queueActivationId === item.activationId ? t('im Kartenstart') : t('Queue-Start {0}', item.test.queueActivationId.slice(0, 8))
          : t('ohne Queue-Startbeleg')}
      </small> : null}
      {item.review ? <small title={`${t('Diff-Review')} · ${t('Quell-Commit {0}', item.review.sourceHead)} · ${t('Ziel-Commit {0}', item.review.targetHead)}`}>
        {t('Gespeicherter Diff-Review')} · <time dateTime={item.review.reviewedAt}>{t.date(item.review.reviewedAt)}</time>
        {' · '}{item.review.matchesSavedIntegration ? t('passt zum gespeicherten Integrationsstand') : t('frühere vorbereitete Revision')}
      </small> : null}
      {item.agentReview ? <small title={`${t('Agentenreview')} · ${t('Quell-Commit {0}', item.agentReview.sourceHead)} · ${t('Ziel-Commit {0}', item.agentReview.targetHead)}`}>
        {t('Unabhängiger Agentenreview')} · <AgentIdentity sessionId={item.agentReview.sessionId} name={item.agentReview.agentName} role="review" />{item.agentReview.model ? ` · ${item.agentReview.model}` : ''}
        {' · '}{onOpenSession ? <button type="button" className="queue-result-link" onClick={() => onOpenSession(item.agentReview!.sessionId)}>{t('Review-Sitzung')}</button> : t('Sitzung gespeichert')}
        {' · '}{item.agentReview.matchesSavedIntegration ? t('passt zum gespeicherten Integrationsstand') : t('frühere Revision')}
      </small> : null}
      {item.qa ? <small title={`${t('Browser-QA-Beleg {0}', item.qa.id)} · ${t('DOM-Prüfung {0}', item.qa.pageCheck)}`}>
        {t('Gespeicherte Browser-QA {0}', item.qa.id.slice(0, 8))} · {t(qaLabels[item.qa.status])}{item.qa.viewportWidth > 0 && item.qa.viewportHeight > 0 ? ` · ${item.qa.viewportWidth} × ${item.qa.viewportHeight} px` : ''} · <time dateTime={item.qa.endedAt}>{t.date(item.qa.endedAt)}</time>
      </small> : null}
      {item.autoQa ? <small title={`${t('Gespeicherter Queue-QA-Übergang {0}', item.autoQa.id)} · ${t('Karten-Commit {0}', item.autoQa.sourceHead)}`}>
        {t('Automatischer QA-Übergang')} · {t('Test #{0}', item.autoQa.testId)} · {t('Browser-Bericht {0}', item.autoQa.reportId.slice(0, 8))} · {t('Start {0}', item.autoQa.activationId.slice(0, 8))} · <time dateTime={item.autoQa.checkedAt}>{t.date(item.autoQa.checkedAt)}</time>
      </small> : null}
      {item.integration ? <small title={`${t('Integrationsbeleg #{0}', item.integration.id)} · ${t('Quell-Commit {0}{1}', item.integration.sourceHead, item.integration.integratedHead ? ` · ${t('gespeicherter Ziel-Commit {0}', item.integration.integratedHead)}` : '')}`}>
        {t('Gespeicherte Integration #{0}: {1}', item.integration.id, t(integrationLabels[item.integration.state]))} · {t('Ziel {0}', item.integration.targetBranch)}{item.integration.approvalMode ? ` · ${item.integration.approvalMode === 'automatic' ? t('Projekt-Automatik') : t('manuell')}` : null}{item.integration.reviewMode === 'queue-unattended' ? ` · ${t('mit unabhängigem Agentenreview, ohne menschlichen Einzelreview')}` : null}
      </small> : null}
    </li>;
  })}</ol>;
}

export function QueueResultsPanel({ results, error, onRetry, onOpenCard, onOpenSession }: {
  results: QueueResults | null; error: string | null; onRetry: () => void;
  onOpenCard?: (cardId: string) => void; onOpenSession?: (sessionId: string) => void;
}) {
  const t = useHistoryText();
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const projectRef = useRef(results?.projectId);
  projectRef.current = results?.projectId;
  useEffect(() => { setCopying(false); setCopied(false); setCopyError(''); }, [results?.projectId]);
  async function copyLatest() {
    if (!results || copying) return;
    const projectId = results.projectId;
    setCopying(true); setCopied(false); setCopyError('');
    try {
      const fresh = await window.studio.queueResults(projectId);
      if (projectRef.current !== projectId) return;
      await navigator.clipboard.writeText(queueResultsMarkdown(fresh));
      if (projectRef.current === projectId) setCopied(true);
    } catch { if (projectRef.current === projectId) setCopyError(t('Die Queue-Zusammenfassung konnte nicht kopiert werden.')); }
    finally { if (projectRef.current === projectId) setCopying(false); }
  }
  if (!results && !error) return null;
  if (error) return <div className="queue-results">
    <p role="alert">{t('Queue-Ergebnisse konnten nicht geladen werden: {0}', error)}</p>
    <button type="button" onClick={onRetry}>{t('Erneut laden')}</button>
  </div>;
  if (!results || (!results.total && !results.latestActivation)) return null;

  const selectedCounts = results.latestActivation?.counts ?? results.counts;
  return <details className="queue-results">
    <summary>
      <strong>{results.latestActivation ? t('Letzter Queue-Start') : t('Bisherige Queue-Arbeit')}</strong>
      <span>
        {t('{0} abgeschlossen', selectedCounts.done)}{selectedCounts.running > 0 ? ` · ${t('{0} laufen', selectedCounts.running)}` : null}{selectedCounts.pending > 0 ? ` · ${t('{0} ausstehend', selectedCounts.pending)}` : null}{selectedCounts['needs-attention'] > 0 ? ` · ${t('{0} brauchen Prüfung', selectedCounts['needs-attention'])}` : null}{selectedCounts.skipped > 0 ? ` · ${t('{0} zurückgestellt', selectedCounts.skipped)}` : null}
      </span>
    </summary>
    {results.latestActivation ? <div className="queue-results-run">
      <strong>{t('Letzter Start')}</strong>
      <span><time dateTime={results.latestActivation.startedAt}>{t.date(results.latestActivation.startedAt)}</time>
        {' · '}{t('{0} beanspruchte Karten', results.latestActivation.total)} · {results.latestActivation.endedAt ? results.latestActivation.endState === 'off' ? t('beendet') : t('pausiert') : t('läuft')}
      </span>
      {results.latestActivation.total > 0 ? <small>
        {t('{0} abgeschlossen', results.latestActivation.counts.done)} · {t('{0} brauchen Prüfung', results.latestActivation.counts['needs-attention'])} · {t('{0} zurückgestellt', results.latestActivation.counts.skipped)}{results.latestActivation.counts.running > 0 ? ` · ${t('{0} laufen', results.latestActivation.counts.running)}` : null}{results.latestActivation.counts.pending > 0 ? ` · ${t('{0} ausstehend', results.latestActivation.counts.pending)}` : null}
      </small> : null}
      {results.latestActivation.runUntil ? <small>{t('Gewähltes Ende:')} <time dateTime={results.latestActivation.runUntil}>{t.date(results.latestActivation.runUntil)}</time></small> : null}
      {results.latestActivation.continueBlocked ? <small>{t('Unabhängige Karten nach einem Blocker waren zugelassen.')}</small> : null}
      {results.latestActivation.endReason ? <small>{t.message(results.latestActivation.endReason)}</small> : null}
      <button type="button" className="text-button" disabled={copying} onClick={() => void copyLatest()}>
        {copying ? t('Lade aktuellen Stand …') : copied ? t('Zusammenfassung kopiert') : t('Zusammenfassung kopieren')}
      </button>
    </div> : null}
    {copyError ? <p role="alert">{copyError}</p> : null}
    <p>{t('Eine abgeschlossene Route ist kein Test- oder Merge-Nachweis. Test-, Review-, Browser-QA- und Integrationsangaben sind gespeicherte Kartenbelege; ihr heutiger Git-Stand und die vom Dev-Server ausgelieferte Codeversion werden hier nicht erneut geprüft. Öffne die Karte für die aktuelle Prüfung.')}</p>
    {results.latestActivation
      ? results.latestActivation.total > 0
        ? <><ResultItems items={results.latestItems} onOpenCard={onOpenCard} onOpenSession={onOpenSession} />
          {results.latestTruncated ? <p>{t('Die 100 neuesten Karten dieses Starts werden gezeigt; {0} wurden beansprucht.', results.latestActivation.total)}</p> : null}</>
        : <p>{t('Dieser Queue-Start hat noch keine Karte beansprucht.')}</p>
      : <ResultItems items={results.items} onOpenCard={onOpenCard} onOpenSession={onOpenSession} />}
    {results.latestActivation && results.total > results.latestActivation.total ? <details className="queue-results-history">
      <summary>{t('Gesamte Queue-Historie')} · {t('{0} Karten', results.total)}</summary>
      <ResultItems items={results.items} onOpenCard={onOpenCard} onOpenSession={onOpenSession} />
      {results.truncated ? <p>{t('Die 100 neuesten Queue-Karten werden gezeigt; {0} sind insgesamt gespeichert.', results.total)}</p> : null}
    </details> : null}
    {!results.latestActivation && results.truncated ? <p>{t('Die 100 neuesten Queue-Karten werden gezeigt; {0} sind insgesamt gespeichert.', results.total)}</p> : null}
  </details>;
}
