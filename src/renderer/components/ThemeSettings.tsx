import type { LanguagePreference } from '../language';
import type { ThemePreference } from '../theme';
import { settingsCopy } from './settings-language';
import './theme-settings.css';

const themes = ['light', 'stone', 'dark', 'ink'] as const satisfies readonly ThemePreference[];

export function ThemeSettings({ theme, language, onChange }: {
  theme: ThemePreference;
  language: LanguagePreference;
  onChange: (theme: ThemePreference) => void;
}) {
  const t = settingsCopy[language];
  return <div className="theme-settings">
    <div className="theme-settings-heading">
      <h4 id="app-theme-heading">{t.theme}</h4>
      <p>{t.themeHint}</p>
    </div>
    <fieldset className="theme-settings-options" aria-labelledby="app-theme-heading">
      <legend className="sr-only">{t.theme}</legend>
      {themes.map((option) => <label key={option} className="theme-settings-choice" data-preview-theme={option}>
        <input type="radio" name="app-theme" value={option} checked={theme === option} onChange={() => onChange(option)} />
        <span className="theme-settings-preview" aria-hidden="true">
          <span className="theme-settings-preview-sidebar" />
          <span className="theme-settings-preview-work"><i /><b /><i /></span>
        </span>
        <span className="theme-settings-name">{t[option]}<small>{t[`${option}Hint`]}</small></span>
      </label>)}
    </fieldset>
  </div>;
}
