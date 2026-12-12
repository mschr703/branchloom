import { useRef, useState, type FormEvent } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

/** Direct acceptance is reserved for owner/admin; editors use the Whiteboard proposal route. */
export function TeamCardCreateControl({ workspaceId, projectId, board, canCreate, canPropose, onOpenWhiteboard, onCreated }: {
  workspaceId: string; projectId: string; board: CollaborativeTeamBoard; canCreate: boolean; canPropose: boolean;
  onOpenWhiteboard: () => void; onCreated: (cardId: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [columnId, setColumnId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Retry identity survives uncertain replies and board reload failures only while this view stays mounted.
  // A full app restart loses it; persist a protected pending command before promising cross-restart recovery.
  const receipt = useRef<{ mutationId: string; title: string; columnId: string } | null>(null);
  const safeColumns = board.columns.filter((column) => !column.startsAgent);
  const selectedColumnId = safeColumns.some((column) => column.id === columnId) ? columnId : safeColumns[0]?.id ?? '';
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle || !selectedColumnId || busy) return;
    const command = receipt.current?.title === trimmedTitle && receipt.current.columnId === selectedColumnId
      ? receipt.current : { mutationId: crypto.randomUUID(), title: trimmedTitle, columnId: selectedColumnId };
    receipt.current = command;
    setBusy(true); setError('');
    try {
      const result = await window.studio.createTeamCard({ workspaceId, projectId,
        columnId: command.columnId, title: command.title, mutationId: command.mutationId });
      await onCreated(result.cardId);
      setOpen(false); setTitle(''); setColumnId(''); receipt.current = null;
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  };
  if (!canCreate) return canPropose ? <p className="team-card-create-proposal">Neue Aufgabe vorschlagen: <button type="button" className="text-button" onClick={onOpenWhiteboard}>Im Whiteboard entwerfen</button></p> : null;
  return <div className="team-card-create-area">
    {open ? <form className="team-card-create-form" onSubmit={(event) => void submit(event)}>
      <label>Aufgabe<input autoFocus required maxLength={160} value={title} disabled={busy}
        onChange={(event) => { setTitle(event.target.value); setError(''); }} placeholder="Aufgabe benennen…" /></label>
      <label>Spalte<select value={selectedColumnId} disabled={busy} onChange={(event) => {
        setColumnId(event.target.value); setError(''); }}>
        {safeColumns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}
      </select></label>
      <div className="team-card-create-actions"><button type="submit" className="primary-button" disabled={busy || !title.trim() || !selectedColumnId || board.queueState === 'running'}>{busy ? 'Wird angelegt…' : 'Aufgabe anlegen'}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => { setOpen(false); setError(''); }}>Abbrechen</button></div>
      {board.queueState === 'running' ? <p>Projektlauf zuerst anhalten.</p> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
    </form> : <><button type="button" className="secondary-button team-card-create-trigger" disabled={!safeColumns.length || board.queueState === 'running'}
      onClick={() => { setOpen(true); setError(''); }}>+ Neue Aufgabe</button>
      {board.queueState === 'running' ? <p className="team-card-create-hint">Projektlauf zuerst anhalten.</p> : null}</>}
  </div>;
}
