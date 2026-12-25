import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Palette, RotateCcw } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { darkThemes, followSystem, lightThemes, setThemeChoice, themeColorScheme, useThemeChoice, type ThemePreference } from '../theme';
import { SettingIcon } from './SettingRows';
import { settingsCopy } from './settings-language';
import { themeCopy } from './theme-language';
import './theme-settings.css';

export function ThemeSettings({ theme, language, onChange }: {
  theme: ThemePreference;
  language: LanguagePreference;
  onChange: (theme: ThemePreference) => void;
}) {
  const t = settingsCopy[language], copy = themeCopy[language];
  const choice = useThemeChoice();
  const { system } = choice;
  const [before] = useState(choice);
  const list = useRef<HTMLDivElement>(null);
  const changed = before.system !== system || (system ? before.light !== choice.light || before.dark !== choice.dark : before.theme !== choice.theme);
  const chosen = (option: ThemePreference) => system ? option === choice.light || option === choice.dark : option === theme;
  const [name, hint] = [0, 1].map(part => (option: ThemePreference) => option === 'mist' || option === 'umber' || option === 'slate'
    ? copy.names[option][part]! : t[part ? `${option}Hint` as const : option]) as [(option: ThemePreference) => string, (option: ThemePreference) => string];

  function back() {
    flushSync(() => setThemeChoice(before));
    // The button is gone now. Continue at the design it has brought back.
    list.current?.querySelector<HTMLElement>('.theme-settings-choice input:checked')?.focus();
  }

  return <div className="theme-settings" ref={list}>
    <SettingIcon icon={Palette} />
    <div className="theme-settings-heading">
      <div><h4 id="app-theme-heading">{t.theme}</h4>
        <p>{t.themeHint}</p></div>
      {changed && <button type="button" className="secondary-button small theme-settings-back" onClick={back}>
        <RotateCcw size={14} aria-hidden="true" />{copy.back}</button>}
    </div>
    <label className="theme-settings-system"><input type="checkbox" checked={system} onChange={event => followSystem(event.target.checked)} />
      <span>{copy.system}<small>{copy.systemHint}</small></span></label>
    <div role="group" aria-labelledby="app-theme-heading">
      {([['light', lightThemes], ['dark', darkThemes]] as const).map(([scheme, options]) =>
        <fieldset key={scheme} className="theme-settings-group">
          <legend>{copy[scheme]}</legend>
          <div className="theme-settings-options">{options.map(option => <label key={option} className="theme-settings-choice" data-preview-theme={option}>
            <input type="radio" name={system ? `app-theme-${scheme}` : 'app-theme'} value={option} checked={chosen(option)} onChange={() => onChange(option)} />
            <span className="theme-settings-preview" data-palette={option} data-scheme={themeColorScheme(option)} aria-hidden="true">
              <span className="theme-settings-preview-sidebar"><i /><i /><i /></span>
              <span className="board-card-wrap"><span className="task-card">
                <strong>{copy.card.title}</strong>
                <span className="task-card-description">{copy.card.text}</span>
                <span className="task-card-footer"><span>{copy.card.state}</span></span>
              </span></span>
            </span>
            <span className="theme-settings-name">{name(option)}<small>{hint(option)}</small></span>
          </label>)}</div>
        </fieldset>)}
    </div>
  </div>;
}
