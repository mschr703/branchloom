import { ArrowUpRight } from 'lucide-react';
import type { TeamManagerGroupStatus } from '../../shared/team-manager-coordination';
import { validManagerId } from '../../shared/team-manager-check-validation';
import { teamCardNumbers } from '../team-card-numbers';
import { projectActivityText } from '../team-project-language';
import { useUiLanguage } from '../ui-language';
import './team-manager-next-step.css';

type Props = {
  group: TeamManagerGroupStatus;
  cards: Array<{ id: string; title: string }>;
  onOpenCard?: (id: string) => void;
};

type Suggestion = { text: string; target?: string };

/** A recorded outcome can justify a next step, but not a diagnosis or an assignment. */
function suggest(group: TeamManagerGroupStatus, label: (id: string) => string): Suggestion | null {
  const { cardIds, runs, check, combinedTest } = group;
  const uncertain = runs.find(run => run.state === 'uncertain' && cardIds.includes(run.cardId));
  if (!cardIds.length || (!group.stale && !uncertain && group.state !== 'blocked' && group.state !== 'failed')) return null;
  const pair = cardIds.length <= 2 ? cardIds.map(label).join(' und ') : label(cardIds[0]!) + ' und die übrigen Karten';

  if (group.stale) return { text: `Vergleiche die aktuellen Aufträge für ${pair} mit Version ${group.revision} der Absprache und notiere die Änderungen.` };
  if (uncertain) return {
    text: `Kläre vor einem Neustart auf dem ausführenden Gerät, ob der Lauf für ${label(uncertain.cardId)} noch aktiv ist.`,
    target: uncertain.cardId,
  };
  if (group.state === 'blocked') {
    if (group.expectedMessages > 0 && runs.some(run => run.state !== 'finished')) return {
      text: `Prüfe für ${pair} im Verlauf, welche Fragen offen sind und ob Antworten abgerufen wurden.`,
    };
    if (group.expectedMessages > 0) return { text: `Prüfe für ${pair} offene Rückfragen, den Git-Ausgangsstand und mögliche Dateiüberschneidungen.` };
    return { text: `Vergleiche für ${pair} den Git-Ausgangsstand und die Listen der geänderten Dateien.` };
  }
  const failed = runs.find(run => run.state === 'failed' && cardIds.includes(run.cardId));
  if (failed) return {
    text: `Suche auf dem ausführenden Gerät im letzten Lauf für ${label(failed.cardId)} den ersten Fehler oder Abbruch.`,
    target: failed.cardId,
  };
  if (combinedTest?.state === 'failed') {
    const head = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(combinedTest.head)
      ? ' am Stand ' + combinedTest.head.slice(0, 10) : '';
    return { text: `Grenze im gemeinsamen Test für ${pair}${head} den ersten Fehler ein. Prüfe ihn nach der Korrektur erneut.` };
  }
  if (check?.kind === 'json-fields' && check.mappingCardId !== check.recordsCardId &&
    cardIds.includes(check.mappingCardId) && cardIds.includes(check.recordsCardId)) return {
    text: `Vergleiche Feldnamen und Datentypen der Zuordnung aus ${label(check.mappingCardId)} mit den Datensätzen aus ${label(check.recordsCardId)}. Auf der Datenkarte kannst du die automatische Nacharbeit prüfen.`,
    target: check.recordsCardId,
  };
  return { text: `Vergleiche die Ergebnisse für ${pair} mit der Absprache. Halte fest, welcher Prüfschritt wiederholt werden muss.` };
}

export function TeamManagerNextStep({ group, cards, onOpenCard }: Props) {
  const t = projectActivityText[useUiLanguage()];
  function label(id: string) {
    const title = cards.find(card => card.id === id)?.title.trim();
    if (!title) return validManagerId(id) ? 'Karte #' + id.slice(0, 6) : 'die fehlende Karte';
    const letters = Array.from(title);
    return '„' + (letters.length > 48 ? letters.slice(0, 47).join('') + '…' : title) + '“';
  }
  const suggestion = suggest(group, label);
  if (!suggestion) return null;
  const target = cards.find(card => card.id === suggestion.target);
  return <div className="manager-next-step" role="group" aria-label="Vorschlag zur Nacharbeit">
    <p>{suggestion.text}</p>
    {onOpenCard && target && <button type="button" aria-label={t.toCard + ' ' + label(target.id) + ' · ' + teamCardNumbers(cards).get(target.id)}
      onClick={() => onOpenCard(target.id)}>{t.toCard} <ArrowUpRight size={14} aria-hidden="true" /></button>}
  </div>;
}
