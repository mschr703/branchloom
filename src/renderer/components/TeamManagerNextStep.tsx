import { ArrowUpRight } from 'lucide-react';
import type { TeamManagerGroupStatus } from '../../shared/team-manager-coordination';
import { validManagerId } from '../../shared/team-manager-check-validation';
import { teamCardNumbers } from '../team-card-numbers';
import { projectActivityText } from '../team-project-language';
import { useUiLanguage } from '../ui-language';
import { useJointText, type JointText } from './joint-phrases-language';
import './team-manager-next-step.css';

type Props = {
  group: TeamManagerGroupStatus;
  cards: Array<{ id: string; title: string }>;
  onOpenCard?: (id: string) => void;
};

type Suggestion = { text: string; target?: string };

/** A recorded outcome can justify a next step, but not a diagnosis or an assignment. */
function suggest(t: JointText, group: TeamManagerGroupStatus, label: (id: string) => string): Suggestion | null {
  const { cardIds, runs, check, combinedTest } = group;
  const uncertain = runs.find(run => run.state === 'uncertain' && cardIds.includes(run.cardId));
  if (!cardIds.length || (!group.stale && !uncertain && group.state !== 'blocked' && group.state !== 'failed')) return null;
  const pair = cardIds.length <= 2 ? cardIds.map(label).reduce((one, two) => t('{0} und {1}', one, two)) : t('{0} und die übrigen Karten', label(cardIds[0]!));

  if (group.stale) return { text: t('Vergleiche die aktuellen Aufträge für {0} mit Version {1} der Absprache und notiere die Änderungen.', pair, group.revision) };
  if (uncertain) return {
    text: t('Kläre vor einem Neustart auf dem ausführenden Gerät, ob der Lauf für {0} noch aktiv ist.', label(uncertain.cardId)),
    target: uncertain.cardId,
  };
  if (group.state === 'blocked') {
    if (group.expectedMessages > 0 && runs.some(run => run.state !== 'finished')) return {
      text: t('Prüfe für {0} im Verlauf, welche Fragen offen sind und ob Antworten abgerufen wurden.', pair),
    };
    if (group.expectedMessages > 0) return { text: t('Prüfe für {0} offene Rückfragen, den Git-Ausgangsstand und mögliche Dateiüberschneidungen.', pair) };
    return { text: t('Vergleiche für {0} den Git-Ausgangsstand und die Listen der geänderten Dateien.', pair) };
  }
  const failed = runs.find(run => run.state === 'failed' && cardIds.includes(run.cardId));
  if (failed) return {
    text: t('Suche auf dem ausführenden Gerät im letzten Lauf für {0} den ersten Fehler oder Abbruch.', label(failed.cardId)),
    target: failed.cardId,
  };
  if (combinedTest?.state === 'failed') {
    const { head } = combinedTest;
    return { text: /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(head)
      ? t('Grenze im gemeinsamen Test für {0} am Stand {1} den ersten Fehler ein. Prüfe ihn nach der Korrektur erneut.', pair, head.slice(0, 10))
      : t('Grenze im gemeinsamen Test für {0} den ersten Fehler ein. Prüfe ihn nach der Korrektur erneut.', pair) };
  }
  if (check?.kind === 'json-fields' && check.mappingCardId !== check.recordsCardId &&
    cardIds.includes(check.mappingCardId) && cardIds.includes(check.recordsCardId)) return {
    text: t('Vergleiche Feldnamen und Datentypen der Zuordnung aus {0} mit den Datensätzen aus {1}. Auf der Datenkarte kannst du die automatische Nacharbeit prüfen.', label(check.mappingCardId), label(check.recordsCardId)),
    target: check.recordsCardId,
  };
  return { text: t('Vergleiche die Ergebnisse für {0} mit der Absprache. Halte fest, welcher Prüfschritt wiederholt werden muss.', pair) };
}

export function TeamManagerNextStep({ group, cards, onOpenCard }: Props) {
  const activity = projectActivityText[useUiLanguage()];
  const t = useJointText();
  function label(id: string) {
    const title = cards.find(card => card.id === id)?.title.trim();
    if (!title) return validManagerId(id) ? t('Karte {0}', '#' + id.slice(0, 6)) : t('die fehlende Karte');
    const letters = Array.from(title);
    return t('„{0}“', letters.length > 48 ? letters.slice(0, 47).join('') + '…' : title);
  }
  const suggestion = suggest(t, group, label);
  if (!suggestion) return null;
  const target = cards.find(card => card.id === suggestion.target);
  return <div className="manager-next-step" role="group" aria-label={t('Vorschlag zur Nacharbeit')}>
    <p>{suggestion.text}</p>
    {onOpenCard && target && <button type="button" aria-label={activity.toCard + ' ' + label(target.id) + ' · ' + teamCardNumbers(cards).get(target.id)}
      onClick={() => onOpenCard(target.id)}>{activity.toCard} <ArrowUpRight size={14} aria-hidden="true" /></button>}
  </div>;
}
