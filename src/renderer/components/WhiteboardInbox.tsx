import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Eye, EyeOff, Search, SquareArrowRight, SquareKanban, X } from 'lucide-react';
import type { ProjectSnapshot, WhiteboardSnapshot } from '../../shared/types';
import { whiteboardInbox, type WaitingCard } from '../../shared/whiteboard-inbox';
import { useWhiteboardInboxText } from './whiteboard-inbox-language';
import './whiteboard-inbox.css';

export const cardDragType = 'application/x-branchloom-whiteboard-card';
const PORTION = 100;
/** Fewer cards than this are found faster by looking. */
const SEARCH_FROM = 9;
/** From this width on, the tray and the canvas fit side by side. */
const SIDE_BY_SIDE = 860;
/** Below this width of the whole view the tray lies on the canvas, as in its styles. */
const OVER_CANVAS = 920;

const plain = (text: string) => text.toLocaleLowerCase('de-DE').normalize('NFKD').replace(/\p{M}/gu, '');

function remembered(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

/** What the tools and the open tray leave free of a canvas. Where the tray does not fit beside it, it lies on top. */
export function besideInbox(canvas: DOMRect | undefined): Pick<DOMRect, 'left' | 'top' | 'width' | 'height'> {
  if (!canvas) return { left: 0, top: 0, width: 0, height: 0 };
  const { left, top, right, width, height } = canvas;
  const start = Math.max(left, ...[...document.querySelectorAll('.sketch-tools, .wb-inbox:not([hidden])')].map(item => item.getBoundingClientRect().right || left));
  return right - start < 160 ? { left, top, width, height } : { left: start, top, width: right - start, height };
}

/** Which cards wait, and whether their tray is open. */
export function useWhiteboardInbox(snapshot: ProjectSnapshot, board: WhiteboardSnapshot, loaded: boolean, canvas: RefObject<HTMLElement | null>) {
  const projectId = snapshot.project.id;
  const { waiting, hidden } = useMemo(() => whiteboardInbox(projectId, snapshot.columns ?? [], snapshot.cards, board.nodes, board.hiddenCardIds, snapshot.references),
    [projectId, snapshot.columns, snapshot.cards, board.nodes, board.hiddenCardIds, snapshot.references]);
  return { projectId, waiting, hidden, ...useInboxTray(projectId, waiting.length > 0, loaded, canvas) };
}
export type Inbox = ReturnType<typeof useWhiteboardInbox>;

/** Opens the tray where cards wait and the canvas is wide enough. The person's own choice is kept per project on this device. */
export function useInboxTray(projectId: string, waits: boolean, loaded: boolean, canvas: RefObject<HTMLElement | null>) {
  const key = 'branchloom:whiteboard-inbox:v1:' + projectId;
  const [wide, setWide] = useState<boolean>();
  const [tight, setTight] = useState(false);
  const [visit, setVisit] = useState({ key: '', open: false, over: false });
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => setWide((canvas.current?.clientWidth ?? 0) >= SIDE_BY_SIDE), [key, loaded, canvas]);
  useLayoutEffect(() => {
    const view = canvas.current?.parentElement;
    if (!view || typeof ResizeObserver === 'undefined') return;
    const measure = () => setTight(view.clientWidth < OVER_CANVAS);
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    measure();
    return () => observer.disconnect();
  }, [key, loaded, canvas]);
  // Decided once per visit and together with the first drawing, so the canvas fits its boxes into the room that is left.
  // A card that arrives later raises the number and moves nothing on the screen.
  const at = loaded && wide !== undefined ? key : '';
  if (visit.key !== at) {
    const choice = at && remembered(key);
    setVisit({ key: at, open: !!at && !!wide && (choice ? choice === 'open' : waits), over: false });
  }
  // A chat beside the canvas takes the room the tray stood in. It then steps aside and comes back with the room, unless somebody opens it there.
  const open = visit.key === at && visit.open && (!tight || visit.over);
  function setOpen(next: boolean) {
    setVisit({ key: at, open: next, over: next && tight });
    try { localStorage.setItem(key, next ? 'open' : 'closed'); } catch { /* It then holds until the project is left. */ }
    if (!next) trigger.current?.focus({ preventScroll: true });
  }
  return { open, setOpen, trigger };
}

export function WhiteboardInboxButton({ inbox: { waiting, open, setOpen, trigger } }: { inbox: Inbox }) {
  const t = useWhiteboardInboxText();
  return <button ref={trigger} type="button" className="secondary-button wb-inbox-toggle" data-wb-inbox="toggle" aria-expanded={open} aria-controls="wb-inbox"
    onClick={() => setOpen(!open)}><SquareKanban size={16} aria-hidden="true" />{t.title}{waiting.length ? ' · ' + waiting.length : ''}</button>;
}

export function WhiteboardInbox({ inbox, team, blocked, busy, placed, onPlace, onHide, onOpenCard, children }: {
  inbox: Inbox; /** Hiding a card counts for everybody. */ team?: boolean;
  /** Why no card can be placed right now, or nothing. Unlike a short save, this shows. */ blocked: string; busy: boolean;
  /** Where the last card went. */ placed?: { id: string; title: string; where?: string } | null;
  onPlace: (cardId: string) => void; onHide: (cardIds: string[], hidden: boolean) => void; onOpenCard?: (cardId: string) => void;
  /** Gets the cards that match the search. */ children?: (found: WaitingCard[]) => ReactNode;
}) {
  const t = useWhiteboardInboxText(team);
  const { projectId, waiting, hidden, open, setOpen } = inbox;
  const [query, setQuery] = useState('');
  const [long, setLong] = useState(false);
  const [limit, setLimit] = useState(PORTION);
  const tray = useRef<HTMLElement>(null);
  const pressed = useRef<{ id: string; action: string; index: number } | null>(null);
  useEffect(() => { setQuery(''); setLong(false); setLimit(PORTION); pressed.current = null; }, [projectId]);
  // The field stays while the list gets shorter. Nothing jumps under the pointer.
  if (waiting.length >= SEARCH_FROM && !long) setLong(true);
  const words = plain(query.trim());
  const found = useMemo(() => words ? waiting.filter(card => plain(card.title + '\n' + card.columnName).includes(words)) : waiting, [waiting, words]);
  const shown = found.slice(0, limit);
  // It may be waiting again after an undo.
  const done = placed && !waiting.some(card => card.id === placed.id) ? placed : null;

  // The pressed button leaves together with its card. The next one takes its place, so a row of cards needs no searching.
  useEffect(() => {
    const last = pressed.current;
    if (!last || waiting.some(card => card.id === last.id)) return;
    pressed.current = null;
    if (document.activeElement !== document.body && !tray.current?.contains(document.activeElement)) return;
    const next = [...tray.current?.querySelectorAll<HTMLElement>(`.wb-inbox-list [data-wb-inbox="${last.action}"]`) ?? []];
    (next[Math.min(last.index, next.length - 1)] ?? tray.current?.querySelector<HTMLElement>('[data-wb-inbox="close"]'))?.focus({ preventScroll: true });
  }, [waiting]);
  useEffect(() => { if (!busy) pressed.current = null; }, [busy]);

  function press(card: WaitingCard, action: 'place' | 'hide', index: number) {
    if (busy) return;
    pressed.current = { id: card.id, action, index };
    if (action === 'place') onPlace(card.id); else onHide([card.id], true);
  }

  return <aside ref={tray} id="wb-inbox" className="wb-inbox" aria-label={t.title} hidden={!open} data-placed={done ? '' : undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault(); event.stopPropagation();
      if (query) setQuery(''); else setOpen(false);
    }}>
    <header><h3>{t.title}{waiting.length ? <span>{waiting.length}</span> : null}</h3>
      <button type="button" className="wb-inbox-icon" data-wb-inbox="close" title={t.close} aria-label={t.close} onClick={() => setOpen(false)}><X size={16} aria-hidden="true" /></button></header>
    <p className="wb-inbox-note" role="status">{blocked || (done ? t.placed(done.title, done.where) : waiting.length ? t.hint : '')}</p>
    {waiting.length > 0 && long ? <div className="wb-inbox-search">
      <Search size={15} aria-hidden="true" /><input type="search" value={query} aria-label={t.search} placeholder={t.searchFor} onChange={event => { setQuery(event.target.value); setLimit(PORTION); }} />
      {words && found.length > 1 ? <button type="button" className="text-button" data-wb-inbox="hide-all" disabled={busy} onClick={() => { onHide(found.map(card => card.id), true); setQuery(''); }}>{t.hideAll(found.length)}</button> : null}
    </div> : null}
    <div className="wb-inbox-scroll">
      {!waiting.length ? <div className="wb-inbox-empty"><strong>{t.empty}</strong><p>{t.emptyAbout}</p></div>
        : !found.length ? <p className="wb-inbox-empty">{t.none}</p>
          : <ul className="wb-inbox-list">{shown.map((card, index) => <li key={card.id} draggable={!blocked} onDragStart={event => {
            event.dataTransfer.setData(cardDragType, card.id); event.dataTransfer.effectAllowed = 'move';
          }}>
            <button type="button" className="wb-inbox-card" data-wb-inbox="open" title={t.open(card.title)} onClick={() => onOpenCard?.(card.id)}><strong>{card.title}</strong><small>{card.columnName}</small></button>
            <button type="button" className="wb-inbox-icon" data-wb-inbox="place" disabled={!!blocked} title={t.placeTip} aria-label={t.place(card.title)} onClick={() => press(card, 'place', index)}><SquareArrowRight size={16} aria-hidden="true" /></button>
            <button type="button" className="wb-inbox-icon" data-wb-inbox="hide" title={t.hideTip} aria-label={t.hide(card.title)} onClick={() => press(card, 'hide', index)}><EyeOff size={16} aria-hidden="true" /></button>
          </li>)}</ul>}
      {found.length > shown.length ? <button type="button" className="text-button" data-wb-inbox="more" onClick={() => setLimit(limit + PORTION)}>{t.more(found.length - shown.length)}</button> : null}
      {hidden.length ? <details className="wb-inbox-hidden"><summary>{t.hidden} · {hidden.length}</summary><p>{t.hiddenAbout}</p>
        <ul>{hidden.map(card => <li key={card.id}><span>{card.title}</span>
          <button type="button" className="wb-inbox-icon" data-wb-inbox="show" title={t.show} aria-label={t.showNamed(card.title)} onClick={() => { if (!busy) onHide([card.id], false); }}><Eye size={16} aria-hidden="true" /></button></li>)}</ul></details> : null}
    </div>
    {children?.(found)}
  </aside>;
}
