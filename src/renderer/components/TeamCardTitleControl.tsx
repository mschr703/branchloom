import { useEffect, useLayoutEffect, useRef, useState } from 'react';

type CardTitle = { id: string; title: string; revision: number };
type Edit = { cardId: string; title: string; baseTitle: string; baseRevision: number };

/** A canonical title needs an explicit owner/admin decision; shared prose remains in the live draft. */
export function TeamCardTitleControl({ workspaceId, projectId, expectedMemberId, card, offline = false, onReload, onSaved, onEditing }: {
  workspaceId: string; projectId: string; expectedMemberId?: string; card: CardTitle; offline?: boolean;
  onReload: () => Promise<void>; onSaved?: () => void; onEditing?: (dirty: boolean) => void;
}) {
  const [edit, setEdit] = useState<Edit>({ cardId: card.id, title: card.title,
    baseTitle: card.title, baseRevision: card.revision });
  const [operation, setOperation] = useState<'saving' | 'loading' | null>(null);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const pending = useRef<{ title: string; expectedRevision: number; mutationId: string } | null>(null);
  const latestCard = useRef(card);
  latestCard.current = card;
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    setEdit((current) => {
      if (current.cardId !== card.id || current.title === current.baseTitle) {
        return { cardId: card.id, title: card.title, baseTitle: card.title, baseRevision: card.revision };
      }
      return current;
    });
  }, [card.id, card.title, card.revision]);

  const protectedTitle = card.title === '[Sensitive title hidden]';
  const changed = edit.title.trim() !== edit.baseTitle;
  const stale = card.revision !== edit.baseRevision;
  const valid = Boolean(edit.title.trim()) && edit.title.trim().length <= 160;
  const locked = operation !== null || offline;
  const dirty = !protectedTitle && (changed || uncertain || operation === 'saving');
  useEffect(() => { onEditing?.(dirty); }, [dirty, onEditing]);
  useEffect(() => () => onEditing?.(false), [onEditing]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || protectedTitle || !changed || !valid || (stale && !uncertain)) return;
    const request = pending.current?.title === edit.title.trim() &&
      pending.current.expectedRevision === edit.baseRevision ? pending.current :
      { title: edit.title.trim(), expectedRevision: edit.baseRevision, mutationId: crypto.randomUUID() };
    pending.current = request;
    setOperation('saving'); setError('');
    try {
      const saved = await window.studio.setTeamCardTitle({ workspaceId, projectId, expectedMemberId, cardId: card.id, ...request });
      if (!mounted.current) return;
      setEdit({ cardId: card.id, title: saved.title, baseTitle: saved.title, baseRevision: saved.revision });
      pending.current = null;
      setUncertain(false);
      setConfirmReplace(false);
      setOperation('loading');
      onSaved?.();
      try { await onReload(); }
      catch { setError('Titel gespeichert. Der aktuelle Teamstand konnte noch nicht geladen werden.'); }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      const transportUnknown = message.includes('Coordinator is unavailable');
      if (!transportUnknown) pending.current = null;
      setUncertain(transportUnknown);
      setError(message.includes('Card changed') ? 'Die Karte wurde inzwischen geändert. Prüfe den aktuellen Stand vor einer neuen Übernahme.' :
        transportUnknown ? 'Verbindung unterbrochen. Der Titel kann bereits gespeichert sein. Erneutes Senden prüft dieselbe Änderungs-ID.' : message);
    } finally { setOperation(null); }
  }

  async function refresh() {
    if (locked) return;
    if (changed && !confirmReplace) { setConfirmReplace(true); return; }
    setOperation('loading');
    try {
      await onReload();
      const current = latestCard.current;
      setEdit({ cardId: current.id, title: current.title, baseTitle: current.title, baseRevision: current.revision });
      pending.current = null;
      setUncertain(false);
      setConfirmReplace(false);
      setError('');
    } catch { setError('Aktueller Stand nicht erreichbar. Deine Eingabe bleibt erhalten; du kannst dieselbe Änderung erneut prüfen.'); }
    finally { setOperation(null); }
  }

  return <form className="team-card-title-control" aria-label="Verbindlichen Kartentitel bearbeiten"
    onSubmit={(event) => void save(event)}>
    <div className="team-card-title-heading"><strong>Kartentitel</strong><span>Verbindlich für das Team</span></div>
    {protectedTitle ? <p>Dieser Titel enthält vertraulichen Text. Bearbeite ihn auf dem Host.</p> : <>
      <div className="team-card-title-row"><input id={`team-card-title-${card.id}`} aria-label="Kartentitel"
        value={edit.title} maxLength={160} disabled={locked} onChange={(event) => {
          if (locked) return;
          const title = event.currentTarget.value;
          setEdit((current) => ({ ...current, title }));
          pending.current = null; setUncertain(false); setError('');
          setConfirmReplace(false);
        }} />
        <button type="submit" className="secondary-button small" disabled={locked || !changed || !valid || (stale && !uncertain)}>
          {uncertain ? 'Dieselbe Änderung prüfen' : 'Titel übernehmen'}</button></div>
      {stale && changed && !uncertain ? <p className="team-card-title-stale" role="status">Die Karte hat sich geändert. Deine Eingabe bleibt hier stehen. Prüfe den aktuellen Stand vor dem Übernehmen.</p> : null}
      {(stale || error) ? <><button type="button" className="text-button" disabled={locked}
        onClick={() => void refresh()}>{confirmReplace ? 'Eingabe verwerfen und Stand laden' : 'Aktuellen Stand laden'}</button>
        {confirmReplace ? <p className="team-card-title-stale" role="status">Deine ungespeicherte Eingabe wird beim Laden ersetzt. Kopiere sie vorher, falls du sie behalten möchtest.</p> : null}</> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
    </>}
  </form>;
}
