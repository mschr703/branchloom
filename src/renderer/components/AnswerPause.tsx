import { useState } from 'react';
import type { DeviceRunOverview } from '../../shared/device-runs';
import type { LanguagePreference } from '../language';
import { notifyInboxChanged } from '../decision-navigation';
import { answerPauseCopy } from './answer-pause-language';

const PRESETS = [1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 240];

export const plainMessage = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))
  .replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function AnswerPauseChoice({ language, overview, onSaved, labelledBy }: {
  language: LanguagePreference; overview: DeviceRunOverview | null; onSaved: (next: DeviceRunOverview) => void; labelledBy: string;
}) {
  const t = answerPauseCopy(language);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const minutes = overview?.answerPauseMinutes ?? null;
  async function save(value: string) {
    setBusy(true); setError('');
    try { onSaved(await window.studio.setAnswerPauseMinutes({ minutes: value ? Number(value) : null })); }
    catch (reason) { setError(`${t.saveFailed} ${plainMessage(reason)}`); }
    finally { setBusy(false); }
  }
  return <div className="device-run-limit answer-pause-choice">
    <select aria-labelledby={labelledBy} value={minutes ?? ''} disabled={busy || !overview} onChange={event => void save(event.target.value)}>
      <option value="">{t.never}</option>
      {[...new Set(minutes === null ? PRESETS : [...PRESETS, minutes])].sort((a, b) => a - b).map(value => <option key={value} value={value}>{t.after(value)}</option>)}
    </select>
    {error && <p role="alert">{error}</p>}
  </div>;
}

/** Continuing is always a click of the person. The same question then waits in the continued run. */
export function ResumePausedRun({ language, sessionId, title, onResumed }: {
  language: LanguagePreference; sessionId: string; title: string; onResumed: () => void | Promise<void>;
}) {
  const t = answerPauseCopy(language);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function resume() {
    setBusy(true); setError('');
    try { await window.studio.resumeCodexSession({ sessionId }); notifyInboxChanged(); await onResumed(); }
    catch (reason) { setError(`${t.resumeFailed} ${plainMessage(reason)}`); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className="primary-button small" disabled={busy} aria-label={`${t.resume}: ${title}`} onClick={() => void resume()}>{t.resume}</button>
    {error && <p className="answer-pause-error" role="alert">{error}</p>}
  </>;
}
