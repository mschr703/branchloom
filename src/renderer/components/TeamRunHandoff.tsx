import { useEffect, useRef, useState } from 'react';
import type { TeamEarlierRun } from '../../shared/team-earlier-run';
import { useHandoffText } from './run-handoff-language';
import { HandoffFacts } from './RunHandoffPanel';
import './session-evidence.css';
import './run-handoff.css';

interface Props {
  scope: { workspaceId: string; projectId: string; expectedMemberId: string };
  cardId: string; cardRevision: number;
  /** Changes with the runs of the card. */
  revision: string;
  canDelete: (runId: string) => boolean;
  /** Somebody came to see what this run left. */
  open?: boolean;
}

/** What the last run of a team card left on the team server. Only for people who may start agents in the project. */
export function TeamRunHandoff({ scope, cardId, cardRevision, revision, canDelete, open = false }: Props) {
  const t = useHandoffText();
  const [run, setRun] = useState<TeamEarlierRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const asked = useRef(0);
  const { workspaceId, projectId, expectedMemberId } = scope;

  async function load(): Promise<void> {
    const request = ++asked.current;
    // Without an answer the card says nothing about earlier runs. The start itself reports what is wrong.
    const found = await window.studio.teamRunHandoff?.({ workspaceId, projectId, expectedMemberId, cardId, expectedRevision: cardRevision }).catch(() => null);
    if (request === asked.current) setRun(found ?? null);
  }
  useEffect(() => {
    setError('');
    void load();
    return () => { asked.current += 1; };
  }, [workspaceId, projectId, expectedMemberId, cardId, cardRevision, revision]);

  if (!run) return null;
  const { runId, onHost, moved, notes, git } = run;
  async function remove(): Promise<void> {
    if (!window.confirm(t('Text dieser Übergabe löschen? Der nächste Lauf bekommt dann nur noch die Angaben aus Git.'))) return;
    setBusy(true); setError('');
    try { await window.studio.deleteTeamRunHandoff({ workspaceId, projectId, expectedMemberId, runId }); await load(); }
    catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }
  const state = [t.date(run.endedAt, { dateStyle: 'medium', timeStyle: 'short' }), !run.finished && t('Nicht abgeschlossen'), onHost && t('Auf dem Gerät mit dem Projekt'), moved && t('Vor dem Umzug auf dem Gerät des Owners'), !notes && t('Kein Bericht vom Agenten'),
    run.edited && t('Von einer Person geändert')].filter(Boolean).join(' · ');
  return <details className="session-evidence run-handoff" open={open}>
    <summary>{t('Übergabe')} <span>{state}</span></summary>
    <div className="session-evidence-body">
      <HandoffFacts notes={notes} git={git} />
      <p>{t('Der nächste Lauf dieser Karte bekommt diese Übergabe als ungeprüfte Angabe mit.')}</p>
      {notes && !onHost && canDelete(runId) && <div className="agent-actions"><button type="button" className="text-button" disabled={busy} onClick={() => void remove()}>{t('Löschen')}</button></div>}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </div>
  </details>;
}
