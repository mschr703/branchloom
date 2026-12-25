import type { LanguagePreference } from '../language';

const files = import.meta.glob<string>('./pictures/*.webp', { eager: true, query: '?url', import: 'default' });

/** Taken in German and in English. The other languages see the English app. */
export const newsPicture = (id: string, language: LanguagePreference, scheme: 'light' | 'dark') =>
  files[`./pictures/${id}-${language === 'de' ? 'de' : 'en'}-${scheme}.webp`];
