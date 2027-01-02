import { useEffect, useRef, useState } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import { isShortcut } from '../shortcuts';
import { useBoardCardDrag } from '../use-board-card-drag';
import { TEAM_AGENT_UNRELEASED } from '../../shared/team-card-agent';
import { TEAM_PHASE_APPROVAL } from '../../shared/team-phase-rules';
import { teamAgentName, teamAgentOf } from '../team-card-agent-view';
import { teamFailure } from '../team-failure';
import { teamApproval } from '../team-phase-view';
import { cardAgentCopy } from './card-agent-language';
import { hostBlocksMove, TeamAgentMoveHint } from './TeamAgentMoveHint';
import { phaseRulesCopy } from './phase-rules-language';
import { useTeamReferences } from './TeamCardReferences';
import { TeamPhaseMoveHint } from './TeamPhaseRules';
import { queueTakesFrom } from '../../shared/queue-route';

type Item = CollaborativeTeamBoard['cards'][number];
type Lane = CollaborativeTeamBoard['columns'][number];
type Move = { card: Item; to: string; memberId: string; mutationId: string };
type Options = {
  board: CollaborativeTeamBoard | null; workspaceId: string; projectId: string; memberId: string | null;
  /** The open card. A notice is only about one card and does not follow the person to the next one. */
  openCardId: string | null;
  enabled: boolean; canStart: boolean; onSending: (value: boolean) => void; busyCardIds: string[]; language: LanguagePreference; reload: () => Promise<void>;
};

function MoveChoice({ card, target, columns, all, cancel, confirm, language }: {
  card: Item; target: string; columns: Lane[]; all: Lane[]; cancel: () => void; confirm: (id: string) => void; language: LanguagePreference;
}) {
  const t = boardLabels(language);
  const ref = useRef<HTMLDialogElement>(null);
  const [id, setId] = useState(target);
  const selected = columns.find(c => c.id === id);
  const reference = useTeamReferences()?.ids.has(card.id);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={ref} className="team-move-choice" aria-label={t('targetFor', card.title)}
    onCancel={e => { e.preventDefault(); cancel(); }}>
    <form onSubmit={e => { e.preventDefault(); if (selected) confirm(id); }}>
      <strong><bdi>{card.title}</bdi></strong>
      <label>{t('destination')}
        <select autoFocus aria-label={t('targetFor', card.title)} value={selected ? id : ''} onChange={e => setId(e.currentTarget.value)}>
          {!selected && <option value="" disabled>{t('destination')}</option>}
          {columns.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}
        </select>
      </label>
      {selected && <TeamAgentMoveHint language={language} columns={columns} card={card} columnId={id} reference={reference} />}
      {selected && <TeamPhaseMoveHint language={language} columns={all} card={card} columnId={id} reference={reference} />}
      {selected?.startsAgent && !reference && <p className="team-card-start-warning" role="status">{t('teamMoveStarts')}</p>}
      <div><button type="button" className="text-button" onClick={cancel}>{t('cancel')}</button>
        <button type="submit" className="primary-button" disabled={!selected || hostBlocksMove(card, selected, reference)}>
          {selected && teamApproval(all, card, id) ? phaseRulesCopy(language, true)('approveMove') : t('move')}</button></div>
    </form>
  </dialog>;
}

export function useTeamBoardMoves({ board, workspaceId, projectId, memberId, openCardId, enabled, canStart, language, reload, onSending, busyCardIds }: Options) {
  const t = boardLabels(language);
  const [choice, setChoice] = useState<Move | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; cardId: string; failed: boolean; quiet?: boolean; wanted?: string } | null>(null);
  const pending = useRef<Move | null>(null);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [movedId, setMovedId] = useState<string | null>(null);
  const follow = useRef<{ id: string; to: string } | null>(null);
  const active = Boolean(enabled && memberId && board);
  const columns = board?.columns.filter(c => canStart || !c.startsAgent && !queueTakesFrom(board.queueState, c)) ?? [];
  const allowed = (id: string) => columns.some(c => c.id === id);
  const movable = (card: Item) => active && !busy && !card.memberRun && !card.runningSince && !busyCardIds.includes(card.id) &&
    columns.some(c => c.id !== card.columnId);
  const available = (intent: Move) => {
    const live = board?.cards.find(c => c.id === intent.card.id);
    return live && intent.memberId === memberId && movable(live) && live.revision === intent.card.revision &&
      live.columnId === intent.card.columnId && !!live.workflowBound === !!intent.card.workflowBound;
  };
  useEffect(() => {
    if (!active || (choice && !available(choice))) setChoice(null);
  }, [active, board, memberId, choice, canStart]);
  useEffect(() => { pending.current = null; setFeedback(null); }, [memberId]);
  useEffect(() => { setFeedback(current => current?.cardId === openCardId ? current : null); }, [openCardId]);
  // The card reached its column after all, so nothing is left to check.
  useEffect(() => {
    if (feedback?.wanted && board?.cards.find(card => card.id === feedback.cardId)?.columnId === feedback.wanted) setFeedback(null);
  }, [board, feedback]);
  // The card leaves its old column together with the focus. Go on at its new place, but never interrupt anything else.
  useEffect(() => {
    const target = follow.current;
    if (!target || board?.cards.find(card => card.id === target.id)?.columnId !== target.to) return;
    follow.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const row = [...document.querySelectorAll<HTMLElement>('.remote-team-board :is(.board-card-wrap, tr)[data-card-id]')]
      .find(item => item.dataset.cardId === target.id);
    row?.querySelector<HTMLElement>('.task-card, .team-planner-table-task > button')?.focus();
  }, [board, movedId]);
  useEffect(() => {
    if (!feedback || feedback.failed) return;
    const timer = setTimeout(() => setFeedback(null), feedback.text.length > 90 ? 6000 : 2800);
    return () => clearTimeout(timer);
  }, [feedback]);

  async function send(intent: Move) {
    const { card, to, mutationId } = intent;
    const target = columns.find(c => c.id === to);
    if (!target || !available(intent) || sending.current || to === card.columnId) return false;
    sending.current = true;
    setBusy(true); onSending(true);
    setFeedback(null);
    pending.current = intent;
    // Dialog and notice say what an approval means before this point is reached.
    const approval = teamApproval(board!.columns, card, to);
    try {
      const result = await window.studio.moveTeamCard({ workspaceId, projectId, expectedMemberId: intent.memberId, cardId: card.id, columnId: to,
        expectedRevision: card.revision, mutationId, expectedAutoStart: !!target.startsAgent, ...(approval && { approval }) });
      pending.current = null;
      follow.current = { id: card.id, to };
      setMovedId(card.id);
      const state = result.agentLaunch?.state;
      const suffix = state === 'started' ? t('autoStarted') : state === 'failed' ? t('startFailed') : state ? t('startRequested') : '';
      // A fixed agent goes along. Say it once when it takes the place of the one in the new column.
      const view = teamAgentOf({ columns }, card, to);
      const kept = view?.replaces ? ' ' + cardAgentCopy(language)('moved', { card: card.title, agent: teamAgentName(language, view.setting),
        other: teamAgentName(language, view.replaces), column: target.name }) : '';
      setFeedback({ cardId: card.id, text: t('moved', card.title, target.name, suffix) + kept, failed: state === 'failed', quiet: !state && !kept });
      return true;
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      const text = message.includes('changed') ? t('teamMoveStale')
        : message.includes('Pause the project queue') ? t('teamMoveBusy')
        : message.includes('Coordinator is unavailable') ? t('teamMoveUnknown')
        : message.includes('worker is unavailable') ? t('teamMoveWorker')
        : message.includes(TEAM_AGENT_UNRELEASED) ? cardAgentCopy(language)('hostBlocks', { agent: card.agent ? teamAgentName(language, card.agent) : '' })
        : message.includes(TEAM_PHASE_APPROVAL) ? teamFailure(reason, language)
        : t('cannotMove', card.title);
      setFeedback({ cardId: card.id, text, failed: true, wanted: to });
      return false;
    } finally {
      // Read the authoritative position on success, on conflicts and when the reply was lost.
      try { await reload(); } catch { /* The board shows its own connection status. */ }
      sending.current = false;
      setBusy(false); onSending(false);
    }
  }

  function begin(card: Item, to: string): Move {
    // Use the original key on a transport retry. A newer revision is a different action, and so is another place:
    // restoring older team data can bring the same revision back in another column.
    const old = pending.current;
    if (old && old.memberId === memberId && old.to === to && old.card.id === card.id && old.card.revision === card.revision &&
        old.card.columnId === card.columnId && !!old.card.workflowBound === !!card.workflowBound) return old;
    return { card, to, memberId: memberId!, mutationId: crypto.randomUUID() };
  }
  async function move(card: Item, to: string): Promise<boolean> {
    const intent = begin(card, to);
    if (!available(intent)) { setFeedback({ cardId: card.id, text: t('teamMoveStale'), failed: true }); return false; }
    if (card.workflowBound || columns.find(c => c.id === to)?.startsAgent || teamApproval(board!.columns, card, to)) {
      setChoice(intent);
      return false;
    }
    return send(intent);
  }
  const drag = useBoardCardDrag(board?.cards ?? [], move, { enabled: active && !busy && !choice,
    canLift: movable, canDrop: allowed });
  const result = feedback && <p className={feedback.failed ? 'inline-error' : feedback.quiet ? 'sr-only' : 'inline-note'}
    role={feedback.failed ? 'alert' : 'status'}>{feedback.text}{feedback.failed && <>{' '}
    <button type="button" className="text-button" onClick={() => setFeedback(null)}>{t('closeNotice')}</button></>}</p>;
  const control = <>
    {choice && available(choice) && <MoveChoice language={language} card={choice.card} target={choice.to} all={board!.columns}
      columns={columns.filter(c => c.id !== choice.card.columnId)} cancel={() => setChoice(null)}
      confirm={id => { setChoice(null); void send(begin(choice.card, id)); }} />}
  </>;
  function onKeyDown(event: React.KeyboardEvent, card: Item) {
    if (!movable(card) || event.repeat || !isShortcut('moveCard', event)) return;
    event.preventDefault();
    setChoice(begin(card, ''));
  }
  return { drag, movable, allowed, control, feedback: result, onKeyDown, movedId, busy: busy || !!choice,
    openMove: (card: Item) => { if (movable(card)) setChoice(begin(card, '')); },
    /** For a place that already said what the move does. */
    moveNow: (card: Item, to: string) => { if (movable(card)) void send(begin(card, to)); } };
}
