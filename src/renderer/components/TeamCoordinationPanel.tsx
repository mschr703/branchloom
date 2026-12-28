import { TeamHandoffPreview } from './TeamHandoffPreview';
import { selectAgentQuestion, type AgentQuestionSelection } from '../../shared/manager-agent-question';
import { agentQuestionLabel } from './agent-question-language';
import { useUiLanguage } from '../ui-language';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronRight, MessagesSquare } from 'lucide-react';
import {
  TEAM_AGREEMENT_LIMIT, TEAM_CARD_LIMIT, TEAM_HISTORY_LIMIT, type TeamCoordinationGroup, type TeamCoordinationMessage,
  type TeamCoordinationSave, type TeamCoordinationSnapshot, type TeamCoordinationTarget,
} from '../../shared/team-coordination';
import { TEAM_BASE_GROUPED } from '../../shared/team-card-base';
import { AgentIdentity } from './AgentIdentity';
import { failureText } from '../failure-text';
import { useTeamWorkText, type TeamWorkPhrase, type TeamWorkText } from './team-work-phrases-language';
import './team-coordination.css';

interface BoardCard {
  id: string;
  title: string;
  revision?: number;
  coordination?: { id: string };
  projectId?: string;
  archivedAt?: string | null;
  planningArea?: string | null;
  runningSince?: string | null;
  localAgentId?: string;
  memberRun?: { runId: string; actorName: string; state?: string; stopRequestedAt?: string | null } | null;
}

interface Props extends TeamCoordinationTarget {
  discussion?: { onAsk?: (id: string) => void; onClarify?: (selection: AgentQuestionSelection) => void;
    muted?: Array<string | null>; reveal?: AgentQuestionSelection['ref']; onRevealed?: () => void };
  previewGate?: import('../../shared/team-run-gate').TeamRunGate;
  cards: readonly BoardCard[];
  canManage?: boolean;
  offline?: boolean;
  initiallyOpen?: boolean;
  onOpenCard?: (cardId: string) => void;
  onSaved?: () => void;
  onQuestions?: (groupId: string, count: number) => void;
  onGroup?: (group: TeamCoordinationGroup | null) => void;
  onAccessDenied?: () => void;
  onEditing?: (editing: boolean) => void;
  onSaving?: (saving: boolean) => void;
}

type Draft = Omit<TeamCoordinationSave, keyof TeamCoordinationTarget> & {
  original: { agreement: string; cardIds: string[] };
};
type ReadState = 'loading' | 'ready' | 'offline' | 'unavailable';
const displayTime = (t: TeamWorkText, stamp: string) => Number.isFinite(Date.parse(stamp))
  ? t.date(stamp, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : t('Zeit unbekannt');
const disconnected = (reason: unknown) =>
  /(?:^|: )(?:Coordinator is unavailable|Team agent worker is unavailable|Coordinator request failed \(HTTP 5\d\d\))\.$/.test(failureText(reason));
const denied = (reason: unknown) =>
  /Team access was revoked|Team action is not permitted|Team account changed|Teamkonto hat sich geändert|HTTP 40[13]/.test(failureText(reason));
const hasRun = (card?: BoardCard) => Boolean(card?.runningSince || card?.memberRun);
const sameCards = (a: string[], b: string[]) => a.length === b.length && a.every(id => b.includes(id));

function checkedSnapshot(value: TeamCoordinationSnapshot, target: TeamCoordinationTarget) {
  if (value.workspaceId !== target.workspaceId || value.projectId !== target.projectId || value.cardId !== target.cardId ||
    (value.group && !value.group.cards.some((card) => card.id === target.cardId))) throw new Error('Invalid coordination target');
  return value;
}

function unanswered(messages: TeamCoordinationMessage[]) {
  const replies = new Set(messages.filter((entry) => entry.kind === 'answer').map((entry) => entry.replyTo));
  return new Set(messages.filter((entry) => entry.kind === 'question' && !replies.has(entry.id)).map((entry) => entry.id));
}

// The team server puts its own German words where a card is gone or a text may not be shown.
const shownTitle = (t: TeamWorkText, card: TeamCoordinationGroup['cards'][number]) => card.active ? card.title : t('Karte entfernt');
const shownText = (t: TeamWorkText, text: string) => text === '[Inhalt ausgeblendet]' ? t('[Inhalt ausgeblendet]') : text;

function replyHint(t: TeamWorkText, group: TeamCoordinationGroup, board: Map<string, BoardCard>, pending: Set<string>) {
  const asking = new Set(group.messages.filter((entry) => pending.has(entry.id)).map((entry) => entry.cardId));
  const peer = group.cards.length === 2 && asking.size === 1 && group.cards.find((card) => !asking.has(card.id));
  if (!peer) return t('Die Agenten der jeweils anderen Karten erhalten offene Fragen beim Start und können im Lauf antworten.');
  const known = board.get(peer.id);
  return (known?.runningSince || known?.memberRun?.state === 'running') && !known?.memberRun?.stopRequestedAt
    ? t('Der Agent auf „{0}“ kann {1|die Frage|die Fragen} im laufenden Auftrag abrufen und beantworten.', peer.title, pending.size)
    : t('Der Agent auf „{0}“ erhält {1|die Frage|die Fragen} beim nächsten Start und kann dann antworten.', peer.title, pending.size);
}

function CoordinationHistory({ group, board, pending, ready, discussion }: {
  group: TeamCoordinationGroup; board: Map<string, BoardCard>; pending: Set<string>; ready: boolean;
  discussion?: Props['discussion'];
}) {
  const t = useTeamWorkText();
  const language = useUiLanguage();
  const label = agentQuestionLabel(language);
  const [all, setAll] = useState(false);
  const target = useRef<HTMLLIElement>(null);
  const ref = discussion?.reveal;
  const reveal = ref && !group.stale && ref.groupId === group.id && ref.revision === group.revision &&
    !discussion?.muted?.includes(ref.cardId) && group.messages.find(item => item.kind === 'question' &&
      item.id === ref.questionId && item.runId === ref.runId && item.cardId === ref.cardId && item.createdAt === ref.createdAt);
  useLayoutEffect(() => {
    if (!ref) return;
    if (reveal && !target.current && !all) { setAll(true); return; }
    if (target.current) {
      const details = target.current.closest('details');
      if (details) details.open = true;
      target.current.focus({ preventScroll: true });
      target.current.scrollIntoView?.({ block: 'center' });
    }
    discussion?.onRevealed?.();
  }, [ref, all, reveal]);
  const entries = [...group.messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  // Keep the reply and its quoted question visible until the asking run has fetched it.
  const recent = entries.filter((entry, index) => index >= entries.length - 6 || pending.has(entry.id)
    || (entry.kind === 'answer' && entry.fetchedAt === null));
  const shown = all ? entries : recent;
  return <section className="team-coordination-history" aria-label={label('heading')}>
    <div className="team-coordination-line">
      <strong>{label('heading')}</strong>
      {entries.length > recent.length && <button type="button" className="text-button" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? label('less') : language === 'de' ? t('Alle {0} anzeigen', entries.length) : label('more') + ' · ' + entries.length}
      </button>}
    </div>
    {pending.size > 0 && ready && !group.stale && <p>{replyHint(t, group, board, pending)}</p>}
    {!shown.length ? <p>{label('empty')}</p> : <ol>
      {shown.map((entry, index) => {
        const source = group.cards.find((card) => card.id === entry.cardId);
        const run = board.get(entry.cardId)?.memberRun;
        const question = entry.replyTo ? entries.find((item) => item.id === entry.replyTo && item.kind === 'question') : null;
        const open = pending.has(entry.id);
        const selected = open && discussion?.onClarify && !discussion.muted?.includes(entry.cardId)
          ? selectAgentQuestion(group, entry) : undefined;
        return <li key={entry.id} data-kind={entry.kind} data-open={open || undefined}
          ref={reveal === entry ? target : undefined} tabIndex={entry.kind === 'question' ? -1 : undefined}>
          <div className="team-coordination-line">
            <strong>{label(open ? 'unresolved' : entry.kind)} · {source ? shownTitle(t, source) : `#${entry.cardId.slice(0, 6)}`}</strong>
            <time dateTime={entry.createdAt}>{displayTime(t, entry.createdAt)}</time>
          </div>
          <small>{run?.runId === entry.runId ? `${run.actorName} · ` : ''}{label('activity')} #{entry.runId.slice(0, 8)}</small>
          {entry.replyTo && shown[index - 1]?.id !== entry.replyTo && <blockquote>
            {question ? shownText(t, question.text) : label('question') + ' #' + entry.replyTo.slice(0, 8)}
          </blockquote>}
          <p>{shownText(t, entry.text)}</p>
          {selected && <button type="button" className="text-button agent-question-clarify"
            onClick={() => discussion?.onClarify?.(selected)}>{label('ask')}</button>}
          {entry.kind === 'answer' && entry.fetchedAt !== undefined && <small>
            {language !== 'de' ? <>{label(entry.fetchedAt ? 'fetched' : question?.askingRunEnded ? 'missed' : 'waiting')}
              {entry.fetchedAt && <time dateTime={entry.fetchedAt}> · {displayTime(t, entry.fetchedAt)}</time>}</> :
              entry.fetchedAt ? <>{t('Vom fragenden Lauf abgerufen')} · <time dateTime={entry.fetchedAt}>{displayTime(t, entry.fetchedAt)}</time></> : question?.askingRunEnded
              ? t('Der fragende Lauf ist beendet. Ein Abruf der Antwort ist nicht belegt. Prüfe das Ergebnis vor der Freigabe.')
              : t('Noch kein Abruf durch den fragenden Lauf belegt')}
          </small>}
        </li>;
      })}
    </ol>}
  </section>;
}

// Board and agreement refresh independently. Keep each choice bound to the version the user saw.
function selectedRevisions(ids: string[], board: Map<string, BoardCard>, group: TeamCoordinationGroup | null, previous?: Draft, refresh = false) {
  const entries: [string, number][] = [];
  for (const id of ids) {
    const saved = group?.cards.find((card) => card.id === id);
    if (saved && !saved.active) continue;
    const current = Math.max(saved?.revision ?? -1, board.get(id)?.revision ?? -1);
    const revision = previous?.cardIds.includes(id) && (!refresh || current < 0) ? previous.expectedCards?.[id] : current;
    if (revision !== undefined && revision >= 0) entries.push([id, revision]);
  }
  return Object.fromEntries(entries);
}

function linkedElsewhere(card: BoardCard | undefined, group: TeamCoordinationGroup | null) {
  return card?.coordination && card.coordination.id !== group?.id && !group?.cards.some((entry) => entry.id === card.id);
}

/** Only rank cards already present on the authorized board. Suggestions never select a second card. */
function CardChoices({ board, cardId, draft, group, onChange }: {
  board: Map<string, BoardCard>; cardId: string; draft: Draft; group: TeamCoordinationGroup | null;
  onChange: (selection: string[]) => void;
}) {
  const t = useTeamWorkText();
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
  for (const id of selected) if (!candidates.has(id)) candidates.set(id, { id, title: t('Karte nicht mehr im Board') });
  const needle = search.trim().toLowerCase();
  const choices = [...candidates.values()].filter((card) => card.id !== cardId &&
    (selected.has(card.id) || `${card.title} #${card.id}`.toLowerCase().includes(needle))).map((card) => {
    const sameArea = area && area === card.planningArea?.trim().toLowerCase();
    const match = terms(card.title).find((word) => words.has(word));
    const reason = sameArea ? t('Gleicher Planungsbereich') : match ? t('Gemeinsamer Begriff „{0}“', match) : '';
    return { card, reason, rank: selected.has(card.id) ? 3 : sameArea ? 2 : match ? 1 : 0 };
  }).sort((a, b) => b.rank - a.rank || a.card.title.localeCompare(b.card.title, 'de'));
  return <>
    <div className="team-coordination-line"><strong>{t('Beteiligte Karten')}</strong><small>{t('{0} von {1}', selected.size, TEAM_CARD_LIMIT)}</small></div>
    <p>{t('Diese Karte')} · {source?.title ?? group?.cards.find((card) => card.id === cardId)?.title ?? `#${cardId.slice(0, 6)}`}</p>
    <input type="search" aria-label={t('Weitere Karten suchen')} placeholder={t('Weitere Karten suchen')}
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault(); }}
      value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
    <div className="team-coordination-choices" role="group" aria-label={t('Weitere beteiligte Karten')}>
      {choices.map(({ card, reason }) => {
        const checked = selected.has(card.id);
        const active = hasRun(card);
        const linked = linkedElsewhere(card, group);
        return <label key={card.id}><input type="checkbox" checked={checked}
          disabled={!checked && (selected.size >= TEAM_CARD_LIMIT || active || linked)}
          onChange={() => onChange(checked ? draft.cardIds.filter((id) => id !== card.id) : [...draft.cardIds, card.id])} />
          <span>{card.title}<small>#{card.id.slice(0, 6)}{linked ? ` · ${t('Andere Absprache')}` : active ? ` · ${t('Agent läuft')}` : reason ? ` · ${reason}` : ''}</small></span>
        </label>;
      })}
      {!choices.length && <p>{t('Keine passende weitere Karte im geladenen Board.')}</p>}
    </div>
    {selected.size === 1 && choices.length > 0 && <p>{t('Wähle mindestens eine weitere Karte.')}</p>}
  </>;
}

export function TeamCoordinationPanel(props: Props) {
  if (typeof window === 'undefined' || typeof window.studio?.teamCoordination !== 'function') return null;
  return <CardCoordination key={[props.workspaceId, props.projectId, props.cardId, props.expectedMemberId, props.canManage].join('/')} {...props} />;
}

function CardCoordination({ discussion, previewGate, workspaceId, projectId, cardId, expectedMemberId, canManage: workspaceAllows, cards, offline = false, initiallyOpen = false,
  onOpenCard, onSaved, onEditing, onQuestions, onGroup, onAccessDenied, onSaving }: Props) {
  const t = useTeamWorkText();
  const [open, setOpen] = useState(initiallyOpen);
  const [snapshot, setSnapshot] = useState<TeamCoordinationSnapshot | null>(null);
  const [state, setState] = useState<ReadState>('loading');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<TeamWorkPhrase | ''>('');
  const writing = useRef(false);
  const generation = useRef(0);
  const target = { workspaceId, projectId, cardId, ...(expectedMemberId ? { expectedMemberId } : {}) };
  const language = useUiLanguage();
  const agent = agentQuestionLabel(language);
  useLayoutEffect(() => () => { generation.current++; }, []);
  useLayoutEffect(() => {
    onSaving?.(busy);
    return () => onSaving?.(false);
  }, [busy, onSaving]);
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
        if (denied(reason)) onAccessDenied?.();
      } finally { pending = false; }
    }
    void read(true);
    const visible = () => { if (!document.hidden) void read(); };
    const timer = window.setInterval(visible, 5_000);
    document.addEventListener('visibilitychange', visible);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, [workspaceId, projectId, cardId, expectedMemberId, offline, retry, onAccessDenied]);

  const board = new Map(cards.filter((card) => !card.archivedAt && (!card.projectId || card.projectId === projectId))
    .map((card) => [card.id, card]));
  const group = snapshot?.group ?? null;
  for (const card of group?.cards ?? []) {
    const row = board.get(card.id);
    if (row && card.active && (card.revision ?? -1) > (row.revision ?? -1)) {
      board.set(card.id, { ...row, title: card.title, revision: card.revision });
    }
  }
  const canManage = workspaceAllows !== false && snapshot?.canManage === true && typeof window.studio.saveTeamCoordination === 'function';
  const ready = state === 'ready' && !offline;
  useLayoutEffect(() => {
    onGroup?.(ready ? group : null);
    return () => onGroup?.(null);
  }, [ready, group, onGroup]);
  const running = Boolean(snapshot?.locked || hasRun(board.get(cardId)) || group?.cards.some((card) => hasRun(board.get(card.id))));
  const pending = unanswered(group?.messages ?? []);
  const questions = pending.size;
  // A new question needs two free places. Each open question already reserves one for its answer.
  const free = TEAM_HISTORY_LIMIT - (group?.messages.length ?? 0) - questions;
  const canRestart = questions === 0 && free < 2;
  const differentGroup = draft && draft.groupId !== (group?.id ?? null);
  const newerAgreement = draft && draft.expectedRevision !== (group?.revision ?? 0);
  const currentIds = group?.cards.map((card) => card.id) ?? [cardId];
  const differentCards = draft && !sameCards(currentIds, draft.original.cardIds);
  const newerMessages = draft && draft.expectedMessages !== group?.messages.length;
  const revisions = selectedRevisions(draft?.cardIds ?? [], board, group);
  const changedCards = (draft?.cardIds ?? []).filter((id) => revisions[id] !== undefined && revisions[id] !== draft?.expectedCards?.[id]);
  const changed = Boolean(differentGroup || newerAgreement || newerMessages || changedCards.length);
  const locked = !ready || !canManage || busy || running || changed;
  const inactive = draft?.cardIds.some((id) => {
    const saved = group?.cards.find((card) => card.id === id);
    return saved ? !saved.active : !board.has(id);
  });
  const unchanged = draft && group && !group.stale && group.agreement === draft.agreement.trim() && sameCards(currentIds, draft.cardIds);
  const alreadySaved = (newerAgreement || differentGroup) && (draft?.remove ? !group : unchanged);
  const occupied = draft?.cardIds.some((id) => linkedElsewhere(board.get(id), group));
  const checkChanged = Boolean(group?.check && draft && !draft.remove && !sameCards(currentIds, draft.cardIds));
  const valid = draft && (draft.remove || (!checkChanged && !inactive && !occupied && (!unchanged || canRestart) && draft.agreement.trim() &&
    draft.agreement.length <= TEAM_AGREEMENT_LIMIT && draft.cardIds.length >= 2 && draft.cardIds.length <= TEAM_CARD_LIMIT &&
    draft.cardIds.includes(cardId) && !draft.cardIds.some((id) => hasRun(board.get(id)))));
  useLayoutEffect(() => {
    if (group && ready) onQuestions?.(group.id, questions);
  }, [group, questions, ready, onQuestions]);
  const summary = offline || state === 'offline' ? t('Offline') : state === 'loading' ? t('Wird geladen…')
    : state === 'unavailable' ? t('Nicht verfügbar') : changed ? t('Änderungen prüfen') : draft ? t('Entwurf') : group?.stale ? t('Absprache prüfen')
    : group && free <= 0 && !questions ? t('Verlauf voll')
    : group ? t('{0} {0|Karte|Karten}', group.cards.length) + (questions ? ` · ${t('{0} {0|offene Frage|offene Fragen}', questions)}` : '')
    : canManage ? t('Karten verbinden') : t('Keine Absprache');

  function edit(remove = false, previous?: Draft) {
    const original = { agreement: group?.agreement ?? '', cardIds: currentIds };
    const cardIds = remove ? [] : previous && !differentCards ? previous.cardIds : currentIds;
    setFailure('');
    setDraft({ groupId: group?.id ?? null, expectedRevision: group?.revision ?? 0,
      cardIds, original, expectedCards: selectedRevisions(cardIds, board, group, previous, true), expectedMessages: group?.messages.length,
      agreement: remove ? '' : previous && previous.agreement !== previous.original.agreement ? previous.agreement : original.agreement,
      ...(remove ? { remove: true } : {}) });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || !valid || locked || writing.current) return;
    writing.current = true;
    const request = ++generation.current;
    setBusy(true); setFailure('');
    try {
      const { original, expectedCards, expectedMessages, ...changes } = draft;
      const next = checkedSnapshot(await window.studio.saveTeamCoordination({
        ...target, ...changes, agreement: draft.agreement.trim(),
        ...(expectedMessages === undefined ? {} : { expectedMessages }),
        ...(!draft.remove && expectedCards && draft.cardIds.every((id) => expectedCards[id] !== undefined) ? { expectedCards } : {}),
      }), target);
      if (request !== generation.current) return;
      setSnapshot(next); setDraft(null); setState('ready');
      onSaved?.();
    } catch (reason) {
      if (request !== generation.current) return;
      if (denied(reason)) {
        setSnapshot(null); setDraft(null); setState('unavailable'); onAccessDenied?.(); return;
      }
      if (disconnected(reason)) setState('offline');
      else { setState('loading'); setRetry((value) => value + 1); }
      const detail = failureText(reason);
      setFailure(disconnected(reason) ? 'Bestätigung fehlt. Prüfe nach dem Verbinden, ob deine Änderung angekommen ist.'
        : /vertrauliche Angaben|sensitive content/.test(detail) ? 'Entferne vertrauliche Angaben vor dem Teilen.'
        : detail.includes(TEAM_BASE_GROUPED) ? 'Eine der Karten hat eine eigene Basis. In einer Absprache starten alle Karten vom selben Stand.'
        : /Agent arbeitet noch|locked by an active run/.test(detail) ? 'Warte auf das Ende der beteiligten Agentenläufe.'
        : 'Änderung nicht bestätigt. Prüfe den Teamstand und ob eine Karte schon zu einer anderen Absprache gehört.');
    } finally { writing.current = false; setBusy(false); }
  }

  if (discussion) {
    if (!ready || !group) return null;
    return <details className="team-coordination team-discussion-coordination">
      <summary><ChevronRight size={14} aria-hidden="true" /><MessagesSquare size={16} aria-hidden="true" />
        {agent('heading')} <span>{language === 'de' ? summary : group.stale ? agent('stale') : agent('unresolved') + ' · ' + questions}</span>
      </summary>
      <div className="team-coordination-content">
        <p>{agent(group.stale ? 'stale' : 'readOnly')}</p>
        <CoordinationHistory group={group} board={board} pending={pending} ready={false}
          discussion={snapshot?.canManage ? discussion : undefined} />
        {questions > 0 && !group.stale && <p>{agent('receipt')}</p>}
        {questions > 0 && !group.stale && discussion.onAsk &&
          <button type="button" className="text-button" onClick={() => discussion.onAsk?.(cardId)}>
            {agent('generalHelp')}</button>}
      </div>
    </details>;
  }

  return <details className="team-coordination" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary><ChevronRight size={14} aria-hidden="true" /><MessagesSquare size={16} aria-hidden="true" />{t('Team-Memory')}
      <span role="status">{summary}</span></summary>
    <div className="team-coordination-content">
      {!ready && state !== 'loading' && <p role="status">{state === 'unavailable'
        ? t('Team-Memory ist für diese Karte nicht verfügbar. Prüfe den Teamzugang und die Serverversion.')
        : draft && !draft.remove ? t('Offline. Dein Entwurf bleibt hier, bis du ihn bestätigst oder die Ansicht schließt.')
        : group ? t('Offline. Du siehst den letzten bestätigten Stand.') : t('Offline. Der Teamstand ist nicht erreichbar.')}{' '}
        {!offline && <button className="text-button" type="button" onClick={() => setRetry((value) => value + 1)}>{t('Erneut versuchen')}</button>}
      </p>}
      {group ? <>
        <div className="team-coordination-line"><strong>{t('Technische Absprache')}</strong>
          <time dateTime={group.updatedAt}>{displayTime(t, group.updatedAt)}</time></div>
        <p className="team-coordination-agreement">{shownText(t, group.agreement)}</p>
        {group.check && <p>{t(group.check.point ? 'Anschluss' : 'Feldprüfung')} · {t.rich('{0} mit {1}', <code>{group.check.mappingFile}</code>, <code>{group.check.recordsFile}</code>)}</p>}
        {group.stale && <p className="team-coordination-warning" role="status">{canManage
          ? t('Die Absprache ist veraltet. Prüfe die geänderten Karten und bestätige die Absprache erneut.')
          : t('Die Absprache ist veraltet. Ein Team-Admin muss die geänderten Karten prüfen und die Absprache erneut bestätigen.')}</p>}
        <ul className="team-coordination-members">{group.cards.map((card) => {
          const known = board.get(card.id);
          const actor = known?.memberRun?.actorName;
          return <li key={card.id}><span>{onOpenCard && ready && !draft && card.active && card.id !== cardId
            ? <button className="team-coordination-peer" type="button" onClick={() => onOpenCard(card.id)}
              aria-label={`${t('Karte „{0}“ öffnen', card.title)} · #${card.id.slice(0, 6)}`}>
              <span>{card.title}</span><ArrowUpRight size={14} aria-hidden="true" />
            </button>
            : shownTitle(t, card)} <small>#{card.id.slice(0, 6)}</small></span>
            <small>{card.changed && card.active && `${t('Geändert')} · `}{!card.active ? t('Nicht verfügbar') : ready && hasRun(known)
              ? <>{known?.localAgentId ? <><AgentIdentity agentId={known.localAgentId} /> · </> : actor ? `${actor} · ` : ''}{t('Agent läuft')}</>
              : card.id === cardId ? t('Diese Karte') : t('Verbunden')}</small>
          </li>;
        })}</ul>
      </> : ready && !draft ? <p>{canManage ? t('Verbinde Karten, deren Agenten eine gemeinsame Schnittstelle abstimmen sollen.')
        : t('Für diese Karte gibt es noch keine gemeinsame technische Absprache.')}</p> : null}
      {group && ready && !group.stale && free < 2 && !draft && <p className="team-coordination-warning" role="status">
        {questions ? (free <= 0 ? t('Es ist nur noch Platz für Antworten auf offene Fragen.')
          : t('Es bleibt Platz für einen Hinweis und die Antworten auf offene Fragen.'))
          : <>{free <= 0 ? t('Der Verlauf ist voll ({0} Nachrichten).', TEAM_HISTORY_LIMIT) : t('Es ist nur noch Platz für einen Hinweis.')}{' '}
            {canManage ? t('Über „Absprache bearbeiten“ kannst du einen neuen Verlauf beginnen.')
              : t('Ein Team-Admin kann einen neuen Verlauf beginnen.')}</>}
      </p>}
      {canManage && running && ready && <p role="status">{t('Die Absprache lässt sich nach Ende der beteiligten Läufe ändern.')}</p>}
      {canManage && !draft && ready && <div className="team-coordination-actions">
        <button type="button" className="secondary-button small" disabled={locked} onClick={() => edit()}>
          {group ? t('Absprache bearbeiten') : t('Karten verbinden')}
        </button>
        {group && <button type="button" className="text-button" disabled={locked} onClick={() => edit(true)}>{t('Gruppe trennen')}</button>}
      </div>}
      {canManage && draft && <form onSubmit={(event) => void submit(event)} className="team-coordination-editor">
        {draft.remove ? <p>{t('Für alle beteiligten Karten die Absprache und die zugehörigen Agentenmeldungen löschen?')}</p> : <>
          <fieldset disabled={busy || !ready || running}>
            <CardChoices board={board} cardId={cardId} group={group} draft={draft}
              onChange={(cardIds) => setDraft({ ...draft, cardIds, expectedCards: selectedRevisions(cardIds, board, group, draft) })} />
          </fieldset>
          {inactive && <p className="team-coordination-warning">{t('Wähle entfernte Karten vor dem Bestätigen ab.')}</p>}
          {occupied && <p className="team-coordination-warning">{t('Wähle Karten mit einer anderen Absprache ab.')}</p>}
          <label>{t('Technische Absprache')}
            <textarea rows={4} maxLength={TEAM_AGREEMENT_LIMIT} required value={draft.agreement} disabled={busy}
              onChange={(event) => setDraft({ ...draft, agreement: event.currentTarget.value })}
              placeholder={t('Wer übernimmt welche Aufgabe? Was müssen die Karten gemeinsam beachten?')} />
          </label>
          <p>{t('Mit deiner Bestätigung erhalten die beteiligten Agenten die Absprache und dürfen im Projekt Fragen, Antworten und Hinweise austauschen.')}</p>
          {checkChanged && <p role="alert">{t('Entferne zuerst die Feldprüfung unter Memory → Team-Memory → Team-Manager, bevor du andere Karten auswählst.')}</p>}
          {Boolean(group?.messages.length) && !changed && <p>{questions
            ? t('Ein neuer Verlauf beginnt. Bisherige Nachrichten und offene Fragen werden nicht übernommen.')
            : t('Ein neuer Verlauf beginnt. Bisherige Nachrichten werden nicht übernommen.')}</p>}
        </>}
        {changed && ready && <p className="team-coordination-warning" role="status">
          {alreadySaved ? t('Der aktuelle Teamstand entspricht bereits deiner Änderung.')
            : draft.remove ? t('Der Teamstand hat sich geändert. Prüfe ihn vor einer erneuten Trennung.')
            : differentGroup ? t('Diese Karte gehört jetzt zu einer anderen oder keiner Absprache. Kopiere bei Bedarf deinen Text, bevor du den Entwurf verwirfst.')
            : <>
              {newerAgreement && (differentCards
                ? t('Die Absprache hat sich geändert. Prüfe den Stand oben. Beim Fortsetzen übernimmst du die aktuelle Kartenauswahl und behältst deine Textänderungen.')
                : t('Die Absprache hat sich geändert. Prüfe den Stand oben. Deine Änderungen bleiben beim Fortsetzen erhalten.')) + ' '}
              {!newerAgreement && newerMessages && `${t('Es gibt neue Meldungen. Lies sie weiter unten, bevor du deinen Entwurf fortsetzt.')} `}
              {changedCards.length > 0 && t('{0} {1|wurde|wurden} geändert. Prüfe die {1|Karte|Karten} vor dem Fortsetzen.', changedCards.map(id =>
                t('„{0}“', board.get(id)?.title ?? group?.cards.find((card) => card.id === id)?.title ?? '#' + id.slice(0, 6))).join(', '), changedCards.length)}
            </>}
        </p>}
        <div className="team-coordination-actions">
          {changed && !alreadySaved && !differentGroup && !draft.remove &&
            <button type="button" className="secondary-button small" disabled={!ready || busy || running}
              onClick={() => edit(false, draft)}>{t('Entwurf fortsetzen')}</button>}
          {!alreadySaved && <button type="submit" className="secondary-button small" disabled={locked || !valid}>
            {busy ? t('Speichert…') : draft.remove ? t('Trennung bestätigen') : unchanged && canRestart ? t('Neuen Verlauf beginnen') : t('Absprache bestätigen')}
          </button>}
          <button type="button" className="text-button" disabled={busy} onClick={() => { setDraft(null); setFailure(''); }}>
            {alreadySaved ? t('Zum aktuellen Stand') : changed ? t('Entwurf verwerfen') : t('Abbrechen')}
          </button>
        </div>
      </form>}
      {failure && !changed && <p role="alert">{t(failure)}</p>}
      {open && ready && previewGate && expectedMemberId && !draft && <TeamHandoffPreview
        workspaceId={workspaceId} projectId={projectId} cardId={cardId} expectedMemberId={expectedMemberId}
        gate={previewGate} group={group} onOpenCard={onOpenCard} />}
      {group && <CoordinationHistory key={`${group.id}:${group.revision}`} group={group} board={board} pending={pending} ready={ready} />}
    </div>
  </details>;
}
