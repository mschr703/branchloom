import { useEffect, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { PendingTeamCardCreate } from '../../main/team-card-create-outbox';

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
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<PendingTeamCardCreate | null>(null);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const safeColumns = board.columns.filter((column) => !column.startsAgent);
  const selectedColumnId = safeColumns.some((column) => column.id === columnId) ? columnId : safeColumns[0]?.id ?? '';

  const loadPending = async () => {
    setLoading(true); setError('');
    try { setPending(await window.studio.pendingTeamCardCreate({ workspaceId, projectId })); }
    catch (reason) { setError(messageOf(reason)); }
    finally { setLoading(false); }
  };
  useEffect(() => {
    let active = true;
    setLoading(true); setPending(null); setError(''); setFormError('');
    if (!canCreate) return;
    void window.studio.pendingTeamCardCreate({ workspaceId, projectId })
      .then((item) => { if (active) { setPending(item); setLoading(false); } })
      .catch((reason: unknown) => { if (active) { setError(messageOf(reason)); setLoading(false); } });
    return () => { active = false; };
  }, [workspaceId, projectId, canCreate]);

  const finish = async (command: PendingTeamCardCreate, cardId: string) => {
    await onCreated(cardId);
    await window.studio.acknowledgeTeamCardCreate({ workspaceId, projectId,
      mutationId: command.mutationId, cardId });
    setPending(null); setOpen(false); setTitle(''); setColumnId('');
  };
  const resume = async (command: PendingTeamCardCreate) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const cardId = command.cardId ?? (await window.studio.createTeamCard({ workspaceId, projectId,
        columnId: command.columnId, title: command.title, mutationId: command.mutationId })).cardId;
      const confirmed = { ...command, cardId };
      setPending(confirmed);
      await finish(confirmed, cardId);
    } catch (reason) {
      try {
        const saved = await window.studio.pendingTeamCardCreate({ workspaceId, projectId });
        if (!saved) { setPending(null); setOpen(true); setFormError(messageOf(reason)); return; }
        setPending(saved);
      } catch { /* Keep the uncertain command visible until storage and access can be checked. */ }
      setError(messageOf(reason));
    }
    finally { setBusy(false); }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!canCreate || !trimmedTitle || !selectedColumnId || board.queueState === 'running' || busy || loading || pending || error) return;
    const command: PendingTeamCardCreate = { workspaceId, projectId, memberId: '',
      columnId: selectedColumnId, title: trimmedTitle, mutationId: crypto.randomUUID(), cardId: null };
    setPending(command);
    await resume(command);
  };

  if (!canCreate) return canPropose ? <p className="team-card-create-proposal">Neue Aufgabe vorschlagen: <button type="button" className="text-button" onClick={onOpenWhiteboard}>Im Whiteboard entwerfen</button></p> : null;
  return <div className="team-card-create-area">
    {loading ? <p className="team-card-create-hint" role="status">Offene Anlage wird geprüft…</p> :
      pending ? <div className="team-card-create-pending" role="status">
        <div><strong>{pending.cardId ? 'Aufgabe angelegt' : 'Anlage noch nicht bestätigt'}</strong>
          <p>{pending.title} · {board.columns.find((column) => column.id === pending.columnId)?.name ?? 'Spalte nicht mehr verfügbar'}</p>
          <p>{pending.cardId ? 'Die Karte ist bestätigt. Prüfe, ob sie im gemeinsamen Board angezeigt wird.' :
            'Die Antwort kann verloren gegangen sein. Prüfe dieselbe Anlage mit ihrer gespeicherten Kennung.'}</p></div>
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void resume(pending)}>{busy ? 'Wird geprüft…' : 'Anlage prüfen'}</button>
      </div> : error ? <div className="team-card-create-pending" role="alert">
        <p>Offene Anlagen konnten nicht geprüft werden. Bis dahin ist keine neue Anlage möglich. {error}</p>
        <button type="button" className="secondary-button" onClick={() => void loadPending()}>Erneut prüfen</button>
      </div> : open ? <form className="team-card-create-form" onSubmit={(event) => void submit(event)}>
      <label>Aufgabe<input autoFocus required maxLength={160} value={title} disabled={busy}
        onChange={(event) => { setTitle(event.target.value); setFormError(''); }} placeholder="Aufgabe benennen…" /></label>
      <label>Spalte<select value={selectedColumnId} disabled={busy} onChange={(event) => { setColumnId(event.target.value); setFormError(''); }}>
        {safeColumns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}
      </select></label>
      <div className="team-card-create-actions"><button type="submit" className="primary-button" disabled={busy || !title.trim() || !selectedColumnId || board.queueState === 'running'}>{busy ? 'Wird angelegt…' : 'Aufgabe anlegen'}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => { setOpen(false); setError(''); }}>Abbrechen</button></div>
      {board.queueState === 'running' ? <p>Projektlauf zuerst anhalten.</p> : null}
      {formError ? <p className="inline-error" role="alert">{formError} Angaben prüfen und erneut anlegen.</p> : null}
    </form> : <><button type="button" className="primary-button team-card-create-trigger" disabled={!safeColumns.length || board.queueState === 'running'}
      onClick={() => setOpen(true)}><Plus size={16} aria-hidden="true" />Neue Aufgabe</button>
      {board.queueState === 'running' ? <p className="team-card-create-hint">Projektlauf zuerst anhalten.</p> : null}</>}
    {pending && error ? <p className="inline-error team-card-create-error" role="alert">{error}</p> : null}
  </div>;
}
