import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { CircleAlert, Columns2 } from 'lucide-react';
import type { ProjectSnapshot, WhiteboardSnapshot } from '../../shared/types';
import { whiteboardCardPreview } from '../../shared/whiteboard-board-map';
import type { useTeamBoardAutoFill } from '../use-team-board-auto-fill';
import { useWorkspaceText } from '../workspace-language';
import './whiteboard-board-map.css';

type Props = {
  snapshot: ProjectSnapshot;
  board: WhiteboardSnapshot;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onReload: (focus: boolean) => Promise<void>;
};

function automatic(key: string) {
  try { return localStorage.getItem(key) === 'on'; } catch { return false; }
}

export function WhiteboardBoardMap({ snapshot, board, disabled, onBusyChange, onReload }: Props) {
  const tx = useWorkspaceText();
  const projectId = snapshot.project.id;
  const key = 'branchloom:whiteboard-board-cards:v1:' + projectId;
  const [auto, setAuto] = useState(() => automatic(key));
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(0);
  const [error, setError] = useState('');
  const running = useRef(false);
  const attempted = useRef<string | null>(null);
  const preview = useMemo(() => whiteboardCardPreview(projectId, snapshot.columns ?? [], snapshot.cards, board.nodes),
    [projectId, snapshot.columns, snapshot.cards, board.nodes]);
  const missing = preview.cardIds.length;
  const full = missing > preview.available;
  const blocked = disabled || busy || full || !missing || !!snapshot.team;

  useEffect(() => {
    function update(event: StorageEvent) {
      if (event.key === key || event.key === null) setAuto(automatic(key));
    }
    window.addEventListener('storage', update);
    return () => window.removeEventListener('storage', update);
  }, [key]);

  const sync = useCallback(async (manual: boolean) => {
    if (blocked || running.current) return;
    running.current = true;
    setBusy(true); onBusyChange(true); setAdded(0); setError('');
    try {
      const result = await window.studio.syncWhiteboardCards({ projectId, cardIds: preview.cardIds });
      await onReload(manual && result.added > 0);
      setAdded(result.added);
    } catch (reason) {
      setError(tx('Übernahme fehlgeschlagen') + ' · ' + (reason instanceof Error ? reason.message : String(reason)));
    } finally {
      running.current = false;
      setBusy(false); onBusyChange(false);
    }
  }, [blocked, onBusyChange, onReload, preview.cardIds, projectId, tx]);

  // A Whiteboard edit alone must not undo the user's deletion or retry a failed write.
  const revision = useMemo(() => JSON.stringify([
    projectId, snapshot.columns?.map(column => [column.id, column.position, column.name]),
    snapshot.cards.map(card => [card.id, card.columnId, card.position, card.archivedAt, card.updatedAt]),
  ]), [projectId, snapshot.cards, snapshot.columns]);
  useEffect(() => {
    if (!auto) { attempted.current = null; return; }
    if (disabled || busy || running.current || attempted.current === revision) return;
    attempted.current = revision;
    void sync(false);
  }, [auto, disabled, busy, revision, sync]);

  function changeAutomatic(enabled: boolean) {
    try {
      localStorage.setItem(key, enabled ? 'on' : 'off');
      setAuto(enabled); setError('');
    } catch { setError(tx('Automatische Übernahme konnte nicht gespeichert werden.')); }
  }

  if (snapshot.team) return null;
  return <BoardMapPanel preview={preview} disabled={disabled} busy={busy} added={added} error={error} onSync={() => void sync(true)}>
    <label><input type="checkbox" data-wb-board-map="auto" checked={auto} disabled={busy || (!auto && (disabled || full))}
      onChange={event => changeAutomatic(event.currentTarget.checked)} />
      {tx('Beim Öffnen und bei Board-Änderungen automatisch ergänzen')}
    </label>
  </BoardMapPanel>;
}

/** The local preference and team opt-in have distinct scopes and permissions. */
export function BoardMapPanel({ preview, disabled, busy, onSync, added, error, children, team }: {
  preview: ReturnType<typeof whiteboardCardPreview>; disabled: boolean; busy: boolean; onSync: () => void;
  added?: number; error?: string; children?: ReactNode;
  team?: { truncated: boolean; checking: boolean; connected: boolean; onOpen: () => void;
    autoFill: ReturnType<typeof useTeamBoardAutoFill> };
}) {
  const tx = useWorkspaceText();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const missing = preview.cardIds.length;
  const full = missing > preview.available;
  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [open]);

  return <div ref={wrapper} className="wb-board-map"
    onBlur={event => {
      if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}
    onKeyDown={event => {
      if (open && event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus();
      }
    }}>
    <button className="secondary-button" ref={trigger} data-wb-board-map="preview" type="button"
      aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => {
        if (!open) team?.onOpen();
        setOpen(!open);
      }}>
      {error || full ? <CircleAlert size={16} aria-hidden="true" /> : <Columns2 size={16} aria-hidden="true" />}
      {busy ? tx('Speichert…') : tx('Board-Karten')}{missing ? ' · ' + missing : ''}
    </button>
    {!open && error && <span role="alert" className="sr-only">{error}</span>}
    {open && <div id={panelId} className="wb-board-map-panel" role="group" aria-label={tx('Board-Karten')} aria-busy={busy || team?.checking}>
      {team?.checking ? <span role="status">{tx('Team-Board wird geprüft…')}</span> : team && error ? <span role="alert">{error}</span> : <>
      {missing ? <>
        <strong>{tx('Fehlende Karten nach Spalte')} · {missing}</strong>
        <div className="wb-board-map-list" tabIndex={0} role="region" aria-label={tx('Fehlende Karten nach Spalte')}>
          {preview.groups.map(({ column, cards }) => <div key={column.id}>
            <strong>{column.name} · {cards.length}</strong>
            <ul>{cards.map(card => <li key={card.id}>{card.title}</li>)}</ul>
          </div>)}
        </div>
      </> : <strong>{team?.truncated ? tx('Alle sichtbaren Karten sind verknüpft.')
        : preview.active ? tx('Alle aktiven Karten sind verknüpft.') : tx('Keine aktiven Karten.')}</strong>}
      {team?.truncated && <span>{tx('Das Team-Board zeigt nur einen Teil der aktiven Karten. Die Vorschau umfasst nur sichtbare Karten.')}</span>}
      <span>{tx('Vorhandene Boxen bleiben an ihrem Platz. Es startet kein Agent.')}</span>
      {full ? <span role="alert">{tx('Zu wenig Platz für alle Karten. Frei')} · {preview.available}</span>
        : disabled && !busy && <span role="status">{tx('Zuerst die aktuelle Bearbeitung abschließen.')}</span>}
      {error ? <span role="alert">{error}</span>
        : !!added && !missing && <span role="status">{tx('Neue Entwürfe')} · {added}</span>}
      {missing > 0 && <button className="primary-button" type="button" data-wb-board-map="sync" disabled={disabled || busy || full}
        onClick={onSync}>{busy ? tx('Speichert…') : tx('Als Entwürfe hinzufügen')}</button>}
      {children}
      </>}
      {team && <>
        <label><input type="checkbox" data-wb-board-map="team-auto" checked={team.autoFill.enabled}
          aria-describedby={panelId + '-auto'}
          disabled={!team.autoFill.enabled && (disabled || busy || full || !team.connected || !!error || team.checking)}
          onChange={event => team.autoFill.change(event.currentTarget.checked)} />
          {tx('Fehlende Karten automatisch ergänzen')}
        </label>
        <span id={panelId + '-auto'}>{tx('Auf diesem Gerät bei offenem Whiteboard. Pausiert bei Auswahl und Bearbeitung.')}{' '}
          {tx('Die Entwürfe sind für alle sichtbar und lassen sich hier nicht löschen.')}</span>
        {!team.connected && <span role="status">{tx('Die Automatik braucht eine Live-Verbindung.')}</span>}
        {team.autoFill.storageError && <span role="alert">{tx('Automatische Übernahme konnte nicht gespeichert werden.')}</span>}
      </>}
    </div>}
  </div>;
}
