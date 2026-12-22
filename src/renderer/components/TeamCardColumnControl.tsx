import { useLayoutEffect, useRef, useState } from 'react';
import { useTeamReferences } from './TeamCardReferences';

/** A move into an auto-start column may launch its configured agent on the host. */
export function TeamCardColumnControl({ workspaceId, projectId, card, columns, canStartAgent, disabled = false, onReload, onSaved }: {
  workspaceId: string; projectId: string;
  card: { id: string; columnId: string; revision: number };
  columns: Array<{ id: string; name: string; startsAgent?: boolean }>;
  canStartAgent: boolean; disabled?: boolean;
  onReload: () => Promise<void>;
  onSaved?: (agentState: 'pending' | 'dispatching' | 'started' | 'failed' | null) => void;
}) {
  const [choice, setChoice] = useState<{ columnId: string; expectedAutoStart: boolean; mutationId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const reference = useTeamReferences()?.ids.has(card.id);
  const options = columns.filter(column => column.id === card.columnId || !column.startsAgent || canStartAgent === true);
  const target = !disabled && choice && options.find(column => column.id === choice.columnId &&
    column.id !== card.columnId && (column.startsAgent === true) === choice.expectedAutoStart);
  const locked = busy || disabled || !options.some(column => column.id !== card.columnId);

  // A polling update must never turn a previous manual choice into a request to start an agent.
  useLayoutEffect(() => {
    setChoice(null);
    setError('');
  }, [workspaceId, projectId, card.id, card.revision, card.columnId]);
  useLayoutEffect(() => {
    if (choice && !target) { setChoice(null); setError(''); }
  }, [choice, target]);

  const apply = async () => {
    if (locked || sending.current || !choice || !target) return;
    sending.current = true;
    setBusy(true); setError('');
    try {
      const moved = await window.studio.moveTeamCard({ workspaceId, projectId, cardId: card.id,
        ...choice, expectedRevision: card.revision });
      setChoice(null);
      onSaved?.(moved.agentLaunch?.state ?? null);
      try { await onReload(); }
      catch { setError('Verschoben. Der neue Stand konnte noch nicht geladen werden.'); }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setError(message.includes('changed') ? 'Die Karte wurde inzwischen geändert. Lade den aktuellen Stand vor dem Verschieben.'
        : message.includes('Pause the project queue') ? 'Die Projekt-Warteschlange oder ein Kartenlauf ist aktiv. Pausiere ihn vor dem Verschieben.'
          : message.includes('Coordinator is unavailable') ? 'Verbindung unterbrochen. Die Aktion kann bereits erfolgt sein. Erneutes Verschieben prüft dieselbe Änderungs-ID.' : message);
    } finally { sending.current = false; setBusy(false); }
  };

  return <div className="team-card-priority">
    <label>Spalte <select aria-label="Teamkarten-Spalte" value={target ? target.id : card.columnId} disabled={locked}
      onChange={(event) => {
        if (locked) return;
        const next = options.find(column => column.id === event.currentTarget.value && column.id !== card.columnId);
        setChoice(next ? { columnId: next.id, expectedAutoStart: next.startsAgent === true, mutationId: crypto.randomUUID() } : null);
        setError('');
      }}>
      {options.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}
    </select></label>
    {target && target.startsAgent && !reference ?
      <p className="team-card-start-warning" role="status">Diese Spalte startet ihren Agenten auf dem Host in einem eigenen Git-Worktree. Dafür brauchst du Aufgabensteuerung und Agentenstartrecht.</p> : null}
    <button type="button" className="secondary-button" disabled={locked || !target}
      onClick={() => void apply()}>Verschieben</button>
    {error ? <p className="inline-error" role="alert">{error} <button type="button" className="text-button"
      onClick={() => void onReload().catch(() => setError('Der Teamstand ist noch nicht erreichbar.'))}>Aktuellen Stand laden</button></p> : null}
  </div>;
}
