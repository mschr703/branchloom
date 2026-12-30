import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import { shownText } from '../marked-text-language';
import { useUiLanguage } from '../ui-language';
import { useDecisionPart } from './DecisionParts';
import { useTeamResultText } from './team-result-language';
import './team-waiting-results.css';

/** Transfers awaiting a decision by the owner. The decision itself is made at the card. */
export function TeamWaitingResults({ board, members, memberId, includeOwn = false, onOpen }: {
  board: Pick<CollaborativeTeamBoard, 'cards'> | null; members: TeamProjectMember[] | null; memberId: string; includeOwn?: boolean;
  onOpen: (cardId: string, transferId: string) => void;
}) {
  const t = useTeamResultText(), language = useUiLanguage();
  const waiting = (board?.cards ?? []).flatMap(({ id, title, lastResult }) => lastResult?.decision === null && (includeOwn || lastResult.memberId !== memberId) ? [{ id, title, ...lastResult }] : [])
    .sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  useDecisionPart(waiting.length ? 'open' : board ? 'quiet' : 'loading');
  if (!waiting.length) return null;
  return <section className="team-waiting-results" aria-label={t('Fertige Ergebnisse')}>
    <h3>{t('Fertige Ergebnisse')}</h3>
    <ul>{waiting.map(item => <li key={item.transferId}>
      <div><strong><bdi>{shownText(language, item.title)}</bdi></strong>
        <small><span className="team-waiting-from">{item.memberId === memberId ? t('Eigene Änderungen') : t('Ergebnis von {0}', members?.find(member => member.id === item.memberId)?.displayName ?? t('Ein Mitglied'))}</span>
          {item.outdated && <span>{t('Abgleich nötig')}</span>}
          <time dateTime={item.receivedAt}>{t.date(item.receivedAt, { dateStyle: 'short', timeStyle: 'short' })}</time></small></div>
      <button type="button" className="secondary-button" aria-description={item.title} onClick={() => onOpen(item.id, item.transferId)}>
        {item.memberId === memberId && !item.outdated ? t('Änderungen prüfen und freigeben') : t('Ansehen')}</button>
    </li>)}</ul>
  </section>;
}
