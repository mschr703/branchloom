import { AgentIdentity } from './AgentIdentity';
import { useEffect, useRef, useState } from 'react';
import type { CardQaReport, Session } from '../../shared/types';
import type { RunSource, SessionRunEvidence } from '../../shared/session-evidence';
import { cardMemoryLabels } from '../../shared/card-memory';
import { includeTokens } from '../token-usage';
import { displayTokens } from './activity-language';
import { useUiLanguage } from '../ui-language';
import { cardMemoryLanguage } from './card-memory-language';
import { startPreviewText } from './card-start-language';
import { useCheckText, type CheckText } from './check-phrases-language';
import { useMemoryText } from './memory-phrases-language';
import './session-evidence.css';

const sourceLabels = (t: CheckText, memory: ReturnType<typeof cardMemoryLanguage>): Record<RunSource, string> => ({
  'card-text': t('Kartentitel und Beschreibung'),
  'saved-card-plan': t('Gespeicherte Kartenplanung'),
  'task-revision': memory.label('revision'),
  'linked-whiteboard': memory.label('whiteboard'),
  'manual-prompt': t('Manuell eingegebener Auftrag'),
  'approved-wireframe': t('Freigegebener Kartenentwurf'),
  'approved-design': t('Freigegebene Designregeln'),
  'api-contract': t('Freigegebener API-Vertrag'),
  'component-reference': t('Ausgewählte Komponentenreferenzen'),
  'card-memory': t('Ausgewähltes Projektwissen'),
  'team-coordination': t('Team-Memory'),
  'codex-resume-id': t('Gespeicherte Codex-Gesprächs-ID'),
  'claude-resume-id': t('Gespeicherte Claude-Gesprächs-ID'),
  'codex-resume-picker': t('Codex-Gesprächsauswahl im Terminal'),
});

export function SessionEvidencePanel({ sessions, archived, onOpenQa }: { sessions: Session[]; archived: boolean; onOpenQa: (reportId: string) => void }) {
  const t = useCheckText();
  const memory = cardMemoryLanguage(useUiLanguage());
  const kind = useMemoryText();
  const sourceLabel = sourceLabels(t, memory);
  const [selectedSessionId, setSelectedSessionId] = useState(sessions[0]!.id);
  const session = sessions.find((item) => item.id === selectedSessionId) ?? sessions[0]!;
  const currentSessionId = useRef(session.id);
  currentSessionId.current = session.id;
  const [evidence, setEvidence] = useState<SessionRunEvidence | null>(null);
  const [reports, setReports] = useState<CardQaReport[]>([]);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => { setSelectedSessionId(sessions[0]!.id); }, [sessions[0]?.id]);

  async function refresh() {
    const requestSessionId = session.id;
    const [run, qa] = await Promise.all([
      window.studio.sessionRunEvidence({ projectId: session.projectId, sessionId: session.id }),
      window.studio.cardQaReports(session.cardId),
    ]);
    if (currentSessionId.current === requestSessionId) { setEvidence(run); setReports(qa); }
  }

  useEffect(() => {
    let active = true;
    setLoading(true); setBusy(false); setError(''); setEvidence(null); setReports([]); setSelected('');
    void Promise.all([window.studio.sessionRunEvidence({ projectId: session.projectId, sessionId: session.id }), window.studio.cardQaReports(session.cardId)])
      .then(([run, qa]) => { if (active) { setEvidence(run); setReports(qa); setLoading(false); } })
      .catch((reason) => { if (active) { setError(t.message(reason)); setLoading(false); } });
    return () => { active = false; };
  }, [session.id, session.projectId, session.cardId, session.state]);

  async function apply(action: () => Promise<SessionRunEvidence>) {
    if (busy) return;
    const requestSessionId = session.id;
    setBusy(true); setError('');
    try { const result = await action(); if (currentSessionId.current === requestSessionId) { setEvidence(result); setSelected(''); } }
    catch (reason) { if (currentSessionId.current === requestSessionId) setError(t.message(reason)); }
    finally { if (currentSessionId.current === requestSessionId) setBusy(false); }
  }

  const linked = new Set(evidence?.linkedQa.map((item) => item.reportId) ?? []);
  const available = archived ? [] : reports.filter((item) => item.startedAt >= session.startedAt && !linked.has(item.id));
  const launch = evidence?.sessionId === session.id ? evidence.launch : null;
  // Runs from before this list existed only know the kinds of their sources.
  // A delayed prompt can be stopped after its parts were saved, before anything is written.
  const delivery = launch?.promptDelivery;
  const given = launch && evidence?.startPackage?.parts.length ? {
    label: delivery === 'argv' ? t('Als Starttext übergeben') : delivery === 'pty-written' ? t('Ins Terminal geschrieben') : t('Vorbereitet'),
    text: startPreviewText.receipt(t.language, evidence.startPackage),
  } : null;
  const handover = !launch?.sources.length ? '' : delivery === 'argv' ? t('An den lokalen Prozess übergeben; dessen Verarbeitung ungeprüft.')
    : delivery === 'pty-written' ? t('Empfang durch das Programm ungeprüft.') : t('Beim Start vorbereitet; Übergabe ungeprüft.');
  return <details className="session-evidence">
    <summary>{t('Laufbeleg')} <span>{t('{0} zugeordnete Browser-QA', evidence?.linkedQa.length ?? 0)}</span></summary>
    <div className="session-evidence-body">
      <p>{t('Startdaten dieses Geräts und zugeordnete Prüfberichte. Sie beweisen nicht, dass das Modell geantwortet hat oder die Aufgabe fertig ist.')}</p>
      <label className="session-evidence-select">{t('Agentenlauf')}<select value={session.id} onChange={(event) => setSelectedSessionId(event.target.value)}>{sessions.map((item) => <option key={item.id} value={item.id}>{t.date(item.startedAt)} · {item.state}</option>)}</select></label>
      {loading ? <p role="status">{t('Laufbeleg wird geladen…')}</p> : launch ? <><dl className="session-evidence-facts">
        <div><dt>{t('Agent beim Start')}</dt><dd><AgentIdentity sessionId={launch.sessionId} name={launch.agentName} kind={launch.agentKind} role={null} /> · {launch.agentKind}</dd></div>
        <div><dt>{t('Verbrauch')}</dt><dd>{displayTokens(includeTokens(undefined, evidence?.tokens), 1, t.language)}</dd></div>
        <div><dt>{t('CLI-Version')}</dt><dd>{launch.versionCheck === 'ready' ? launch.version ?? t('Prüfung erfolgreich, keine Versionsangabe') : launch.versionCheck === 'timeout' ? t('Versionsprüfung: Zeitlimit') : launch.versionCheck === 'error' ? t('Versionsprüfung fehlgeschlagen') : t('Nicht geprüft')}</dd></div>
        <div><dt>{t('Startmodus')}</dt><dd>{launch.mode === 'one-shot' ? t('Einzelschritt') : launch.mode === 'resume' ? t('Codex fortsetzen') : t('Interaktiv')} · {launch.promptDelivery === 'argv' ? t('Starttext beim Prozessstart als CLI-Argument übergeben') : launch.promptDelivery === 'pty-written' ? t('Starttext ans lokale PTY geschrieben; CLI-Empfang ungeprüft') : launch.promptDelivery === 'pty-delayed' ? t('Verzögerte PTY-Eingabe vorgesehen; Zustellung ungeprüft') : launch.promptDelivery === 'resume' ? t('Alter Auftrag nicht erneut gesendet') : launch.promptDelivery === 'none' ? t('Kein Starttext übergeben') : t('Promptübergabe ungeprüft')}</dd></div>
        <div><dt>{t('Konfiguration')}</dt><dd>{t('Modell: {0}', launch.configuredModel ?? t('CLI-/Profilstandard, nicht ermittelt'))} · {t('Effort: {0}', launch.configuredEffort ?? t('Standard, nicht ermittelt'))} · {t('{0} Profilargumente (Inhalt hier nicht gespeichert)', launch.profileArgumentCount)}</dd></div>
        <div><dt>{given ? given.label : t('Eingabequellen')}</dt><dd>{given ? given.text : launch.sources.length ? launch.sources.map((source) => sourceLabel[source] ?? source).join(' · ') + '.' : t('Kein Starttext.')} {handover} {t('Weitere CLI-Dateizugriffe wurden nicht erfasst.')}</dd></div>
        {launch.memory?.length ? <div>
          <dt>{t('{0} {0|Auszug|Auszüge} aus dem Projektwissen', launch.memory.length)}</dt>
          <dd>{launch.memory.map((item) => <div key={`${item.kind}:${item.id}`}>
            {kind(cardMemoryLabels[item.kind])} <code title={item.id}>#{item.id.slice(0, 6)}</code> · {t('{0} Zeichen', item.characters)}
            {item.git && <> · Git <code title={item.git.commit}>{item.git.commit.slice(0, 10)}</code> · {memory.state(item.git.state)}</>}
          </div>)}</dd>
        </div> : null}
        <div><dt>{t('Git vor Start')}</dt><dd>{launch.git.head ? <><code title={launch.git.head}>{launch.git.head.slice(0, 12)}</code> · {launch.git.dirty === null ? t('Arbeitsbaumstatus unbekannt') : launch.git.dirty ? t('Änderungen vorhanden') : t('sauber')}</> : t('Kein verifizierter Git-HEAD')} · {launch.git.scope === 'card-worktree' ? t('Karten-Worktree') : t('Projektordner')}</dd></div>
      </dl><p className="session-evidence-provenance">{t('Herkunft: lokaler Agentenprofil-/Startaufruf vom {0}; Git-Abfrage (`rev-parse`/`status`) vom {1}; CLI-Version {2}. Änderungen am Profil oder Repository nach dem Start ändern diesen Beleg nicht.', t.date(launch.recordedAt), t.date(launch.git.checkedAt), launch.versionCheckedAt ? t('lokal mit --version geprüft am {0}', t.date(launch.versionCheckedAt)) : t('nicht lokal geprüft'))}</p></> : <p>{t('Für diesen älteren Lauf wurde kein Startbeleg gespeichert.')}</p>}
      <div className="session-evidence-qa">
        <div className="session-evidence-qa-head"><strong>{t('Zugeordnete Browser-QA')}</strong><button type="button" className="text-button" disabled={busy} onClick={() => { setBusy(true); setError(''); void refresh().catch((reason) => setError(t.message(reason))).finally(() => setBusy(false)); }}>{t('Berichte neu laden')}</button></div>
        {evidence?.linkedQa.length ? <ul>{evidence.linkedQa.map((item) => <li key={item.reportId}><span><strong>{item.status === 'passed' ? t('Ohne erfasste Fehler') : item.status === 'failed' ? t('Mit Fehlern') : t('Nicht abgeschlossen')}</strong> · {t.date(item.endedAt)} · {item.viewportWidth} × {item.viewportHeight}<small>{item.requestedUrl}</small></span><span className="session-evidence-actions"><button type="button" className="text-button" onClick={() => onOpenQa(item.reportId)}>{t('Bericht öffnen')}</button><button type="button" className="text-button" disabled={busy || archived} onClick={() => void apply(() => window.studio.unlinkSessionQa({ projectId: session.projectId, sessionId: session.id, reportId: item.reportId }))}>{t('Lösen')}</button></span></li>)}</ul> : <p>{t('Noch keine Prüfung diesem Lauf zugeordnet.')}</p>}
        {archived ? <p>{t('Archivierte Karte: Belege bleiben lesbar; Änderungen sind gesperrt.')}</p> : null}
        {available.length ? <form onSubmit={(event) => { event.preventDefault(); if (selected) void apply(() => window.studio.linkSessionQa({ projectId: session.projectId, sessionId: session.id, reportId: selected })); }}><label>{t('Gespeicherter Bericht')}<select value={selected} disabled={busy} onChange={(event) => setSelected(event.target.value)}><option value="">{t('Bericht wählen')}</option>{available.map((item) => <option value={item.id} key={item.id}>{t.date(item.endedAt)} · {item.status} · {item.requestedUrl}</option>)}</select></label><button type="submit" className="secondary-button small" disabled={busy || !selected}>{t('Zuordnen')}</button></form> : null}
        <small>{t('Nur gespeicherte QA-Berichte dieser Karte ab Laufbeginn. Die Zuordnung ist manuell; sie belegt keinen vom Agenten ausgeführten Test und bindet die geladene Webseite nicht an einen Commit.')}</small>
      </div>
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
    </div>
  </details>;
}
