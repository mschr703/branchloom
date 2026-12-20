import { requireProjectMember } from '../project-member';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, RefreshCw, Search } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { TeamCoordinationPanel } from './TeamCoordinationPanel';
import { TeamRunSupplement } from './TeamRunSupplement';
import { supplementLabels } from './team-run-supplement-language';
import { useUiLanguage } from '../ui-language';
import { TeamManagerCoordination } from './TeamManagerCoordination';
import './team-memory.css';

type Props = {
  workspaceId: string; projectId: string; expectedMemberId?: string; onOpenCard?: (id: string) => void;
  onEditing?: (editing: boolean) => void;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
};
type Item = CollaborativeTeamBoard['cards'][number];

function withQuestions(board: CollaborativeTeamBoard, groupId: string, openQuestions: number): CollaborativeTeamBoard {
  if (!board.cards.some((card) => card.coordination?.id === groupId &&
    card.coordination.openQuestions !== openQuestions)) return board;
  return { ...board, cards: board.cards.map((card) => card.coordination?.id === groupId
    ? { ...card, coordination: { ...card.coordination, openQuestions } } : card) };
}

export function TeamMemoryView(props: Props) {
  const [session, setSession] = useState(0);
  const restart = useCallback(() => setSession((current) => current + 1), []);
  return <TeamMemoryProject key={JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId, session])} {...props} restart={restart} />;
}

/** Fetch one bounded, authenticated board index, then only the selected agreement. */
function TeamMemoryProject({ workspaceId, projectId, expectedMemberId, onOpenCard, onEditing, registerLeaveGuard, restart }: Props & { restart: () => void }) {
  const viewer = useRef<string | null>(null);
  const [reader, setReader] = useState<{ memberId: string; canManage: boolean } | null>(null);
  const [board, setBoard] = useState<CollaborativeTeamBoard | null>(null);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState('');
  const [cardEditing, setCardEditing] = useState(false);
  const [managerEditing, setManagerEditing] = useState(false);
  const editing = cardEditing || managerEditing;
  const pinned = useRef<Item | undefined>(undefined);
  const [refresh, setRefresh] = useState(0);
  const [offline, setOffline] = useState(false);
  const supplement = supplementLabels(useUiLanguage());
  const [failed, setFailed] = useState(false);
  // Only reconcile detail updates received while this particular index request was in flight.
  const pendingIndex = useRef<Map<string, number> | null>(null);
  const reload = () => { pendingIndex.current = null; setRefresh((value) => value + 1); };
  const syncQuestions = useCallback((groupId: string, openQuestions: number) => {
    pendingIndex.current?.set(groupId, openQuestions);
    setBoard((current) => current && withQuestions(current, groupId, openQuestions));
  }, []);
  const clearDenied = useCallback(() => {
    pendingIndex.current = null;
    pinned.current = undefined;
    setQuery(''); setChosen('');
    setReader(null); setBoard(null); setOffline(false); setFailed(true);
  }, []);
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
      const updates = new Map<string, number>();
      pendingIndex.current = updates;
      try {
        // Verify the reader before sending the previous member's pinned card ID.
        const { member, projects } = await window.studio.teamWorkspace(workspaceId);
        if (!active || pendingIndex.current !== updates) return;
        requireProjectMember(member, workspaceId, expectedMemberId);
        const project = projects.find((item) => item.id === projectId);
        if (!project || member.workspaceId !== workspaceId || !member.id || member.revokedAt) return clearDenied();
        const identity = `${member.id}:${member.role}:${project.canAcceptPlan}:${project.canManageTask}`;
        if (viewer.current && viewer.current !== identity) return restart();
        viewer.current = identity;
        const focusCardId = pinned.current?.id;
        let next = await window.studio.teamBoard({ workspaceId, projectId, expectedMemberId: member.id,
          ...(focusCardId ? { focusCardId } : {}) });
        if (!active || pendingIndex.current !== updates) return;
        for (const [groupId, count] of updates) next = withQuestions(next, groupId, count);
        setReader({ memberId: member.id, canManage: (member.role === 'owner' || member.role === 'admin') && project.canAcceptPlan });
        setBoard(next); setOffline(false); setFailed(false);
      } catch (reason) {
        if (!active || pendingIndex.current !== updates) return;
        if (/Coordinator is unavailable|HTTP 5\d\d|worker is unavailable/.test(String(reason))) setOffline(true);
        else clearDenied();
      } finally {
        if (pendingIndex.current === updates) pendingIndex.current = null;
        pending = false;
      }
    }
    void read();
    const update = () => { if (!document.hidden) void read(); };
    const timer = window.setInterval(update, 15_000);
    document.addEventListener('visibilitychange', update);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, [workspaceId, projectId, expectedMemberId, refresh, clearDenied, restart]);

  const cards = board?.cards ?? [];
  const sorted = [...cards].sort((a, b) => (b.coordination?.openQuestions ?? -1) - (a.coordination?.openQuestions ?? -1));
  const selected = sorted.find((card) => card.id === chosen);
  const active = selected ?? (cardEditing && board?.truncated ? pinned.current : undefined) ?? sorted[0];
  useEffect(() => { pinned.current = active; }, [active]);
  useEffect(() => {
    if (active && active.id !== chosen) setChosen(active.id);
  }, [active?.id, chosen]);
  const needle = query.trim().toLowerCase();
  const match = (card: Item) => (card.title + ' #' + card.id).toLowerCase().includes(needle);
  const connected = sorted.filter((card) => card.coordination && match(card));
  const available = sorted.filter((card) => !card.coordination && match(card));
  const selectFromManager = (id: string) => {
    setQuery(''); setChosen(id);
    pinned.current = cards.find((card) => card.id === id);
  };
  function list(title: string, items: Item[]) {
    return items.length > 0 && <section>
      <h3>{title}</h3>
      {items.map((card) => {
        const count = card.coordination?.openQuestions ?? 0;
        return <button type="button" key={card.id} aria-current={active?.id === card.id ? 'true' : undefined}
          disabled={editing && active?.id !== card.id} onClick={() => setChosen(card.id)}>
          <span>{card.title}</span>
          {card.supplement && card.supplement.state !== 'available' && <small>{supplement(card.supplement.state)}</small>}
          <small>#{card.id.slice(0, 6)}{count ? ` · ${count} ${count === 1 ? 'offene Frage' : 'offene Fragen'}` :
            card.runningSince || card.memberRun ? ' · Lauf gemeldet' : ''}</small>
        </button>;
      })}
    </section>;
  }
  return <section className="team-memory" aria-label="Gemeinsame Absprachen">
    <div className="team-memory-intro">
      <p>{cards.length === 1 && !board?.truncated && !active?.coordination
        ? 'Lege im Board eine zweite Karte an, um beide über eine Absprache zu verbinden.'
        : 'Wähle eine Teamkarte für gemeinsame Absprachen und Rückfragen.'} Persönliche Notizen bleiben lokal.</p>
      <button type="button" className="icon-button" aria-label="Team-Memory aktualisieren" onClick={reload}>
        <RefreshCw size={15} aria-hidden="true" />
      </button>
    </div>
    {offline && <p role="status">Offline. Der aktuelle Teamstand kann nicht geladen werden.</p>}
    {board && reader && !failed && <TeamManagerCoordination workspaceId={workspaceId} projectId={projectId}
      memberId={reader.memberId} canManage={reader.canManage}
      board={board} offline={offline} refresh={refresh} cardEditing={cardEditing}
      onOpenCard={onOpenCard} onEditing={setManagerEditing} onAccessDenied={clearDenied}
      onSelect={selectFromManager} onSaved={(id) => { selectFromManager(id); reload(); }} />}
    {failed ? <p role="alert">Team-Memory ist gerade nicht verfügbar. Prüfe deinen Projektzugang.</p> :
      !board || !reader ? !offline && <p role="status">Teamkarten werden geladen…</p> :
      managerEditing ? null :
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
          <TeamRunSupplement workspaceId={workspaceId} projectId={projectId} expectedMemberId={reader.memberId}
            cardId={active.id} link={active.supplement} offline={offline} onChanged={reload} />
          <TeamCoordinationPanel workspaceId={workspaceId} projectId={projectId} cardId={active.id} cards={cards}
            expectedMemberId={reader.memberId} canManage={reader.canManage} previewGate={active.runGate}
            offline={offline} initiallyOpen onEditing={setCardEditing} onSaved={reload} onOpenCard={onOpenCard}
            onQuestions={syncQuestions} onAccessDenied={clearDenied} />
        </div>
      </div>}
  </section>;
}
