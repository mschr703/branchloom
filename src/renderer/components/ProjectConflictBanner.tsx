import { ChevronDown, Files } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { ProjectConflictRadarResult } from '../../shared/conflict-radar';
import type { ProjectRunPauseActivity, Session } from '../../shared/types';
import { startConflictRadarRefresh } from '../conflict-radar-schedule';
import { failureText } from '../failure-text';
import { languageLocale } from '../language';
import { projectConflictText } from './project-conflict-language';
import { useTaskToolText } from './task-tool-phrases-language';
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
            pairCount: 0, pairs: [], issues: [], reason: failureText(error) });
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

const SHOWN = 5, FILES = 3, TITLE = 40;
const short = (title: string) => { const letters = [...title.trim()]; return letters.length > TITLE ? letters.slice(0, TITLE).join('').trimEnd() + '…' : letters.join(''); };

/** One line across every view. The full evidence of a card stays in its drawer. */
export function ProjectConflictBanner({ result, busy, onRefresh, onOpenCard }: Props) {
  const t = projectConflictText.useText(), reason = useTaskToolText().message;
  const older = [...result.basisChanges ?? []].sort((a, b) => b.relevantCount - a.relevantCount);
  const overlap = result.state === 'overlap', pair = result.pairs[0];
  if (!overlap && !older.length && result.state !== 'unknown') return null;
  const basis = older.length === 1 ? t('„{0}“ arbeitet mit einem älteren Stand des Projekts.', short(older[0]!.cardTitle))
    : t('{0} Karten arbeiten mit einem älteren Stand des Projekts.', older.length);
  const line = overlap ? result.pairCount > 1 || !pair ? t('Mehrere Karten ändern gleiche Dateien.')
    : pair.commonCount > 1 ? t('„{0}“ und „{1}“ ändern {2} gleiche Dateien.', short(pair.leftCardTitle), short(pair.rightCardTitle), pair.commonCount)
      : t('„{0}“ und „{1}“ ändern dieselbe Datei.', short(pair.leftCardTitle), short(pair.rightCardTitle))
    : older.length ? basis : t('Ob Karten gleiche Dateien ändern, konnte nicht geprüft werden.');
  const more = (count: number, tag: 'li' | 'span' = 'li') => { const Tag = tag; return count > 0 ? <Tag className="conflict-line-more">{t('und {0} weitere', count)}</Tag> : null; };
  const card = (id: string, title: string) => <button type="button" onClick={() => onOpenCard(id)}>{title}</button>;
  return <section className={overlap ? 'conflict-line has-overlap' : 'conflict-line'} aria-label={t('Karten mit gleichen Dateien')}>
    <details>
      <summary><Files size={15} aria-hidden="true" /><span className="conflict-line-text" role="status">{line}</span>
        <span className="conflict-line-open">{t('Ansehen')}<ChevronDown size={14} aria-hidden="true" /></span></summary>
      <div className="conflict-line-details">
        {result.reason ? <p>{reason(result.reason)}</p> : null}
        {overlap ? <><ul>
          {result.pairs.slice(0, SHOWN).map(item => <li key={`${item.leftCardId}:${item.rightCardId}`}>
            <div>{card(item.leftCardId, item.leftCardTitle)} {t('und')} {card(item.rightCardId, item.rightCardTitle)}</div>
            <div className="conflict-line-files">{item.commonPaths.slice(0, FILES).map(path => <code key={path} title={path}>{path}</code>)}
              {more(item.commonCount - Math.min(item.commonPaths.length, FILES), 'span')}</div>
          </li>)}
        </ul>
          {result.pairCount > SHOWN ? <p className="conflict-line-more">{t('und {0} weitere', result.pairCount - Math.min(result.pairs.length, SHOWN))}</p> : null}
          <p>{t('Die Agenten arbeiten getrennt weiter. Haben beide dieselbe Stelle geändert, gibt es beim Übernehmen der zweiten Karte einen Konflikt.')}</p></> : null}
        {older.length ? <>{overlap ? <p>{basis}</p> : null}<ul>
          {older.slice(0, SHOWN).map(item => <li key={item.cardId}>
            <div>{card(item.cardId, item.cardTitle)}</div>
            <div className="conflict-line-files">{item.relevantCount ? <>{t('{0} {0|neuere Datei betrifft|neuere Dateien betreffen} diese Karte', item.relevantCount)}
              {item.changes[0] ? <code title={item.changes[0].path}>{item.changes[0].path}</code> : null}</> : t('Bisher betrifft nichts davon diese Karte')}</div>
          </li>)}
          {more(older.length - SHOWN)}
        </ul><p>{t('Öffne eine Karte, um sie auf den neuen Stand zu bringen.')}</p></> : null}
        {result.issues.length ? <><strong>{t('Nicht geprüft')}</strong><ul>
          {result.issues.slice(0, SHOWN).map((issue, index) => <li key={`${issue.cardId}:${index}`}><div>{card(issue.cardId, issue.cardTitle)}</div><div className="conflict-line-files">{reason(issue.reason)}</div></li>)}
          {more(result.issues.length - SHOWN)}
        </ul></> : null}
        <footer><small>{t('Geprüft um {0}. Von Git ignorierte Dateien zählen nicht mit.', new Date(result.checkedAt).toLocaleTimeString(languageLocale(t.language), { hour: '2-digit', minute: '2-digit' }))}</small>
          <button type="button" className="text-button" disabled={busy} onClick={onRefresh}>{busy ? t('Prüfe…') : t('Erneut prüfen')}</button></footer>
      </div>
    </details>
  </section>;
}
