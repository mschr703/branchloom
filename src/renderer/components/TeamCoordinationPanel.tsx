import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, MessagesSquare } from 'lucide-react';
import {
  TEAM_AGREEMENT_LIMIT, TEAM_CARD_LIMIT, type TeamCoordinationGroup, type TeamCoordinationMessage,
  type TeamCoordinationSave, type TeamCoordinationSnapshot, type TeamCoordinationTarget,
} from '../../shared/team-coordination';
import { AgentIdentity } from './AgentIdentity';
import './team-coordination.css';

interface BoardCard {
  id: string;
  title: string;
  projectId?: string;
  archivedAt?: string | null;
  planningArea?: string | null;
  runningSince?: string | null;
  localAgentId?: string;
  memberRun?: { runId: string; actorName: string } | null;
}

interface Props extends TeamCoordinationTarget {
  cards: readonly BoardCard[];
  offline?: boolean;
  initiallyOpen?: boolean;
  onSaved?: () => void;
  onQuestions?: (groupId: string, count: number) => void;
  onAccessDenied?: () => void;
  onEditing?: (editing: boolean) => void;
}

type Draft = Omit<TeamCoordinationSave, keyof TeamCoordinationTarget>;
type ReadState = 'loading' | 'ready' | 'offline' | 'unavailable';
const labels = { question: 'Frage', answer: 'Antwort', note: 'Hinweis' } as const;
const clock = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const displayTime = (stamp: string) => Number.isFinite(Date.parse(stamp)) ? clock.format(new Date(stamp)) : 'Zeit unbekannt';
const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const disconnected = (reason: unknown) => /(?:^|: )Coordinator is unavailable\.$/.test(message(reason));
const hasRun = (card?: BoardCard) => Boolean(card?.runningSince || card?.memberRun);

function checkedSnapshot(value: TeamCoordinationSnapshot, target: TeamCoordinationTarget) {
  if (value.workspaceId !== target.workspaceId || value.projectId !== target.projectId || value.cardId !== target.cardId ||
    (value.group && !value.group.cards.some((card) => card.id === target.cardId))) throw new Error('Invalid coordination target');
  return value;
}

function unanswered(messages: TeamCoordinationMessage[]) {
  const replies = new Set(messages.filter((entry) => entry.kind === 'answer').map((entry) => entry.replyTo));
  return messages.filter((entry) => entry.kind === 'question' && !replies.has(entry.id)).length;
}

function CoordinationHistory({ group, board }: { group: TeamCoordinationGroup; board: Map<string, BoardCard> }) {
  const [all, setAll] = useState(false);
  const entries = [...group.messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const shown = all ? entries : entries.slice(-6);
  return <section className="team-coordination-history" aria-label="Agentenabstimmung">
    <div className="team-coordination-line">
      <strong>Agentenabstimmung</strong>
      {entries.length > 6 && <button type="button" className="text-button" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? 'Letzte sechs anzeigen' : `Alle ${entries.length} anzeigen`}
      </button>}
    </div>
    {!shown.length ? <p>Noch keine Meldungen aus Agentenläufen.</p> : <ol>
      {shown.map((entry, index) => {
        const source = group.cards.find((card) => card.id === entry.cardId);
        const run = board.get(entry.cardId)?.memberRun;
        const question = entry.replyTo ? entries.find((item) => item.id === entry.replyTo && item.kind === 'question') : null;
        const open = entry.kind === 'question' && !entries.some((item) => item.replyTo === entry.id);
        return <li key={entry.id} data-kind={entry.kind}>
          <div className="team-coordination-line">
            <strong>{open ? 'Offene Frage' : labels[entry.kind]} · {source?.title ?? `Karte #${entry.cardId.slice(0, 6)}`}</strong>
            <time dateTime={entry.createdAt}>{displayTime(entry.createdAt)}</time>
          </div>
          <small>{run?.runId === entry.runId ? `${run.actorName} · ` : ''}Lauf #{entry.runId.slice(0, 8)}</small>
          {entry.replyTo && shown[index - 1]?.id !== entry.replyTo && <blockquote>
            {question ? question.text : `Frage #${entry.replyTo.slice(0, 8)}`}
          </blockquote>}
          <p>{entry.text}</p>
        </li>;
      })}
    </ol>}
  </section>;
}

/** Only rank cards already present on the authorized board. Suggestions never select a second card. */
function CardChoices({ board, cardId, draft, group, onChange }: {
  board: Map<string, BoardCard>; cardId: string; draft: Draft; group: TeamCoordinationGroup | null;
  onChange: (selection: string[]) => void;
}) {
  const [search, setSearch] = useState('');
  const source = board.get(cardId);
  const area = source?.planningArea?.trim().toLowerCase();
  const terms = (title: string) => title.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
  const words = new Set(terms(source?.title ?? ''));
  const selected = new Set(draft.cardIds);
  const candidates = new Map(board);
  // Keep the entire saved group editable even if the bounded board omits a member card.
  for (const card of group?.cards ?? []) {
    if (!card.active && !selected.has(card.id)) candidates.delete(card.id);
    else if (!candidates.has(card.id)) candidates.set(card.id, card);
  }
  for (const id of selected) if (!candidates.has(id)) candidates.set(id, { id, title: 'Karte nicht mehr im Board' });
  const needle = search.trim().toLowerCase();
  const choices = [...candidates.values()].filter((card) => card.id !== cardId &&
    (selected.has(card.id) || `${card.title} #${card.id}`.toLowerCase().includes(needle))).map((card) => {
    const sameArea = area && area === card.planningArea?.trim().toLowerCase();
    const match = terms(card.title).find((word) => words.has(word));
    const reason = sameArea ? 'Gleicher Planungsbereich' : match ? `Gemeinsamer Begriff „${match}“` : '';
    return { card, reason, rank: selected.has(card.id) ? 3 : sameArea ? 2 : match ? 1 : 0 };
  }).sort((a, b) => b.rank - a.rank || a.card.title.localeCompare(b.card.title, 'de'));
  return <>
    <div className="team-coordination-line"><strong>Beteiligte Karten</strong><small>{selected.size} von {TEAM_CARD_LIMIT}</small></div>
    <p>Diese Karte · {source?.title ?? `#${cardId.slice(0, 6)}`}</p>
    <input type="search" aria-label="Weitere Karten suchen" placeholder="Weitere Karten suchen"
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault(); }}
      value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
    <div className="team-coordination-choices" role="group" aria-label="Weitere beteiligte Karten">
      {choices.map(({ card, reason }) => {
        const checked = selected.has(card.id);
        const active = hasRun(card);
        return <label key={card.id}><input type="checkbox" checked={checked}
          disabled={!checked && (selected.size >= TEAM_CARD_LIMIT || active)}
          onChange={() => onChange(checked ? draft.cardIds.filter((id) => id !== card.id) : [...draft.cardIds, card.id])} />
          <span>{card.title}<small>#{card.id.slice(0, 6)}{active ? ' · Lauf gemeldet' : reason ? ` · ${reason}` : ''}</small></span>
        </label>;
      })}
      {!choices.length && <p>Keine passende weitere Karte im geladenen Board.</p>}
    </div>
  </>;
}

export function TeamCoordinationPanel(props: Props) {
  if (typeof window === 'undefined' || typeof window.studio?.teamCoordination !== 'function') return null;
  return <CardCoordination key={`${props.workspaceId}:${props.projectId}:${props.cardId}`} {...props} />;
}

function CardCoordination({ workspaceId, projectId, cardId, cards, offline = false, initiallyOpen = false,
  onSaved, onEditing, onQuestions, onAccessDenied }: Props) {
  const [open, setOpen] = useState(initiallyOpen);
  const [snapshot, setSnapshot] = useState<TeamCoordinationSnapshot | null>(null);
  const [state, setState] = useState<ReadState>('loading');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const writing = useRef(false);
  const generation = useRef(0);
  const target = { workspaceId, projectId, cardId };
  useEffect(() => {
    onEditing?.(Boolean(draft));
    return () => onEditing?.(false);
  }, [Boolean(draft), onEditing]);

  useEffect(() => {
    if (offline) { setState('offline'); return; }
    let active = true;
    let pending = false;
    let unavailable = false;
    setState('loading');
    async function read(initial = false) {
      if (!active || unavailable || pending || writing.current || (!initial && document.hidden)) return;
      const current = ++generation.current;
      pending = true;
      try {
        const next = checkedSnapshot(await window.studio.teamCoordination(target), target);
        if (!active || current !== generation.current) return;
        setSnapshot(next); setState('ready');
        if (!next.canManage) { setDraft(null); setFailure(''); }
      } catch (reason) {
        if (!active || current !== generation.current) return;
        if (disconnected(reason)) { setState('offline'); return; }
        // A missing endpoint or denied access cannot justify displaying a previous group's data.
        unavailable = true;
        setSnapshot(null); setDraft(null); setFailure(''); setState('unavailable');
        if (/Team access was revoked|Team action is not permitted/.test(message(reason))) onAccessDenied?.();
      } finally { pending = false; }
    }
    void read(true);
    const visible = () => { if (!document.hidden) void read(); };
    const timer = window.setInterval(visible, 5_000);
    document.addEventListener('visibilitychange', visible);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, [workspaceId, projectId, cardId, offline, retry, onAccessDenied]);

  const board = new Map(cards.filter((card) => !card.archivedAt && (!card.projectId || card.projectId === projectId))
    .map((card) => [card.id, card]));
  const group = snapshot?.group ?? null;
  const canManage = snapshot?.canManage === true && typeof window.studio.saveTeamCoordination === 'function';
  const ready = state === 'ready' && !offline;
  const running = Boolean(snapshot?.locked || hasRun(board.get(cardId)) || group?.cards.some((card) => hasRun(board.get(card.id))));
  const changed = Boolean(draft && (draft.groupId !== (group?.id ?? null) || draft.expectedRevision !== (group?.revision ?? 0)));
  const locked = !ready || !canManage || busy || running || changed;
  const inactive = draft?.cardIds.some((id) => {
    const saved = group?.cards.find((card) => card.id === id);
    return saved ? !saved.active : !board.has(id);
  });
  const unchanged = draft && group && !group.stale && group.agreement === draft.agreement.trim()
    && group.cards.length === draft.cardIds.length && group.cards.every((card) => draft.cardIds.includes(card.id));
  const valid = draft && (draft.remove || (!inactive && !unchanged && draft.agreement.trim() &&
    draft.agreement.length <= TEAM_AGREEMENT_LIMIT && draft.cardIds.length >= 2 && draft.cardIds.length <= TEAM_CARD_LIMIT &&
    draft.cardIds.includes(cardId) && !draft.cardIds.some((id) => hasRun(board.get(id)))));
  const questions = group ? unanswered(group.messages) : 0;
  useLayoutEffect(() => {
    if (group && ready) onQuestions?.(group.id, questions);
  }, [group, questions, ready, onQuestions]);
  const summary = offline || state === 'offline' ? 'Offline' : state === 'loading' ? 'Wird geladen…'
    : state === 'unavailable' ? 'Nicht verfügbar' : draft ? 'Entwurf' : group?.stale ? 'Absprache prüfen'
    : group ? `${group.cards.length} Karten${questions ? ` · ${questions} ${questions === 1 ? 'offene Frage' : 'offene Fragen'}` : ''}`
    : canManage ? 'Karten verbinden' : 'Keine Absprache';

  function edit(remove = false) {
    setFailure('');
    setDraft({ groupId: group?.id ?? null, expectedRevision: group?.revision ?? 0,
      cardIds: remove ? [] : group?.cards.map((card) => card.id) ?? [cardId],
      agreement: remove ? '' : group?.agreement ?? '', ...(remove ? { remove: true } : {}) });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || !valid || locked || writing.current) return;
    writing.current = true; generation.current++;
    setBusy(true); setFailure('');
    try {
      const next = checkedSnapshot(await window.studio.saveTeamCoordination({
        ...target, ...draft, agreement: draft.agreement.trim(),
      }), target);
      setSnapshot(next); setDraft(null); setState('ready');
      onSaved?.();
    } catch (reason) {
      if (disconnected(reason)) setState('offline');
      else { setState('loading'); setRetry((value) => value + 1); }
      const detail = message(reason);
      setFailure(disconnected(reason) ? 'Bestätigung fehlt. Prüfe die Absprache nach der Wiederverbindung.'
        : /vertrauliche Angaben|sensitive content/.test(detail) ? 'Entferne vertrauliche Angaben vor dem Teilen.'
        : /Agent arbeitet noch|locked by an active run/.test(detail) ? 'Warte auf das Ende der beteiligten Agentenläufe.'
        : 'Änderung nicht bestätigt. Prüfe den Teamstand und ob eine Karte schon zu einer anderen Absprache gehört.');
    } finally { writing.current = false; setBusy(false); }
  }

  return <details className="team-coordination" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary><ChevronRight size={14} aria-hidden="true" /><MessagesSquare size={16} aria-hidden="true" />Team-Memory
      <span role="status">{summary}</span></summary>
    <div className="team-coordination-content">
      {!ready && state !== 'loading' && <p role="status">{state === 'unavailable'
        ? 'Team-Memory ist für diese Karte nicht verfügbar. Prüfe den Teamzugang und die Serverversion.'
        : group ? 'Offline. Du siehst den letzten bestätigten Stand.' : 'Offline. Der Teamstand ist nicht erreichbar.'}{' '}
        {!offline && <button className="text-button" type="button" onClick={() => setRetry((value) => value + 1)}>Erneut versuchen</button>}
      </p>}
      {group ? <>
        <div className="team-coordination-line"><strong>Technische Absprache</strong>
          <time dateTime={group.updatedAt}>{displayTime(group.updatedAt)}</time></div>
        <p className="team-coordination-agreement">{group.agreement}</p>
        {group.stale && <p className="team-coordination-warning" role="status">Die Absprache ist veraltet. Bitte die geänderten Karten prüfen und die Absprache erneut bestätigen.</p>}
        <ul className="team-coordination-members">{group.cards.map((card) => {
          const known = board.get(card.id);
          const actor = known?.memberRun?.actorName;
          return <li key={card.id}><span>{card.title} <small>#{card.id.slice(0, 6)}</small></span>
            <small>{card.changed && card.active && 'Geändert · '}{!card.active ? 'Nicht verfügbar' : ready && hasRun(known)
              ? <>{known?.localAgentId ? <><AgentIdentity agentId={known.localAgentId} /> · </> : actor ? `${actor} · ` : ''}Lauf gemeldet</>
              : card.id === cardId ? 'Diese Karte' : 'Verbunden'}</small>
          </li>;
        })}</ul>
      </> : ready && !draft ? <p>{canManage ? 'Verbinde Karten, deren Agenten eine gemeinsame Schnittstelle abstimmen sollen.'
        : 'Für diese Karte gibt es noch keine gemeinsame technische Absprache.'}</p> : null}
      {canManage && running && ready && <p role="status">Die Absprache lässt sich nach Ende der beteiligten Läufe ändern.</p>}
      {canManage && !draft && ready && <div className="team-coordination-actions">
        <button type="button" className="secondary-button small" disabled={locked} onClick={() => edit()}>
          {group ? 'Absprache bearbeiten' : 'Karten verbinden'}
        </button>
        {group && <button type="button" className="text-button" disabled={locked} onClick={() => edit(true)}>Gruppe trennen</button>}
      </div>}
      {canManage && draft && <form onSubmit={(event) => void submit(event)} className="team-coordination-editor">
        {draft.remove ? <p>Für alle beteiligten Karten die Absprache und die zugehörigen Agentenmeldungen löschen?</p> : <fieldset disabled={busy || !ready || running}>
          <CardChoices board={board} cardId={cardId} group={group} draft={draft}
            onChange={(cardIds) => setDraft({ ...draft, cardIds })} />
          {inactive && <p className="team-coordination-warning">Wähle entfernte Karten vor dem Bestätigen ab.</p>}
          <label>Technische Absprache
            <textarea rows={4} maxLength={TEAM_AGREEMENT_LIMIT} required value={draft.agreement}
              onChange={(event) => setDraft({ ...draft, agreement: event.currentTarget.value })}
              placeholder="Welche Schnittstelle gilt? Welche Karte übernimmt welchen Teil?" />
          </label>
          <p>Mit deiner Bestätigung erhalten die Agenten der beteiligten Karten diese Absprache. Während ihrer Läufe dürfen sie im Projekt kurze Fragen, Antworten und Hinweise austauschen.</p>
          {Boolean(group?.messages.length) && <p>Mit der neuen Absprache beginnt ein neuer Nachrichtenverlauf.</p>}
        </fieldset>}
        {changed && <p className="team-coordination-warning" role="status">Die Absprache wurde inzwischen geändert. Dein Entwurf bleibt hier sichtbar. Prüfe den aktuellen Stand vor einer neuen Bearbeitung.</p>}
        <div className="team-coordination-actions">
          <button type="submit" className="secondary-button small" disabled={locked || !valid}>
            {busy ? 'Speichert…' : draft.remove ? 'Trennung bestätigen' : 'Absprache bestätigen'}
          </button>
          <button type="button" className="text-button" disabled={busy} onClick={() => { setDraft(null); setFailure(''); }}>
            {changed ? 'Entwurf verwerfen' : 'Abbrechen'}
          </button>
        </div>
      </form>}
      {failure && <p role="alert">{failure}</p>}
      {group && <CoordinationHistory key={`${group.id}:${group.revision}`} group={group} board={board} />}
    </div>
  </details>;
}
