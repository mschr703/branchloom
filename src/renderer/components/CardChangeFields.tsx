import type { CardPlan } from '../../shared/card-change';
import { CARD_PRIORITIES } from '../../shared/card-metadata';
import type { Card, CardPriority } from '../../shared/types';
import { boardLabels } from '../board-language';
import { useCardText } from './card-phrases-language';
import { cardChangeText } from './chat-card-change-language';

const MAX_TITLE = 160;

/** For a message that fits several cards equally well. */
export function CardChoices({ cards, chosen, disabled, onChoose }: { cards: { id: string; title: string; place?: string; hint?: string }[];
  chosen: string | undefined; disabled: boolean; onChoose: (id: string) => void }) {
  const t = cardChangeText.useText();
  return <fieldset className="chat-change-choices" disabled={disabled}><legend>{t('Welche Karte meinst du?')}</legend>
    {cards.map(({ id, title, place, hint }) => <label key={id}><input type="radio" name={`chat-change-${cards.map(card => card.id).join()}`} checked={id === chosen} onChange={() => onChoose(id)} />
      <span>{title}</span><small>{place}</small>{hint && <small className="chat-change-twin">{hint}</small>}</label>)}</fieldset>;
}

/** A field that is missing in the proposal does not appear. */
export function WordingFields({ title, old, text, disabled, onTitle, onText }: { title?: string; old?: string; text?: string; disabled: boolean;
  onTitle: (title: string) => void; onText: (text: string) => void }) {
  const t = cardChangeText.useText(), onCard = useCardText();
  return <>
    {title !== undefined && <label>{onCard('Neuer Titel')}<input value={title} maxLength={MAX_TITLE} disabled={disabled} onChange={event => onTitle(event.target.value)} /></label>}
    {old && <div className="chat-change-old"><span>{t('Bisher')}</span><blockquote>{old}</blockquote></div>}
    {text !== undefined && <label>{t(old ? 'Neu' : 'Wird ergänzt')}<textarea rows={4} value={text} disabled={disabled}
      placeholder={old && t('Leer lassen entfernt die Stelle.')} onChange={event => onText(event.target.value)} /></label>}
  </>;
}

type Placed = Pick<Card, 'columnId' | 'plannedDueDate' | 'priority'>;

/** Names for the place, day and priority of a card, also for a column that is gone. */
export function usePlanNames(columns: readonly { id: string; name: string }[]) {
  const t = cardChangeText.useText(), board = boardLabels(t.language);
  return { board, column: (id: string | undefined) => columns.find(column => column.id === id)?.name ?? '',
    day: (value: string | null | undefined) => value ? t.date(value + 'T12:00', { day: 'numeric', month: 'long', year: 'numeric' }) : t('kein Termin') };
}

export function PlanFields({ card, plan, columns, disabled, onEdit }: { card: Placed; plan: CardPlan; columns: readonly { id: string; name: string }[];
  disabled: boolean; onEdit: (plan: CardPlan) => void }) {
  const t = cardChangeText.useText(), { board, column, day } = usePlanNames(columns);
  return <>
    {plan.columnId !== undefined && <div className="chat-change-field"><label>{board('column')}<select value={plan.columnId} disabled={disabled} onChange={event => onEdit({ ...plan, columnId: event.target.value })}>
      {columns.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <small>{t('Bisher: {0}', column(card.columnId))}</small></div>}
    {plan.due !== undefined && <div className="chat-change-field"><label>{t('Termin')}<input type="date" value={plan.due ?? ''} disabled={disabled} onChange={event => onEdit({ ...plan, due: event.target.value || null })} /></label>
      <small>{t('Bisher: {0}', day(card.plannedDueDate))}</small></div>}
    {plan.priority !== undefined && <div className="chat-change-field"><label>{board('priority')}<select value={plan.priority} disabled={disabled} onChange={event => onEdit({ ...plan, priority: event.target.value as CardPriority })}>
      {CARD_PRIORITIES.map(item => <option key={item.value} value={item.value}>{board(item.value)}</option>)}</select></label>
      <small>{t('Bisher: {0}', board(card.priority))}</small></div>}
  </>;
}
