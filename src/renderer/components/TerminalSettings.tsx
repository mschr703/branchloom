import { useMemo } from 'react';
import { RotateCcw, ScrollText, Type } from 'lucide-react';
import { languageLocale, type LanguagePreference } from '../language';
import { defaultTerminalLook, installedTerminalFonts, isDefaultTerminalLook, setTerminalLook, TERMINAL_LINES, TERMINAL_SIZES,
  terminalColors, terminalFont, useTerminalLook } from '../terminal-look';
import { themeColorScheme, type ThemePreference } from '../theme';
import { SettingChoice, SettingGroup, SettingSelect, SettingSwitch } from './SettingRows';
import { terminalSettingsText } from './terminal-settings-language';
import './terminal-settings.css';

export function TerminalSettings({ language, theme }: { language: LanguagePreference; theme: ThemePreference }) {
  const t = terminalSettingsText(language);
  const look = useTerminalLook();
  const fonts = useMemo(() => installedTerminalFonts(), []);
  const { theme: colors } = terminalColors(look.colors, themeColorScheme(theme));
  const number = new Intl.NumberFormat(languageLocale(language));
  const listed: (readonly [string, string])[] = [['', t('usual')], ...fonts.map(name => [name, name] as const),
    // A font can disappear from the device. The saved choice stays visible instead of changing silently.
    ...look.font && !fonts.includes(look.font) ? [[look.font, t('missing', look.font)] as const] : []];
  return <>
    <SettingGroup icon={Type} title={t('title')} hint={t('hint')} className="terminal-look-settings" action={!isDefaultTerminalLook(look) &&
      <button type="button" className="secondary-button small" onClick={() => setTerminalLook(defaultTerminalLook)}><RotateCcw size={14} aria-hidden />{t('reset')}</button>}>
      <div className="terminal-look-preview" role="img" aria-label={t('preview')} data-cursor={look.cursor} data-blink={look.blink || undefined}
        style={{ background: colors.background, color: colors.foreground, fontFamily: terminalFont(look), fontSize: look.size, ['--cursor' as string]: colors.cursor }}>
        <span>PS C:\Projekt&gt; git status</span><span>On branch main</span><span>nothing to commit, working tree clean</span>
        <span>PS C:\Projekt&gt; <i /></span>
      </div>
      <SettingChoice label={t('colors')} value={look.colors} options={(['dark', 'light', 'app'] as const).map(item => [item, t(item)])} onChange={value => setTerminalLook({ colors: value })} />
      <SettingSelect name="terminal-size" label={t('size')} hint={t('sizeHint')} value={look.size} options={TERMINAL_SIZES.map(size => [size, `${size} px`])} onChange={size => setTerminalLook({ size })} />
      <SettingSelect name="terminal-font" label={t('font')} hint={t('fontHint')} value={look.font} options={listed} onChange={font => setTerminalLook({ font })} />
      <SettingChoice label={t('cursor')} value={look.cursor} options={(['block', 'bar', 'underline'] as const).map(item => [item, t(item)])} onChange={cursor => setTerminalLook({ cursor })} />
      <SettingSwitch label={t('blink')} checked={look.blink} onChange={blink => setTerminalLook({ blink })} />
    </SettingGroup>
    <SettingGroup icon={ScrollText} title={t('work')} className="terminal-work-settings">
      <SettingSelect name="terminal-lines" label={t('scrollback')} hint={t('scrollbackHint')} value={look.scrollback}
        options={TERMINAL_LINES.map(lines => [lines, number.format(lines)])} onChange={scrollback => setTerminalLook({ scrollback })} />
      <SettingSelect name="terminal-shell" label={t('shell')} hint={t('shellHint')} value={look.shell}
        options={[['powershell', 'Windows PowerShell'], ['cmd', t('cmd')]]} onChange={shell => setTerminalLook({ shell })} />
    </SettingGroup>
  </>;
}
