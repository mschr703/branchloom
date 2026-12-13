import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, RefreshCw, Search } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { TeamCoordinationPanel } from './TeamCoordinationPanel';
import './team-memory.css';

type Props = {
  workspaceId: string; projectId: string; onOpenCard?: (id: string) => void;
  onEditing?: (editing: boolean) => void;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
};
type Item = CollaborativeTeamBoard['cards'][number];

export function TeamMemoryView(props: Props) {
  return <TeamMemoryProject key={props.workspaceId + '/' + props.projectId} {...props} />;
}

/** Fetch one bounded, authenticated board index, then only the selected agreement. */
function TeamMemoryProject({ workspaceId, projectId, onOpenCard, onEditing, registerLeaveGuard }: Props) {
  const [board, setBoard] = useState<CollaborativeTeamBoard | null>(null);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState('');
  const [editing, setEditing] = useState(false);
  const pinned = useRef<Item | undefined>(undefined);
  const [refresh, setRefresh] = useState(0);
  const [offline, setOffline] = useState(false);
  const [failed, setFailed] = useState(false);
  const reload = () => setRefresh((value) => value + 1);
  // The selected conversation refreshes more often than the index. Apply its count to all linked rows together.
  const syncQuestions = useCallback((groupId: string, openQuestions: number) => {
    setBoard((current) => {
      if (!current?.cards.some((card) => card.coordination?.id === groupId &&
        card.coordination.openQuestions !== openQuestions)) return current;
      return { ...current, cards: current.cards.map((card) => card.coordination?.id === groupId
        ? { ...card, coordination: { id: groupId, openQuestions } } : card) };
    });
  }, []);
  const clearDenied = useCallback(() => { setBoard(null); setFailed(true); }, []);
  useEffect(() => registerLeaveGuard?.(() => !editing || window.confirm('Ungespeicherte Team-Absprache verwerfen?')),
    [registerLeaveGuard, editing]);

  useEffect(() => {
    onEditing?.(editing);
    return () => onEditing?.(false);
  }, [editing, onEditing]);

  useEffect(() => {
    let active = true;
    let pending = false;
    async function read() {
      if (pending || !active) return;
      pending = true;
      try {
        const focusCardId = pinned.current?.id;
        const next = await window.studio.teamBoard({ workspaceId, projectId, ...(focusCardId ? { focusCardId } : {}) });
        if (!active) return;
        setBoard(next); setOffline(false); setFailed(false);
      } catch (reason) {
        if (!active) return;
        if (String(reason).includes('Coordinator is unavailable')) setOffline(true);
        else { setBoard(null); setFailed(true); }
      } finally { pending = false; }
    }
    void read();
    const update = () => { if (!document.hidden) void read(); };
    const timer = window.setInterval(update, 15_000);
    document.addEventListener('visibilitychange', update);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, [workspaceId, projectId, refresh]);

  const cards = board?.cards ?? [];
  const sorted = [...cards].sort((a, b) => (b.coordination?.openQuestions ?? -1) - (a.coordination?.openQuestions ?? -1));
  const selected = sorted.find((card) => card.id === chosen);
  const active = selected ?? (editing && board?.truncated ? pinned.current : undefined) ?? sorted[0];
  useEffect(() => { pinned.current = active; }, [active]);
  useEffect(() => {
    if (active && active.id !== chosen) setChosen(active.id);
  }, [active?.id, chosen]);
  const needle = query.trim().toLowerCase();
  const match = (card: Item) => (card.title + ' #' + card.id).toLowerCase().includes(needle);
  const connected = sorted.filter((card) => card.coordination && match(card));
  const available = sorted.filter((card) => !card.coordination && match(card));
  function list(title: string, items: Item[]) {
    return items.length > 0 && <section>
      <h3>{title}</h3>
      {items.map((card) => {
        const count = card.coordination?.openQuestions ?? 0;
        return <button type="button" key={card.id} aria-current={active?.id === card.id ? 'true' : undefined}
          disabled={editing && active?.id !== card.id} onClick={() => setChosen(card.id)}>
          <span>{card.title}</span>
          <small>#{card.id.slice(0, 6)}{count ? ` · ${count} ${count === 1 ? 'offene Frage' : 'offene Fragen'}` :
            card.runningSince || card.memberRun ? ' · Lauf gemeldet' : ''}</small>
        </button>;
      })}
    </section>;
  }
  return <section className="team-memory" aria-label="Gemeinsame Absprachen">
    <div className="team-memory-intro">
      <p>Verbundene Karten teilen ihre Absprache und die Rückfragen der Agenten. Persönliche Notizen bleiben lokal.</p>
      <button type="button" className="icon-button" aria-label="Team-Memory aktualisieren" onClick={reload}>
        <RefreshCw size={15} aria-hidden="true" />
      </button>
    </div>
    {offline && <p role="status">Offline. Der aktuelle Teamstand kann nicht geladen werden.</p>}
    {failed ? <p role="alert">Team-Memory ist gerade nicht verfügbar. Prüfe deinen Projektzugang.</p> :
      !board ? !offline && <p role="status">Teamkarten werden geladen…</p> :
      !active ? <p>Lege im Board zunächst zwei Karten an, die zusammengehören.</p> :
      <div className="team-memory-layout">
        <aside>
          <label><Search size={16} aria-hidden="true" /><input type="search" value={query} aria-label="Teamkarten durchsuchen"
            placeholder="Karte suchen" onChange={(event) => setQuery(event.currentTarget.value)} /></label>
          {board.truncated && <p>Das Board zeigt einen Ausschnitt. Weitere Karten findest du im Projekt.</p>}
          <div className="team-memory-list">
            {list('Verbundene Karten', connected)}
            {list('Weitere Karten', available)}
            {!connected.length && !available.length && <p>Keine passende Karte.</p>}
          </div>
        </aside>
        <div className="team-memory-reading">
          <header><h3>{active.title}</h3>
            {onOpenCard && <button className="text-button" type="button" disabled={editing}
              onClick={() => onOpenCard(active.id)}>Zur Karte <ArrowUpRight size={14} aria-hidden="true" /></button>}
          </header>
          <TeamCoordinationPanel workspaceId={workspaceId} projectId={projectId} cardId={active.id} cards={cards}
            offline={offline} initiallyOpen onEditing={setEditing} onSaved={reload}
            onQuestions={syncQuestions} onAccessDenied={clearDenied} />
        </div>
      </div>}
  </section>;
}
