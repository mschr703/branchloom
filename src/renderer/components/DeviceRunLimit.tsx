import { useState } from 'react';
import { MAX_DEVICE_RUNS, type DeviceRunOverview } from '../../shared/device-runs';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { useDeviceRuns } from '../useDeviceRuns';
import { AnswerPauseChoice } from './AnswerPause';
import { answerPauseCopy } from './answer-pause-language';
import { LimitContinueChoice } from './UsageLimit';
import { usageLimitCopy } from './usage-limit-language';
import { QuestionJumpSetting } from './QuestionJumpSetting';
import { deviceRunCopy } from './device-runs-language';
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
  const t = deviceRunCopy(language);
  const pause = answerPauseCopy(language);
  const limit = usageLimitCopy(language);
  const { overview, failed, accept } = useDeviceRuns();
  return <><div className="app-language-settings device-run-settings"><div><h4 id="app-device-runs-heading">{t.title}</h4>
    <p><span id="app-device-runs-limit">{t.limit}</span>. {t.limitHint}</p>
    {failed && !overview ? <p role="alert">{t.loadFailed}</p> : null}</div>
    <DeviceRunLimit language={language} overview={overview} onSaved={accept} labelledBy="app-device-runs-heading app-device-runs-limit" />
  </div>
  <div className="app-language-settings device-run-settings answer-pause-settings"><div><h4 id="app-answer-pause-heading">{pause.title}</h4>
    <p>{pause.hint}</p></div>
    <AnswerPauseChoice language={language} overview={overview} onSaved={accept} labelledBy="app-answer-pause-heading" />
  </div>
  <div className="app-language-settings limit-continue-settings"><div><h4>{limit.title}</h4>
    <p id="app-limit-continue-hint">{limit.hint}</p></div>
    <LimitContinueChoice language={language} overview={overview} onSaved={accept} describedBy="app-limit-continue-hint" />
  </div>
  <QuestionJumpSetting language={language} /></>;
}
