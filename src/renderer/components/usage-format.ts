import { languageLocale, type LanguagePreference } from '../language';
import { formatUsageDuration, type UsageDay, type UsageMeasure, type UsagePeriod } from '../usage-data';
import { activityFormats, displayDuration } from './activity-language';
import { usageText } from './usage-language';

export const exactNumber = (value: number, language: LanguagePreference) => activityFormats[language].numbers.format(value);

/** Short enough for a tile. The exact number stays in its title. */
export const shortNumber = (value: number, language: LanguagePreference) => new Intl.NumberFormat(languageLocale(language),
  value < 100_000 ? undefined : { notation: 'compact', maximumFractionDigits: 1 }).format(value);

export function money(usd: number, language: LanguagePreference): string {
  const format = new Intl.NumberFormat(languageLocale(language), { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol' });
  return usd > 0 && usd < .01 ? `< ${format.format(.01)}` : format.format(usd);
}

export const figureOf = (value: number, measure: UsageMeasure, language: LanguagePreference, exact = false) =>
  measure === 'cost' ? money(value, language) : measure === 'duration' ? displayDuration(formatUsageDuration(value), language) : (exact ? exactNumber : shortNumber)(value, language);

/** The name of one bar: its hour, its day, or its week. */
export function barLabel({ key }: Pick<UsageDay, 'key'>, period: UsagePeriod, language: LanguagePreference, short = false): string {
  const { shortDay, shortTime } = activityFormats[language];
  if (period === 1) return shortTime.format(new Date(`${key}:00:00`));
  const first = new Date(`${key}T12:00:00`);
  if (period !== 84 || short) return shortDay.format(first);
  const last = new Date(first);
  last.setDate(first.getDate() + 6);
  return usageText(language, 'weekOf', { a: shortDay.format(first), b: shortDay.format(last) });
}
