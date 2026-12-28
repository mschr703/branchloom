import { Check, Circle, Target, X } from 'lucide-react';
import { useCallback, useState } from 'react';
import type { GoalAnswer, GoalCall, ProjectGoal } from '../../shared/project-goal';
import type { ProjectSnapshot } from '../../shared/types';
import { ownWaitActions, pendingReleases } from '../card-waits';
import { goalState, type GoalCardState, type GoalStage } from '../goal-state';
import { pointProofText } from './point-proof-language';
import { goalText } from './project-goal-language';
import './project-goals.css';

type Text = ReturnType<typeof goalText.useText>;
type Steps = GoalCall extends infer Call ? Call extends GoalCall ? Omit<Call, 'projectId'> : never : never;

/** The goals of an own project. After a click they are current at once, not only when the board was read again. */
export function useProjectGoals(snapshot: ProjectSnapshot, onChanged?: () => unknown) {
  const projectId = snapshot.project.id, saved = snapshot.goals;
  const [answer, setAnswer] = useState<{ projectId: string; saved: ProjectGoal[] | undefined; goals: ProjectGoal[] }>();
  const run = useCallback(async (step: Steps): Promise<GoalAnswer> => {
    const next = await window.studio.projectGoals({ projectId, ...step } as GoalCall);
    setAnswer({ projectId, saved, goals: next.goals });
    void onChanged?.();
    return next;
  }, [projectId, saved, onChanged]);
  const goals = answer && answer.projectId === projectId && answer.saved === saved ? answer.goals : saved ?? [];
  return { offered: !snapshot.team && saved !== undefined && typeof window.studio?.projectGoals === 'function', goals, open: goals.filter(goal => !goal.reachedAt), run };
}
export type Goals = ReturnType<typeof useProjectGoals>;

export function ProjectGoalsButton({ goals, snapshot, open, controls, onToggle }: { goals: Goals; snapshot: ProjectSnapshot; open: boolean; controls: string; onToggle: () => void }) {
  const t = goalText.useText();
  if (!goals.offered) return null;
  const [only, more] = goals.open, state = only && !more ? goalState(snapshot, only) : undefined;
  return <button type="button" className="goals-open" title={t('Ziele')} aria-expanded={open} aria-controls={controls} onClick={onToggle}><Target size={16} aria-hidden="true" />
    <span>{more ? t('{0} Ziele', goals.open.length) : state?.cards.length ? t('Ziel: {0} von {1} fertig', state.done, state.cards.length) : only?.draft ? t('Ziel: Entwurf offen') : t('Ziele')}</span></button>;
}

const stages: Record<Exclude<GoalStage, 'waits' | 'confirm'>, keyof typeof goalText.book> = { done: 'Fertig', running: 'Agent arbeitet', asks: 'Agent fragt etwas', limit: 'Wartet auf das Nutzungslimit', look: 'Agent ist fertig, schau es dir an',
  failed: 'Lauf fehlgeschlagen', stopped: 'Lauf gestoppt', held: 'Wartet auf deine Freigabe', open: 'Noch nicht begonnen', archived: 'Im Archiv, nicht fertig' };
const stageText = (t: Text, { stage, waitsFor }: GoalCardState) => stage === 'waits' ? t('Wartet auf „{0}“', waitsFor!) : stage === 'confirm' ? t('„{0}“ ist erledigt, Freigabe fehlt noch', waitsFor!) : t(stages[stage]);
const signs = { none: 'Noch keine Karte dafür', open: 'Noch offen', cards: 'Karten dazu fertig' } as const;

interface PanelProps {
  id: string; snapshot: ProjectSnapshot; goals: Goals; disabled: boolean;
  onOpenCard?: (cardId: string) => void;
  /** Begins a goal in the field of the chat. */ onWrite: () => void;
  /** Asks the manager. Missing as long as nobody can answer. */ onAsk?: (goal: ProjectGoal) => void;
  /** Something unsent stands in the field, which asking would replace. */ typing: boolean;
  onDraft: (goal: ProjectGoal) => void;
}

/** What the person wants to reach, the cards for it and what is still missing. */
export function ProjectGoalsPanel({ id, snapshot, goals, disabled, onOpenCard, onWrite, onAsk, typing, onDraft }: PanelProps) {
  const t = goalText.useText(), proofText = pointProofText.useText();
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), locked = busy || disabled;
  const reached = goals.goals.filter(goal => goal.reachedAt);
  async function run(step: Steps, before?: () => Promise<unknown>) {
    if (locked) return;
    setBusy(true); setError('');
    try { await before?.(); await goals.run(step); } catch (reason) { setError(t.message(reason)); } finally { setBusy(false); }
  }
  /** Cards that were finished by hand let the next ones go only after a word of the person. */
  async function confirmed(ids: string[]) {
    for (const wait of pendingReleases(snapshot)) {
      const cards = wait.cards.flatMap(card => ids.includes(card.id) ? card.id : []);
      if (cards.length) await ownWaitActions.release!(wait, cards, true);
    }
  }
  const remove = (goal: ProjectGoal) => { if (window.confirm(t('Ziel „{0}“ entfernen? Die Karten bleiben am Board.', goal.title))) void run({ action: 'remove', goalId: goal.id }); };
  return <section id={id} className="goals-panel" aria-label={t('Ziele')}>
    {!goals.goals.length && <p className="goal-muted">{t('Schreib deinem Manager, was am Ende möglich sein soll, zum Beispiel „Kunden sollen online einen Termin buchen können“. Er schlägt passende Karten in der richtigen Reihenfolge vor.')}</p>}
    {goals.open.map(goal => {
      const state = goalState(snapshot, goal), held = state.cards.filter(card => card.stage === 'held' || card.stage === 'confirm').map(card => card.id);
      return <article key={goal.id} aria-label={goal.title}>
        <header><h3>{goal.title}</h3><span>{state.cards.length ? t('{0} von {1} Karten fertig', state.done, state.cards.length) : t('Noch keine Karten')}</span></header>
        {goal.text && <p className="goal-muted">{goal.text}</p>}
        {state.cards.length > 0 && <>
          <ol className="goal-cards">{state.cards.map(card => <li key={card.id} data-stage={card.stage}>
            {card.stage === 'done' ? <Check size={15} aria-hidden="true" /> : <Circle size={15} aria-hidden="true" />}
            <div>{onOpenCard ? <button type="button" className="goal-card" onClick={() => onOpenCard(card.id)}>{card.title}</button> : <strong>{card.title}</strong>}
              <small>{card.id === state.next?.id && card.stage === 'open' ? t('Als Nächstes') : stageText(t, card)}{card.proof && <> · {proofText('Fundstellen für {0} von {1}', card.proof.shown, card.proof.of)}</>}</small></div>
            <button type="button" className="goal-draft-drop" disabled={locked} title={t('„{0}“ aus dem Ziel nehmen', card.title)} aria-label={t('„{0}“ aus dem Ziel nehmen', card.title)} onClick={() => void run({ action: 'leave', goalId: goal.id, cardId: card.id })}><X size={15} aria-hidden="true" /></button>
          </li>)}</ol>
          {state.signs.length > 0 && <><h4>{t('Daran merkst du es')}</h4>
            <ul className="goal-signs">{state.signs.map((sign, index) => <li key={index} data-state={sign.state}><span>{sign.text}</span><small>{t(signs[sign.state])}</small></li>)}</ul></>}
          {state.ready && <p role="status">{t('Alle Karten sind fertig. Probier es aus. Ob das Ziel erreicht ist, sagst du.')}</p>}
        </>}
        <div className="goal-actions">
          {goal.draft && <button type="button" className="secondary-button" disabled={locked} onClick={() => onDraft(goal)}>{t('Entwurf mit {0} {0|Karte|Karten} ansehen', goal.draft.parts.length)}</button>}
          {held.length > 0 && <button type="button" className="secondary-button" disabled={locked} onClick={() => void run({ action: 'release', goalId: goal.id }, () => confirmed(held))}>{t(held.length > 1 ? 'Alle freigeben' : 'Freigeben')}</button>}
          {state.cards.length > 0 && !goal.draft && !state.ready && <button type="button" className="secondary-button" disabled={locked || !onAsk} title={typing ? t('Sende oder leere zuerst, was im Feld steht.') : undefined} onClick={() => onAsk?.(goal)}>{t('Was fehlt noch?')}</button>}
          {state.cards.length > 0 && <button type="button" className={state.ready ? 'primary-button' : 'text-button'} disabled={locked} onClick={() => void run({ action: 'reach', goalId: goal.id })}>{t('Ziel erreicht')}</button>}
          <button type="button" className="text-button" disabled={locked} onClick={() => remove(goal)}>{t('Ziel entfernen')}</button>
        </div>
      </article>;
    })}
    {error && <p role="alert">{error}</p>}
    <div className="goal-actions"><button type="button" className={goals.goals.length ? 'text-button' : 'secondary-button'} disabled={locked} onClick={onWrite}>{t('Ziel schreiben')}</button></div>
    {reached.length > 0 && <details><summary>{t('Erreicht ({0})', reached.length)}</summary><ul className="goal-reached">{reached.map(goal => <li key={goal.id}><span>{goal.title}</span>
      <button type="button" className="text-button" disabled={locked} onClick={() => void run({ action: 'reopen', goalId: goal.id })}>{t('Wieder öffnen')}</button>
      <button type="button" className="text-button" disabled={locked} onClick={() => remove(goal)}>{t('Ziel entfernen')}</button></li>)}</ul></details>}
  </section>;
}
