import { useEffect, useState } from 'react';
import { integrationResultsMarkdown, type IntegrationResultFolder as Folder } from '../../shared/integration-results';
import type { IntegrationState } from '../../shared/integration-queue';

interface Props { projectId: string; queueRevision: string; onOpenCard?: (cardId: string) => void }
const gitStatus = {
  present: 'Commit im aktuellen Ziel nachweisbar',
  missing: 'Commit im aktuellen Ziel nicht vorhanden',
  unverified: 'Aktuelles Git-Ziel nicht prüfbar',
} as const;
const stateNames: Record<IntegrationState, string> = {
  queued: 'Wartet', ready: 'Bereit', blocked: 'Blockiert', integrating: 'Git-Ausgang wird geprüft', integrated: 'Übernommen',
};
const testNames: Record<string, string> = {
  running: 'läuft', passed: 'bestanden', failed: 'fehlgeschlagen', interrupted: 'unterbrochen', stale: 'ungültig',
};
const qaNames = { passed: 'bestanden', failed: 'fehlgeschlagen', error: 'mit Fehler beendet' } as const;
const qaCheckoutNames = {
  'matching-source': 'Karten-Checkout auf dem vorgemerkten Quell-Commit beobachtet',
  'different-source': 'QA-Checkout auf einem anderen Quell-Commit',
  unverified: 'QA-Checkout nicht dem vorgemerkten Kartenstand zuordenbar',
} as const;

function qaLine(qa: Folder['entries'][number]['qa']) {
  if (!qa) return <small>Browser-QA: kein gespeicherter Bericht.</small>;
  return <small>Browser-QA <code title={qa.reportId}>{qa.reportId.slice(0, 8)}</code> {qaNames[qa.status]} · <time dateTime={qa.endedAt}>{new Date(qa.endedAt).toLocaleString('de-DE')}</time> · {qa.viewportWidth} × {qa.viewportHeight} px · {qa.screenshotAvailable ? 'Screenshot gespeichert' : 'kein Screenshot'} · {qaCheckoutNames[qa.checkoutRelation]}. Die vom Dev-Server ausgelieferte Version ist damit nicht belegt.</small>;
}

/** Compact on-demand view of actual integration receipts, not a second copy of the queue controls. */
export function IntegrationResultFolder({ projectId, queueRevision, onOpenCard }: Props) {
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
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : String(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, projectId, queueRevision]);

  async function copyMarkdown() {
    if (!folder || loading) return;
    try { await navigator.clipboard.writeText(integrationResultsMarkdown(folder)); setCopied(true); setError(''); }
    catch { setError('Die Ergebnismappe konnte nicht kopiert werden.'); }
  }

  const integrated = folder?.entries.filter((entry) => entry.state === 'integrated') ?? [];
  const pending = folder?.entries.filter((entry) => entry.state !== 'integrated') ?? [];
  return <details className="integration-results" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Ergebnismappe {folder ? `· ${integrated.length} übernommen, ${pending.length} offen` : ''}</summary>
    {open ? <div className="integration-results-body">
      <div className="integration-results-actions">
        <small>Aktuelle Queue und ersetzte Versuche mit gespeicherten Belegen. Git wird nur für aktuelle übernommene Commits neu geprüft.</small>
        <button type="button" className="text-button" disabled={!folder || loading} onClick={() => void copyMarkdown()}>{copied ? 'Markdown kopiert' : 'Markdown kopieren'}</button>
      </div>
      {loading ? <p className="inline-note" role="status">Ergebnisse werden geprüft…</p> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {!loading && folder ? <>
        {folder.omittedCount ? <p className="inline-note">{folder.omittedCount} ältere Einträge sind in dieser Ansicht nicht enthalten.</p> : null}
        <h5>Übernommen</h5>
        {integrated.length ? <ol>{integrated.map((entry) => <li key={entry.cardId}>
          <strong>{entry.title}</strong>{onOpenCard ? <button type="button" className="changelog-event-source" onClick={() => onOpenCard(entry.cardId)}>Karte öffnen</button> : null}<span><code title={entry.sourceHead}>{entry.sourceHead.slice(0, 12)}</code> → {entry.targetBranch} · {entry.approvalMode === 'automatic' ? 'automatisch' : entry.approvalMode === 'manual' ? 'manuell' : 'Freigabe nicht gespeichert'}</span>
          <small>{entry.gitPresence ? gitStatus[entry.gitPresence] : 'Git nicht geprüft'} · Review {entry.review?.matchesSavedSnapshot ? 'belegt' : entry.review ? 'anderer Stand' : entry.reviewMode === 'queue-unattended' ? 'bewusst ohne Einzelreview' : 'ohne Beleg'} · Test {entry.test?.matchesSavedSnapshot && entry.test.state === 'passed' ? `bestanden (${entry.test.scriptName})` : entry.test ? testNames[entry.test.state] ?? entry.test.state : 'ohne Beleg'}</small>
          {qaLine(entry.qa)}
        </li>)}</ol> : <p className="inline-note">Noch keine Karte übernommen.</p>}
        <h5>Offen</h5>
        {pending.length ? <ol>{pending.map((entry) => <li key={entry.cardId}>
          <strong>{entry.title}</strong>{onOpenCard ? <button type="button" className="changelog-event-source" onClick={() => onOpenCard(entry.cardId)}>Karte öffnen</button> : null}<span>{stateNames[entry.state]} · {entry.targetBranch} · <code title={entry.sourceHead}>{entry.sourceHead.slice(0, 12)}</code></span>
          <small>{entry.reason ?? 'Wartet auf den nächsten Prüfschritt.'}</small>
          {qaLine(entry.qa)}
        </li>)}</ol> : <p className="inline-note">Keine offenen Integrationen.</p>}
        <details className="integration-results-history">
          <summary>Frühere Integrationsversuche · {folder.history.length}{folder.omittedHistoryCount ? '+' : ''}</summary>
          {folder.history.length ? <ol>{folder.history.map((entry) => <li key={entry.attemptId}>
            <strong title="Titel beim erneuten Vormerken">{entry.title}</strong>{onOpenCard ? <button type="button" className="changelog-event-source" onClick={() => onOpenCard(entry.cardId)}>Karte öffnen</button> : null}
            <span>Versuch {entry.attemptId} · archiviert <time dateTime={entry.archivedAt}>{new Date(entry.archivedAt).toLocaleString('de-DE')}</time></span>
            <span>Quelle <code title={entry.sourceHead}>{entry.sourceHead.slice(0, 12)}</code> · Zielbasis <code title={entry.targetHead}>{entry.targetHead.slice(0, 12)}</code> · {entry.targetBranch}</span>
            <span>Kartenstand <code title={entry.cardFingerprint}>{entry.cardFingerprint.slice(0, 12)}</code> · {stateNames[entry.state]}</span>
            <small>{entry.gitPresence ? gitStatus[entry.gitPresence] : 'Git nicht geprüft'} · Review {entry.review?.matchesSavedSnapshot ? 'belegt' : entry.review ? 'anderer Stand' : 'ohne Beleg'} · Test {entry.test?.matchesSavedSnapshot && entry.test.state === 'passed' ? `bestanden (${entry.test.scriptName})` : entry.test ? testNames[entry.test.state] ?? entry.test.state : 'ohne Beleg'}</small>
            <details className="integration-results-test-history"><summary>{entry.tests.length} gespeicherte Testläufe</summary>
              {entry.tests.length ? <ol>{entry.tests.map((test, index) => <li key={index}>
                <span><code>{test.scriptName}</code> · {testNames[test.state] ?? test.state} · Exit {test.exitCode ?? 'unbekannt'} · {test.endedAt ? <time dateTime={test.endedAt}>{new Date(test.endedAt).toLocaleString('de-DE')}</time> : 'kein Abschluss'}</span>
                <small>{test.matchesSavedSnapshot ? 'Für diesen gespeicherten Stand' : 'Für einen anderen Stand'}</small>
                {test.outputTail ? <details><summary>Gespeicherte Ausgabe ansehen</summary><pre>{test.outputTail}</pre></details> : null}
              </li>)}</ol> : <small>Keine Testquittung gespeichert.</small>}
            </details>
            <small>Browser-QA: diesem früheren Versuch ist kein Bericht zugeordnet.</small>
          </li>)}</ol> : <p className="inline-note">Noch keine ersetzten Versuche.</p>}
          {folder.omittedHistoryCount ? <p className="inline-note">{folder.omittedHistoryCount} weitere frühere Versuche sind in dieser Ansicht nicht enthalten.</p> : null}
        </details>
      </> : null}
    </div> : null}
  </details>;
}
