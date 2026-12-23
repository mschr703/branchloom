import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, LayoutList } from 'lucide-react';
import { cardPlaceChanges, MAX_PLACE_WISH, MAX_SUGGESTED_CARDS, type CardPlacesReply } from '../../shared/whiteboard-card-places';
import type { WaitingCard } from '../../shared/whiteboard-inbox';
import type { ProjectSnapshot, WhiteboardFreeLine, WhiteboardNode, WhiteboardSnapshot } from '../../shared/types';
import { failureText } from '../failure-text';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import type { DrawAreas, ProposedLook } from '../whiteboard-proposal-parts';
import { useWorkspaceText } from '../workspace-language';
import { useWhiteboardProposal } from './WhiteboardProposal';
import { useWhiteboardRecipient, WhiteboardRecipient } from './WhiteboardRecipient';
import { createWhiteboardSectionNodes } from './WhiteboardSectionLayer';
import { useWhiteboardPlacesText } from './whiteboard-places-language';
import { useWhiteboardPhrases } from './whiteboard-phrases-language';
import './whiteboard-places.css';

const nobody: ReadonlyMap<string, string> = new Map();

/** A suggestion for the waiting cards. It lives beside the tray, because the tray closes while the canvas shows the suggestion. */
export function useWhiteboardPlaces({ projectId, boardId, whole, board, waiting, titleOf }: {
  projectId: string; boardId: string | null; whole: WhiteboardSnapshot & { lines?: readonly WhiteboardFreeLine[] }; board: WhiteboardSnapshot;
  waiting: readonly WaitingCard[]; titleOf: (node: WhiteboardNode) => string;
}) {
  const text = useWhiteboardPlacesText(), tx = useWorkspaceText(), t = useWhiteboardPhrases();
  const recipient = useWhiteboardRecipient(false);
  const [open, setOpen] = useState(false);
  const [wish, setWish] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [answer, setAnswer] = useState<CardPlacesReply | null>(null);
  const [reasons, setReasons] = useState(nobody);
  const [left, setLeft] = useState(0);
  const request = useRef(0);
  useEffect(() => {
    request.current++;
    setOpen(false); setWish(''); setBusy(false); setError(''); setNote(''); setAnswer(null);
  }, [projectId]);

  const cards = useMemo(() => new Map(waiting.map(card => [card.id, card])), [waiting]);
  // A card looks as it will look afterwards. Its column says where it stands on the Kanban board.
  const look = useCallback<ProposedLook>(({ title, cardId }) => ({ className: 'wb-node wb-node-card wb-shape-card wb-node-linked',
    data: { label: <div className="wb-node-content"><span className="wb-node-kind"><LayoutList size={13} aria-hidden="true" />{tx('Entwurf')}</span><strong>{title}</strong>
      <small>{t('Board')} · {cards.get(cardId ?? '')?.columnName}</small></div> } }), [cards, t, tx]);
  const drawAreas = useCallback<DrawAreas>((sections, nodes) => createWhiteboardSectionNodes({ sections, nodes, selectedSectionId: null, disabled: true,
    columnLabel: tx('Spalte'), t, onResize: () => undefined }), [t, tx]);
  const review = useWhiteboardProposal(projectId + '|' + (boardId ?? ''), useMemo(() => ({ nodes: board.nodes, edges: board.edges, whole, boardId, cards }), [board, whole, boardId, cards]),
    titleOf, look, drawAreas);

  async function ask(chosen: readonly WaitingCard[]) {
    if (busy || !recipient.key || !chosen.length) return;
    const at = ++request.current;
    setBusy(true); setError(''); setNote(''); setAnswer(null);
    try {
      const reply = await window.studio.suggestCardPlaces({ projectId, cardIds: chosen.slice(0, MAX_SUGGESTED_CARDS).map(card => card.id), wish: wish.trim(), recipientKey: recipient.key });
      if (request.current !== at) return;
      if (reply.groups.length) setAnswer(reply);
      else setNote([text.nothing, ...reply.withheld ? [`${text.withheld}: ${reply.withheld}`] : []].join(' '));
    } catch (reason) {
      const message = failureText(reason);
      if (request.current === at) setError(recipient.refused(message) ?? message);
    } finally { if (request.current === at) setBusy(false); }
  }

  /** The free places come from the board as it is now, not as it was when the question was asked. */
  function show() {
    if (!answer) return;
    const changes = cardPlaceChanges(answer.groups, whole, boardId, cards);
    const boxes = changes.filter(change => change.kind === 'create-node');
    if (!boxes.length) { setAnswer(null); setNote(text.settled); return; }
    const into = new Map(boxes.map(change => [change.cardId, change.sectionId ?? change.boardId ?? '']));
    setReasons(new Map(answer.groups.flatMap(group => group.cardIds.flatMap(id => into.has(id) ? [[into.get(id)!, group.reason] as const] : [])).reverse()));
    setLeft(answer.asked - boxes.length);
    review.offer(changes);
  }
  function close() { review.discard(); setAnswer(null); }
  /** What is saved needs no second look at the question. */
  function saved() { close(); setOpen(false); setWish(''); }

  const notes = answer && [...left > 0 ? [`${text.open}: ${left}`] : [], ...answer.withheld ? [`${text.withheld}: ${answer.withheld}`] : []].join('. ');
  return { recipient, open, setOpen, wish, setWish, busy, error, note, answer, review, reasons, notes: notes || undefined, ask, show, close, saved };
}
type Places = ReturnType<typeof useWhiteboardPlaces>;

/** A new answer opens by itself while the canvas is free. Otherwise it waits in the tray and interrupts nothing. */
export function useArrivingPlaces({ answer, show }: Places, free: boolean) {
  useEffect(() => { if (answer && free) show(); }, [answer]);
}

export function WhiteboardPlaces({ places, cards, agents, blocked, onOpenAgents }: {
  places: Places; /** Those the tray lists right now, the newest first. */ cards: readonly WaitingCard[];
  agents: ProjectSnapshot['agents']; blocked: boolean; onOpenAgents?: () => void;
}) {
  const t = useWhiteboardPlacesText(), language = useUiLanguage();
  const { open, busy, answer, error, note, wish, recipient } = places;
  const count = Math.min(cards.length, MAX_SUGGESTED_CARDS);
  if (!count && !busy && !answer && !error && !note) return null;
  return <div className="wb-places">
    <button type="button" className="secondary-button" aria-expanded={open} onClick={() => places.setOpen(!open)}><Bot size={16} aria-hidden="true" />{busy && !open ? t.busy : t.title}</button>
    {open && <div className="wb-places-form">
      <label>{t.wish}<textarea rows={2} maxLength={MAX_PLACE_WISH} value={wish} placeholder={t.example} disabled={busy} onChange={event => places.setWish(event.target.value)} /></label>
      <WhiteboardRecipient state={recipient} agents={agents} disabled={busy} onOpenAgents={onOpenAgents} />
      <small>{t.sent}{cards.length > count ? ' ' + t.most : ''}</small>
      <button type="button" className="primary-button" disabled={busy || !recipient.key || !count} onClick={() => void places.ask(cards)}>{busy ? t.busy : t.ask + ' · ' + count}</button>
    </div>}
    {error ? <p role="alert">{shownFailure(language, error)}</p> : null}
    {answer ? <p role="status">{t.ready} <button type="button" className="text-button" disabled={blocked} onClick={places.show}>{t.view}</button></p>
      : note ? <p role="status">{note}</p> : null}
  </div>;
}
