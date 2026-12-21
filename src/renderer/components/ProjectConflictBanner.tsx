import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { ProjectConflictRadarResult } from '../../shared/conflict-radar';
import type { ProjectRunPauseActivity, Session } from '../../shared/types';
import { startConflictRadarRefresh } from '../conflict-radar-schedule';
import { BasisNotice } from './WorktreeBasis';
import './project-conflict-banner.css';

interface Props {
  result: ProjectConflictRadarResult;
  busy: boolean;
  onRefresh: () => void;
  onOpenCard: (cardId: string) => void;
}

interface MonitorProps {
  projectId: string;
  sessions: Pick<Session, 'id' | 'state'>[];
  running: Pick<ProjectRunPauseActivity, 'id' | 'kind'>[];
  onOpenCard: Props['onOpenCard'];
}

/** Project scans include older sessions outside the recent transcript window. The
 * pause list also holds pending exits, so prefer a known terminal session state. */
export function ProjectConflictMonitor({ projectId, sessions, running, onOpenCard }: MonitorProps) {
  const active = new Set(running.filter(item => item.kind === 'agent').map(item => item.id));
  for (const row of sessions) {
    if (row.state === 'running') active.add(row.id);
    else active.delete(row.id);
  }
  const sessionKey = [...active].sort().join(':');
  const [result, setResult] = useState<ProjectConflictRadarResult>();
  const [busy, setBusy] = useState(false);
  const previous = useRef(Promise.resolve());
  const refresh = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    setResult(undefined);
    setBusy(false);
    if (!sessionKey) return;
    let current = true;
    let scheduled = false;
    const check = () => {
      if (!current || scheduled) return;
      scheduled = true;
      setBusy(true);
      // Await any previous scan. Only the newest session set may start another one or publish a result.
      previous.current = previous.current.then(async () => {
        if (!current) return;
        try {
          const next = await window.studio.reviewProjectConflicts(projectId);
          if (current && next.projectId === projectId) setResult(next);
        } catch (error) {
          if (current) setResult({ projectId, checkedAt: new Date().toISOString(), state: 'unknown', runningCount: null,
            pairCount: 0, pairs: [], issues: [], reason: error instanceof Error ? error.message : String(error) });
        } finally {
          scheduled = false;
          if (current) setBusy(false);
        }
      });
    };
    refresh.current = check;
    const stop = startConflictRadarRefresh(true, check);
    return () => { current = false; stop(); };
  }, [projectId, sessionKey]);
  return result && sessionKey ? <ProjectConflictBanner result={result} busy={busy}
    onRefresh={() => refresh.current()} onOpenCard={onOpenCard} /> : null;
}

/** A warning across every view. The full per-card evidence stays in the drawer. */
export function ProjectConflictBanner({ result, busy, onRefresh, onOpenCard }: Props) {
  const notice = result.basisChanges?.length
    ? <BasisNotice changes={result.basisChanges} onOpenCard={onOpenCard} busy={busy} onRefresh={onRefresh} /> : null;
  if (result.state === 'idle' || result.state === 'clear') return notice;
  const overlap = result.state === 'overlap';
  return <>{notice}<section className={`project-conflict-banner ${overlap ? 'has-overlap' : 'incomplete'}`} aria-label="Projektweites Konflikt-Radar" role="status">
    <div className="project-conflict-heading">
      <AlertTriangle size={18} aria-hidden="true" />
      <div><strong>{overlap ? `${result.pairCount} ${result.pairCount === 1 ? 'Überschneidung' : 'Überschneidungen'} in laufenden Worktrees` : 'Konfliktprüfung unvollständig'}</strong>
        <small>{result.runningCount === null ? 'Anzahl laufender Sitzungen unbekannt' : result.runningCount === 1
          ? '1 laufende Sitzung' : `${result.runningCount} laufende Sitzungen`} · Momentaufnahme {new Date(result.checkedAt).toLocaleTimeString('de-DE')}</small></div>
      <button type="button" className="secondary-button" disabled={busy} onClick={onRefresh}><RefreshCw size={14} aria-hidden="true" /> {busy ? 'Prüfe…' : 'Erneut prüfen'}</button>
    </div>
    {result.reason ? <p className="project-conflict-reason">{result.reason}</p> : null}
    {result.pairs.slice(0, 3).map((pair) => <div className="project-conflict-pair" key={`${pair.leftCardId}:${pair.rightCardId}`}>
      <button type="button" onClick={() => onOpenCard(pair.leftCardId)}>{pair.leftCardTitle}</button><span>und</span>
      <button type="button" onClick={() => onOpenCard(pair.rightCardId)}>{pair.rightCardTitle}</button>
      <span>· {pair.commonCount} {pair.commonCount === 1 ? 'gemeinsamer Git-Pfad' : 'gemeinsame Git-Pfade'}</span>
      {pair.commonPaths.length ? <code title={pair.commonPaths.join(', ')}>{pair.commonPaths[0]}{pair.commonCount > 1 ? ` +${pair.commonCount - 1}` : ''}</code> : null}
    </div>)}
    {result.pairCount > 3 ? <p className="project-conflict-reason">Weitere {result.pairCount - 3} Kartenpaare: Öffne eine betroffene Karte für die vollständige Prüfung.</p> : null}
    {result.issues.length ? <div className="project-conflict-issues"><strong>Unvollständig geprüft</strong>
      {result.issues.slice(0, 3).map((issue, index) => <p key={`${issue.cardId}:${index}`}><button type="button" onClick={() => onOpenCard(issue.cardId)}>{issue.cardTitle}</button> · {issue.reason}</p>)}
      {result.issues.length > 3 ? <small>Und {result.issues.length - 3} weitere Prüfhindernisse.</small> : null}
    </div> : null}
    <small className="project-conflict-footnote">Nur beobachtete Git-Pfade; ignorierte Dateien, spätere Änderungen und Abhängigkeiten zwischen verschiedenen Dateien sind nicht erfasst.</small>
  </section></>;
}
