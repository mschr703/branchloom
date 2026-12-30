import { useEffect, useState } from 'react';
import type { TeamMemberRun } from '../../main/team-workspace';
import type { TeamMemberCollisionAssessment } from '../../main/team-member-collisions';
import { TeamMemberRunSummary, teamMemberRunStateLabel } from './TeamMemberRunSummary';
import { TeamMemberStopControl } from './TeamMemberStopControl';
import { useTeamRunText } from './team-run-phrases-language';
import { failureText } from '../failure-text';
import { useTypedText } from '../typed-text';

/** Host-side recovery stays visible on the canonical card and requires a deliberate owner decision. */
export function CardMemberRunSection({ projectId, cardId, onState }: { projectId: string; cardId: string;
  /** Id and state of the run, for other places of the card. */ onState?: (state: string) => void }) {
  const t = useTeamRunText();
  const [run, setRun] = useState<Omit<TeamMemberRun, 'cardBrief'> | null>(null);
  const [collisions, setCollisions] = useState<TeamMemberCollisionAssessment | null>(null);
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void window.studio.hostedTeamMemberRunForCard({ projectId, cardId })
        .then((value) => { if (active) setRun(value); })
        .catch(() => { if (active) setRun(null); });
    };
    refresh();
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 3_000);
    return () => { active = false; clearInterval(timer); };
  }, [projectId, cardId]);

  useEffect(() => {
    if (!run) { setCollisions(null); return; }
    let active = true;
    setCollisions(null);
    const refresh = () => {
      void window.studio.hostedTeamMemberRunCollisions({ projectId, runId: run.id })
        .then((value) => { if (active) setCollisions(value); })
        .catch(() => { if (active) setCollisions(null); });
    };
    refresh();
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 3_000);
    return () => { active = false; clearInterval(timer); };
  }, [projectId, run?.id]);

  const state = run && run.projectId === projectId && run.cardId === cardId ? `${run.id}:${run.state}` : '';
  useEffect(() => { onState?.(state); }, [onState, state]);
  const uncertain = run?.state === 'dispatching' || run?.state === 'running';
  useTypedText(!!state && uncertain && !!reason.trim());

  if (!run || run.projectId !== projectId || run.cardId !== cardId) return null;
  return <details className="card-detail-group"><summary>{t('Agent auf Mitgliedergerät')} · {t(teamMemberRunStateLabel(run.state))}</summary>
    <div className="card-detail-group-content">
      <TeamMemberRunSummary run={run} collisionAssessment={collisions} />
      <TeamMemberStopControl run={run} canRequest requestStop={(runId, mutationId) =>
        window.studio.requestHostedTeamMemberRunStop({ projectId, runId, mutationId })}
        onRequested={setRun} />
      {uncertain ? <><p>{t('Eine Stoppanfrage erreicht das Mitgliedergerät erst beim nächsten Kontakt mit dem Koordinator. Vor dem Freigeben beim Mitglied prüfen, ob der lokale Prozess wirklich beendet ist.')}</p>
        <label>{t('Prüfung dokumentieren')}<textarea value={reason} onChange={(event) => setReason(event.currentTarget.value)}
          placeholder={t('Wie wurde das Ende des Agentenlaufs geprüft?')} maxLength={500} rows={2} /></label>
        <label><input type="checkbox" checked={checked} onChange={(event) => setChecked(event.currentTarget.checked)} /> {t('Ich habe bestätigt, dass der Mitgliederprozess beendet ist.')}</label>
        <button type="button" className="secondary-button" disabled={busy || !checked || reason.trim().length < 20}
          onClick={async () => {
            setBusy(true); setError('');
            try { setRun(await window.studio.resolveHostedTeamMemberRun({ projectId, runId: run.id, reason })); }
            catch (cause) { setError(failureText(cause)); }
            finally { setBusy(false); }
          }}>{t('Karte nach Prüfung freigeben')}</button></> : null}
      {error ? <p className="inline-error" role="alert">{t.message(error)}</p> : null}
    </div></details>;
}
