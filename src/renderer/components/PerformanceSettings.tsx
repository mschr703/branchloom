import { useEffect, useState } from 'react';
import { Gauge } from 'lucide-react';
import type { GraphicsState } from '../../shared/graphics';
import type { LanguagePreference } from '../language';
import { setReduceMotion, useReducedMotion, useSystemReducesMotion } from '../motion';
import { performanceCopy } from './performance-language';
import { SettingGroup, SettingSwitch } from './SettingRows';

export function PerformanceSettings({ language }: { language: LanguagePreference }) {
  const t = performanceCopy[language];
  const reduced = useReducedMotion(), bySystem = useSystemReducesMotion();
  const [graphics, setGraphics] = useState<GraphicsState | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    // Without an answer there is nothing to switch, for example in a browser preview.
    void window.studio?.graphicsAcceleration?.().then(state => { if (live) setGraphics(state); }, () => {});
    return () => { live = false; };
  }, []);

  async function changeGraphics(enabled: boolean) {
    setFailed(false);
    try { setGraphics(await window.studio.graphicsAcceleration(enabled)); }
    catch { setFailed(true); }
  }

  return <SettingGroup icon={Gauge} title={t.title} id="app-performance-heading" className="performance-settings">
    <SettingSwitch name="reduce-motion" label={t.motion} hint={bySystem ? t.motionSystem : t.motionHint} checked={reduced} disabled={bySystem} onChange={setReduceMotion} />
    {graphics && <>
      <SettingSwitch name="graphics" label={t.graphics} hint={t.graphicsHint} checked={graphics.enabled} onChange={enabled => void changeGraphics(enabled)} />
      <p role="status">{graphics.enabled === graphics.active ? '' : t.restart}</p>
      {failed && <p className="inline-error" role="alert">{t.failed}</p>}
    </>}
  </SettingGroup>;
}
