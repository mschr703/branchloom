import { useEffect, useRef, useState } from 'react';
import { agentOfCard } from '../../shared/card-agent-choice';
import { openPlan, type CardPlan } from '../../shared/card-change';
import { CARD_PRIORITIES } from '../../shared/card-metadata';
import { moveApproval } from '../../shared/phase-rules';
import type { Card, CardPriority, ProjectSnapshot } from '../../shared/types';
import { boardLabels } from '../board-language';
import { shownFailure } from '../phrase-book';
import { AgentIdentity } from './AgentIdentity';
import { FixedAgentHint } from './CardAgentChoice';
import { WorkspaceMoveHint } from './CardWorkspace';
import { cardChangeText } from './chat-card-change-language';
import { PhaseMoveHint } from './PhaseRules';
import { phaseRulesCopy } from './phase-rules-language';

interface Props {
  card: Card;
  plan: CardPlan;
  snapshot: ProjectSnapshot;
  disabled: boolean;
  onEdit: (plan: CardPlan) => void;
  onSaved: (saved: boolean) => void;
  onChanged?: () => unknown;
  /** Leaves the draft without saving it. */ discard: React.ReactNode;
}

/** Place, day and priority of one card. Nothing changes before the person confirms what stands here. */
export function ChatCardPlan({ card, plan, snapshot, disabled, onEdit, onSaved, onChanged, discard }: Props) {
  const t = cardChangeText.useText(), { language } = t, board = boardLabels(language);
  const columns = [...snapshot.columns].sort((a, b) => a.position - b.position);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  /** What the card held before each step that went through, also over several attempts. */
  const before = useRef<CardPlan>({});
  const [done, setDone] = useState(false);
  const shown = useRef(true);
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);

  const locked = disabled || working, open = openPlan(card, plan);
  const column = (id: string | undefined) => columns.find(item => item.id === id);
  const target = column(open?.columnId), approval = target && moveApproval(snapshot, card, target.id);
  const starts = (id: string | undefined) => !!column(id)?.autoStart && !!column(id)!.agentId && !snapshot.references?.includes(card.id);
  const agent = target && agentOfCard(snapshot, card, target.id)?.agent;
  const day = (value: string | null | undefined) => value ? t.date(value + 'T12:00', { day: 'numeric', month: 'long', year: 'numeric' }) : t('kein Termin');

  async function apply({ columnId, due, priority }: CardPlan) {
    const allowed = columnId && moveApproval(snapshot, card, columnId);
    const steps = [
      // An agent that starts in the new column already works with the right day.
      async () => {
        if (due === undefined && !priority) return;
        await window.studio.updateCard({ id: card.id, ...(due !== undefined && { plannedDueDate: due }), ...(priority && { priority }) });
        before.current = { ...(due !== undefined && { due: card.plannedDueDate ?? null }), ...(priority && { priority: card.priority }), ...before.current };
      },
      async () => {
        if (!columnId) return;
        await window.studio.moveCard({ id: card.id, columnId, ...(allowed && { approval: allowed }) });
        before.current = { columnId: card.columnId, ...before.current };
      },
    ];
    // An approval counts for the card as the person saw it. It has to come first.
    for (const step of allowed ? steps.reverse() : steps) await step();
  }

  async function run(change: CardPlan | undefined, saved: boolean) {
    if (locked || !change) return;
    setWorking(true); setFailure(undefined);
    const problem = await apply(change).then(() => undefined, (reason: unknown) => reason ?? new Error());
    try { await onChanged?.(); } catch { /* The board says so itself. */ }
    if (!shown.current) return;
    setWorking(false); setFailure(problem);
    if (problem !== undefined) return;
    if (!saved) before.current = {};
    setDone(saved); onSaved(saved);
  }

  const problem = failure !== undefined && <p role="alert">{t('Nicht alles wurde gespeichert.')} {shownFailure(language, failure)}</p>;

  if (done) {
    const works = snapshot.sessions.some(session => session.cardId === card.id && session.state === 'running');
    const back = openPlan(card, before.current);
    return <>
      <p role="status">{before.current.columnId ? t('Die Karte liegt jetzt in „{0}“.', column(plan.columnId)?.name ?? '') : t('Die Karte ist geändert.')}{works && <> {t('Ein Agent arbeitet jetzt daran.')}</>}</p>
      {back && !works && (problem || !openPlan(card, plan)) && !starts(back.columnId) && <div className="chat-change-actions">
        <button type="button" className="text-button" disabled={locked} onClick={() => void run(back, false)}>{t('Rückgängig')}</button></div>}
      {problem}
    </>;
  }

  return <>
    {plan.columnId !== undefined && <div className="chat-change-field"><label>{board('column')}<select value={plan.columnId} disabled={locked} onChange={event => onEdit({ ...plan, columnId: event.target.value })}>
      {columns.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <small>{t('Bisher: {0}', column(card.columnId)?.name ?? '')}</small></div>}
    {plan.due !== undefined && <div className="chat-change-field"><label>{t('Termin')}<input type="date" value={plan.due ?? ''} disabled={locked} onChange={event => onEdit({ ...plan, due: event.target.value || null })} /></label>
      <small>{t('Bisher: {0}', day(card.plannedDueDate))}</small></div>}
    {plan.priority !== undefined && <div className="chat-change-field"><label>{board('priority')}<select value={plan.priority} disabled={locked} onChange={event => onEdit({ ...plan, priority: event.target.value as CardPriority })}>
      {CARD_PRIORITIES.map(item => <option key={item.value} value={item.value}>{board(item.value)}</option>)}</select></label>
      <small>{t('Bisher: {0}', board(card.priority))}</small></div>}
    {target && <>
      <FixedAgentHint language={language} snapshot={snapshot} card={card} columnId={target.id} />
      {starts(target.id) && <WorkspaceMoveHint language={language} snapshot={snapshot} card={card} />}
      <PhaseMoveHint language={language} snapshot={snapshot} card={card} column={target} />
      {starts(target.id) && <p role="note">{board('autoWarning')} {agent ? <AgentIdentity agent={agent} /> : board('columnAgent')}{board('autoSuffix')}</p>}
    </>}
    {problem}
    <div className="chat-change-actions"><button type="button" className="secondary-button" disabled={locked || !open} onClick={() => void run(open, true)}>
      {approval ? phaseRulesCopy(language)('approveMove') : t('Änderung übernehmen')}</button>{discard}</div>
  </>;
}
