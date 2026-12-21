import { useEffect, useState, type Ref } from 'react';
import type { BugReplayResult, BugScenario } from '../../shared/bug-replay';
import { inspectCardChecks, replayStatus, type CardChecksSnapshot, type VerifierCard, type ScenarioRuns } from '../card-verifier';
import { useUiLanguage } from '../ui-language';
import { roleCopy } from './role-copy';
import { CardVerifier, verificationCopy } from './CardVerifier';
import './card-bug-replay.css';

const messageOf = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);
const targetName = (target: BugScenario['expectation']['target']): string => `${target.kind === 'test-id' ? 'data-testid' : 'ID'} „${target.value}“`;
const yesNoUnknown = (value: boolean | null): string => value === null ? 'Unbekannt' : value ? 'Ja' : 'Nein';

export function CardBugReplayPanel({ cardId, archived, sectionRef, localCard, unsaved }: {
  cardId: string; archived: boolean; sectionRef?: Ref<HTMLElement>; localCard?: VerifierCard; unsaved?: boolean;
}) {
  const language = useUiLanguage();
  const role = roleCopy(language);
  const t = verificationCopy(language);
  const [scenarios, setScenarios] = useState<BugScenario[]>([]);
  const [runs, setRuns] = useState<ScenarioRuns>({});
  const [snapshot, setSnapshot] = useState<CardChecksSnapshot>();
  const [inspect, setInspect] = useState<VerifierCard>();
  const checks = localCard && !unsaved && snapshot?.updatedAt === localCard.updatedAt &&
    snapshot.id === cardId && snapshot.projectId === localCard.projectId ? snapshot : undefined;
  const [loading, setLoading] = useState(true);
  const [armed, setArmed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { setArmed(null); }, [archived, unsaved, localCard?.updatedAt]);

  useEffect(() => {
    let live = true;
    setLoading(true); setArmed(null); setError(''); setSnapshot(undefined);
    void window.studio.bugScenarios(cardId).then(async (items) => {
      if (!live) return;
      if (items.some(item => item.cardId !== cardId || (inspect && item.projectId !== inspect.projectId))) throw new Error();
      const saved = await Promise.all(items.map((item) => window.studio.bugScenarioRuns(item.id)));
      if (!live) return;
      setScenarios(items);
      setRuns(Object.fromEntries(items.map((item, index) => [item.id, saved[index]!.filter(run =>
        run.cardId === item.cardId && run.projectId === item.projectId && run.scenarioId === item.id)])));
      if (inspect?.id === cardId) {
        const next = await inspectCardChecks(inspect);
        if (live) setSnapshot(next);
      }
    }).catch(() => { if (live) setError(t('problem')); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [cardId, inspect]);

  function verify() {
    if (localCard && !archived && !unsaved) setInspect({ id: cardId, projectId: localCard.projectId, updatedAt: localCard.updatedAt });
  }

  async function run(scenarioId: string) {
    if (busy || loading || archived || unsaved) return;
    if (armed !== scenarioId) { setArmed(scenarioId); return; }
    setBusy(scenarioId); setArmed(null); setError(''); setSnapshot(undefined);
    try {
      const result = await window.studio.runBugScenario(scenarioId);
      setRuns((current) => ({ ...current, [scenarioId]: [result, ...(current[scenarioId] ?? [])].slice(0, 10) }));
      verify();
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(null); }
  }

  return <section ref={sectionRef} className="card-bug-replay" aria-label="Gespeicherte Fehlerabläufe" tabIndex={-1}>
    <div className="section-heading"><h3>{localCard ? role('user') + ' · ' + role('verifier') : 'Fehlerabläufe'}</h3>
      {localCard && !archived && <button className="text-button" type="button" disabled={loading || !!busy || unsaved}
        onClick={verify}>{loading && inspect ? t('pending') : t('inspect')}</button>}
    </div>
    {localCard && unsaved && <p className="section-copy">Speichere zuerst die Änderungen an der Karte.</p>}
    {checks && <CardVerifier checks={checks} scenarios={scenarios} runs={runs} />}
    <p className="section-copy">Ein Nutzertest wiederholt die aufgenommenen Schritte in der bereiten Karten-Vorschau. Er zeigt das Verhalten der Seite. Rückmeldungen von Menschen bleiben offen.</p>
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {loading && !scenarios.length ? <p className="section-copy" role="status">Abläufe werden geladen…</p>
      : !scenarios.length && !error ? <p className="section-copy">Noch kein Ablauf. Öffne eine lokale Karten-Vorschau im Browser und wähle dort „Fehlerablauf aufnehmen“.</p>
      : scenarios.map((scenario) => {
        const latest = runs[scenario.id]?.[0];
        const state = checks && replayStatus(checks, scenario, latest);
        return <details key={scenario.id} className="card-bug-scenario">
      <summary><strong>{new URL(scenario.url).pathname === '/' ? 'Startseite (/)' : new URL(scenario.url).pathname}</strong>
        <span>{scenario.actions.length} {scenario.actions.length === 1 ? 'Schritt' : 'Schritte'} · {new Date(scenario.createdAt).toLocaleString(language)}</span>
        {state && <span>{t(state)}</span>}
      </summary>
      <p>Start: {scenario.width} × {scenario.height} px · Erwartung: {targetName(scenario.expectation.target)} {scenario.expectation.state === 'visible' ? 'sichtbar' : 'verborgen'}.</p>
      <ol>{scenario.actions.map((step, index) => <li key={index}>{step.kind === 'click' ? `Klick auf ${targetName(step.target)}` : `Größe auf ${step.width} × ${step.height} px`}</li>)}</ol>
      <p>{scenario.diagnostics.length ? `${scenario.diagnostics.length} Fehlerhinweis${scenario.diagnostics.length === 1 ? '' : 'e'} während der Aufnahme: ${scenario.diagnostics.map((item) => `${item.category}${item.line ? ` (Zeile ${item.line})` : ''}`).join(', ')}.` : 'Keine zusätzlichen Konsolen- oder Ladefehler während der Aufnahme.'} Originalmeldungen wurden nicht gespeichert.</p>
      {armed === scenario.id ? <p className="card-bug-warning">Der Test klickt in einer neuen, isolierten lokalen Browser-Sitzung. Die Ziel-App kann dabei Testdaten schreiben. Prüfe den Dev-Server und starte nur mit dafür vorgesehenen Testdaten.</p> : null}
      {state === 'historical' || state === 'profile' ? <p>Für die aktuelle Karten-Vorschau einen neuen Fehlerablauf im Browser aufnehmen.</p>
        : <div className="card-bug-actions"><button className="secondary-button small" type="button"
          disabled={archived || !!busy || loading || unsaved} onClick={() => void run(scenario.id)}>
          {busy === scenario.id ? 'Prüft…' : armed === scenario.id ? 'Jetzt im Testsystem ausführen' : latest ? t('retry') : 'Prüfung vorbereiten'}</button>
          {armed === scenario.id && <button className="text-button" type="button" onClick={() => setArmed(null)}>Abbrechen</button>}
        </div>}
      {(runs[scenario.id] ?? []).length ? <ol className="card-bug-runs">{runs[scenario.id]!.map((result) => <li key={result.id}><strong className={result.status}>{result.status === 'passed' ? 'Erwartung erfüllt' : result.status === 'failed' ? 'Erwartung verfehlt' : 'Nicht prüfbar'}</strong><span>{new Date(result.checkedAt).toLocaleString('de-DE')} · {result.viewportWidth} × {result.viewportHeight} px</span><p>{result.observed}</p><details className="card-bug-evidence"><summary>Prüfbedingungen und Git-Belege</summary><dl><dt>Umgebungslauf</dt><dd><code>{result.environmentRunId}</code></dd><dt>Geprüfte Adresse</dt><dd><code>{result.requestedUrl}</code></dd><dt>Kartenrevision</dt><dd>{scenario.cardRevision}</dd><dt>Profil-Fingerprint</dt><dd><code>{scenario.environmentProfile}</code></dd><dt>Git-Quelle</dt><dd>{result.gitEvidence.scope === 'card-worktree' ? 'Karten-Worktree' : 'Projekt-Checkout'}</dd><dt>Git-Status</dt><dd>{result.gitEvidence.state}</dd><dt>HEAD vor / nach</dt><dd><code>{result.gitEvidence.startHead ?? 'Nicht ermittelbar'}</code> / <code>{result.gitEvidence.endHead ?? 'Nicht ermittelbar'}</code></dd><dt>Ungespeicherte Änderungen vor / nach</dt><dd>{yesNoUnknown(result.gitEvidence.dirtyAtStart)} / {yesNoUnknown(result.gitEvidence.dirtyAtEnd)}</dd></dl><p>Die ausgelieferte Seite ist keinem Commit sicher zugeordnet.</p></details></li>)}</ol> : <p className="section-copy">Noch kein Prüflauf gespeichert.</p>}
    </details>;
    })}
  </section>;
}
