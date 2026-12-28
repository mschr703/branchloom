import { Pin, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { agentLevels } from '../../shared/column-settings';
import { agentOfCard, cardAgent, replacedAgent, stepFollowsColumn, type CardAgent } from '../../shared/card-agent-choice';
import type { Card, ColumnEffort, ProjectSnapshot, Workflow } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { agentKindName, agentOptionLabel } from './AgentIdentity';
import { AgentModelFields, levelName, levelNeedsProof, useCodexModels } from './AgentSetup';
import { cardAgentCopy } from './card-agent-language';
import type { Mutate } from './shared';
import './card-agent-choice.css';

export function cardAgentName(language: LanguagePreference, value: Pick<CardAgent, 'agent' | 'model' | 'effort'> & { kind?: CardAgent['kind'] }): string {
  return [value.agent?.name ?? (value.kind ? agentKindName(value.kind, language) : cardAgentCopy(language)('unknown')), value.model, value.effort && levelName(value.effort, language)].filter(Boolean).join(' · ');
}

function problemText(language: LanguagePreference, value: CardAgent): string | null {
  return value.problem && cardAgentCopy(language)(value.problem, { agent: value.agent?.name ?? '' });
}

/** The agent of this card, where it comes from, and the choice between the column and a fixed one. */
export function CardAgentSettings({ language, snapshot, card, running, mutate }: { language: LanguagePreference; snapshot: ProjectSnapshot; card: Card; running: boolean; mutate: Mutate }) {
  const t = cardAgentCopy(language);
  const saved = snapshot.cardAgents?.[card.id];
  const seenAt = snapshot.team && { seenAt: saved?.team?.at ?? null };
  const earlier = snapshot.team && !saved ? snapshot.earlierCardAgents?.[card.id] : undefined;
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
  // A profile for the program that somebody in the team chose. The owner still has to release it.
  const fitting = saved?.team && !saved.agentId ? snapshot.agents.filter(item => item.enabled && item.kind === saved.team!.kind) : [];
  const suggested = saved?.agentId || (fitting.find(item => item.id === column?.agentId) ?? fitting[0])?.id || '';
  useEffect(() => {
    setChoosing(Boolean(saved)); setAgentId(suggested); setModel(saved?.model ?? ''); setEffort(saved?.effort ?? '');
  }, [card.id, suggested, saved?.model, saved?.effort, saved?.team?.at]);

  // Saving locks every field and the browser drops the focus with it. Give it back, so that Escape still closes the card.
  useEffect(() => {
    if (busy) { saving.current = true; return; }
    if (!saving.current) return;
    saving.current = false;
    if (document.activeElement === document.body || section.current?.contains(document.activeElement)) section.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus();
  }, [busy]);

  const agent = snapshot.agents.find(item => item.id === agentId);
  const codex = useCodexModels(choosing && agent?.kind === 'codex');
  // A profile can change its program later. What that program cannot take is cleared with the next save.
  const ownModel = agent && agent.kind !== 'custom' ? model : '';
  const ownEffort = effort && agentLevels(agent?.kind).includes(effort) ? effort : '';
  const changed = agentId !== (saved?.agentId ?? '') || ownModel.trim() !== (saved?.model ?? '') || ownEffort !== (saved?.effort ?? '');
  const ready = Boolean(agent?.enabled) && changed && !levelNeedsProof(agent, { model: ownModel, effort: ownEffort }, null, codex.models, 'card-run');
  const releasing = Boolean(saved?.team && !saved.agentId && agent?.kind === saved.team.kind && ownModel.trim() === (saved.model ?? '') && ownEffort === (saved.effort ?? ''));
  const locked = busy || Boolean(card.archivedAt);

  async function save(choice: { agentId: string; model: string | null; effort: ColumnEffort | null } | null) {
    setBusy(true);
    try { await mutate(() => window.studio.setCardAgentChoice({ projectId: card.projectId, cardId: card.id, choice, ...seenAt })); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (ready) void save({ agentId, model: ownModel.trim() || null, effort: ownEffort || null });
  }

  const ownSteps = snapshot.workflows.filter(flow => flow.cardIds.includes(card.id) && ['draft', 'paused', 'running'].includes(flow.state)).flatMap(flow =>
    flow.steps.slice(flow.currentStep).filter(step => step.agentId && fixed && !stepFollowsColumn(step, snapshot.columns.find(item => item.id === step.columnId), Boolean(flow.plan)))
      .map(step => ({ id: step.id, text: t('step', { flow: flow.name, column: snapshot.columns.find(item => item.id === step.columnId)?.name ?? '',
        agent: cardAgentName(language, { agent: snapshot.agents.find(item => item.id === step.agentId) ?? null, model: step.model ?? null, effort: step.effort ?? null }) }) })));

  return <section ref={section} className="card-agent-setting" aria-label={t('title')}>
    <p className={current ? 'card-agent-now' : 'section-copy'}>{current ? <>{fixed ? <><Pin size={14} aria-hidden="true" />{t('fixed')}</> : t('follows', { column: column?.name ?? '' })}{' · '}{cardAgentName(language, current)}</> : t('none')}</p>
    {replaced && <p className="field-help">{t('replaces', { agent: cardAgentName(language, replaced), column: column?.name ?? '' })}</p>}
    {current?.problem && <p className="inline-error" role="alert">{problemText(language, current)}</p>}
    {current?.problem === 'unreleased' && !fitting.length && <p className="field-help">{t('noProfile', { agent: agentKindName(saved!.team!.kind, language) })}</p>}
    {saved?.team?.byName && <p className="field-help">{t('fixedBy', { name: saved.team.byName })}</p>}
    {earlier && <p className="field-help">{t('earlier', { agent: cardAgentName(language, cardAgent(earlier, undefined, snapshot.agents)!) })}{' '}
      <button className="text-button" type="button" disabled={locked} onClick={() => void save(earlier)}>{t('shareEarlier')}</button></p>}
    {ownSteps.map(step => <p className="field-help" key={step.id}>{step.text}</p>)}
    <div className="card-agent-modes" role="radiogroup" aria-label={t('title')}>
      <label><input type="radio" name={`card-agent-${card.id}`} checked={!choosing} disabled={locked} onChange={() => { setChoosing(false); if (saved) void save(null); }} />{t('byColumn')}</label>
      <label><input type="radio" name={`card-agent-${card.id}`} checked={choosing} disabled={locked} onChange={() => setChoosing(true)} />{t('fix')}</label>
    </div>
    {choosing && <form className="card-agent-form" onSubmit={submit}>
      <label className="field-label">{t('agent')}<select aria-label={t('agent')} value={agentId} disabled={locked} onChange={event => { setAgentId(event.target.value); setModel(''); setEffort(''); }}>
        <option value="">{t('choose')}</option>
        {snapshot.agents.filter(item => (item.enabled || item.id === saved?.agentId) && !(snapshot.team && item.kind === 'custom')).map(item => <option key={item.id} value={item.id} disabled={!item.enabled}>{agentOptionLabel(item, item.role, language)}</option>)}
      </select></label>
      <AgentModelFields profile={agent} model={ownModel} effort={ownEffort} codex={codex} place="card-run" disabled={locked}
        onModel={(model, effort) => { setModel(model); setEffort(effort); }} onEffort={setEffort} />
      <button className="secondary-button small" type="submit" disabled={locked || !ready}>{t(releasing ? 'release' : saved ? 'saveChange' : 'save')}</button>
      <p className="field-help">{t(running ? 'nextRun' : 'hint')}{snapshot.team && ' ' + t('team')}</p>
    </form>}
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
    <button className="text-button" type="button" onClick={() => void mutate(() => window.studio.setCardAgentChoice({ projectId: card.projectId, cardId, choice: null, ...(snapshot.team && { seenAt: snapshot.cardAgents?.[cardId]?.team?.at ?? null }) })).then(onClose)}>{t('byColumn')}</button>
    <button className="icon-button" type="button" aria-label={t('close')} onClick={onClose}><X size={15} /></button>
  </div>;
}

/** Which cards of a workflow bring their own agent for the steps that only follow their column. */
export function FixedCardAgents({ language, snapshot, workflow }: { language: LanguagePreference; snapshot: ProjectSnapshot; workflow: Workflow }) {
  if (workflow.state === 'done' || workflow.state === 'cancelled') return null;
  const steps = workflow.steps.flatMap((step, index) => index >= workflow.currentStep && stepFollowsColumn(step, snapshot.columns.find(item => item.id === step.columnId), Boolean(workflow.plan)) ? [index + 1] : []);
  const cards = snapshot.cards.filter(card => workflow.cardIds.includes(card.id) && snapshot.cardAgents?.[card.id]);
  if (!cards.length || !steps.length) return null;
  return <p className="field-help card-agent-flow">{cardAgentCopy(language)('flowFixed', { steps: steps.join(', ') })}: {cards.map(card => `${card.title} · ${cardAgentName(language, agentOfCard(snapshot, card)!)}`).join(', ')}</p>;
}
