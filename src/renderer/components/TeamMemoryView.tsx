import { requireProjectMember } from '../project-member';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, BookOpenCheck, Handshake, RefreshCw, Search, Waypoints } from 'lucide-react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { TeamCoordinationGroup } from '../../shared/team-coordination';
import type { TeamManagerCoordinationOverview } from '../../shared/team-manager-coordination';
import { memoryMatches, type MemoryFilter } from '../team-memory-search';
import { teamKnowledgeText } from './team-knowledge-language';
import { TeamCoordinationPanel } from './TeamCoordinationPanel';
import { TeamRunSupplement } from './TeamRunSupplement';
import { supplementLabels } from './team-run-supplement-language';
import { useUiLanguage } from '../ui-language';
import { TeamManagerCoordination } from './TeamManagerCoordination';
import { teamAtlas } from '../knowledge-atlas';
import { KnowledgeAtlas, type AtlasSession } from './KnowledgeAtlas';
import { teamFacts, temporaryFailure } from '../knowledge-facts';
import { FactSources, useKnowledgeFacts } from '../use-knowledge-facts';
import { KnowledgeFacts } from './KnowledgeFacts';
import { factText } from './knowledge-facts-language';
import { netText } from './knowledge-net-language';
import '../memory-workspace.css';
import './team-memory.css';

type Props = {
  workspaceId: string; projectId: string; expectedMemberId?: string; onOpenCard?: (id: string) => void;
  onEditing?: (editing: boolean) => void;
  /** Starts with the map of what the team shares. A project on this device already has its own map. */
  withMap?: boolean; onAsk?: (question: string) => void;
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
function TeamMemoryProject({ workspaceId, projectId, expectedMemberId, onOpenCard, onEditing, withMap = false, onAsk, registerLeaveGuard, restart }: Props & { restart: () => void }) {
  const viewer = useRef<string | null>(null);
  const [reader, setReader] = useState<{ memberId: string; canManage: boolean; readsCode: boolean; canStart: boolean } | null>(null);
  const [board, setBoard] = useState<CollaborativeTeamBoard | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<MemoryFilter>('all');
  const [overview, setOverview] = useState<TeamManagerCoordinationOverview | null>(null);
  const [group, setGroup] = useState<TeamCoordinationGroup | null>(null);
  const [chosen, setChosen] = useState('');
  const [cardEditing, setCardEditing] = useState(false);
  const [reviewEditing, setReviewEditing] = useState(false);
  const [managerEditing, setManagerEditing] = useState(false);
  const editing = cardEditing || managerEditing || reviewEditing;
  const pinned = useRef<Item | undefined>(undefined);
  const [refresh, setRefresh] = useState(0);
  const [offline, setOffline] = useState(false);
  const language = useUiLanguage();
  const supplement = supplementLabels(language);
  const t = teamKnowledgeText(language);
  const [failed, setFailed] = useState(false);
  const [area, setArea] = useState<'map' | 'facts' | 'agreements'>(withMap ? 'map' : 'agreements');
  const atlas = useRef<AtlasSession | null>(null);
  const [roster, setRoster] = useState<TeamProjectMember[]>([]);
  const map = useMemo(() => area === 'map' && board ? teamAtlas(board, roster) : null, [area, board, roster]);
  // Only reconcile detail updates received while this particular index request was in flight.
  const pendingIndex = useRef<Map<string, number> | null>(null);
  const reload = () => { pendingIndex.current = null; setRefresh((value) => value + 1); };
  const syncQuestions = useCallback((groupId: string, openQuestions: number) => {
    pendingIndex.current?.set(groupId, openQuestions);
    setBoard((current) => current && withQuestions(current, groupId, openQuestions));
  }, []);
  const clearDenied = useCallback(() => {
    pendingIndex.current = null;
    pinned.current = undefined; atlas.current = null;
    setQuery(''); setChosen(''); setGroup(null); setOverview(null); setFilter('all');
    setReader(null); setBoard(null); setRoster([]); setOffline(false); setFailed(true);
  }, []);
  const readsFacts = area === 'map' || area === 'facts';
  const readFacts = useMemo(() => readsFacts && board && reader && !failed && !offline
    ? (active: () => boolean) => teamFacts(board, { workspaceId, projectId, memberId: reader.memberId }, reader.canStart).catch(error => {
      if (active()) clearDenied();
      throw error;
    }) : null, [readsFacts, board, reader, workspaceId, projectId, failed, offline, clearDenied]);
  const facts = useKnowledgeFacts(readFacts, JSON.stringify([workspaceId, projectId, reader, board?.supportsAgentContext]));
  useEffect(() => registerLeaveGuard?.(() => !editing || window.confirm(t('leave'))),
    [registerLeaveGuard, editing, language]);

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
        const identity = `${member.id}:${member.role}:${project.canAcceptPlan}:${project.canManageTask}:${project.canReadCode !== false}:${project.canStartAgent}:${project.archived}`;
        if (viewer.current && viewer.current !== identity) return restart();
        viewer.current = identity;
        const focusCardId = pinned.current?.id;
        let next = await window.studio.teamBoard({ workspaceId, projectId, expectedMemberId: member.id,
          ...(focusCardId ? { focusCardId } : {}) });
        if (!active || pendingIndex.current !== updates) return;
        for (const [groupId, count] of updates) next = withQuestions(next, groupId, count);
        setReader({ memberId: member.id, readsCode: project.canReadCode !== false, canStart: !!project.canStartAgent && !project.archived,
          canManage: (member.role === 'owner' || member.role === 'admin') && project.canAcceptPlan });
        setBoard(next); setOffline(false); setFailed(false);
      } catch (reason) {
        if (!active || pendingIndex.current !== updates) return;
        if (temporaryFailure(reason)) setOffline(true);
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

  // The board only holds the IDs of the people behind its cards.
  const readerId = reader?.memberId;
  useEffect(() => {
    if (area !== 'map' || !readerId) return;
    let active = true;
    void (async () => {
      try { const members = await window.studio.teamProjectMembers({ workspaceId, projectId, expectedMemberId: readerId }); if (active) setRoster(members); }
      catch { /* Without the list the net names those members whose runs the board names. */ }
    })();
    return () => { active = false; };
  }, [area, readerId, workspaceId, projectId, refresh]);

  const cards = board?.cards ?? [];
  const sorted = [...cards].sort((a, b) => (b.coordination?.openQuestions ?? -1) - (a.coordination?.openQuestions ?? -1));
  const selected = sorted.find((card) => card.id === chosen);
  const active = selected ?? ((cardEditing || reviewEditing) && board?.truncated ? pinned.current : undefined) ?? sorted[0];
  useEffect(() => { pinned.current = active; }, [active]);
  useEffect(() => {
    if (active && active.id !== chosen) setChosen(active.id);
  }, [active?.id, chosen]);
  const matches = board ? memoryMatches(board,
    !offline && overview?.workspaceId === workspaceId && overview.projectId === projectId ? overview : null,
    !offline && active?.coordination?.id === group?.id ? group : null, query, filter) : new Map<string, never>();
  const connected = sorted.filter((card) => card.coordination && matches.has(card.id));
  const available = sorted.filter((card) => !card.coordination && matches.has(card.id));
  const showDetail = editing || !!active && matches.has(active.id);
  const reset = () => { setQuery(''); setFilter('all'); };
  const selectFromManager = (id: string) => {
    reset(); setChosen(id);
    pinned.current = cards.find((card) => card.id === id);
  };
  function list(title: string, items: Item[]) {
    return items.length > 0 && <section>
      <h3>{title}</h3>
      {items.map((card) => {
        const count = card.coordination?.openQuestions ?? 0;
        const hit = matches.get(card.id);
        return <button type="button" key={card.id} aria-current={active?.id === card.id ? 'true' : undefined}
          disabled={editing && active?.id !== card.id} onClick={() => setChosen(card.id)}>
          <span>{card.title}</span>
          {hit && <small><strong>{t(hit.source)}</strong> · <bdi>{hit.snippet}</bdi></small>}
          {card.supplement && card.supplement.state !== 'available' && <small>{supplement(card.supplement.state)}</small>}
          <small>#{card.id.slice(0, 6)}{count ? ` · ${count} ${t(count === 1 ? 'oneQuestion' : 'manyQuestions')}` :
            card.runningSince || card.memberRun ? ' · ' + t('run') : ''}</small>
        </button>;
      })}
    </section>;
  }
  const areas = <nav className="memory-areas" aria-label={t('memory')}>
    {([['map', Waypoints], ['facts', BookOpenCheck], ['agreements', Handshake]] as const).map(([id, Icon]) => id === 'map' && !withMap ? null : <button key={id} type="button" data-area={id === 'facts' && !withMap ? 'team-facts' : id} aria-current={area === id ? 'page' : undefined}
      onClick={() => { if (id !== area && (!editing || window.confirm(t('leave')))) setArea(id); }}><Icon size={16} aria-hidden="true" />{id === 'facts' ? factText(language)('title') : netText(language, id)}</button>)}
  </nav>;
  if (readsFacts) return <section className="team-memory" aria-label={t('memory')}>
    {areas}
    {offline && <p role="status">{t('offline')}</p>}
    <FactSources.Provider value={{ ...facts, onOpenCard }}>
    {failed ? <p role="alert">{t('denied')}</p> : area === 'facts' ? reader && !offline && <KnowledgeFacts /> : map && reader ? <KnowledgeAtlas projectId={`${workspaceId}:${projectId}`} team net data={map} session={atlas} onOpenTask={onOpenCard} onAsk={onAsk} />
      : !offline && <p role="status">{t('loading')}</p>}
    </FactSources.Provider>
  </section>;
  return <section className="team-memory" aria-label={t('memory')}>
    {areas}
    <div className="team-memory-intro">
      <p>{cards.length === 1 && !board?.truncated && !active?.coordination
        ? t('another') : t('intro')} {t('private')}</p>
      <button type="button" className="icon-button" aria-label={t('reload')} onClick={reload}>
        <RefreshCw size={15} aria-hidden="true" />
      </button>
    </div>
    {offline && <p role="status">{t('offline')}</p>}
    {board && reader && !failed && <TeamManagerCoordination workspaceId={workspaceId} projectId={projectId}
      memberId={reader.memberId} canManage={reader.canManage} readsCode={reader.readsCode}
      board={board} offline={offline} refresh={refresh} cardEditing={cardEditing || reviewEditing} onOverview={setOverview}
      onOpenCard={onOpenCard} onEditing={setManagerEditing} onAccessDenied={clearDenied}
      onSelect={selectFromManager} onSaved={(id) => { selectFromManager(id); reload(); }} />}
    {failed ? <p role="alert">{t('denied')}</p> :
      !board || !reader ? !offline && <p role="status">{t('loading')}</p> :
      managerEditing ? null :
      !active ? <p>{t('first')}</p> :
      <div className="team-memory-layout">
        <aside>
          <label><Search size={16} aria-hidden="true" /><input type="search" value={query} aria-label={t('teamSearch')}
            placeholder={t('hint')} onChange={(event) => setQuery(event.currentTarget.value)} /></label>
          <select aria-label={t('filter')} value={filter} onChange={event => setFilter(event.target.value as MemoryFilter)}>
            <option value="all">{t('all')}</option>
            <option value="questions">{t('questions')}</option>
            <option value="supplement">{t('supplement')}</option>
          </select>
          <p className="team-memory-scope">{t('scope')} {(board.truncated || overview?.truncated) && t('partial')}</p>
          <div className="team-memory-list">
            {list(t('connected'), connected)}
            {list(t('others'), available)}
          </div>
          {!matches.size && <p role="status">{t('noCard')} <button type="button" className="text-button" onClick={reset}>{t('reset')}</button></p>}
        </aside>
        {!showDetail && matches.size > 0 && <p role="status">{t('choose')}</p>}
        <div className="team-memory-reading" hidden={!showDetail}>
          <header><h3>{active.title}</h3>
            {onOpenCard && <button className="text-button" type="button" disabled={editing}
              onClick={() => onOpenCard(active.id)}>{t('card')} <ArrowUpRight size={14} aria-hidden="true" /></button>}
          </header>
          <TeamRunSupplement workspaceId={workspaceId} projectId={projectId} expectedMemberId={reader.memberId}
            cardId={active.id} link={active.supplement} offline={offline} onChanged={reload} onEditing={setReviewEditing} />
          <TeamCoordinationPanel workspaceId={workspaceId} projectId={projectId} cardId={active.id} cards={cards}
            expectedMemberId={reader.memberId} canManage={reader.canManage} previewGate={active.runGate}
            offline={offline} initiallyOpen onEditing={setCardEditing} onSaved={reload} onOpenCard={onOpenCard}
            onQuestions={syncQuestions} onGroup={setGroup} onAccessDenied={clearDenied} />
        </div>
      </div>}
  </section>;
}
