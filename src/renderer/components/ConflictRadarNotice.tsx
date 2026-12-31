import type { ConflictRadarResult } from '../../shared/conflict-radar';
import { languageLocale } from '../language';
import { useTaskToolText } from './task-tool-phrases-language';
import './conflict-radar.css';

export function ConflictRadarNotice({ result }: { result: ConflictRadarResult }) {
  const t = useTaskToolText();
  const allWorktrees = result.scope === 'all-worktrees';
  // In a large project most cards have nothing to do with this one. They must not hide those that do.
  const named = [...result.peers.filter((peer) => peer.state === 'overlap'), ...result.peers.filter((peer) => peer.state === 'unknown')];
  const apart = result.peers.filter((peer) => peer.state === 'clear');
  const summary = result.state === 'overlap'
    ? allWorktrees ? t('In mehreren Karten-Worktrees sind dieselben Git-Pfade geändert. Prüfe die betroffenen Karten vor dem Zusammenführen.') : t('Gleiche Dateien werden in mehreren laufenden Worktrees geändert. Prüfe die betroffenen Karten vor dem Zusammenführen.')
    : result.state === 'unknown'
      ? t('Eine vollständige Prüfung war nicht möglich. Es kann trotzdem Überschneidungen geben.')
      : result.state === 'idle'
        ? allWorktrees ? t('Für diese Karte gibt es noch keinen Git-Worktree.') : t('Für diese Karte läuft gerade kein Agent.')
        : result.peers.length === 0
          ? allWorktrees ? t('Keine weitere Karte hat einen gespeicherten Git-Worktree.') : t('Keine weitere Karte hat gerade einen laufenden Agenten.')
          : t('In dieser Momentaufnahme wurden keine gemeinsamen geänderten Git-Dateien gefunden.');
  return <section className={`conflict-radar conflict-radar-${result.state}`} aria-label={t('Konflikt-Radar')} role={result.state === 'overlap' || result.state === 'unknown' ? 'alert' : 'status'}>
    <h4>{allWorktrees ? t('Karten-Worktrees vergleichen') : t('Parallele Änderungen')}</h4>
    <p>{summary}</p>
    {result.reason && (result.state === 'unknown' || result.state === 'overlap') ? <p>{t.message(result.reason)}</p> : null}
    {named.length ? <ul>{named.map((peer) => <li key={peer.cardId}>
      <strong>{peer.cardTitle}</strong>
      {peer.state === 'overlap' ? <span>{t('{0} gemeinsame {0|Datei|Dateien}', peer.commonCount)}</span> : null}
      {peer.state === 'unknown' ? <span>{t('Unvollständig: {0}', peer.reason ? t.message(peer.reason) : t('Git-Prüfung fehlgeschlagen.'))}</span> : null}
      {peer.commonPaths.length ? <div className="conflict-radar-paths">{peer.commonPaths.map((path) => <code key={path}>{path}</code>)}{peer.commonCount > peer.commonPaths.length ? <span>{t('und {0} weitere', peer.commonCount - peer.commonPaths.length)}</span> : null}</div> : null}
    </li>)}</ul> : null}
    {apart.length ? <details><summary>{t('{0} {0|Karte|Karten} ohne gleiche Datei', apart.length)}</summary><ul>{apart.map((peer) => <li key={peer.cardId}>{peer.cardTitle}</li>)}</ul></details> : null}
    {result.peers.length ? <small>{t('Momentaufnahme: {0}. Ignorierte Dateien und spätere Änderungen werden nicht erfasst.', new Date(result.checkedAt).toLocaleTimeString(languageLocale(t.language)))}</small> : null}
  </section>;
}
