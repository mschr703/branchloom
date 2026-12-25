import { useEffect, useState } from 'react';
import { integrationResultsMarkdown, type IntegrationResultFolder as Folder } from '../../shared/integration-results';
import type { IntegrationState } from '../../shared/integration-queue';
import { useCheckText, type CheckText } from './check-phrases-language';

interface Props { projectId: string; queueRevision: string; onOpenCard?: (cardId: string) => void }
const gitStatus = {
  present: 'Commit im aktuellen Ziel nachweisbar',
  missing: 'Commit im aktuellen Ziel nicht vorhanden',
  unverified: 'Aktuelles Git-Ziel nicht prüfbar',
} as const;
const stateNames = {
  queued: 'Wartet', ready: 'Bereit', blocked: 'Blockiert', integrating: 'Git-Ausgang wird geprüft', integrated: 'Übernommen',
} as const satisfies Record<IntegrationState, string>;
const testNames = {
  running: 'läuft', passed: 'bestanden', failed: 'fehlgeschlagen', interrupted: 'unterbrochen', stale: 'ungültig',
} as const;
const testName = (t: CheckText, state: string) => Object.hasOwn(testNames, state) ? t(testNames[state as keyof typeof testNames]) : state;
const qaNames = { passed: 'bestanden', failed: 'fehlgeschlagen', error: 'mit Fehler beendet' } as const;
const qaCheckoutNames = {
  'matching-source': 'Karten-Checkout auf dem vorgemerkten Quell-Commit beobachtet',
  'different-source': 'QA-Checkout auf einem anderen Quell-Commit',
  unverified: 'QA-Checkout nicht dem vorgemerkten Kartenstand zuordenbar',
} as const;

function qaLine(t: CheckText, qa: Folder['entries'][number]['qa']) {
  if (!qa) return <small>{t('Browser-QA: kein gespeicherter Bericht.')}</small>;
  return <small>{t('Browser-QA')} <code title={qa.reportId}>{qa.reportId.slice(0, 8)}</code> {t(qaNames[qa.status])} · <time dateTime={qa.endedAt}>{t.date(qa.endedAt)}</time> · {qa.viewportWidth} × {qa.viewportHeight} px · {qa.screenshotAvailable ? t('Screenshot gespeichert') : t('kein Screenshot')} · {t(qaCheckoutNames[qa.checkoutRelation])}. {t('Die vom Dev-Server ausgelieferte Version ist damit nicht belegt.')}</small>;
}

/** Compact on-demand view of actual integration receipts, not a second copy of the queue controls. */
export function IntegrationResultFolder({ projectId, queueRevision, onOpenCard }: Props) {
  const t = useCheckText();
  const [open, setOpen] = useState(false);
  const [folder, setFolder] = useState<Folder | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true); setFolder(null); setCopied(false); setError('');
    void window.studio.integrationResultFolder(projectId)
      .then((value) => { if (active) setFolder(value); })
      .catch((reason) => { if (active) setError(t.message(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, projectId, queueRevision]);

  async function copyMarkdown() {
    if (!folder || loading) return;
    try { await navigator.clipboard.writeText(integrationResultsMarkdown(folder)); setCopied(true); setError(''); }
    catch { setError(t('Die Ergebnismappe konnte nicht kopiert werden.')); }
  }

  const integrated = folder?.entries.filter((entry) => entry.state === 'integrated') ?? [];
  const pending = folder?.entries.filter((entry) => entry.state !== 'integrated') ?? [];
  return <details className="integration-results" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{t('Ergebnismappe')} {folder ? `· ${t('{0} übernommen, {1} offen', integrated.length, pending.length)}` : ''}</summary>
    {open ? <div className="integration-results-body">
      <div className="integration-results-actions">
        <small>{t('Aktuelle Queue und ersetzte Versuche mit gespeicherten Belegen. Git wird nur für aktuelle übernommene Commits neu geprüft.')}</small>
        <button type="button" className="text-button" disabled={!folder || loading} onClick={() => void copyMarkdown()}>{copied ? t('Markdown kopiert') : t('Markdown kopieren')}</button>
      </div>
      {loading ? <p className="inline-note" role="status">{t('Ergebnisse werden geprüft…')}</p> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {!loading && folder ? <>
        {folder.omittedCount ? <p className="inline-note">{t('{0} ältere Einträge sind in dieser Ansicht nicht enthalten.', folder.omittedCount)}</p> : null}
        <h5>{t('Übernommen')}</h5>
        {integrated.length ? <ol>{integrated.map((entry) => <li key={entry.cardId}>
          <strong>{entry.title}</strong>{onOpenCard ? <button type="button" className="changelog-event-source" onClick={() => onOpenCard(entry.cardId)}>{t('Karte öffnen')}</button> : null}<span><code title={entry.sourceHead}>{entry.sourceHead.slice(0, 12)}</code> → {entry.targetBranch} · {entry.approvalMode === 'automatic' ? t('automatisch') : entry.approvalMode === 'manual' ? t('manuell') : t('Freigabe nicht gespeichert')}</span>
          <small>{entry.gitPresence ? t(gitStatus[entry.gitPresence]) : t('Git nicht geprüft')} · {t('Review {0}', entry.review?.matchesSavedSnapshot ? t('belegt') : entry.review ? t('anderer Stand') : entry.reviewMode === 'queue-unattended' ? t('ohne einzelne Prüfung, so eingestellt') : t('ohne Beleg'))} · {t('Test {0}', entry.test?.matchesSavedSnapshot && entry.test.state === 'passed' ? `${t('bestanden')} (${entry.test.scriptName})` : entry.test ? testName(t, entry.test.state) : t('ohne Beleg'))}</small>
          {qaLine(t, entry.qa)}
        </li>)}</ol> : <p className="inline-note">{t('Noch keine Karte übernommen.')}</p>}
        <h5>{t('Offen')}</h5>
        {pending.length ? <ol>{pending.map((entry) => <li key={entry.cardId}>
          <strong>{entry.title}</strong>{onOpenCard ? <button type="button" className="changelog-event-source" onClick={() => onOpenCard(entry.cardId)}>{t('Karte öffnen')}</button> : null}<span>{t(stateNames[entry.state])} · {entry.targetBranch} · <code title={entry.sourceHead}>{entry.sourceHead.slice(0, 12)}</code></span>
          <small>{entry.reason ? t.message(entry.reason) : t('Weiter geht es an der Karte unter „Änderungen“ mit „Übernehmen“.')}</small>
          {qaLine(t, entry.qa)}
        </li>)}</ol> : <p className="inline-note">{t('Keine offenen Integrationen.')}</p>}
        <details className="integration-results-history">
          <summary>{t('Frühere Integrationsversuche')} · {folder.history.length}{folder.omittedHistoryCount ? '+' : ''}</summary>
          {folder.history.length ? <ol>{folder.history.map((entry) => <li key={entry.attemptId}>
            <strong title={t('Titel beim erneuten Vormerken')}>{entry.title}</strong>{onOpenCard ? <button type="button" className="changelog-event-source" onClick={() => onOpenCard(entry.cardId)}>{t('Karte öffnen')}</button> : null}
            <span>{t('Versuch {0}', entry.attemptId)} · {t('archiviert')} <time dateTime={entry.archivedAt}>{t.date(entry.archivedAt)}</time></span>
            <span>{t('Quelle')} <code title={entry.sourceHead}>{entry.sourceHead.slice(0, 12)}</code> · {t('Zielbasis')} <code title={entry.targetHead}>{entry.targetHead.slice(0, 12)}</code> · {entry.targetBranch}</span>
            <span>{t('Kartenstand')} <code title={entry.cardFingerprint}>{entry.cardFingerprint.slice(0, 12)}</code> · {t(entry.takenBackAt ? 'Zurückgenommen' : stateNames[entry.state])}</span>
            <small>{entry.gitPresence ? t(gitStatus[entry.gitPresence]) : t('Git nicht geprüft')} · {t('Review {0}', entry.review?.matchesSavedSnapshot ? t('belegt') : entry.review ? t('anderer Stand') : t('ohne Beleg'))} · {t('Test {0}', entry.test?.matchesSavedSnapshot && entry.test.state === 'passed' ? `${t('bestanden')} (${entry.test.scriptName})` : entry.test ? testName(t, entry.test.state) : t('ohne Beleg'))}</small>
            <details className="integration-results-test-history"><summary>{t('{0} gespeicherte Testläufe', entry.tests.length)}</summary>
              {entry.tests.length ? <ol>{entry.tests.map((test, index) => <li key={index}>
                <span><code>{test.scriptName}</code> · {testName(t, test.state)} · {t('Exit {0}', test.exitCode ?? t('unbekannt'))} · {test.endedAt ? <time dateTime={test.endedAt}>{t.date(test.endedAt)}</time> : t('kein Abschluss')}</span>
                <small>{test.matchesSavedSnapshot ? t('Für diesen gespeicherten Stand') : t('Für einen anderen Stand')}</small>
                {test.outputTail ? <details><summary>{t('Gespeicherte Ausgabe ansehen')}</summary><pre>{test.outputTail}</pre></details> : null}
              </li>)}</ol> : <small>{t('Keine Testquittung gespeichert.')}</small>}
            </details>
            <small>{t('Browser-QA: diesem früheren Versuch ist kein Bericht zugeordnet.')}</small>
          </li>)}</ol> : <p className="inline-note">{t('Noch keine ersetzten Versuche.')}</p>}
          {folder.omittedHistoryCount ? <p className="inline-note">{t('{0} weitere frühere Versuche sind in dieser Ansicht nicht enthalten.', folder.omittedHistoryCount)}</p> : null}
        </details>
      </> : null}
    </div> : null}
  </details>;
}
