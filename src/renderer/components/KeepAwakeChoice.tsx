import { useId, useState } from 'react';
import type { DeviceRunOverview } from '../../shared/device-runs';
import type { LanguagePreference } from '../language';
import { settingsSectionText } from './settings-section-language';

/** The switch of the settings, offered where agents are about to work without anybody at the computer. It counts at once. */
export function KeepAwakeChoice({ language, overview, disabled, onSaved }: {
  language: LanguagePreference; overview: DeviceRunOverview; disabled: boolean; onSaved: (next: DeviceRunOverview) => void;
}) {
  const t = settingsSectionText(language), hint = useId();
  // The click shows at once. The answer of the main process takes its place.
  const [wanted, setWanted] = useState<boolean>();
  const [unsaved, setUnsaved] = useState(false);
  const on = wanted ?? overview.keepAwake;
  async function save(enabled: boolean) {
    if (wanted !== undefined) return;
    setWanted(enabled); setUnsaved(false);
    try { onSaved(await window.studio.setKeepAwake({ enabled })); }
    catch { setUnsaved(true); }
    finally { setWanted(undefined); }
  }
  return <div><dt>{t('sleep')}</dt><dd>
    <label className="queue-keep-awake">
      <input type="checkbox" checked={on} disabled={disabled} aria-describedby={hint} onChange={event => void save(event.currentTarget.checked)} />
      {t('keepAwake')}
    </label>
    <small id={hint}>{t(on ? 'keepAwakeHint' : 'sleepStops')}</small>
    {unsaved ? <p className="inline-error" role="alert">{t('saveFailed')}</p> : null}
  </dd></div>;
}
