import { createContext, useContext } from 'react';
import type { LanguagePreference } from './language';

export const UiLanguageContext = createContext<LanguagePreference>('de');

export function useUiLanguage(): LanguagePreference {
  return useContext(UiLanguageContext);
}
