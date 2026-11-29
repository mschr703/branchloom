import { useRef, useState } from 'react';
import type { TeamMemberRun } from '../../main/team-workspace';

type VisibleRun = Omit<TeamMemberRun, 'cardBrief'>;

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Requests cooperative cancellation; the runner keeps its slot until it reports a terminal state. */
export function TeamMemberStopControl({ run, canRequest, requestStop, onRequested }: {
  run: VisibleRun;
  canRequest: boolean;
  requestStop: (runId: string, mutationId: string) => Promise<{ run: VisibleRun; repeated: boolean }>;
  onRequested: (run: VisibleRun) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mutation = useRef<{ runId: string; id: string } | null>(null);
  if (!canRequest || (run.state !== 'dispatching' && run.state !== 'running') || run.stopRequestedAt) return null;

  return <div className="team-member-stop-control">
    <button type="button" className="secondary-button" disabled={busy} onClick={async () => {
      if (!window.confirm('Stopp für den Agentenlauf auf dem Mitgliedergerät anfordern? Der lokale Prozess wird erst beim nächsten Kontakt benachrichtigt. Die Karte bleibt bis zu seinem Abschlussbericht belegt.')) return;
      if (mutation.current?.runId !== run.id) mutation.current = { runId: run.id, id: crypto.randomUUID() };
      setBusy(true); setError('');
      try {
        const receipt = await requestStop(run.id, mutation.current.id);
        onRequested(receipt.run);
        mutation.current = null;
      } catch (reason) {
        setError(`Stoppanfrage nicht bestätigt: ${errorText(reason)}. Bitte Status aktualisieren; ein erneuter Versuch verwendet dieselbe Anfrage-ID.`);
      } finally { setBusy(false); }
    }}>{busy ? 'Stopp wird angefordert…' : 'Stopp anfordern'}</button>
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </div>;
}
