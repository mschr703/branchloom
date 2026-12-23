import { ArrowUpRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { TeamManagerReply } from '../../main/team-manager-replies';
import { openPlan } from '../../shared/card-change';
import { ARCHIVE_CHANGED } from '../../shared/team-card-archive';
import { TEAM_CHANGE_REASON, changeForCard, type ManagerCardChange, type TeamCardChange as CardChange, type TeamCardChangeDecision,
  type TeamCardChangeRequest } from '../../shared/team-card-change';
import { failureText } from '../failure-text';
import { languageLocale } from '../language';
import { shownFailure } from '../phrase-book';
import { CardChoices, PlanFields, WordingFields, usePlanNames } from './CardChangeFields';
import { useCardText } from './card-phrases-language';
import { cardChangeText } from './chat-card-change-language';
import { hostBlocksMove, TeamAgentMoveHint } from './TeamAgentMoveHint';
import { teamCardChangeText } from './team-card-change-language';
import type { ChangeBoard, TeamCardChangesView } from './use-team-card-changes';
import './chat-card-change.css';
import './team-card-change.css';

type BoardCard = ChangeBoard['cards'][number];
type Decision<T = TeamCardChangeDecision> = T extends unknown ? Omit<T, 'mutationId' | 'workspaceId' | 'projectId' | 'expectedMemberId'> : never;
interface Shared { changes: TeamCardChangesView; onOpenCard?: (cardId: string) => void; onSaved?: (item: TeamCardChangeRequest) => void }

/** Sends one decision. An attempt without an answer keeps its ID, so that it can never count twice. */
function useDecision({ scope, keep, reload, readBoard }: TeamCardChangesView, onSaved: Shared['onSaved']) {
  const [busy, setBusy] = useState(false), [failure, setFailure] = useState<unknown>();
  const last = useRef({ key: '', mutationId: '' }), sending = useRef(false), shown = useRef(true);
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
  const send = async (decision: Decision) => {
    if (sending.current) return;
    const key = JSON.stringify(decision);
    if (last.current.key !== key) last.current = { key, mutationId: crypto.randomUUID() };
    sending.current = true; setBusy(true); setFailure(undefined);
    try {
      const result = await window.studio.changeTeamCard({ ...scope, ...decision, mutationId: last.current.mutationId } as TeamCardChangeDecision);
      keep(result); onSaved?.(result.item); void readBoard();
    } catch (reason) {
      if (shown.current) setFailure(reason);
      // Someone else may have changed the card or decided in the meantime.
      await Promise.all([readBoard(), reload()]);
    } finally { sending.current = false; if (shown.current) setBusy(false); }
  };
  return { busy, failure, send };
}

function CardLine({ card, board, onOpenCard }: { card: { id: string; title: string; columnId?: string }; board?: ChangeBoard; onOpenCard?: Shared['onOpenCard'] }) {
  return <p className="chat-change-card">{onOpenCard
    ? <button type="button" className="text-button" onClick={() => onOpenCard(card.id)}>{card.title}<ArrowUpRight size={13} aria-hidden="true" /></button>
    : <strong>{card.title}</strong>}<span>{board?.columns.find(({ id }) => id === card.columnId)?.name}</span></p>;
}

/** What would change, for people who read it and for those who decide on it. */
function ChangeText({ change: { title, old, text, mark, plan }, card, board }: { change: CardChange; card?: BoardCard; board?: ChangeBoard }) {
  const t = teamCardChangeText.useText(), shared = cardChangeText.useText(), onCard = useCardText();
  const { board: label, column, day } = usePlanNames(board?.columns ?? []);
  const line = (name: string, value: string, before: string | undefined) => <li><span>{name}: <strong>{value}</strong></span>{card && <small>{shared('Bisher: {0}', before ?? '')}</small>}</li>;
  return <>
    {title !== undefined && <p className="team-change-title">{onCard('Neuer Titel')}: <strong>{title}</strong></p>}
    {old !== undefined && <div className="chat-change-old"><span>{shared('Bisher')}</span><blockquote>{old}</blockquote></div>}
    {text ? <div className="chat-change-old is-new"><span>{shared(old === undefined ? 'Wird ergänzt' : 'Neu')}</span><blockquote>{text}</blockquote></div>
      : old !== undefined && <p>{t('Diese Stelle entfällt.')}</p>}
    {mark && <p>{t(mark === 'info' ? 'Die Karte wird eine Information. Kein Agent kann sie dann starten.' : 'Die Karte wird wieder eine Aufgabe.')}</p>}
    {plan && <ul className="team-change-plan">
      {plan.columnId && line(label('column'), column(plan.columnId) || '–', column(card?.columnId))}
      {plan.due !== undefined && line(shared('Termin'), day(plan.due), day(card?.plannedDueDate))}
      {plan.priority && line(label('priority'), label(plan.priority), card && label(card.priority))}
    </ul>}
    {plan?.columnId && plan.columnId !== card?.columnId && board && <ColumnNote card={card} columnId={plan.columnId} board={board} />}
  </>;
}

const startsAgent = (board: ChangeBoard | undefined, columnId: string | undefined) => !!columnId && !!board?.columns.find(({ id }) => id === columnId)?.startsAgent;

function ColumnNote({ card, columnId, board }: { card?: BoardCard; columnId: string; board: ChangeBoard }) {
  const t = teamCardChangeText.useText(), column = board.columns.find(({ id }) => id === columnId);
  if (!column) return <p role="status">{t('Diese Spalte gibt es nicht mehr.')}</p>;
  if (!column.startsAgent) return null;
  // A fixed agent of the card takes the place of the one in the column.
  return <>{card && <TeamAgentMoveHint language={t.language} columns={board.columns} card={card} columnId={columnId} />}
    {!(card && hostBlocksMove(card, column)) && <p role="note">{t(card?.agent ? 'Beim Verschieben in diese Spalte startet ein Agent.'
      : 'Beim Verschieben in diese Spalte startet ihr Agent.')}</p>}</>;
}

function Refusal({ reason }: { reason: unknown }) {
  const t = cardChangeText.useText();
  // The card was read again already. Only a look at it can tell whether the change still fits.
  return reason === undefined ? null : <p role="alert">{failureText(reason) === ARCHIVE_CHANGED
    ? t('Die Änderung wurde nicht gespeichert. Sieh dir die Karte an und versuch es dann noch einmal.') : shownFailure(t.language, reason)}</p>;
}

function Proposal({ reply, proposed, changes, onOpenCard, onSaved }: Shared & { reply: TeamManagerReply; proposed: ManagerCardChange }) {
  const t = teamCardChangeText.useText(), shared = cardChangeText.useText(), onCard = useCardText();
  const { list, board, boardFailure, readBoard, watchBoard } = changes;
  const [draft, edit] = useState(proposed);
  const [chosen, choose] = useState(proposed.cardIds.length === 1 ? proposed.cardIds[0] : undefined);
  // The question is what the person wrote in front of everyone. The answer may hold text from a description.
  const [reason, setReason] = useState(reply.question.trim().slice(0, TEAM_CHANGE_REASON).replace(/[\ud800-\udbff]$/u, ''));
  const { busy, failure, send } = useDecision(changes, onSaved);
  useEffect(() => watchBoard(), [watchBoard]);

  if (!board) return boardFailure === undefined ? <p role="status">{t('Karte wird geladen …')}</p>
    : <p role="alert">{shownFailure(t.language, boardFailure)} <button type="button" className="text-button" onClick={() => void readBoard()}>{t('Erneut laden')}</button></p>;
  const cards = proposed.cardIds.flatMap(id => board.cards.find(card => card.id === id) ?? []), card = cards.find(({ id }) => id === chosen);
  if (!cards.length || chosen && !card) return <p role="status">{shared('Diese Karte ist nicht mehr auf dem Board.')}</p>;

  const may = !!list?.mayPropose || !!list?.mayDecide;
  const choices = cards.length > 1 && <CardChoices chosen={chosen} disabled={busy} onChoose={choose} cards={cards.map(({ id, title, columnId }) => ({ id, title,
    place: `${board.columns.find(column => column.id === columnId)?.name ?? ''} · #${id.slice(0, 8)}` }))} />;
  if (!card) return may ? choices || null : <>{cards.map(item => <CardLine key={item.id} card={item} board={board} onOpenCard={onOpenCard} />)}
    <ChangeText change={changeForCard(cards[0]!.id, proposed)} board={board} /><p role="note">{t('Zum Einreichen fehlt dir das Planungsrecht.')}</p></>;

  const title = draft.title?.trim(), plan = draft.plan && openPlan(card, draft.plan);
  const change = changeForCard(card.id, { ...draft, body: draft.body.trim(), title: title && title !== card.title ? title : undefined, plan });
  const same = !change.mark && !change.plan && change.title === undefined && change.text === undefined;
  const applies = !!list?.mayDecide && (list.mayRead || change.text === undefined);
  const gone = !!plan?.columnId && !board.columns.some(({ id }) => id === plan.columnId);
  const submit = () => {
    const proposal = { replyId: reply.id, change, reason: reason.trim(), expectedRevision: card.revision };
    void send(applies ? { action: 'apply', ...proposal, expectedAutoStart: startsAgent(board, plan?.columnId) } : { action: 'submit', ...proposal });
  };
  const line = <CardLine card={card} board={board} onOpenCard={onOpenCard} />;
  if (!may) return <>{choices}{line}<ChangeText change={change} card={card} board={board} /><p role="note">{t('Zum Einreichen fehlt dir das Planungsrecht.')}</p></>;
  return <>{choices}{line}
    {draft.unplaced && <p role="note">{shared('Die alte Stelle war auf der Karte nicht eindeutig zu finden. Der neue Text kommt ans Ende.')}</p>}
    {draft.plan ? <PlanFields card={card} plan={draft.plan} columns={board.columns} disabled={busy} onEdit={next => edit({ ...draft, plan: next })} />
      : draft.mark ? <ChangeText change={change} />
      : <WordingFields title={draft.title} old={draft.old} text={proposed.body || draft.old ? draft.body : undefined} disabled={busy}
        onTitle={next => edit({ ...draft, title: next })} onText={body => edit({ ...draft, body })} />}
    {plan?.columnId && <ColumnNote card={card} columnId={plan.columnId} board={board} />}
    {draft.later && <p role="note">{shared('Spalte, Termin und Priorität bleiben dabei, wie sie sind. Sag dem Manager danach noch einmal, was sich daran ändern soll.')}</p>}
    <label>{onCard('Warum ändert sich der Auftrag?')}<textarea rows={2} value={reason} maxLength={TEAM_CHANGE_REASON} disabled={busy} onChange={event => setReason(event.target.value)} />
      <small>{t('Den Grund sehen alle im Projekt.')}</small></label>
    {same && <p role="status">{t('Das steht schon so auf der Karte.')}</p>}
    <Refusal reason={failure} />
    <div className="chat-change-actions"><button type="button" className="secondary-button" disabled={busy || same || gone || !reason.trim()} onClick={submit}>
      {applies ? shared('Änderung übernehmen') : t('Änderung einreichen')}</button></div>
    {!applies && <p className="team-change-hint">{t('Ein Projekt-Admin entscheidet darüber. Bis dahin bleibt die Karte, wie sie ist.')}</p>}
  </>;
}

/** One submitted change. Admins decide on exactly what stands here. */
export function TeamCardChangeRequestView({ item, changes, named, onOpenCard, onSaved }: Shared & { item: TeamCardChangeRequest;
  /** The list around it already names the card, the person and the time. */ named?: boolean }) {
  const t = teamCardChangeText.useText(), onCard = useCardText();
  const { list, board, watchBoard } = changes, { change } = item, launch = changes.launches?.[item.id];
  const [reason, setReason] = useState<string>();
  const { busy, failure, send } = useDecision(changes, onSaved);
  const pending = item.status === 'pending';
  useEffect(() => pending ? watchBoard() : undefined, [pending, watchBoard]);

  const card = board?.cards.find(({ id }) => id === item.cardId);
  const line = !named && <CardLine card={card ?? { id: item.cardId, title: item.cardTitle }} board={board} onOpenCard={onOpenCard} />;
  if (!pending) return <>{line}<p role="status">{item.status === 'accepted' ? t('Angenommen von {0}.', item.decidedByName ?? '')
    : t('Abgelehnt von {0}: {1}', item.decidedByName ?? '', item.decisionReason ?? '')}</p>
    {launch && <p role="status">{t(launch.state === 'failed' ? 'Der Agent dieser Spalte ist nicht gestartet. Öffne die Karte, um ihn zu starten.' : 'Der Agent dieser Spalte startet gerade.')}</p>}</>;

  const decides = !!list?.mayDecide && change !== null, accepts = decides && (list!.mayRead || change.text === undefined);
  const columnId = change?.plan?.columnId, gone = !!columnId && !!board && !board.columns.some(({ id }) => id === columnId);
  const accept = () => card && void send({ action: 'accept', requestId: item.id, expectedRevision: card.revision,
    // A column in which the card is already starts nobody.
    expectedAutoStart: columnId !== card.columnId && startsAgent(board, columnId) });
  return <>{line}
    {change ? <ChangeText change={change} card={card} board={board} />
      : <p>{t('Die Änderung stammt aus einer Kartenbeschreibung. Lesen dürfen sie nur Mitglieder, die hier Agenten starten dürfen.')}</p>}
    {!named && <p className="team-change-hint">{t('Vorgeschlagen von {0}', item.authorName)} · <time dateTime={item.createdAt}>{new Date(item.createdAt)
      .toLocaleString(languageLocale(t.language), { dateStyle: 'short', timeStyle: 'short' })}</time></p>}
    <p>{t('Grund: {0}', item.reason)}</p>
    {!decides ? <p role="status">{t('Wartet auf einen Projekt-Admin.')}</p>
      : !accepts && <p role="note">{t('Annehmen kann das nur ein Projekt-Admin, der Kartenbeschreibungen lesen darf.')}</p>}
    <Refusal reason={failure} />
    {decides && (reason === undefined ? <div className="chat-change-actions">
      {accepts && <button type="button" className="secondary-button" disabled={busy || !card || gone} onClick={accept}>{t('Annehmen')}</button>}
      <button type="button" className="text-button" disabled={busy} onClick={() => setReason('')}>{t('Ablehnen')}</button></div>
      : <><label>{t('Warum lehnst du ab?')}<textarea rows={2} autoFocus value={reason} maxLength={TEAM_CHANGE_REASON} disabled={busy} onChange={event => setReason(event.target.value)} />
        <small>{t('Den Grund sehen alle im Projekt.')}</small></label>
        <div className="chat-change-actions"><button type="button" className="secondary-button" disabled={busy || !reason.trim()}
          onClick={() => void send({ action: 'reject', requestId: item.id, reason: reason.trim() })}>{t('Ablehnen')}</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => setReason(undefined)}>{onCard('Abbrechen')}</button></div></>)}
  </>;
}

/** Below an answer of the team manager: the change it proposes and what people decided about it. */
export function TeamCardChange({ reply, changes, newest, onOpenCard, onChanged }: { reply: TeamManagerReply; changes: TeamCardChangesView; newest: boolean;
  onOpenCard?: Shared['onOpenCard']; onChanged?: () => unknown }) {
  const t = teamCardChangeText.useText();
  const [arrived] = useState(newest), [open, setOpen] = useState<boolean>();
  const { list, failure } = changes, proposed = reply.change;
  if (!proposed) return null;
  if (!list) return failure === undefined ? null : <p className="team-card-change" role="alert">{t('Die Vorschläge sind gerade nicht erreichbar.')} {shownFailure(t.language, failure)}</p>;
  const items = list.items.filter(item => item.replyId === reply.id);
  const onSaved = ({ status }: TeamCardChangeRequest) => { setOpen(false); if (status === 'accepted') void onChanged?.(); };
  const offered = items.every(item => item.status === 'rejected'), shown = open ?? (arrived && !items.length);
  return <section className="team-card-change" aria-label={t('Vorgeschlagene Änderung')}>
    {items.map(item => <TeamCardChangeRequestView key={item.id} item={item} changes={changes} onOpenCard={onOpenCard} onSaved={onSaved} />)}
    {offered && (shown ? <Proposal reply={reply} proposed={proposed} changes={changes} onOpenCard={onOpenCard} onSaved={onSaved} />
      : <button type="button" className="team-manager-ask-link" onClick={() => setOpen(true)}>{t('Änderung ansehen')}</button>)}
  </section>;
}
