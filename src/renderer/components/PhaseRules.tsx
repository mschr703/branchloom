import { ArrowRight, Eye, LockKeyhole } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { agentOfCard } from '../../shared/card-agent-choice';
import { COLUMN_EFFORTS } from '../../shared/column-settings';
import { canOnlyRead, columnRules, laterColumns, moveApproval, wantsApproval, type PhasePreview, type PhaseRules } from '../../shared/phase-rules';
import type { Card, Column, ProjectSnapshot } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { phaseRulesCopy } from './phase-rules-language';
import type { Mutate } from './shared';
import './phase-rules.css';

/** The card a reader most likely wants to see: the next one that could arrive from the left. */
function exampleOf(cards: readonly Card[], columns: readonly Column[], column: Column): Card | undefined {
  const before = columns.filter(item => item.position < column.position).sort((a, b) => b.position - a.position);
  return before.map(item => cards.find(card => card.columnId === item.id)).find(Boolean) ?? cards.find(card => card.columnId !== column.id) ?? cards[0];
}

/** Start and rights of one column, and what they do with a real card. Every choice is saved at once and starts nothing. */
export function PhaseRulesSettings({ language, column, snapshot, mutate }: { language: LanguagePreference; column: Column; snapshot: ProjectSnapshot; mutate: Mutate }) {
  const t = phaseRulesCopy(language), rules = columnRules(snapshot.phaseRules, column);
  const agent = snapshot.agents.find(item => item.id === column.agentId);
  const cards = snapshot.cards.filter(card => !card.archivedAt && !card.completedAt);
  const [chosen, setChosen] = useState<string | null>(null);
  const card = cards.find(item => item.id === chosen) ?? exampleOf(cards, snapshot.columns, column);
  // A field that is locked while saving would drop the focus.
  const saving = useRef(false);
  const readable = !agent || canOnlyRead(agent.kind);
  const byItself = laterColumns(snapshot.columns, column, true), later = laterColumns(snapshot.columns, column);
  const targets = rules.next === 'move' ? byItself : rules.next === 'approval' ? later : null, fits = targets?.some(item => item.id === rules.nextColumnId);

  async function save(change: Partial<PhaseRules>) {
    if (saving.current) return;
    saving.current = true;
    await mutate(() => window.studio.setPhaseRules({ projectId: column.projectId, columnId: column.id, rules: { ...rules, ...change }, expected: rules }));
    saving.current = false;
  }

  function goOn(next: PhaseRules['next']) {
    const to = next === 'move' ? byItself : next === 'approval' ? later : [];
    void save({ next, nextColumnId: (to.find(item => item.id === rules.nextColumnId) ?? to[0])?.id ?? null });
  }

  return <section className="column-settings-section phase-rules" aria-labelledby="phase-rules-title">
    <h3 id="phase-rules-title">{t('title')}</h3>
    <div className="phase-rules-choices">
      <label className="field-label">{t('start')}<select aria-label={t('start')} value={rules.start} onChange={event => void save({ start: event.target.value as PhaseRules['start'] })}>
        <option value="none">{t('none')}</option>
        {!snapshot.team && <option value="ask" disabled={!agent}>{t('ask')}</option>}
        <option value="auto" disabled={!agent}>{t('auto')}</option>
      </select></label>
      <label className="field-label">{t('access')}<select aria-label={t('access')} value={rules.access} onChange={event => void save({ access: event.target.value as PhaseRules['access'] })}>
        <option value="profile">{t('profile')}</option>
        <option value="read-only" disabled={!readable}>{t('readOnly')}</option>
      </select></label>
    </div>
    {!agent && <p>{t('needsAgent')}</p>}
    {!readable && <p>{t('onlySome')}</p>}
    {readable && rules.access === 'read-only' && <p>{t('readHint')} {t('serversOff')}</p>}
    {!snapshot.team && <>
      <div className="phase-rules-choices">
        <label className="field-label">{t('next')}<select aria-label={t('next')} value={rules.next} onChange={event => goOn(event.target.value as PhaseRules['next'])}>
          <option value="project">{t('nextProject')}</option>
          <option value="stay">{t('nextStay')}</option>
          <option value="move" disabled={!byItself.length || rules.access === 'read-only'}>{t('nextMove')}</option>
          <option value="approval" disabled={!later.length}>{t('nextApproval')}</option>
        </select></label>
        {targets && <label className="field-label">{t('nextColumn')}<select aria-label={t('nextColumn')} value={fits ? rules.nextColumnId! : ''} onChange={event => void save({ nextColumnId: event.target.value })}>
          {!fits && <option value="" disabled>{t('nextChoose')}</option>}
          {targets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>}
      </div>
      {targets && <p>{!fits && <strong>{t('nextGone')} </strong>}{t(rules.next === 'move' ? 'moveHint' : 'approvalHint')}</p>}
    </>}
    <label className="field-label">{t('example')}<select aria-label={t('example')} value={card?.id ?? ''} onChange={event => setChosen(event.target.value)}>
      {!cards.length && <option value="">{t('noCard')}</option>}
      {cards.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
    </select></label>
    <PhaseSteps language={language} column={column} card={card ?? null} rules={rules} snapshot={snapshot}
      changed={JSON.stringify([rules, snapshot.columns.map(item => [item.id, item.name, item.autoStart]), column.agentId, column.model, column.effort, agent?.enabled, card?.columnId, snapshot.cardAgents?.[card?.id ?? ''], snapshot.sessions.filter(item => item.state === 'running').length])} />
  </section>;
}

function PhaseSteps({ language, column, card, rules, snapshot, changed }: { language: LanguagePreference; column: Column; card: Card | null; rules: PhaseRules; snapshot: ProjectSnapshot; changed: string }) {
  const t = phaseRulesCopy(language);
  const [preview, setPreview] = useState<PhasePreview | null>(null), [failed, setFailed] = useState(false), [round, setRound] = useState(0);
  const { projectId, id: columnId } = column, cardId = card?.id ?? null;
  useEffect(() => {
    let current = true;
    setFailed(false);
    window.studio.phasePreview({ projectId, columnId, cardId }).then(next => { if (current) setPreview(next); }, () => { if (current) { setPreview(null); setFailed(true); } });
    return () => { current = false; };
  }, [projectId, columnId, cardId, changed, round]);
  if (failed) return <p className="inline-error" role="alert">{t('unread')} <button className="text-button" type="button" onClick={() => setRound(value => value + 1)}>{t('again')}</button></p>;
  if (!preview) return null;
  const { entry, turnEnd, leave } = preview, agent = entry.agent?.name ?? t('anyAgent'), run = entry.outcome === 'asks' || entry.outcome === 'starts';
  const details = [entry.agent?.model, COLUMN_EFFORTS.find(item => item.value === entry.agent?.effort)?.label, entry.own === null ? null : t(entry.own ? 'own' : 'project'),
    rules.access === 'read-only' && t('readOnly'), entry.fixed && t('fixed')].filter(Boolean).join(' · ');
  return <dl className="phase-rules-steps" aria-label={t('preview')}>
    <dt>{t('entry')}</dt>
    <dd>{t(entry.outcome, { agent })}{run && details && <small>{details}</small>}
      {entry.blockers.length > 0 && <>{' '}{t(entry.outcome === 'asks' ? 'blockedAsk' : 'blockedAuto')}<ul>{entry.blockers.map(item => <li key={item}>{item}</li>)}</ul></>}</dd>
    <dt>{t('turnEnd')}</dt>
    <dd>{turnEnd.outcome === 'moves' ? t('moves', { column: turnEnd.column.name }) : t(turnEnd.outcome === 'waits' ? 'waitsToGo' : 'stays')}</dd>
    <dt>{t('leave')}</dt>
    <dd>{leave.outcome === 'reviewed' ? t('reviewed', { open: String(leave.open) }) : leave.outcome === 'free' ? t('free')
      : leave.column ? <>{t('goesTo', { column: leave.column.name })} {startsThere(t, snapshot, card, leave.column.id)}</> : t('goesOn')}</dd>
  </dl>;
}

/** An approval that would also start the agent of the next column says so. */
function startsThere(t: ReturnType<typeof phaseRulesCopy>, snapshot: ProjectSnapshot, card: Card | null, columnId: string): string | null {
  const column = snapshot.columns.find(item => item.id === columnId);
  if (!column?.autoStart || !column.agentId || card && snapshot.references?.includes(card.id)) return null;
  const own = card && agentOfCard(snapshot, card, columnId);
  if (own?.problem) return null;
  const agent = own ? own.agent : snapshot.agents.find(item => item.id === column.agentId);
  return t('startsThere', { agent: agent?.name ?? t('anyAgent'), column: column.name });
}

/** On the card: what waits for the person here, and the narrower rights of its column. */
export function PhaseNotice({ language, snapshot, card, blocked, mutate }: { language: LanguagePreference; snapshot: ProjectSnapshot; card: Card; blocked: boolean; mutate: Mutate }) {
  const t = phaseRulesCopy(language), wait = snapshot.phaseWaits?.[card.id];
  const rules = snapshot.phaseRules?.[card.columnId], reads = rules?.access === 'read-only';
  const column = snapshot.columns.find(item => item.id === card.columnId), later = column && rules?.next === 'approval' ? laterColumns(snapshot.columns, column) : [];
  const next = later.find(item => item.id === rules?.nextColumnId) ?? later[0];
  const taken = snapshot.sessions.some(session => session.cardId === card.id && session.state === 'running')
    || snapshot.workflows.some(flow => (flow.state === 'running' || flow.state === 'paused') && flow.cardIds.includes(card.id));
  const [busy, setBusy] = useState<'start' | 'leave' | null>(null), [used, setUsed] = useState(false), sent = useRef(false), place = useRef<HTMLDivElement>(null);
  if (card.archivedAt || !wait && !reads && !next && !used) return null;

  async function approve(kind: 'start' | 'leave', action: () => Promise<unknown>) {
    if (sent.current) return;
    sent.current = true; setBusy(kind); setUsed(true);
    // The button leaves with the approval. The focus stays here, so the keys of the panel keep working.
    place.current?.focus();
    await mutate(action);
    sent.current = false; setBusy(null);
  }

  return <div className="phase-start" ref={place} tabIndex={-1}>
    {wait?.kind === 'start' && <><p role="status">{t('waits', { agent: snapshot.agents.find(item => item.id === wait.agentId)?.name ?? t('anyAgent') })}</p>
      <button className="primary-button small" type="button" disabled={blocked || busy !== null} onClick={() => void approve('start', () => window.studio.approvePhaseStart({ projectId: card.projectId, cardId: card.id, entry: wait.entry }))}>{t(busy === 'start' ? 'starting' : 'approve')}</button></>}
    {next && <>{wait?.kind === 'leave' ? <p role="status">{t('leaveWaits')} {startsThere(t, snapshot, card, next.id)}</p> : <p>{t('leaveRule')} {!taken && startsThere(t, snapshot, card, next.id)}</p>}
      {!taken && <button className={`${wait?.kind === 'leave' ? 'primary' : 'secondary'}-button small`} type="button" disabled={busy !== null}
        onClick={() => void approve('leave', () => window.studio.moveCard({ id: card.id, columnId: next.id, approval: moveApproval(snapshot, card, next.id) }))}>{busy === 'leave' ? t('moving') : t('approveTo', { column: next.name })}</button>}</>}
    {reads && <p className="field-help">{t('cardReads')}</p>}
  </div>;
}

/** In the column header: the rules that the agent sign there does not show. */
export function PhaseMark({ language, rules }: { language: LanguagePreference; rules?: PhaseRules }) {
  const t = phaseRulesCopy(language), Icon = rules?.start === 'ask' || rules?.next === 'approval' ? LockKeyhole : rules?.next === 'move' ? ArrowRight : Eye;
  const label = rules && [rules.start === 'ask' && t('markAsk'), rules.access === 'read-only' && t('readOnly'), rules.next === 'approval' && t('markApproval'), rules.next === 'move' && t('nextMove')].filter(Boolean).join(' · ');
  return label ? <span className="column-indicator" role="img" aria-label={label} title={label}><Icon size={13} aria-hidden="true" /></span> : null;
}

/** In the move dialog, next to the hint of an automatic start. */
export function PhaseMoveHint({ language, snapshot, card, column }: { language: LanguagePreference; snapshot: ProjectSnapshot; card: Card; column: Column }) {
  const t = phaseRulesCopy(language), rules = snapshot.phaseRules?.[column.id];
  const task = !snapshot.references?.includes(card.id);
  const text = [wantsApproval(snapshot.phaseRules, snapshot.columns, card.columnId, column.id) && t('leaveRule'),
    task && rules?.start === 'ask' && column.agentId && t('moveAsk'), task && rules?.access === 'read-only' && t('moveReads')].filter(Boolean).join(' ');
  return text ? <p className="field-help">{text}</p> : null;
}
