import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Archive, ArrowDown, ArrowUp, Clock3, MoreHorizontal, Trash2 } from 'lucide-react';
import { trashActionLabel } from './CardTrash';
import { archiveLabels } from './team-archive-language';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { TeamBoardChange } from '../../shared/team-board-change';
import type { LanguagePreference } from '../language';
import { boardLabels } from '../board-language';
import { cardWaitsText } from './card-waits-language';
import { ShortcutKeys } from './ShortcutKeys';
import { TeamReferenceButton, useTeamReferences } from './TeamCardReferences';

type Card = CollaborativeTeamBoard['cards'][number];
type Direction = 'up' | 'down';
/** Every entry together with a small gap. */
const MENU_HEIGHT = 313;

export function useTeamBoardPositions({ workspaceId, projectId, memberId, enabled, reload, language }: {
  workspaceId: string; projectId: string; memberId: string | null;
  enabled: boolean; reload: () => Promise<void>; language: LanguagePreference;
}) {
  const t = boardLabels(language);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [movedIds, setMovedIds] = useState<string[]>([]);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  useEffect(() => {
    if (!notice || notice.error) return;
    const handle = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(handle);
  }, [notice]);
  useEffect(() => { setNotice(null); }, [memberId, enabled]);

  async function submit(action: TeamBoardChange['action'], cards: Card[], columnId: string) {
    if (!enabled || sending.current || !memberId) return false;
    sending.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await window.studio.changeTeamBoard({ workspaceId, projectId, expectedMemberId: memberId,
        action, columnId, mutationId: crypto.randomUUID(),
        cards: cards.map(c => ({ cardId: c.id, from: c.columnId, revision: c.revision })) });
      setMovedIds(cards.map(card => card.id));
      return true;
    } catch (reason) {
      if (action !== 'move') {
        const message = reason instanceof Error ? reason.message : String(reason);
        const text = message.includes('changed') ? t('teamMoveStale')
          : message.includes('Coordinator is unavailable') ? t('teamMoveUnknown')
          : message.includes('Pause the queue') ? t('teamMoveBusy') : t('reorderFailed', cards[0]!.title);
        setNotice({ text, error: true });
      }
      return false;
    } finally {
      try { await reload(); } catch { /* The board owns the offline state. */ }
      sending.current = false;
      setBusy(false);
    }
  }
  async function reorder(card: Card, neighbor: Card, direction: Direction, columnName: string) {
    if (await submit(direction, [card, neighbor], card.columnId))
      setNotice({ text: t('reordered', card.title, columnName, t(direction)), error: false });
  }
  const feedback = notice && <p className={notice.error ? 'inline-error' : 'sr-only'}
    role={notice.error ? 'alert' : 'status'}>{notice.text}{notice.error && <>{' '}
    <button type="button" className="text-button" onClick={() => setNotice(null)}>{t('closeNotice')}</button></>}</p>;
  return { busy, reorder, feedback, movedIds, move: (cards: Card[], id: string) => submit('move', cards, id) };
}

/** The same menu on the board, in the table and in the card. Without the right to decide, it sends a suggestion instead. */
export function TeamCardActions({ card, previous, next, move, archive, trash, waits, propose, locked, reorder, language }: {
  card: Card; previous?: Card; next?: Card; language: LanguagePreference;
  archive?: () => void; trash?: () => void; propose?: boolean; move?: () => void;
  /** Opens what the card waits for. */
  waits?: () => void;
  /** Why archiving and deleting have to wait. The reason stays readable in the menu. */
  locked?: string; reorder?: (other: Card, direction: Direction) => void;
}) {
  const t = boardLabels(language);
  const [position, setPosition] = useState<{ top?: number; bottom?: number; left: number; maxHeight: number } | null>(null);
  // Inside an open card only its own dialog accepts input.
  const [host, setHost] = useState<Element>();
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = 'team-actions-' + card.id;
  const close = () => { setPosition(null); anchor.current?.focus({ preventScroll: true }); };
  useEffect(() => {
    if (!position) return;
    panel.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true });
    const outside = (e: Event) => {
      if (!panel.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) setPosition(null);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    window.addEventListener('resize', outside);
    document.addEventListener('scroll', outside, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      window.removeEventListener('resize', outside);
      document.removeEventListener('scroll', outside, true);
    };
  }, [position]);
  const references = useTeamReferences();
  if (!move && !archive && !trash && !waits && !previous && !next && !references?.canChange) return null;
  return <>
    <button ref={anchor} type="button" className="card-quick-trigger" aria-label={t('quick', card.title)}
      aria-controls={position ? id : undefined} aria-expanded={!!position}
      onKeyDown={event => { if (event.key === 'Escape') close(); }}
      onClick={event => {
        if (position) return close();
        const rect = event.currentTarget.getBoundingClientRect();
        setHost(event.currentTarget.closest('dialog') ?? document.body);
        const below = window.innerHeight - rect.bottom, down = below >= MENU_HEIGHT || below >= rect.top;
        setPosition({ left: Math.max(8, Math.min(rect.right - 220, window.innerWidth - 228)), maxHeight: Math.min(MENU_HEIGHT - 13, (down ? below : rect.top) - 13),
          ...(down ? { top: rect.bottom + 5 } : { bottom: window.innerHeight - rect.top + 5 }) });
      }}><MoreHorizontal aria-hidden size={18} /></button>
    {position && host && createPortal(<div ref={panel} id={id} role="group" aria-label={t('quick', card.title)}
      style={position} className="card-quick-actions card-quick-popover"
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
      {move && <button type="button" onClick={() => { close(); move(); }}>{t('move')} <ShortcutKeys id="moveCard" language={language} /></button>}
      {previous && reorder && <button type="button" onClick={() => { close(); reorder(previous, 'up'); }}>
        <ArrowUp size={15} aria-hidden />{t('before', previous.title)}</button>}
      {next && reorder && <button type="button" onClick={() => { close(); reorder(next, 'down'); }}>
        <ArrowDown size={15} aria-hidden />{t('after', next.title)}</button>}
      {waits && <button type="button" aria-haspopup="dialog" onClick={() => { close(); waits(); }}>
        <Clock3 size={15} aria-hidden />{cardWaitsText.text(language, 'Wartet auf …')}</button>}
      <TeamReferenceButton cardIds={[card.id]} before={close} />
      {archive && <button type="button" aria-haspopup="dialog" disabled={!!locked} aria-describedby={locked ? id + '-lock' : undefined} onClick={() => { close(); archive(); }}>
        <Archive size={15} aria-hidden />{archiveLabels(language)(propose ? 'propose' : 'archive')}</button>}
      {trash && <button type="button" aria-haspopup="dialog" disabled={!!locked} aria-describedby={locked ? id + '-lock' : undefined} onClick={() => { close(); trash(); }}>
        <Trash2 size={15} aria-hidden />{trashActionLabel(propose ? 'propose' : 'trash', language)}</button>}
      {locked && <p className="local-archive-lock" role="status" id={id + '-lock'}>{locked}</p>}
    </div>, host)}
  </>;
}
