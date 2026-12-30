import { teamAgentName } from '../team-card-agent-view';
import { replayText } from './team-replay-language';
import type { TeamMemberRunSummary as VisibleRun } from '../../main/team-workspace';
import type { TeamMemberCollisionAssessment } from '../../main/team-member-collisions';
import { codeLimitText } from '../team-code-limit';
import { useUiLanguage } from '../ui-language';
import { useTeamRunText, type TeamRunPhrase } from './team-run-phrases-language';
import './team-member-run-summary.css';

const stateLabel = {
  reserved: 'Start wird vorbereitet',
  dispatching: 'Startet gerade',
  running: 'Läuft',
  succeeded: 'Fertig',
  failed: 'Fehlgeschlagen',
  cancelled: 'Start abgebrochen',
  expired: 'Nicht gestartet',
} as const satisfies Record<VisibleRun['state'], TeamRunPhrase>;

export const teamMemberRunStateLabel = (state: VisibleRun['state']): TeamRunPhrase => stateLabel[state];

/** What a run says about itself. Only sentences that stay true, whatever happens to the result later. */
const explained: Partial<Record<VisibleRun['state'], TeamRunPhrase>> = {
  succeeded: 'Der Agent ist ohne Fehler fertig geworden. Ob das Ergebnis passt, ist damit noch nicht geprüft.',
  failed: 'Der Agent hat mit einem Fehler aufgehört.',
  expired: 'Der Computer hat den Agenten nicht rechtzeitig gestartet.',
};

/** What the team server knows about a member's run; it does not imply that the result has been reviewed or merged. */
export function TeamMemberRunSummary({ run, actorName, collisionAssessment, cardTitle }: {
  run: VisibleRun; actorName?: string; collisionAssessment?: TeamMemberCollisionAssessment | null;
  /** Names another card of the board. Without it a short number stands for the card. */
  cardTitle?: (cardId: string) => string | undefined;
}) {
  const language = useUiLanguage();
  const t = useTeamRunText();
  const local = run.replayOnly === true ? replayText.speak(language) : null;
  const active = run.state === 'reserved' || run.state === 'dispatching' || run.state === 'running';
  const ended = run.state === 'succeeded' || run.state === 'failed';
  const stopPending = (run.state === 'dispatching' || run.state === 'running') && Boolean(run.stopRequestedAt);
  const collisions = collisionAssessment?.runId === run.id ? collisionAssessment : null;
  const stopped = run.state === 'failed' && Boolean(run.stopRequestedAt);
  const explanation = stopped ? 'Der Agent wurde auf Wunsch angehalten.' : stopPending ? 'Bis der Agent wirklich anhält, bleibt die Karte belegt.' : explained[run.state];
  const moved = (label: string, at: string) => <p>{label} · <time dateTime={at}>{t.date(at)}</time></p>;
  return <section className="team-member-run-summary" aria-label={local ? local('Lokaler Vergleich') : t('Lauf des Agenten')}>
    <div className="team-member-run-summary-line"><span className={`team-member-run-signal${active ? ' is-active' : ''}`} aria-hidden="true" />
      <strong>{stopped ? t('Gestoppt') : stopPending ? t('Stopp angefragt') : t(teamMemberRunStateLabel(run.state))}</strong><span>{actorName || t('Teammitglied')}{!local && run.agent && ' · ' + teamAgentName(language, run.agent)}{run.baseBranch && ' · ' + t('Start von {0}', run.baseBranch)}</span></div>
    {local ? <p>{run.state === 'succeeded' ? local('Ohne KI auf den Teamstand gebracht') : local('Lokaler Vergleich')}</p>
      : explanation && <p>{t(explanation)}{run.exitCode && !stopped ? ' ' + t('Fehlercode {0}', run.exitCode) + '.' : ''}</p>}
    {run.state === 'succeeded' && run.reviewMove && moved(run.reviewMove.afterGroupCheck ? t('Nach der gemeinsamen Prüfung automatisch nach „{0}“ verschoben', 'Review')
      : t('Nach dem Lauf automatisch nach „{0}“ verschoben', 'Review'), run.reviewMove.movedAt)}
    {run.knowledge && <p>{t.rich('Mitgegebenes Projektwissen: {0}', run.knowledge.map(({ id, title, releasedAt }, index) =>
      <span key={id}>{index ? ', ' : ''}<bdi>{title}</bdi> ({t('Freigabe vom {0}', t.date(releasedAt, { dateStyle: 'medium' }))})</span>))}</p>}
    {run.state === 'succeeded' && run.phaseMove && moved(t('Nach dem Lauf automatisch nach „{0}“ verschoben', run.phaseMove.column), run.phaseMove.movedAt)}
    {run.changedPaths.length > 0 ? <details className="team-member-run-paths"><summary>{t('{0} geänderte {0|Datei|Dateien}', run.changedPaths.length)}</summary>
      <ul>{run.changedPaths.map((path) => <li key={path}><code>{path}</code></li>)}</ul>
    </details> : ended ? <small>{run.codeHidden ? codeLimitText(language, 'files') : t('Keine geänderten Dateien gemeldet.')}</small> : null}
    {collisions?.matches.length ? <aside className="team-member-run-collision" role="note" aria-label={t('Dieselben Dateien wie bei einer anderen Karte')}>
      <strong>{t('Dieselben Dateien wie bei einer anderen Karte')}</strong>
      <p>{t('Das muss kein Konflikt sein. Es zeigt sich, wenn beide Ergebnisse zusammenkommen.')}</p>
      <ul>{collisions.matches.map((match) => <li key={match.runId}>{t.rich('{0}: {1}', <bdi>{cardTitle?.(match.cardId) ?? t('Karte #{0}', match.cardId.slice(0, 6))}</bdi>, match.paths.map((path, index) =>
        <span key={path}>{index ? ', ' : ''}<code>{path}</code></span>))}</li>)}</ul>
      {collisions.differentBasePending ? <small>{t('Eine weitere Karte baut auf einem anderen Stand auf und ist hier nicht verglichen.')}</small>
        : collisions.incomplete ? <small>{t('Weitere Läufe konnten nicht verglichen werden.')}</small> : null}
    </aside> : !ended ? null : collisions?.differentBasePending ? <p className="team-member-run-collision-note">{t('Eine andere Karte baut auf einem anderen Stand auf. Ob sie dieselben Dateien ändert, ist noch offen.')}</p> : null}
  </section>;
}
