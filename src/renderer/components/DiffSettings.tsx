import { useState } from 'react';
import { FileDiff } from 'lucide-react';
import { boardPreferenceStorage } from '../board-view-preference';
import { DIFF_SORTS, readDiffPreferences, saveDiffPreferences, type DiffPreferences } from '../diff-view-model';
import type { LanguagePreference } from '../language';
import { reviewDiffText } from './review-diff-language';
import { SettingChoice, SettingGroup, SettingSelect, SettingSwitch } from './SettingRows';
import { settingsSectionText } from './settings-section-language';

export function DiffSettings({ language }: { language: LanguagePreference }) {
  const t = settingsSectionText(language), diff = reviewDiffText(language);
  const [preferences, setPreferences] = useState(() => readDiffPreferences(boardPreferenceStorage()));
  function change(next: Partial<DiffPreferences>) {
    const all = { ...preferences, ...next };
    setPreferences(all); saveDiffPreferences(boardPreferenceStorage(), all);
  }
  return <SettingGroup icon={FileDiff} title={t('diffTitle')} hint={t('diffHint')} className="diff-settings">
    <SettingChoice label={diff('layout')} hint={t('splitHint')} value={preferences.layout} options={(['split', 'unified'] as const).map(item => [item, diff(item)])} onChange={layout => change({ layout })} />
    <SettingSwitch label={diff('fold')} hint={t('foldHint')} checked={preferences.fold} onChange={fold => change({ fold })} />
    <SettingSwitch label={diff('wrap')} hint={t('wrapHint')} checked={preferences.wrap} onChange={wrap => change({ wrap })} />
    <SettingSwitch label={diff('whitespace')} hint={diff('whitespaceHint')} checked={preferences.ignoreWhitespace} onChange={ignoreWhitespace => change({ ignoreWhitespace })} />
    <SettingChoice label={t('fileList')} value={preferences.list} options={(['flat', 'tree'] as const).map(item => [item, diff(item)])} onChange={list => change({ list })} />
    <SettingSelect name="diff-sort" label={diff('sort')} value={preferences.sort} options={DIFF_SORTS.map(item => [item, diff(item)])} onChange={sort => change({ sort })} />
  </SettingGroup>;
}
