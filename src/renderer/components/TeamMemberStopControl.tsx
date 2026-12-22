import { useRef, useState } from 'react';
import type { TeamMemberRun } from '../../main/team-workspace';
import { teamFailure } from '../team-failure';
import { useUiLanguage } from '../ui-language';
import { cardFieldLabels } from './team-card-fields-language';

type VisibleRun = Omit<TeamMemberRun, 'cardBrief'>;

/** Requests cooperative cancellation; the runner keeps its slot until it reports a terminal state. */
export function TeamMemberStopControl({ run, canRequest, requestStop, onRequested }: {
  run: VisibleRun;
  canRequest: boolean;
  requestStop: (runId: string, mutationId: string) => Promise<{ run: VisibleRun; repeated: boolean }>;
  onRequested: (run: VisibleRun) => void;
}) {
  const language = useUiLanguage(), t = cardFieldLabels(language);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mutation = useRef<{ runId: string; id: string } | null>(null);
  if (!canRequest || (run.state !== 'dispatching' && run.state !== 'running') || run.stopRequestedAt) return null;

  return <div className="team-member-stop-control">
    <button type="button" className="secondary-button" disabled={busy} onClick={async () => {
      if (!window.confirm(t('stopQuestion'))) return;
      if (mutation.current?.runId !== run.id) mutation.current = { runId: run.id, id: crypto.randomUUID() };
      setBusy(true); setError('');
      try {
        const receipt = await requestStop(run.id, mutation.current.id);
        onRequested(receipt.run);
        mutation.current = null;
      } catch (reason) {
        setError(t('stopFailed', teamFailure(reason, language)));
      } finally { setBusy(false); }
    }}>{t(busy ? 'stopping' : 'stop')}</button>
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </div>;
}
