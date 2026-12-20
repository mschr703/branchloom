import { ChevronDown, Pencil } from 'lucide-react';
import type { FormEvent, ReactNode } from 'react';
import { CARD_PRIORITIES } from '../../shared/card-metadata';
import { validCalendarDate } from '../../shared/card-schedule';
import type { CardPriority } from '../../shared/types';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import './planner-table-view.css';

export interface PlanningDraft { cardId: string; area: string; nextStep: string; dueDate: string }
type CardPlan = { id: string; planningArea?: string | null; nextStep?: string | null; plannedDueDate?: string | null };
export function planningDraft(card: CardPlan): PlanningDraft {
  return { cardId: card.id, area: card.planningArea ?? '', nextStep: card.nextStep ?? '', dueDate: card.plannedDueDate ?? '' };
}
export function changedPlan(draft: PlanningDraft, card: CardPlan): boolean {
  return draft.area.trim() !== (card.planningArea ?? '') || draft.nextStep.trim() !== (card.nextStep ?? '') ||
    draft.dueDate.trim() !== (card.plannedDueDate ?? '');
}
export function plannedDateDraft(value: string): string | null {
  const date = value.trim();
  if (!date) return null;
  if (!validCalendarDate(date)) throw new Error('Invalid calendar date');
  return date;
}

interface Control { language: LanguagePreference; title: string; disabled: boolean }
export function PlannerPriority({ language, title, disabled, value, onChange }: Control & {
  value: CardPriority; onChange: (value: CardPriority) => void;
}) {
  const t = boardLabels(language);
  return <span className="planner-table-priority-field">
    <select className={'planner-table-priority planner-table-priority-select is-' + value}
      aria-label={t('priorityFor', title)} value={value} disabled={disabled}
      onChange={event => onChange(event.target.value as CardPriority)}>
      {CARD_PRIORITIES.map(({ value }) => <option key={value} value={value}>{t(value)}</option>)}
    </select><ChevronDown size={12} aria-hidden="true" />
  </span>;
}

type Focus = 'area' | 'date';
export function PlannerEditButton({ language, title, disabled, focus, editing, onClick }: Control & {
  focus: Focus; editing: boolean; onClick: () => void;
}) {
  return <button className="planner-table-edit-trigger" type="button" disabled={disabled}
    aria-label={boardLabels(language)(focus === 'area' ? 'editPlan' : 'editDate', title)}
    aria-expanded={editing} onClick={onClick}><Pencil size={14} aria-hidden="true" /></button>;
}

/** Both tables use the same keyboard, date and priority controls. Persistence and rights stay with the caller. */
export function PlannerForm({ language, title, draft, focus, saving, locked, disabled, error, onSubmit, onChange,
  onCancel, children }: Control & {
  draft: PlanningDraft; focus: Focus; saving: boolean; locked?: boolean; error: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onChange: (value: PlanningDraft) => void; onCancel: () => void; children?: ReactNode;
}) {
  const t = boardLabels(language);
  return <form aria-label={t('planFor', title)} onSubmit={onSubmit} onKeyDown={event => {
    if (event.key === 'Escape' && !saving) { event.preventDefault(); event.stopPropagation(); onCancel(); }
  }}>
    <label>{t('area')}<input autoFocus={focus === 'area'} value={draft.area} maxLength={80} disabled={saving || locked}
      onChange={event => onChange({ ...draft, area: event.target.value })} /></label>
    <label>{t('nextStep')}<input value={draft.nextStep} maxLength={240} disabled={saving || locked}
      onChange={event => onChange({ ...draft, nextStep: event.target.value })} /></label>
    <label>{t('due')}<input id={'planner-date-' + draft.cardId} type="date" autoFocus={focus === 'date'}
      value={draft.dueDate} disabled={saving || locked} onChange={event => onChange({ ...draft, dueDate: event.target.value })} /></label>
    <div className="planner-table-edit-actions">
      <button className="secondary-button small" type="submit" disabled={saving || disabled}>{saving ? t('saving') : t('savePlan')}</button>
      <button className="text-button" type="button" disabled={saving} onClick={onCancel}>{t('cancel')}</button>
    </div>
    {children}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </form>;
}
