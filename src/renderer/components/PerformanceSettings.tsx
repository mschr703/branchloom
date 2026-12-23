import { useEffect, useState } from 'react';
import type { GraphicsState } from '../../shared/graphics';
import type { LanguagePreference } from '../language';
import { setReduceMotion, useReducedMotion, useSystemReducesMotion } from '../motion';
import { performanceCopy } from './performance-language';
import './performance-settings.css';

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

  return <div className="performance-settings" role="group" aria-labelledby="app-performance-heading">
    <h4 id="app-performance-heading">{t.title}</h4>
    <label><input type="checkbox" name="reduce-motion" checked={reduced} disabled={bySystem} onChange={event => setReduceMotion(event.target.checked)} />
      <span>{t.motion}<small>{bySystem ? t.motionSystem : t.motionHint}</small></span></label>
    {graphics && <>
      <label><input type="checkbox" name="graphics" checked={graphics.enabled} onChange={event => void changeGraphics(event.target.checked)} />
        <span>{t.graphics}<small>{t.graphicsHint}</small></span></label>
      <p role="status">{graphics.enabled === graphics.active ? '' : t.restart}</p>
      {failed && <p className="inline-error" role="alert">{t.failed}</p>}
    </>}
  </div>;
}
