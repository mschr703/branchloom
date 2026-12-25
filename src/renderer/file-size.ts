import { languageLocale, type LanguagePreference } from './language';

const units: Partial<Record<LanguagePreference, readonly [string, string, string]>> = { fr: ['o', 'Ko', 'Mo'], ru: ['Б', 'КБ', 'МБ'] };

/** The size of a file as people say it. */
export function fileSize(language: LanguagePreference, bytes: number): string {
  const step = bytes < 1024 ? 0 : bytes < 1024 * 1024 ? 1 : 2;
  return `${(bytes / 1024 ** step).toLocaleString(languageLocale(language), { maximumFractionDigits: 1 })} ${(units[language] ?? ['B', 'KB', 'MB'])[step]}`;
}
