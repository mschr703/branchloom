import { useState } from 'react';
import { CirclePlay, MessageCircleQuestion } from 'lucide-react';
import { MAX_DEVICE_RUNS, type DeviceRunOverview } from '../../shared/device-runs';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { useDeviceRuns } from '../useDeviceRuns';
import { AnswerPauseChoice } from './AnswerPause';
import { answerPauseCopy } from './answer-pause-language';
import { CodexReserve } from './CodexReserve';
import { LimitContinueChoice } from './UsageLimit';
import { AskBeforeStartSetting } from './AskBeforeStartSetting';
import { QuestionJumpSetting } from './QuestionJumpSetting';
import { SettingGroup, SettingRow, SettingSwitch } from './SettingRows';
import { deviceRunCopy } from './device-runs-language';
import { settingsSectionText } from './settings-section-language';
import './device-runs.css';

export function DeviceRunLimit({ language, overview, onSaved, labelledBy }: {
  language: LanguagePreference; overview: DeviceRunOverview | null; onSaved: (next: DeviceRunOverview) => void; labelledBy: string;
}) {
  const t = deviceRunCopy(language);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(value: string) {
    setBusy(true); setError('');
    try { onSaved(await window.studio.setDeviceRunLimit({ limit: value ? Number(value) : null })); }
    catch (reason) { setError(`${t.saveFailed} ${shownFailure(language, reason)}`); }
    finally { setBusy(false); }
  }
  return <div className="device-run-limit">
    <select aria-labelledby={labelledBy} value={overview?.limit ?? ''} disabled={busy || !overview} onChange={event => void save(event.target.value)}>
      <option value="">{t.noLimit}</option>
      {Array.from({ length: MAX_DEVICE_RUNS }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}
    </select>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function DeviceRunLimitSettings({ language }: { language: LanguagePreference }) {
  const t = deviceRunCopy(language), section = settingsSectionText(language), pause = answerPauseCopy(language);
  const { overview, failed, accept } = useDeviceRuns();
  const [saving, setSaving] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  async function keepAwake(enabled: boolean) {
    setSaving(true); setUnsaved(false);
    try { accept(await window.studio.setKeepAwake({ enabled })); }
    catch { setUnsaved(true); }
    finally { setSaving(false); }
  }
  return <><SettingGroup icon={CirclePlay} title={section('runsTogether')}>
    {failed && !overview && <p role="alert">{t.loadFailed}</p>}
    <SettingRow className="device-run-settings" id="app-device-runs-limit" label={t.limit} hint={t.limitHint}>
      <DeviceRunLimit language={language} overview={overview} onSaved={accept} labelledBy="app-device-runs-limit" /></SettingRow>
    <SettingSwitch className="keep-awake-settings" label={section('keepAwake')} hint={section('keepAwakeHint')} checked={overview?.keepAwake ?? false}
      disabled={saving || !overview} onChange={enabled => void keepAwake(enabled)} />
    {unsaved && <p role="alert">{section('saveFailed')}</p>}
  </SettingGroup><SettingGroup icon={MessageCircleQuestion} title={section('runsWaiting')}>
    <SettingRow className="answer-pause-settings" id="app-answer-pause" label={pause.title} hint={pause.hint}>
      <AnswerPauseChoice language={language} overview={overview} onSaved={accept} labelledBy="app-answer-pause" /></SettingRow>
    <CodexReserve language={language} settings />
    <LimitContinueChoice language={language} overview={overview} onSaved={accept} />
    <AskBeforeStartSetting />
    <QuestionJumpSetting language={language} />
  </SettingGroup></>;
}
