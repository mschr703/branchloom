import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bot, LayoutList } from 'lucide-react';
import { cardPlaceChanges, MAX_PLACE_WISH, MAX_SUGGESTED_CARDS, type CardPlacesReply } from '../../shared/whiteboard-card-places';
import type { WaitingCard } from '../../shared/whiteboard-inbox';
import type { WhiteboardFreeLine, WhiteboardNode, WhiteboardSnapshot } from '../../shared/types';
import { failureText } from '../failure-text';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import type { DrawAreas, ProposedLook } from '../whiteboard-proposal-parts';
import { useWorkspaceText } from '../workspace-language';
import { useWhiteboardProposal } from './WhiteboardProposal';
import { useWhiteboardRecipient } from './WhiteboardRecipient';
import { createWhiteboardSectionNodes } from './WhiteboardSectionLayer';
import { useWhiteboardPlacesText } from './whiteboard-places-language';
import { useWhiteboardPhrases } from './whiteboard-phrases-language';
import './whiteboard-places.css';

const nobody: ReadonlyMap<string, string> = new Map();

export interface PlacesBoard {
  boardId: string | null; whole: WhiteboardSnapshot & { lines?: readonly WhiteboardFreeLine[] }; board: WhiteboardSnapshot;
  waiting: readonly WaitingCard[]; titleOf: (node: WhiteboardNode) => string;
}

/** A suggestion for the waiting cards. It lives beside the tray, because the tray closes while the canvas shows the suggestion. */
export function useSuggestedPlaces({ scope, boardId, whole, board, waiting, titleOf, request: send, refused, look: draw, drawAreas }: PlacesBoard & {
  /** The project and whoever asks. A question ends with it. */
  scope: string;
  /** Missing while nobody can answer. */
  request?: (cardIds: string[], wish: string) => Promise<CardPlacesReply>;
  /** The sentence for a question that was refused because somebody else would answer now. */
  refused: (message: string) => string | undefined;
  /** A card looks as it will look afterwards. Its column says where it stands on the Kanban board. */
  look: (values: Parameters<ProposedLook>[0], column?: string) => ReturnType<ProposedLook>; drawAreas: DrawAreas;
}) {
  const text = useWhiteboardPlacesText();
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
  }, [scope]);

  const cards = useMemo(() => new Map(waiting.map(card => [card.id, card])), [waiting]);
  const look = useCallback<ProposedLook>(values => draw(values, cards.get(values.cardId ?? '')?.columnName), [draw, cards]);
  const review = useWhiteboardProposal(scope + '|' + (boardId ?? ''), useMemo(() => ({ nodes: board.nodes, edges: board.edges, whole, boardId, cards }), [board, whole, boardId, cards]),
    titleOf, look, drawAreas);

  async function ask(chosen: readonly WaitingCard[]) {
    if (busy || !send || !chosen.length) return;
    const at = ++request.current;
    setBusy(true); setError(''); setNote(''); setAnswer(null);
    try {
      const reply = await send(chosen.slice(0, MAX_SUGGESTED_CARDS).map(card => card.id), wish.trim());
      if (request.current !== at) return;
      if (reply.groups.length) setAnswer(reply);
      else setNote([text.nothing, ...reply.withheld ? [`${text.withheld}: ${reply.withheld}`] : []].join(' '));
    } catch (reason) {
      const message = failureText(reason);
      if (request.current === at) setError(refused(message) ?? message);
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
  return { ready: !!send, open, setOpen, wish, setWish, busy, error, note, answer, review, reasons, notes: notes || undefined, ask, show, close, saved };
}
type Places = ReturnType<typeof useSuggestedPlaces>;

/** Columns and areas of a proposal, drawn like the saved ones. */
export function useProposedAreas(): DrawAreas {
  const tx = useWorkspaceText(), t = useWhiteboardPhrases();
  return useCallback((sections, nodes) => createWhiteboardSectionNodes({ sections, nodes, selectedSectionId: null, disabled: true,
    columnLabel: tx('Spalte'), t, onResize: () => undefined }), [t, tx]);
}

/** The person's own Whiteboard asks the workflow agent on this device. */
export function useWhiteboardPlaces({ projectId, ...board }: PlacesBoard & { projectId: string }) {
  const tx = useWorkspaceText(), t = useWhiteboardPhrases();
  const recipient = useWhiteboardRecipient(false), recipientKey = recipient.key;
  const places = useSuggestedPlaces({ ...board, scope: projectId, refused: recipient.refused,
    request: recipientKey ? (cardIds, wish) => window.studio.suggestCardPlaces({ projectId, cardIds, wish, recipientKey }) : undefined,
    look: useCallback(({ title, inColumn }, column) => ({ className: 'wb-node wb-node-card wb-shape-card wb-node-linked' + (inColumn ? ' wb-column-member' : ''),
      data: { label: <div className="wb-node-content"><span className="wb-node-kind"><LayoutList size={13} aria-hidden="true" />{tx('Entwurf')}</span><strong>{title}</strong>
        <small>{t('Board')} · {column}</small></div> } }), [t, tx]),
    drawAreas: useProposedAreas() });
  return { ...places, recipient };
}

/** A new answer opens by itself while the canvas is free. Otherwise it waits in the tray and interrupts nothing. */
export function useArrivingPlaces({ answer, show }: Pick<Places, 'answer' | 'show'>, free: boolean) {
  useEffect(() => { if (answer && free) show(); }, [answer]);
}

export function WhiteboardPlaces({ places, cards, team, provider, blocked, children }: {
  places: Places; /** Those the tray lists right now, the newest first. */ cards: readonly WaitingCard[];
  team?: boolean; /** The company that receives the question of a team member. */ provider?: string; blocked: boolean; /** Who answers. */ children: ReactNode;
}) {
  const t = useWhiteboardPlacesText(), language = useUiLanguage();
  const { open, busy, answer, error, note, wish } = places;
  const count = Math.min(cards.length, MAX_SUGGESTED_CARDS);
  if (!count && !busy && !answer && !error && !note) return null;
  return <div className="wb-places">
    <button type="button" className="secondary-button" aria-expanded={open} onClick={() => places.setOpen(!open)}><Bot size={16} aria-hidden="true" />{busy && !open ? t.busy : t.title}</button>
    {open && <div className="wb-places-form">
      <label>{t.wish}<textarea rows={2} maxLength={MAX_PLACE_WISH} value={wish} placeholder={t.example} disabled={busy} onChange={event => places.setWish(event.target.value)} /></label>
      {children}
      <small>{team ? provider && t.sentTeam.replace('{provider}', provider) : t.sent}{cards.length > count ? ' ' + t.most : ''}</small>
      <button type="button" className="primary-button" disabled={busy || !places.ready || !count} onClick={() => void places.ask(cards)}>{busy ? t.busy : t.ask + ' · ' + count}</button>
    </div>}
    {error ? <p role="alert">{shownFailure(language, error)}</p> : null}
    {answer ? <p role="status">{t.ready} <button type="button" className="text-button" disabled={blocked} onClick={places.show}>{t.view}</button></p>
      : note ? <p role="status">{note}</p> : null}
  </div>;
}
