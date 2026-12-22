import { DEFAULT_DICTATION_LANGUAGE, isDictationLanguage, type DictationLanguage } from '../shared/dictation-language';

const STORAGE_KEY = 'branchloom:dictation-language';
let unsaved: DictationLanguage | undefined;

/** Read when a recording ends, so a change applies to the next clip without a restart. */
export function dictationLanguage(): DictationLanguage {
  if (unsaved) return unsaved;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isDictationLanguage(stored) ? stored : DEFAULT_DICTATION_LANGUAGE;
  } catch {
    return DEFAULT_DICTATION_LANGUAGE;
  }
}

export function saveDictationLanguage(language: DictationLanguage): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, language);
    unsaved = undefined;
  } catch {
    // Keep the choice for this session when browser storage is unavailable.
    unsaved = language;
  }
}
