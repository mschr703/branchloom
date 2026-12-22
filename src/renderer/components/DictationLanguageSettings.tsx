import { useState } from 'react';
import { dictationLanguage, saveDictationLanguage } from '../dictation-language';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../language';
import { settingsCopy } from './settings-language';

export function DictationLanguageSettings({ language }: { language: LanguagePreference }) {
  const t = settingsCopy[language];
  const [spoken, setSpoken] = useState(dictationLanguage);
  return <div className="app-language-settings"><div><h4 id="app-dictation-heading">{t.dictation}</h4><p>{t.dictationHint}</p></div>
    <fieldset aria-labelledby="app-dictation-heading"><legend className="sr-only">{t.dictation}</legend>
      {LANGUAGE_OPTIONS.map(({ value, label }) => <label key={value} lang={value}>
        <input type="radio" name="dictation-language" value={value} checked={spoken === value}
          onChange={() => { saveDictationLanguage(value); setSpoken(value); }} />
        {label}
      </label>)}
    </fieldset>
  </div>;
}
