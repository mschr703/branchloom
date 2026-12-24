import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { MAX_REVIEWS_PER_DAY } from '../../shared/design-check';
import type { DesignMode } from '../../shared/design-surface';
import type { TeamReviewSettings as Settings, TeamReviewSettingsView } from '../../shared/team-card-check';
import { useCardTestText } from './card-test-language';
import { designModes } from './DesignCheckSettings';
import { useDesignCheckText } from './design-check-language';
import { useDesignReviewText } from './design-review-language';
import type { TeamReviewScope } from './TeamCardCheck';
import './design-check.css';

/** What follows the own agents in a team project. Nobody else sees or changes it, because their devices do the work for their own cards. */
export function TeamReviewSettings({ scope: { projectId, team: { workspaceId, expectedMemberId } }, stamp, titled = true, onChange }: {
  scope: TeamReviewScope;
  /** Another value means that somebody else may have been chosen to review. */
  stamp?: string;
  /** False where the line that opens it already says what this is. */
  titled?: boolean;
  onChange?: () => void;
}) {
  const d = useDesignCheckText(), r = useDesignReviewText(), c = useCardTestText();
  const id = useId();
  const [view, setView] = useState<TeamReviewSettingsView>();
  const [perDay, setPerDay] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const turn = useRef(0);

  const ask = useCallback(async (settings?: Partial<Settings>) => {
    const own = ++turn.current, scope = { projectId, team: { workspaceId, expectedMemberId } };
    setBusy(true); setError(''); setSaved(false);
    try {
      const next = await window.studio.teamCardCheck(settings ? { action: 'save', ...scope, settings } : { action: 'settings', ...scope });
      if (own !== turn.current) return false;
      setView(next); setSaved(Boolean(settings));
      return true;
    } catch (reason) {
      if (own === turn.current) setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    } finally { if (own === turn.current) setBusy(false); }
  }, [projectId, workspaceId, expectedMemberId]);
  useEffect(() => { void ask(); return () => { turn.current++; }; }, [ask, stamp]);
  const save = async (settings: Partial<Settings>) => { if (!await ask(settings)) return false; onChange?.(); return true; };

  return <section className="design-check-settings" {...(titled ? { 'aria-labelledby': id } : { 'aria-label': r('Was von selbst startet') })} aria-busy={busy || undefined}>
    <header>{titled && <h3 id={id}>{r('Was von selbst startet')}</h3>}<span role="status">{saved ? d('Gespeichert') : ''}</span></header>
    <p>{r('Gilt nur für deine Agenten in diesem Teamprojekt auf diesem Gerät. Tests laufen dabei nicht, und keine Seite wird aufgerufen.')}</p>
    {error && <p className="inline-error" role="alert">{r.message(error)}</p>}
    {!view && !error && <p>{d('Einstellung wird geladen …')}</p>}
    {view && <>
      <label className="design-check-mode">{d('Designprüfung')}
        <select name="mode" value={view.mode} disabled={busy} onChange={event => void save({ mode: event.currentTarget.value as DesignMode })}>
          {(Object.keys(designModes) as DesignMode[]).map(mode => <option key={mode} value={mode} disabled={!view.reviewer && (mode === 'larger' || mode === 'any')}>{d(designModes[mode])}</option>)}</select></label>
      {view.mode !== 'off' && <p>{d(view.reviewer ? 'Karten mit dem Prüfer oder Label „Design“ werden immer geprüft. Jede Prüfung zählt als laufender Agent.' : 'Von selbst startet erst etwas, wenn du gewählt hast, wer prüft.')}</p>}
      <label className="design-check-mode">{c('Testprüfung')}
        <select name="testReview" value={view.settings.testReview} disabled={busy} onChange={event => void save({ testReview: event.currentTarget.value as Settings['testReview'] })}>
          <option value="any">{r('Bei viel neuem Code ohne Test')}</option><option value="off">{d('Aus')}</option></select></label>
      <label className="design-check-mode">{d('Wenn eine Prüfung etwas findet')}
        <select name="rework" value={view.settings.rework} disabled={busy} onChange={event => void save({ rework: event.currentTarget.value as Settings['rework'] })}>
          <option value="once">{d('Der Agent bessert einmal von selbst nach')}</option><option value="ask">{d('Erst fragen')}</option></select></label>
      <form onSubmit={event => { event.preventDefault(); void save({ perDay: Number(perDay) }).then(done => { if (done) setPerDay(undefined); }); }}>
        <label className="design-check-day">{d('Höchstens am Tag')}
          <input type="number" name="perDay" min={1} max={MAX_REVIEWS_PER_DAY} step={1} required value={perDay ?? view.settings.perDay} disabled={busy} onChange={event => { setSaved(false); setPerDay(event.currentTarget.value); }} /></label>
        {perDay !== undefined && perDay !== String(view.settings.perDay) && <div className="design-check-actions"><button type="submit" className="primary-button small" disabled={busy}>{d('Speichern')}</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => setPerDay(undefined)}>{d('Verwerfen')}</button></div>}
      </form>
    </>}
  </section>;
}
