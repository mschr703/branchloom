import { useState } from 'react';
import { MAX_DEVICE_RUNS, type DeviceRunOverview } from '../../shared/device-runs';
import type { LanguagePreference } from '../language';
import { useDeviceRuns } from '../useDeviceRuns';
import { deviceRunCopy } from './device-runs-language';
import './device-runs.css';

const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))
  .replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function DeviceRunLimit({ language, overview, onSaved, labelledBy }: {
  language: LanguagePreference; overview: DeviceRunOverview | null; onSaved: (next: DeviceRunOverview) => void; labelledBy: string;
}) {
  const t = deviceRunCopy(language);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(value: string) {
    setBusy(true); setError('');
    try { onSaved(await window.studio.setDeviceRunLimit({ limit: value ? Number(value) : null })); }
    catch (reason) { setError(`${t.saveFailed} ${messageOf(reason)}`); }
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
  const { overview, failed, accept } = useDeviceRuns();
  return <div className="app-language-settings device-run-settings"><div><h4 id="app-device-runs-heading">{t.title}</h4>
    <p><span id="app-device-runs-limit">{t.limit}</span>. {t.limitHint}</p>
    {failed && !overview ? <p role="alert">{t.loadFailed}</p> : null}</div>
    <DeviceRunLimit language={language} overview={overview} onSaved={accept} labelledBy="app-device-runs-heading app-device-runs-limit" />
  </div>;
}
