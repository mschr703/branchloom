import { useEffect, useState, type Ref } from 'react';
import type { BugReplayResult, BugScenario } from '../../shared/bug-replay';
import { inspectCardChecks, replayStatus, type CardChecksSnapshot, type VerifierCard, type ScenarioRuns } from '../card-verifier';
import { useUiLanguage } from '../ui-language';
import { roleCopy } from './role-copy';
import { CardVerifier, verificationCopy } from './CardVerifier';
import { useCheckText, type CheckText } from './check-phrases-language';
import './card-bug-replay.css';
const targetName = (t: CheckText, target: BugScenario['expectation']['target']): string => t('{0} „{1}“', target.kind === 'test-id' ? 'data-testid' : 'ID', target.value);
const yesNoUnknown = (t: CheckText, value: boolean | null): string => value === null ? t('Unbekannt') : value ? t('Ja') : t('Nein');

export function CardBugReplayPanel({ cardId, archived, sectionRef, localCard, unsaved }: {
  cardId: string; archived: boolean; sectionRef?: Ref<HTMLElement>; localCard?: VerifierCard; unsaved?: boolean;
}) {
  const t = useCheckText();
  const language = useUiLanguage();
  const role = roleCopy(language);
  const review = verificationCopy(language);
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
    }).catch(() => { if (live) setError(review('problem')); }).finally(() => { if (live) setLoading(false); });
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
    } catch (reason) { setError(t.message(reason)); }
    finally { setBusy(null); }
  }

  return <section ref={sectionRef} className="card-bug-replay" aria-label={t('Gespeicherte Fehlerabläufe')} tabIndex={-1}>
    <div className="section-heading"><h3>{localCard ? role('user') + ' · ' + role('verifier') : t('Fehlerabläufe')}</h3>
      {localCard && !archived && <button className="text-button" type="button" disabled={loading || !!busy || unsaved}
        onClick={verify}>{loading && inspect ? review('pending') : review('inspect')}</button>}
    </div>
    {localCard && unsaved && <p className="section-copy">{t('Speichere zuerst die Änderungen an der Karte.')}</p>}
    {checks && <CardVerifier checks={checks} scenarios={scenarios} runs={runs} />}
    <p className="section-copy">{t('Ein Nutzertest wiederholt die aufgenommenen Schritte in der bereiten Karten-Vorschau. Er zeigt das Verhalten der Seite. Rückmeldungen von Menschen bleiben offen.')}</p>
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {loading && !scenarios.length ? <p className="section-copy" role="status">{t('Abläufe werden geladen…')}</p>
      : !scenarios.length && !error ? <p className="section-copy">{t('Noch kein Ablauf. Öffne eine lokale Karten-Vorschau im Browser und wähle dort „Fehlerablauf aufnehmen“.')}</p>
      : scenarios.map((scenario) => {
        const latest = runs[scenario.id]?.[0];
        const state = checks && replayStatus(checks, scenario, latest);
        return <details key={scenario.id} className="card-bug-scenario">
      <summary><strong>{new URL(scenario.url).pathname === '/' ? t('Startseite (/)') : new URL(scenario.url).pathname}</strong>
        <span>{t('{0} {0|Schritt|Schritte}', scenario.actions.length)} · {new Date(scenario.createdAt).toLocaleString(language)}</span>
        {state && <span>{review(state)}</span>}
      </summary>
      <p>{t('Start: {0} × {1} px', scenario.width, scenario.height)} · {scenario.expectation.state === 'visible' ? t('Erwartung: {0} sichtbar.', targetName(t, scenario.expectation.target)) : t('Erwartung: {0} verborgen.', targetName(t, scenario.expectation.target))}</p>
      <ol>{scenario.actions.map((step, index) => <li key={index}>{step.kind === 'click' ? t('Klick auf {0}', targetName(t, step.target)) : t('Größe auf {0} × {1} px', step.width, step.height)}</li>)}</ol>
      <p>{scenario.diagnostics.length ? t('{0} {0|Fehlerhinweis|Fehlerhinweise} während der Aufnahme: {1}.', scenario.diagnostics.length, scenario.diagnostics.map((item) => item.line ? `${item.category} (${t('Zeile {0}', item.line)})` : item.category).join(', '))
        : t('Keine zusätzlichen Konsolen- oder Ladefehler während der Aufnahme.')} {t('Originalmeldungen wurden nicht gespeichert.')}</p>
      {armed === scenario.id ? <p className="card-bug-warning">{t('Der Test klickt in einer neuen, isolierten lokalen Browser-Sitzung. Die Ziel-App kann dabei Testdaten schreiben. Prüfe den Dev-Server und starte nur mit dafür vorgesehenen Testdaten.')}</p> : null}
      {state === 'historical' || state === 'profile' ? <p>{t('Für die aktuelle Karten-Vorschau einen neuen Fehlerablauf im Browser aufnehmen.')}</p>
        : <div className="card-bug-actions"><button className="secondary-button small" type="button"
          disabled={archived || !!busy || loading || unsaved} onClick={() => void run(scenario.id)}>
          {busy === scenario.id ? t('Prüft…') : armed === scenario.id ? t('Jetzt im Testsystem ausführen') : latest ? review('retry') : t('Prüfung vorbereiten')}</button>
          {armed === scenario.id && <button className="text-button" type="button" onClick={() => setArmed(null)}>{t('Abbrechen')}</button>}
        </div>}
      {(runs[scenario.id] ?? []).length ? <ol className="card-bug-runs">{runs[scenario.id]!.map((result) => <li key={result.id}><strong className={result.status}>{result.status === 'passed' ? t('Erwartung erfüllt') : result.status === 'failed' ? t('Erwartung verfehlt') : t('Nicht prüfbar')}</strong><span>{t.date(result.checkedAt)} · {result.viewportWidth} × {result.viewportHeight} px</span><p>{t.message(result.observed)}</p><details className="card-bug-evidence"><summary>{t('Prüfbedingungen und Git-Belege')}</summary><dl><dt>{t('Umgebungslauf')}</dt><dd><code>{result.environmentRunId}</code></dd><dt>{t('Geprüfte Adresse')}</dt><dd><code>{result.requestedUrl}</code></dd><dt>{t('Kartenrevision')}</dt><dd>{scenario.cardRevision}</dd><dt>{t('Profil-Fingerprint')}</dt><dd><code>{scenario.environmentProfile}</code></dd><dt>{t('Git-Quelle')}</dt><dd>{result.gitEvidence.scope === 'card-worktree' ? t('Karten-Worktree') : t('Projekt-Checkout')}</dd><dt>{t('Git-Status')}</dt><dd>{result.gitEvidence.state}</dd><dt>{t('HEAD vor / nach')}</dt><dd><code>{result.gitEvidence.startHead ?? t('Nicht ermittelbar')}</code> / <code>{result.gitEvidence.endHead ?? t('Nicht ermittelbar')}</code></dd><dt>{t('Ungespeicherte Änderungen vor / nach')}</dt><dd>{yesNoUnknown(t, result.gitEvidence.dirtyAtStart)} / {yesNoUnknown(t, result.gitEvidence.dirtyAtEnd)}</dd></dl><p>{t('Die ausgelieferte Seite ist keinem Commit sicher zugeordnet.')}</p></details></li>)}</ol> : <p className="section-copy">{t('Noch kein Prüflauf gespeichert.')}</p>}
    </details>;
    })}
  </section>;
}
