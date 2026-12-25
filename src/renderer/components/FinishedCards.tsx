import { useState } from 'react';
import { ArrowRight, CircleCheck } from 'lucide-react';
import { useUiLanguage } from '../ui-language';
import { finishedCardsText } from './finished-cards-language';

/** Cards whose agent is done and that only wait for a person. One line each, instead of the same request again and again. */
export function FinishedCards({ cards, onOpen }: { cards: readonly { id: string; title: string; place: string; at: string | null }[]; onOpen: (id: string) => void }) {
  const language = useUiLanguage();
  const [all, setAll] = useState(false);
  if (!cards.length) return null;
  const t = finishedCardsText.speak(language);
  const shown = all ? cards : cards.slice(0, 5);
  return <section className="decision-finished" aria-label={t('Fertig, wartet auf dich')}>
    <h3 data-glide>{t('Fertig, wartet auf dich')} <span>{cards.length}</span></h3>
    <p data-glide>{t('Sieh dir das Ergebnis an. Sobald du es übernimmst oder die Karte abschließt, ist sie hier weg.')}</p>
    <ul>{shown.map((card) => <li data-glide key={card.id}><button type="button" onClick={() => onOpen(card.id)}>
      <CircleCheck className="decision-icon" size={17} aria-hidden="true" /><strong>{card.title}</strong><span>{card.place}</span>
      {card.at && <time dateTime={card.at}>{t.date(card.at, { dateStyle: 'medium', timeStyle: 'short' })}</time>}
      <ArrowRight size={15} aria-hidden="true" /></button></li>)}</ul>
    {cards.length > shown.length && <button type="button" className="text-button" onClick={() => setAll(true)}>{t('{0} weitere zeigen', cards.length - shown.length)}</button>}
  </section>;
}
