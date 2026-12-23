import type { TeamMemberRunSummary as VisibleRun } from '../../main/team-workspace';
import type { TeamMemberCollisionAssessment } from '../../main/team-member-collisions';
import { codeLimitText } from '../team-code-limit';
import { useUiLanguage } from '../ui-language';
import './team-member-run-summary.css';

const stateLabel: Record<VisibleRun['state'], string> = {
  reserved: 'Reserviert',
  dispatching: 'Start noch nicht bestätigt',
  running: 'Laufend gemeldet',
  succeeded: 'Lauf beendet',
  failed: 'Lauf fehlgeschlagen',
  cancelled: 'Reservierung abgebrochen',
  expired: 'Reservierung abgelaufen',
};

export const teamMemberRunStateLabel = (state: VisibleRun['state']): string => stateLabel[state];

/** Read-only coordinator evidence; it does not imply that the result has been reviewed or merged. */
export function TeamMemberRunSummary({ run, actorName, collisionAssessment }: {
  run: VisibleRun; actorName?: string; collisionAssessment?: TeamMemberCollisionAssessment | null;
}) {
  const language = useUiLanguage();
  const active = run.state === 'reserved' || run.state === 'dispatching' || run.state === 'running';
  const stopPending = (run.state === 'dispatching' || run.state === 'running') && Boolean(run.stopRequestedAt);
  const collisions = collisionAssessment?.runId === run.id ? collisionAssessment : null;
  return <section className="team-member-run-summary" aria-label="Mitgliederlauf">
    <div className="team-member-run-summary-line"><span className={`team-member-run-signal${active ? ' is-active' : ''}`} aria-hidden="true" />
      <strong>{stopPending ? 'Stopp angefordert · wartet auf Mitglied' : teamMemberRunStateLabel(run.state)}</strong><span>{actorName || `Mitglied ${run.actorId.slice(0, 8)}`} · Gerät {run.deviceId.slice(0, 8)}</span></div>
    <p>{stopPending ? 'Die Anfrage ist beim Koordinator gespeichert. Der lokale Prozess ist noch nicht als beendet bestätigt; die Karte bleibt belegt.' : active ? 'Status zuletzt vom Koordinator bestätigt; bei Verbindungsabbruch kann der lokale Lauf weiterarbeiten.' :
      'Der Laufstatus ist gemeldet. Code und Tests wurden hier noch nicht übernommen oder geprüft.'}</p>
    {run.exitCode !== null ? <small>Exit-Code {run.exitCode}</small> : null}
    {run.state === 'succeeded' && run.reviewMove && <p>
      {run.reviewMove.afterGroupCheck ? 'Nach gemeinsamer Feldprüfung' : 'Nach der Laufmeldung'} automatisch nach „Review“ verschoben
      {' · '}<time dateTime={run.reviewMove.movedAt}>{new Date(run.reviewMove.movedAt).toLocaleString('de-DE')}</time>
      {' · '}Kartenrevision {run.reviewMove.committedRevision}. Der Wechsel erteilt keine Freigabe.
    </p>}
    {run.changedPaths.length > 0 ? <details className="team-member-run-paths"><summary>{run.changedPaths.length} gemeldete {run.changedPaths.length === 1 ? 'Datei' : 'Dateien'} ansehen</summary>
      <p>Relative Pfade vom Mitgliedergerät; Inhalt und Git-Diff liegen weiterhin dort.</p>
      <ul>{run.changedPaths.map((path) => <li key={path}><code>{path}</code></li>)}</ul>
    </details> : !active ? <small>{run.codeHidden ? codeLimitText(language, 'files') : 'Keine geänderten Dateien gemeldet.'}</small> : null}
    {collisions?.matches.length ? <aside className="team-member-run-collision" role="note" aria-label="Mögliche Dateikollision">
      <strong>Mögliche Dateikollision</strong>
      <p>Andere Mitgliederläufe meldeten dieselben Pfade. Ob sich der Code widerspricht, lässt sich erst beim Diff-Review beurteilen.</p>
      <ul>{collisions.matches.map((match) => <li key={match.runId}>Karte #{match.cardId.slice(0, 6)}: {match.paths.map((path, index) =>
        <span key={path}>{index ? ', ' : ''}<code>{path}</code></span>)}</li>)}</ul>
      {collisions.differentBasePending ? <small>Mindestens ein offener Lauf nutzt eine andere Git-Basis. Dessen Dateien müssen beim Review gesondert verglichen werden.</small>
        : collisions.incomplete ? <small>Weitere Läufe konnten nicht verglichen werden.</small> : null}
    </aside> : collisions?.differentBasePending ? <p className="team-member-run-collision-note">Mindestens ein offener Lauf nutzt eine andere Git-Basis. Dessen Dateien wurden hier nicht verglichen; ein Konflikt ist weder bestätigt noch ausgeschlossen.</p>
      : collisions?.incomplete ? <p className="team-member-run-collision-note">Der Pfadvergleich ist noch unvollständig; daraus folgt keine Konfliktfreiheit.</p> : null}
  </section>;
}
