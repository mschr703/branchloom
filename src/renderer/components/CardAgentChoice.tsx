import { Pin, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { COLUMN_EFFORTS } from '../../shared/column-settings';
import { agentOfCard, replacedAgent, stepFollowsColumn, type CardAgent } from '../../shared/card-agent-choice';
import type { Card, ColumnEffort, ProjectSnapshot, Workflow } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { agentOptionLabel } from './AgentIdentity';
import { cardAgentCopy } from './card-agent-language';
import type { Mutate } from './shared';
import './card-agent-choice.css';

const effortName = (effort: string | null | undefined) => COLUMN_EFFORTS.find(item => item.value === effort)?.label;
export function cardAgentName(language: LanguagePreference, value: Pick<CardAgent, 'agent' | 'model' | 'effort'>): string {
  return [value.agent?.name ?? cardAgentCopy(language)('unknown'), value.model, effortName(value.effort)].filter(Boolean).join(' · ');
}

function problemText(language: LanguagePreference, value: CardAgent): string | null {
  return value.problem && cardAgentCopy(language)(value.problem, { agent: value.agent?.name ?? '' });
}

/** The agent of this card, where it comes from, and the choice between the column and a fixed one. */
export function CardAgentSettings({ language, snapshot, card, running, mutate }: { language: LanguagePreference; snapshot: ProjectSnapshot; card: Card; running: boolean; mutate: Mutate }) {
  const t = cardAgentCopy(language);
  const saved = snapshot.cardAgents?.[card.id];
  const column = snapshot.columns.find(item => item.id === card.columnId);
  const current = agentOfCard(snapshot, card);
  const fixed = current?.source === 'card';
  const replaced = replacedAgent(snapshot, card);
  const [choosing, setChoosing] = useState(false);
  const [agentId, setAgentId] = useState('');
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState<ColumnEffort | ''>('');
  const [busy, setBusy] = useState(false);
  const section = useRef<HTMLElement>(null);
  const saving = useRef(false);
  useEffect(() => {
    setChoosing(Boolean(saved)); setAgentId(saved?.agentId ?? ''); setModel(saved?.model ?? ''); setEffort(saved?.effort ?? '');
  }, [card.id, saved?.agentId, saved?.model, saved?.effort]);

  // Saving locks every field and the browser drops the focus with it. Give it back, so that Escape still closes the card.
  useEffect(() => {
    if (busy) { saving.current = true; return; }
    if (!saving.current) return;
    saving.current = false;
    if (document.activeElement === document.body || section.current?.contains(document.activeElement)) section.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus();
  }, [busy]);

  const agent = snapshot.agents.find(item => item.id === agentId);
  const takesModel = Boolean(agent && agent.kind !== 'custom');
  const takesEffort = agent?.kind === 'codex' || agent?.kind === 'antigravity';
  const changed = agentId !== (saved?.agentId ?? '') || (takesModel ? model.trim() : '') !== (saved?.model ?? '') || (takesEffort ? effort : '') !== (saved?.effort ?? '');
  const locked = busy || Boolean(card.archivedAt);

  async function save(choice: { agentId: string; model: string | null; effort: ColumnEffort | null } | null) {
    setBusy(true);
    try { await mutate(() => window.studio.setCardAgentChoice({ projectId: card.projectId, cardId: card.id, choice })); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (agent?.enabled && changed) void save({ agentId, model: takesModel ? model.trim() || null : null, effort: takesEffort && effort ? effort : null });
  }

  const ownSteps = snapshot.workflows.filter(flow => flow.cardIds.includes(card.id) && ['draft', 'paused', 'running'].includes(flow.state)).flatMap(flow =>
    flow.steps.slice(flow.currentStep).filter(step => step.agentId && fixed && !stepFollowsColumn(step, snapshot.columns.find(item => item.id === step.columnId), Boolean(flow.plan)))
      .map(step => ({ id: step.id, text: t('step', { flow: flow.name, column: snapshot.columns.find(item => item.id === step.columnId)?.name ?? '',
        agent: cardAgentName(language, { agent: snapshot.agents.find(item => item.id === step.agentId) ?? null, model: step.model ?? null, effort: step.effort ?? null }) }) })));

  return <section ref={section} className="card-agent-setting" aria-label={t('title')}>
    <p className={current ? 'card-agent-now' : 'section-copy'}>{current ? <>{fixed ? <><Pin size={14} aria-hidden="true" />{t('fixed')}</> : t('follows', { column: column?.name ?? '' })}{' · '}{cardAgentName(language, current)}</> : t('none')}</p>
    {replaced && <p className="field-help">{t('replaces', { agent: cardAgentName(language, replaced), column: column?.name ?? '' })}</p>}
    {current?.problem && <p className="inline-error" role="alert">{problemText(language, current)}</p>}
    {ownSteps.map(step => <p className="field-help" key={step.id}>{step.text}</p>)}
    {snapshot.team ? saved && <p className="field-help">{t('team')}</p> : <>
      <div className="card-agent-modes" role="radiogroup" aria-label={t('title')}>
        <label><input type="radio" name={`card-agent-${card.id}`} checked={!choosing} disabled={locked} onChange={() => { setChoosing(false); if (saved) void save(null); }} />{t('byColumn')}</label>
        <label><input type="radio" name={`card-agent-${card.id}`} checked={choosing} disabled={locked} onChange={() => setChoosing(true)} />{t('fix')}</label>
      </div>
      {choosing && <form className="card-agent-form" onSubmit={submit}>
        <label className="field-label">{t('agent')}<select aria-label={t('agent')} value={agentId} disabled={locked} onChange={event => { setAgentId(event.target.value); setModel(''); setEffort(''); }}>
          <option value="">{t('choose')}</option>
          {snapshot.agents.filter(item => item.enabled || item.id === saved?.agentId).map(item => <option key={item.id} value={item.id} disabled={!item.enabled}>{agentOptionLabel(item, item.role, language)}</option>)}
        </select></label>
        <label className="field-label">{t('model')}<input aria-label={t('model')} value={takesModel ? model : ''} maxLength={200} disabled={locked || !takesModel} placeholder={agent?.model || t('profileModel')} onChange={event => setModel(event.target.value)} /></label>
        <label className="field-label">{t('effort')}<select aria-label={t('effort')} value={takesEffort ? effort : ''} disabled={locked || !takesEffort} onChange={event => setEffort(event.target.value as ColumnEffort | '')}>
          <option value="">{t('modelEffort')}</option>
          {COLUMN_EFFORTS.filter(item => agent?.kind !== 'antigravity' || item.value !== 'ultra').map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select></label>
        <button className="secondary-button small" type="submit" disabled={locked || !agent?.enabled || !changed}>{t(saved ? 'saveChange' : 'save')}</button>
        <p className="field-help">{t(running ? 'nextRun' : 'hint')}</p>
      </form>}
    </>}
  </section>;
}

/** In the move dialog: the fixed agent goes along and takes the place of the one in the target column. */
export function FixedAgentHint({ language, snapshot, card, columnId }: { language: LanguagePreference; snapshot: ProjectSnapshot; card: Card; columnId: string }) {
  const current = agentOfCard(snapshot, card, columnId);
  const other = replacedAgent(snapshot, card, columnId);
  if (current?.source !== 'card' || (!other && !current.problem)) return null;
  return <p className="card-agent-move-hint">{problemText(language, current) ?? cardAgentCopy(language)('willReplace', { agent: cardAgentName(language, current),
    other: cardAgentName(language, other!), column: snapshot.columns.find(item => item.id === columnId)?.name ?? '' })}</p>;
}

/** After a move, also by dragging: what the fixed agent replaces, with the way back. */
export function FixedAgentMoved({ language, snapshot, cardId, mutate, onClose }: { language: LanguagePreference; snapshot: ProjectSnapshot; cardId: string; mutate: Mutate; onClose: () => void }) {
  const t = cardAgentCopy(language);
  const card = snapshot.cards.find(item => item.id === cardId);
  const current = card && agentOfCard(snapshot, card);
  const other = card && replacedAgent(snapshot, card);
  if (!card || !current || !other) return null;
  return <div className="card-agent-moved" role="status"><Pin size={14} aria-hidden="true" />
    <span>{t('moved', { card: card.title, agent: cardAgentName(language, current), other: cardAgentName(language, other), column: snapshot.columns.find(item => item.id === card.columnId)?.name ?? '' })}</span>
    <button className="text-button" type="button" onClick={() => void mutate(() => window.studio.setCardAgentChoice({ projectId: card.projectId, cardId, choice: null })).then(onClose)}>{t('byColumn')}</button>
    <button className="icon-button" type="button" aria-label={t('close')} onClick={onClose}><X size={15} /></button>
  </div>;
}

/** Which cards of a workflow bring their own agent for the steps that only follow their column. */
export function FixedCardAgents({ language, snapshot, workflow }: { language: LanguagePreference; snapshot: ProjectSnapshot; workflow: Workflow }) {
  if (snapshot.team || workflow.state === 'done' || workflow.state === 'cancelled') return null;
  const steps = workflow.steps.flatMap((step, index) => index >= workflow.currentStep && stepFollowsColumn(step, snapshot.columns.find(item => item.id === step.columnId), Boolean(workflow.plan)) ? [index + 1] : []);
  const cards = snapshot.cards.filter(card => workflow.cardIds.includes(card.id) && snapshot.cardAgents?.[card.id]);
  if (!cards.length || !steps.length) return null;
  return <p className="field-help card-agent-flow">{cardAgentCopy(language)('flowFixed', { steps: steps.join(', ') })}: {cards.map(card => `${card.title} · ${cardAgentName(language, agentOfCard(snapshot, card)!)}`).join(', ')}</p>;
}
