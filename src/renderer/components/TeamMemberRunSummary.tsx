import { teamAgentName } from '../team-card-agent-view';
import type { TeamMemberRunSummary as VisibleRun } from '../../main/team-workspace';
import type { TeamMemberCollisionAssessment } from '../../main/team-member-collisions';
import { codeLimitText } from '../team-code-limit';
import { useUiLanguage } from '../ui-language';
import { useTeamRunText, type TeamRunPhrase } from './team-run-phrases-language';
import './team-member-run-summary.css';

const stateLabel = {
  reserved: 'Reserviert',
  dispatching: 'Start noch nicht bestätigt',
  running: 'Laufend gemeldet',
  succeeded: 'Lauf beendet',
  failed: 'Lauf fehlgeschlagen',
  cancelled: 'Reservierung abgebrochen',
  expired: 'Reservierung abgelaufen',
} as const satisfies Record<VisibleRun['state'], TeamRunPhrase>;

export const teamMemberRunStateLabel = (state: VisibleRun['state']): TeamRunPhrase => stateLabel[state];

/** Read-only coordinator evidence; it does not imply that the result has been reviewed or merged. */
export function TeamMemberRunSummary({ run, actorName, collisionAssessment }: {
  run: VisibleRun; actorName?: string; collisionAssessment?: TeamMemberCollisionAssessment | null;
}) {
  const language = useUiLanguage();
  const t = useTeamRunText();
  const active = run.state === 'reserved' || run.state === 'dispatching' || run.state === 'running';
  const stopPending = (run.state === 'dispatching' || run.state === 'running') && Boolean(run.stopRequestedAt);
  const collisions = collisionAssessment?.runId === run.id ? collisionAssessment : null;
  return <section className="team-member-run-summary" aria-label={t('Mitgliederlauf')}>
    <div className="team-member-run-summary-line"><span className={`team-member-run-signal${active ? ' is-active' : ''}`} aria-hidden="true" />
      <strong>{stopPending ? `${t('Stopp angefordert')} · ${t('wartet auf Mitglied')}` : t(teamMemberRunStateLabel(run.state))}</strong><span>{actorName || t('Mitglied {0}', run.actorId.slice(0, 8))} · {t('Gerät {0}', run.deviceId.slice(0, 8))}{run.agent && ' · ' + teamAgentName(language, run.agent)}{run.baseBranch && ' · ' + t('Start von {0}', run.baseBranch)}</span></div>
    <p>{stopPending ? t('Die Anfrage ist beim Koordinator gespeichert. Der lokale Prozess ist noch nicht als beendet bestätigt; die Karte bleibt belegt.') : active ? t('Status zuletzt vom Koordinator bestätigt; bei Verbindungsabbruch kann der lokale Lauf weiterarbeiten.') :
      t('Der Laufstatus ist gemeldet. Code und Tests wurden hier noch nicht übernommen oder geprüft.')}</p>
    {run.exitCode !== null ? <small>{t('Exit-Code {0}', run.exitCode)}</small> : null}
    {run.state === 'succeeded' && run.reviewMove && <p>
      {run.reviewMove.afterGroupCheck ? t('Nach gemeinsamer Feldprüfung automatisch nach „Review“ verschoben')
        : t('Nach der Laufmeldung automatisch nach „Review“ verschoben')} · <time dateTime={run.reviewMove.movedAt}>{t.date(run.reviewMove.movedAt)}</time>
      {' · '}{t('Kartenrevision {0}. Der Wechsel erteilt keine Freigabe.', run.reviewMove.committedRevision)}
    </p>}
    {run.knowledge && <p>{t.rich('Mitgegebenes Projektwissen: {0}', run.knowledge.map(({ id, title, releasedAt }, index) =>
      <span key={id}>{index ? ', ' : ''}<bdi>{title}</bdi> ({t('Freigabe vom {0}', t.date(releasedAt, { dateStyle: 'medium' }))})</span>))}</p>}
    {run.state === 'succeeded' && run.phaseMove && <p>
      {t('Nach der Laufmeldung automatisch nach „{0}“ verschoben', run.phaseMove.column)} · <time dateTime={run.phaseMove.movedAt}>{t.date(run.phaseMove.movedAt)}</time>
      {' · '}{t('Kartenrevision {0}. Der Wechsel erteilt keine Freigabe.', run.phaseMove.committedRevision)}
    </p>}
    {run.changedPaths.length > 0 ? <details className="team-member-run-paths"><summary>{t('{0} gemeldete {0|Datei|Dateien} ansehen', run.changedPaths.length)}</summary>
      <p>{t('Relative Pfade vom Mitgliedergerät; Inhalt und Git-Diff liegen weiterhin dort.')}</p>
      <ul>{run.changedPaths.map((path) => <li key={path}><code>{path}</code></li>)}</ul>
    </details> : !active ? <small>{run.codeHidden ? codeLimitText(language, 'files') : t('Keine geänderten Dateien gemeldet.')}</small> : null}
    {collisions?.matches.length ? <aside className="team-member-run-collision" role="note" aria-label={t('Mögliche Dateikollision')}>
      <strong>{t('Mögliche Dateikollision')}</strong>
      <p>{t('Andere Mitgliederläufe meldeten dieselben Pfade. Ob sich der Code widerspricht, lässt sich erst beim Diff-Review beurteilen.')}</p>
      <ul>{collisions.matches.map((match) => <li key={match.runId}>{t.rich('Karte #{0}: {1}', match.cardId.slice(0, 6), match.paths.map((path, index) =>
        <span key={path}>{index ? ', ' : ''}<code>{path}</code></span>))}</li>)}</ul>
      {collisions.differentBasePending ? <small>{t('Mindestens ein offener Lauf nutzt eine andere Git-Basis. Dessen Dateien müssen beim Review gesondert verglichen werden.')}</small>
        : collisions.incomplete ? <small>{t('Weitere Läufe konnten nicht verglichen werden.')}</small> : null}
    </aside> : collisions?.differentBasePending ? <p className="team-member-run-collision-note">{t('Mindestens ein offener Lauf nutzt eine andere Git-Basis. Dessen Dateien wurden hier nicht verglichen; ein Konflikt ist weder bestätigt noch ausgeschlossen.')}</p>
      : collisions?.incomplete ? <p className="team-member-run-collision-note">{t('Der Pfadvergleich ist noch unvollständig; daraus folgt keine Konfliktfreiheit.')}</p> : null}
  </section>;
}
