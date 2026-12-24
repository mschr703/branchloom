import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { CircleAlert, Columns2 } from 'lucide-react';
import type { ProjectSnapshot, WhiteboardSnapshot } from '../../shared/types';
import type { TeamBoardAutoFill } from '../../shared/team-whiteboard';
import { whiteboardCardPreview } from '../../shared/whiteboard-board-map';
import type { useTeamBoardAutoFill } from '../use-team-board-auto-fill';
import { failureText } from '../failure-text';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { useWorkspaceText } from '../workspace-language';
import './whiteboard-board-map.css';

type Props = {
  snapshot: ProjectSnapshot;
  board: WhiteboardSnapshot;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onReload: (focus: boolean) => Promise<void>;
  label?: string;
};

function automatic(key: string) {
  try { return localStorage.getItem(key) === 'on'; } catch { return false; }
}

export function WhiteboardBoardMap({ snapshot, board, disabled, onBusyChange, onReload, label }: Props) {
  const tx = useWorkspaceText();
  const language = useUiLanguage();
  const projectId = snapshot.project.id;
  const key = 'branchloom:whiteboard-board-cards:v1:' + projectId;
  const [auto, setAuto] = useState(() => automatic(key));
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(0);
  const [error, setError] = useState('');
  const running = useRef(false);
  const attempted = useRef<string | null>(null);
  const preview = useMemo(() => {
    const hidden = new Set(board.hiddenCardIds);
    return whiteboardCardPreview(projectId, snapshot.columns ?? [], snapshot.cards.filter(card => !hidden.has(card.id)), board.nodes);
  }, [projectId, snapshot.columns, snapshot.cards, board.nodes, board.hiddenCardIds]);
  const missing = preview.cardIds.length;
  const full = missing > preview.available;
  const blocked = disabled || busy || !missing || !!snapshot.team;

  useEffect(() => {
    function update(event: StorageEvent) {
      if (event.key === key || event.key === null) setAuto(automatic(key));
    }
    window.addEventListener('storage', update);
    return () => window.removeEventListener('storage', update);
  }, [key]);

  const sync = useCallback(async (manual: boolean, cardIds: string[]) => {
    if (blocked || running.current || cardIds.length > preview.available) return;
    running.current = true;
    setBusy(true); onBusyChange(true); setAdded(0); setError('');
    try {
      const result = await window.studio.syncWhiteboardCards({ projectId, cardIds });
      await onReload(manual && result.added > 0);
      setAdded(result.added);
    } catch (reason) {
      setError(failureText(reason));
    } finally {
      running.current = false;
      setBusy(false); onBusyChange(false);
    }
  }, [blocked, onBusyChange, onReload, preview.available, projectId]);

  // A Whiteboard edit alone must not undo the user's deletion or retry a failed write.
  const revision = useMemo(() => JSON.stringify([
    projectId, snapshot.columns?.map(column => [column.id, column.position, column.name]),
    snapshot.cards.map(card => [card.id, card.columnId, card.position, card.archivedAt, card.updatedAt]),
  ]), [projectId, snapshot.cards, snapshot.columns]);
  useEffect(() => {
    if (!auto) { attempted.current = null; return; }
    if (disabled || busy || running.current || attempted.current === revision) return;
    attempted.current = revision;
    void sync(false, preview.cardIds);
  }, [auto, disabled, busy, revision, sync, preview.cardIds]);

  function changeAutomatic(enabled: boolean) {
    try {
      localStorage.setItem(key, enabled ? 'on' : 'off');
      setAuto(enabled); setError('');
    } catch { setError(tx('Automatische Übernahme konnte nicht gespeichert werden.')); }
  }

  if (snapshot.team) return null;
  return <BoardMapPanel preview={preview} disabled={disabled} busy={busy} added={added} label={label}
    error={error && tx('Übernahme fehlgeschlagen') + ' · ' + shownFailure(language, error)} onSync={cardIds => void sync(true, cardIds)}>
    <label><input type="checkbox" data-wb-board-map="auto" checked={auto} disabled={busy || (!auto && (disabled || full))}
      onChange={event => changeAutomatic(event.currentTarget.checked)} />
      {tx('Beim Öffnen und bei Board-Änderungen automatisch ergänzen')}
    </label>
  </BoardMapPanel>;
}

type ProjectAutoFill = TeamBoardAutoFill & {
  canChange: boolean; saving: boolean; error: boolean; change: (enabled: boolean) => void;
};

/** Project policy supersedes the per-device option on updated team servers. */
export function BoardMapPanel({ preview, disabled, busy, onSync, added, error, children, team, label }: {
  preview: ReturnType<typeof whiteboardCardPreview> | null; disabled: boolean; busy: boolean; onSync: (cardIds: string[]) => void;
  added?: number; error?: string; children?: ReactNode; label?: string;
  team?: { truncated: boolean; checking: boolean; connected: boolean; canEdit: boolean; onOpen: () => void;
    project?: ProjectAutoFill;
    autoFill: ReturnType<typeof useTeamBoardAutoFill> };
}) {
  const tx = useWorkspaceText();
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState<readonly string[]>([]);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const project = team?.project;
  const missing = preview?.cardIds.length ?? 0;
  const full = !!preview && missing > preview.available;
  const chosen = preview?.groups.filter(({ column }) => !left.includes(column.id)).flatMap(({ cards }) => cards.map(card => card.id)) ?? [];
  const tooMany = !!preview && chosen.length > preview.available;
  const canSync = !team || team.canEdit;
  // The choice belongs to one placement. What remains starts whole again.
  useEffect(() => { if (!busy) setLeft([]); }, [busy]);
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
        if (!open) { setLeft([]); team?.onOpen(); }
        setOpen(!open);
      }}>
      {error || full || project?.blocked || project?.error ? <CircleAlert size={16} aria-hidden="true" /> : <Columns2 size={16} aria-hidden="true" />}
      {/* The heading of the tray counts the waiting cards. This placement also takes finished ones, so a second number would only confuse. */}
      {busy || project?.saving ? tx('Speichert…') : label ?? tx('Board-Karten')}{missing && !label ? ' · ' + missing : ''}
    </button>
    {!open && error && <span role="alert" className="sr-only">{error}</span>}
    {open && <div id={panelId} className="wb-board-map-panel" role="group" aria-label={label ?? tx('Board-Karten')} aria-busy={busy || team?.checking || project?.saving}>
      {project && <>
        <div className="wb-project-map-setting">
          <label>
            {tx('Automatisch für alle im Projekt')}
            <input type="checkbox" role="switch" data-wb-board-map="project-auto" checked={project.enabled}
              aria-describedby={panelId + '-project'}
              disabled={!project.canChange || project.saving || !team?.connected ||
                (!project.enabled && (disabled || busy || !preview || !!error))}
              onChange={event => project.change(event.currentTarget.checked)} />
          </label>
          <span id={panelId + '-project'}>{tx('Der Server ergänzt fehlende und neue Karten auch bei geschlossenem Whiteboard. Beim Ausschalten bleiben alle Boxen erhalten.')}</span>
          {!project.canChange ? <span>{tx('Nur Projekt-Admins können das ändern.')}</span>
            : !team?.connected && <span role="status">{tx('Zum Ändern erneut verbinden.')}</span>}
        </div>
        {project.error && <span role="alert">{tx('Änderung nicht bestätigt. Bitte Projektstatus prüfen.')}</span>}
        {project.blocked === 'capacity' && <span role="alert">{tx('Automatik pausiert. Auf dem Whiteboard fehlt Platz.')}</span>}
        {project.blocked === 'error' && <span role="alert">{tx('Automatik pausiert. Der Server konnte die Karten nicht ergänzen.')}</span>}
      </>}
      {team?.checking ? <span role="status">{tx('Team-Board wird geprüft…')}</span> : team && error ? <span role="alert">{error}</span> : preview && <>
      {missing ? <>
        <strong id={panelId + '-missing'}>{tx('Fehlende Karten nach Spalte')} · {missing}</strong>
        {canSync && preview.groups.length > 1 && <div className="wb-board-map-columns" role="group" aria-labelledby={panelId + '-missing'}>
          {preview.groups.map(({ column, cards }) => <label key={column.id}>
            <input type="checkbox" checked={!left.includes(column.id)} disabled={busy} onChange={event => { const { checked } = event.currentTarget;
              setLeft(current => checked ? current.filter(id => id !== column.id) : [...current, column.id]); }} />
            <span>{column.name} · {cards.length}</span></label>)}
        </div>}
        {!!chosen.length && <div className="wb-board-map-list" tabIndex={0} role="region" aria-label={tx('Fehlende Karten nach Spalte')}>
          {preview.groups.filter(({ column }) => !left.includes(column.id)).map(({ column, cards }) => <div key={column.id}>
            <strong>{column.name} · {cards.length}</strong>
            <ul>{cards.map(card => <li key={card.id}>{card.title}</li>)}</ul>
          </div>)}
        </div>}
      </> : <strong>{team?.truncated ? tx('Alle sichtbaren Karten sind verknüpft.')
        : preview.active ? tx('Alle aktiven Karten sind verknüpft.') : tx('Keine aktiven Karten.')}</strong>}
      {team?.truncated && <span>{tx('Das Team-Board zeigt nur einen Teil der aktiven Karten. Die Vorschau umfasst nur sichtbare Karten.')}</span>}
      <span>{tx('Vorhandene Boxen bleiben an ihrem Platz. Es startet kein Agent.')}</span>
      {tooMany ? project?.blocked !== 'capacity' && <span role="alert">{tx('Zu wenig Platz für alle Karten. Frei')} · {preview.available}</span>
        : canSync && disabled && !busy && !project?.saving && <span role="status">{tx('Zuerst die aktuelle Bearbeitung abschließen.')}</span>}
      {error ? <span role="alert">{error}</span>
        : !!added && !missing && <span role="status">{tx('Neue Entwürfe')} · {added}</span>}
      {canSync && missing > 0 && <button className="primary-button" type="button" data-wb-board-map="sync" disabled={disabled || busy || tooMany || !chosen.length}
        onClick={() => onSync(chosen)}>{busy ? tx('Speichert…') : tx('Als Entwürfe hinzufügen') + (left.length ? ' · ' + chosen.length : '')}</button>}
      {children}
      </>}
      {team && !project && <>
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
