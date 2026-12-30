import { useEffect, useState } from 'react';
import { ArrowUpRight, Square, Play } from 'lucide-react';
import type { DevEnvironmentProfile, CardDevEnvironment, DevEnvironmentInspection, GuidedDevEnvironmentAdvice, DevEnvironmentAuditEvent, SaveDevEnvironmentProfile } from '../../shared/dev-environment';
import { openCurrentCardPreview } from '../card-preview-open';
import { useCheckText } from './check-phrases-language';
import { AgentBrowserSteps } from './AgentBrowserSteps';
import './card-dev-environment.css';

interface Props { cardId: string; projectId: string; archived: boolean; /** Started next to the card, not here. */ startedRunId?: string | null; onOpenBrowser?: () => void; /** The address while the preview is running, otherwise null. */ onAddress?: (url: string | null) => void }

export function CardDevEnvironmentPanel({ cardId, projectId, archived, startedRunId = null, onOpenBrowser, onAddress }: Props) {
  const t = useCheckText();
  const [profile, setProfile] = useState<DevEnvironmentProfile | null>(null);
  const [run, setRun] = useState<CardDevEnvironment | null>(null);
  const [executable, setExecutable] = useState('');
  const [argsText, setArgsText] = useState('');
  const [healthPath, setHealthPath] = useState('/');
  const [healthMarker, setHealthMarker] = useState('');
  const [editing, setEditing] = useState(false);
  /** Without a profile the checked suggestion comes first. The fields open on request. */
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const [inspection, setInspection] = useState<DevEnvironmentInspection | null>(null);
  const [advice, setAdvice] = useState<GuidedDevEnvironmentAdvice | null>(null);
  const [audit, setAudit] = useState<DevEnvironmentAuditEvent[]>([]);

  useEffect(() => {
    let live = true;
    setProfile(null); setRun(null); setError(''); setEditing(false); setManual(false); setInspection(null); setAdvice(null);
    void Promise.all([window.studio.devEnvironmentProfile(projectId), window.studio.cardDevEnvironment(cardId), window.studio.devEnvironmentAudit({ projectId, cardId })])
      .then(([saved, latest, entries]) => {
        if (!live) return;
        setProfile(saved); setRun(latest); setAudit(entries); setEditing(!saved);
        setExecutable(saved?.executable ?? ''); setArgsText(saved?.args.join('\n') ?? '');
        setHealthPath(saved?.healthPath ?? '/'); setHealthMarker(saved?.healthMarker ?? '');
      }).catch((reason) => { if (live) setError(t.message(reason)); });
    return () => { live = false; };
  }, [cardId, projectId]);

  useEffect(() => {
    if (!startedRunId) return;
    let live = true;
    void window.studio.cardDevEnvironment(cardId).then((next) => { if (live) setRun(next); }).catch((reason) => { if (live) setError(t.message(reason)); });
    return () => { live = false; };
  }, [cardId, startedRunId]);

  useEffect(() => {
    if (run?.state !== 'starting' && run?.state !== 'ready') return;
    let live = true;
    const timer = setInterval(() => {
      void window.studio.cardDevEnvironment(cardId)
        .then((next) => { if (live) setRun(next); })
        .catch((reason) => { if (live) setError(t.message(reason)); });
    }, 1200);
    return () => { live = false; clearInterval(timer); };
  }, [cardId, run?.state]);

  const address = run?.managed && run.state === 'ready' ? run.url : null;
  useEffect(() => { onAddress?.(address); }, [address]);

  const fill = (from: Omit<SaveDevEnvironmentProfile, 'projectId'>) => {
    setExecutable(from.executable); setArgsText(from.args.join('\n')); setHealthPath(from.healthPath); setHealthMarker(from.healthMarker);
  };

  /** Only keeps the command. The server starts with a click of its own. */
  async function save(next: Omit<SaveDevEnvironmentProfile, 'projectId'>) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const saved = await window.studio.saveDevEnvironmentProfile({ projectId, executable: next.executable, args: next.args, healthPath: next.healthPath, healthMarker: next.healthMarker });
      setProfile(saved); fill(saved); setEditing(false); setInspection(null); setAdvice(null);
      setAudit(await window.studio.devEnvironmentAudit({ projectId, cardId }));
    } catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  async function start() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (!profile) throw new Error(t('Projektprofil zuerst laden.'));
      setRun(await window.studio.startCardDevEnvironment({ cardId, expectedProfileFingerprint: profile.fingerprint }));
      setAdvice(null); setInspection(null);
    } catch (reason) {
      setError(t.message(reason)); setRun(await window.studio.cardDevEnvironment(cardId).catch(() => null));
      setProfile(await window.studio.devEnvironmentProfile(projectId).catch(() => profile));
    }
    finally { setAudit(await window.studio.devEnvironmentAudit({ projectId, cardId }).catch(() => audit)); setBusy(false); }
  }

  async function inspect() {
    if (busy) return;
    setBusy(true); setError(''); setAdvice(null);
    try { setInspection(await window.studio.inspectDevEnvironment({ projectId, cardId })); }
    catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  async function askAgent() {
    if (busy) return;
    setBusy(true); setAsking(true); setError(''); setAdvice(null);
    try {
      const answer = await window.studio.adviseDevEnvironment({ projectId, cardId, language: t.language });
      setInspection(answer.inspection); setAdvice(answer);
    } catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); setAsking(false); }
  }

  async function applyAdvice() {
    if (!advice?.candidateId || busy) return;
    setBusy(true); setError('');
    try {
      const saved = await window.studio.applyGuidedDevEnvironment({ adviceId: advice.id, projectId, cardId });
      setProfile(saved); fill(saved); setEditing(false); setAdvice(null); setInspection(null);
      setAudit(await window.studio.devEnvironmentAudit({ projectId, cardId }));
    } catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  async function stop() {
    if (!run || busy) return;
    setBusy(true); setError('');
    try { setRun(await window.studio.stopCardDevEnvironment(run.id)); }
    catch (reason) { setError(t.message(reason)); setRun(await window.studio.cardDevEnvironment(cardId).catch(() => run)); }
    finally { setBusy(false); }
  }

  async function refreshRun() {
    if (busy) return;
    setBusy(true); setError('');
    try { setRun(await window.studio.cardDevEnvironment(cardId)); }
    catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  async function openPreview() {
    if (!run || run.state !== 'ready' || !run.managed || busy) return;
    setBusy(true); setOpening(true); setError('');
    try {
      setRun(await openCurrentCardPreview(window.studio, cardId, run));
      onOpenBrowser?.();
    } catch (reason) {
      setError(t.message(reason));
      setRun(await window.studio.cardDevEnvironment(cardId).catch(() => null));
    }
    finally { setBusy(false); setOpening(false); }
  }

  const managed = run?.managed && (run.state === 'starting' || run.state === 'ready');
  const leftover = run && !run.managed && (run.state === 'starting' || run.state === 'ready' || run.state === 'interrupted');
  const mismatch = inspection?.profileMismatch ?? [];
  const found = inspection?.candidates[0] ?? null;
  const chosen = advice?.candidateId ? inspection?.candidates.find((item) => item.id === advice.candidateId) ?? null : null;
  const take = profile ? t('Startbefehl ersetzen') : t('Übernehmen');
  const command = (from: { executable: string; args: string[] }) => <code>{[from.executable, ...from.args].join(' ')}</code>;
  const ask = <button className="text-button" type="button" disabled={busy || archived} onClick={() => void askAgent()}>{asking ? t('Agent prüft…') : run?.state === 'failed' ? t('Fehler mit Agent besprechen') : t('Agent fragen')}</button>;
  const form = editing ? <form className="card-dev-env-form" hidden={!profile && !manual} onSubmit={(event) => { event.preventDefault(); void save({ executable, args: argsText.split(/\r?\n/u).filter((arg) => arg.length > 0), healthPath, healthMarker }); }}>
    <label>{t('Programm')}<input value={executable} maxLength={260} onChange={(event) => setExecutable(event.target.value)} placeholder="node" /></label>
    <label>{t('Argumente')} · {t('eine Zeile je Argument')}<textarea value={argsText} rows={5} onChange={(event) => setArgsText(event.target.value)} placeholder={'dev-server.js\n--host\n127.0.0.1\n--port\n{port}'} /></label>
    <div className="card-dev-env-fields"><label>{t('Seite zum Prüfen')}<input value={healthPath} maxLength={200} onChange={(event) => setHealthPath(event.target.value)} placeholder="/" /></label><label>{t('Text, der dort steht')}<input value={healthMarker} maxLength={120} onChange={(event) => setHealthMarker(event.target.value)} placeholder={t('Name deiner App')} /></label></div>
    <p>{t.rich('Die Argumente brauchen {0} und {1}. Schreib keine Schlüssel oder Passwörter hinein.', <code>{'{port}'}</code>, <code>127.0.0.1</code>)}</p>
    <button className="secondary-button" type="submit" disabled={busy || !executable.trim() || !healthMarker.trim()}>{t('Startbefehl speichern')}</button>
  </form> : null;

  return <section className="card-dev-env" aria-label={t('Vorschau')}>
    <div className="card-dev-env-heading"><h3>{t('Vorschau')}</h3>
      <p>{profile ? t('Startet den Stand dieser Karte auf deinem Rechner.') : t('Zeigt den Stand dieser Karte als laufende Seite. Dafür braucht Branchloom einmal den Startbefehl deines Projekts.')}</p></div>
    {profile ? <div className="card-dev-env-actions">
      {managed && run.state === 'ready' ? <button className="secondary-button" type="button" disabled={busy} onClick={() => void openPreview()}>{opening ? t('Wird geöffnet…') : t('Vorschau öffnen')} <ArrowUpRight size={14} aria-hidden="true" /></button> : null}
      {managed ? <button className="text-button" type="button" disabled={busy} onClick={() => void stop()}><Square size={13} aria-hidden="true" /> {t('Stoppen')}</button>
        : <button className="secondary-button" type="button" disabled={archived || busy || run?.state === 'starting' || run?.state === 'ready'} onClick={() => void start()}><Play size={14} aria-hidden="true" /> {t('Vorschau starten')}</button>}
      {run?.state === 'failed' ? ask : null}</div>
      : editing ? <div className="card-dev-env-actions"><button className="secondary-button" type="button" disabled={busy || archived} onClick={() => void inspect()}>{t('Startbefehl suchen')}</button>
        {ask}{manual ? null : <button className="text-button" type="button" onClick={() => setManual(true)}>{t('Von Hand einrichten')}</button>}</div> : null}
    {run ? <div className="card-dev-env-state" role="status"><strong className={run.state}>{leftover && run.state !== 'interrupted' ? t('Frühere Sitzung möglicherweise aktiv') : run.state === 'starting' ? t('Startet und prüft…') : run.state === 'ready' ? t('Bereit') : run.state === 'interrupted' ? t('Nach Unterbrechung prüfen') : run.state === 'failed' ? t('Start fehlgeschlagen') : t('Gestoppt')}</strong>
      {leftover ? <><p>{t('Prüfe Port und Programm im Task-Manager und beende nur den verifizierten alten Server. Eine PID kann inzwischen zu einem anderen Prozess gehören. Danach Status erneut prüfen.')}</p>
        <button className="text-button" type="button" disabled={busy} onClick={() => void refreshRun()}>{t('Status erneut prüfen')}</button></> : null}
      <details open={Boolean(leftover)}><summary>{t('Einzelheiten')}</summary><p>{run.url} · {t('Branch {0}', run.branch)} · {t('Worktree {0}', run.worktreePath)} · {t('Start-PID {0}', run.pid ?? t('unbekannt'))}</p>
        {run.output ? <pre>{run.output}</pre> : null}</details></div> : null}
    {profile ? <details className="card-dev-env-setup"><summary>{t('Einrichtung')}</summary>
      <p>{t('Gilt für alle Karten dieses Projekts.')} {command(profile)}</p>
      <div className="card-dev-env-actions"><button className="text-button" type="button" aria-expanded={editing} onClick={() => { fill(profile); setEditing((open) => !open); }}>{editing ? t('Nicht ändern') : t('Startbefehl ändern')}</button>
        <button className="text-button" type="button" disabled={busy || archived} onClick={() => void inspect()}>{t('Mit dem Projekt vergleichen')}</button>{run?.state === 'failed' ? null : ask}</div>
      {form}
      {audit.length ? <details className="card-dev-env-audit"><summary>{t('Verlauf')}</summary><ol>{audit.map((entry) => <li key={entry.id}>{t.date(entry.at)} · {entry.kind === 'profile' ? t('Startbefehl gespeichert') : entry.outcome === 'started' ? t('Start freigegeben') : entry.outcome === 'rejected' ? t('Start abgewiesen') : t('Start angefordert')} · {entry.source === 'guided' ? t('Agentenvorschlag bestätigt') : entry.source === 'manual' ? t('manuell') : t('Kartenklick')} · {entry.profileFingerprint.slice(0, 10)}</li>)}</ol></details> : null}
    </details> : null}
    {inspection ? <div className="card-dev-env-guide" role="status" aria-label={t('Geprüfte Einrichtung')}>
      {inspection.warning ? <p>{t.message(inspection.warning)}</p> : null}
      {inspection.failureKind !== 'none' ? <p>{t('Letzter Fehler: {0}.', inspection.failureKind === 'missing-dependency' ? t('Abhängigkeit im Karten-Worktree fehlt') : inspection.failureKind === 'port-in-use' ? t('Port belegt') : inspection.failureKind === 'readiness' ? t('Bereitschaftsprüfung fehlgeschlagen') : t('Start fehlgeschlagen'))}</p> : null}
      {advice ? <p><strong>{t('Agent:')}</strong> {advice.diagnosis} {advice.nextStep}</p> : null}
      {found && profile && !mismatch.length ? <p>{t('Der gespeicherte Startbefehl passt zum Projekt.')}</p>
        : advice ? chosen ? <><p>{t('Vorschlag:')} {t.message(chosen.label)}. {command(chosen.profile)}</p><div className="card-dev-env-actions"><button type="button" className="secondary-button" disabled={busy} onClick={() => void applyAdvice()}>{take}</button></div></> : <p>{t('Der Agent hat keinen passenden Startbefehl gefunden.')}</p>
        : found ? <><p>{t('Gefunden:')} {t.message(found.label)}. {command(found.profile)}</p>
          {mismatch.length ? <p>{t('Anders als gespeichert:')} {mismatch.map((item) => item === 'executable' ? t('Programm') : item === 'arguments' ? t('Argumente') : item === 'health-path' ? t('Seite zum Prüfen') : t('Text, der dort steht')).join(', ')}.</p> : null}
          <div className="card-dev-env-actions"><button type="button" className="secondary-button" disabled={busy} onClick={() => void save(found.profile)}>{take}</button>
            {profile ? null : <button type="button" className="text-button" disabled={busy} onClick={() => { fill(found.profile); setManual(true); }}>{t('Anpassen')}</button>}</div></> : null}
      {inspection.candidates.length ? <details><summary>{t('Quellen ansehen')}</summary><ul>{inspection.evidence.map((item) => <li key={item.id}>{t.message(item.detail)}</li>)}</ul></details> : null}
    </div> : null}
    {profile ? null : form}
    <AgentBrowserSteps cardId={cardId} />
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </section>;
}
