import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Bot, Check, CircleAlert, CircleDashed, Clock3, HelpCircle, Play, Settings2 } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { findCard, type NamedCard } from '../../shared/manager-post';
import { chatCardState, type ChatCardState } from '../chat-card-state';
import { chatStartAgent, readChatStart, startFromChat, type ChatStartScope } from '../chat-card-start';
import { failureText } from '../failure-text';
import { memberRunReport } from '../member-run-report';
import { useTeamProjectNews } from '../team-project-news';
import { chatManagerText } from './team-chat-manager-language';
import './chat-cards.css';

const icons = { gone: CircleDashed, done: Check, running: Bot, silent: Clock3, needs: HelpCircle, ended: Check, failed: CircleAlert, waits: Clock3, rests: CircleDashed } satisfies Record<ChatCardState['kind'], typeof Bot>;

const AGAIN_MS = 6_000;

export interface ChatBoard {
  scope: ChatStartScope;
  board?: CollaborativeTeamBoard;
  /** Folder and agent of this device, once they were read. */
  device?: Awaited<ReturnType<typeof readChatStart>>;
  /** Cards that were started here and that the board does not show as running yet. */
  starting: ReadonlySet<string>;
  failures: Readonly<Record<string, string>>;
  /** Without `ready` the click only leads to the card. */
  start: (cardId: string, ready: boolean) => void;
}

/** One reading of the board for all messages that name cards. Nothing is read while no message does. */
export function useChatBoard({ workspaceId, projectId, memberId }: ChatStartScope, active: boolean, canStart: boolean, onOpenCard?: (id: string, start?: boolean) => void): ChatBoard {
  const t = chatManagerText.useText();
  const [board, setBoard] = useState<CollaborativeTeamBoard>();
  const [device, setDevice] = useState<ChatBoard['device']>();
  const [starting, setStarting] = useState<ReadonlySet<string>>(new Set());
  const [failures, setFailures] = useState<Readonly<Record<string, string>>>({});
  const live = useRef(false), reading = useRef(false);
  const scope = { workspaceId, projectId, memberId };
  const read = () => {
    if (!active || reading.current || typeof window.studio?.teamBoard !== 'function') return;
    reading.current = true;
    // The chat itself reports a lost connection or access. The last known state stays until then.
    void window.studio.teamBoard({ workspaceId, projectId, expectedMemberId: memberId }).then(next => { if (live.current) setBoard(next); }, () => undefined)
      .finally(() => { reading.current = false; });
  };
  const readDevice = () => {
    if (!active || !canStart || typeof window.studio?.teamAgentSetup !== 'function') return;
    void readChatStart(scope).then(next => { if (live.current) setDevice(next); }, () => undefined);
  };
  useEffect(() => {
    live.current = true;
    read(); readDevice();
    return () => { live.current = false; };
  }, [workspaceId, projectId, memberId, active, canStart]);
  // Folder and agent are chosen on a card, often right beside this chat. Until then it is worth another look.
  const settled = !!device?.folder && !!device.preferred;
  useEffect(() => {
    if (!active || !canStart || settled) return;
    const timer = setInterval(() => { if (!document.hidden) readDevice(); }, AGAIN_MS);
    return () => clearInterval(timer);
  }, [workspaceId, projectId, memberId, active, canStart, settled]);
  useTeamProjectNews(workspaceId, projectId, read, active);
  const mark = (cardId: string, on: boolean) => setStarting(current => { const next = new Set(current); if (on) next.add(cardId); else next.delete(cardId); return next; });
  // From here on the board says it.
  useEffect(() => { for (const id of starting) if (board?.cards.some(card => card.id === id && (card.memberRun || card.runningSince))) mark(id, false); }, [board, starting]);

  function start(cardId: string, ready: boolean) {
    if (!ready) { onOpenCard?.(cardId, true); return; }
    const card = board?.cards.find(item => item.id === cardId);
    if (!board || !card || starting.has(cardId)) return;
    setFailures(({ [cardId]: _, ...rest }) => rest);
    mark(cardId, true);
    const failed = (reason: unknown) => {
      if (!live.current) return;
      mark(cardId, false);
      setFailures(current => ({ ...current, [cardId]: memberRunReport(t.language, failureText(reason)) }));
    };
    startFromChat(scope, board, card, t.language, run => {
      setTimeout(read, 600);
      run.then(() => { if (live.current) { mark(cardId, false); read(); } }, failed);
    }).then(result => { if (result === 'look' && live.current) { mark(cardId, false); readDevice(); onOpenCard?.(cardId, true); } }, failed);
  }
  return { scope, board, device, starting, failures, start };
}

/** The cards of a message, with the state they have now. The title in the message is the one from back then. */
export function ChatCards({ cards, from, canStart, onOpenCard }: { cards: readonly NamedCard[]; from: ChatBoard; canStart: boolean; onOpenCard?: (id: string) => void }) {
  const t = chatManagerText.useText();
  const { board } = from;
  return <ul className="chat-cards" aria-label={t('Karten in dieser Nachricht')}>{cards.map(line => {
    const card = board && findCard(line, board.cards), title = card?.title ?? line.title;
    // A shortened board cannot prove that a card is gone.
    const state = board && (card || !board.truncated) ? chatCardState(board, card, from.scope.memberId, t) : undefined;
    const starting = !!card && from.starting.has(card.id), failure = card && from.failures[card.id];
    const Icon = icons[state?.kind ?? 'rests'];
    const ready = !!(board && card && from.device?.folder && chatStartAgent(board, card, from.device.agents, from.device.preferred));
    return <li key={line.id} data-state={starting ? 'running' : state?.kind}>
      <Icon size={16} aria-hidden="true" />
      <div>
        {card && onOpenCard ? <button type="button" className="chat-card-title" onClick={() => onOpenCard(card.id)}>{title}</button> : <strong className="chat-card-title">{title}</strong>}
        <span className="chat-card-state">{starting ? t('Wird gestartet …') : state?.label}</span>
        {failure && <span className="chat-card-failure" role="alert">{failure}</span>}
      </div>
      {card && state && !starting && (state.open && canStart
        ? <button type="button" className="secondary-button chat-card-action" title={t(ready ? 'Dein Agent auf diesem Gerät übernimmt „{0}“.' : 'Wähle zuerst Ordner und Agent an „{0}“.', title)}
          aria-label={`${t(ready || !from.device ? 'Starten' : 'Einrichten')}: ${title}`} disabled={!from.device} onClick={() => from.start(card.id, ready)}>{ready || !from.device ? <Play size={14} aria-hidden="true" /> : <Settings2 size={14} aria-hidden="true" />}{t(ready || !from.device ? 'Starten' : 'Einrichten')}</button>
        : (state.kind === 'ended' || state.kind === 'failed' || state.kind === 'needs') && onOpenCard
          && <button type="button" className="secondary-button chat-card-action" aria-label={`${t('Ansehen')}: ${title}`} onClick={() => onOpenCard(card.id)}>{t('Ansehen')}<ArrowUpRight size={14} aria-hidden="true" /></button>)}
    </li>;
  })}</ul>;
}
