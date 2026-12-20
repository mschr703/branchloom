import { validCalendarDate } from '../shared/card-schedule';
import { boardLabels } from './board-language';
import { languageLocale, type LanguagePreference } from './language';

/** A calendar day represents the same date on every device. */
export function plannedDayLabel(value: string | null | undefined, language: LanguagePreference): string {
  const t = boardLabels(language);
  if (!value || !validCalendarDate(value)) return t('notPlanned');
  return new Intl.DateTimeFormat(languageLocale(language), {
    day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00Z`));
}
