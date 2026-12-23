import { ArrowRight, Eye, LockKeyhole } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { agentOfCard } from '../../shared/card-agent-choice';
import { canOnlyRead, columnRules, laterColumns, moveApproval, wantsApproval, type PhasePreview, type PhaseRules } from '../../shared/phase-rules';
import type { TeamPhaseRules } from '../../shared/team-phase-rules';
import type { Card, Column, ProjectSnapshot } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { levelName } from './AgentSetup';
import { phaseRulesCopy } from './phase-rules-language';
import type { Mutate } from './shared';
import './phase-rules.css';

/** The card a reader most likely wants to see: the next one that could arrive from the left. */
export function exampleOf<T extends { columnId: string }>(cards: readonly T[], columns: readonly Pick<Column, 'id' | 'position'>[], column: Pick<Column, 'id' | 'position'>): T | undefined {
  const before = columns.filter(item => item.position < column.position).sort((a, b) => b.position - a.position);
  return before.map(item => cards.find(card => card.columnId === item.id)).find(Boolean) ?? cards.find(card => card.columnId !== column.id) ?? cards[0];
}

type Text = ReturnType<typeof phaseRulesCopy>;
type Target = { id: string; name: string };

/** Start, rights and the way on of one column. Every choice is saved at once. */
export function PhaseRuleFields({ t, rules, ready, readable, later, byItself, auto = 'open', widen = true, children, save }: {
  t: Text; rules: PhaseRules; ready: boolean; readable: boolean; later: readonly Target[]; byItself: readonly Target[];
  /** Whether the reader may turn on the immediate start here. It is left out where no device runs the column. */
  auto?: 'open' | 'locked' | 'absent'; widen?: boolean; children?: ReactNode; save: (change: Partial<PhaseRules>) => Promise<void>;
}) {
  const targets = rules.next === 'move' ? byItself : rules.next === 'approval' ? later : null, fits = targets?.some(item => item.id === rules.nextColumnId);
  function goOn(next: PhaseRules['next']) {
    const to = next === 'move' ? byItself : next === 'approval' ? later : [];
    void save({ next, nextColumnId: (to.find(item => item.id === rules.nextColumnId) ?? to[0])?.id ?? null });
  }
  return <>
    <div className="phase-rules-choices">
      <label className="field-label">{t('start')}<select aria-label={t('start')} value={rules.start} onChange={event => void save({ start: event.target.value as PhaseRules['start'] })}>
        <option value="none">{t('none')}</option>
        <option value="ask" disabled={!ready}>{t('ask')}</option>
        {(auto !== 'absent' || rules.start === 'auto') && <option value="auto" disabled={rules.start !== 'auto' && (!ready || auto === 'locked')}>{t('auto')}</option>}
      </select></label>
      <label className="field-label">{t('access')}<select aria-label={t('access')} value={rules.access} onChange={event => void save({ access: event.target.value as PhaseRules['access'] })}>
        <option value="profile" disabled={!widen && rules.access !== 'profile'}>{t('profile')}</option>
        <option value="read-only" disabled={!readable || rules.next === 'move'}>{t('readOnly')}</option>
      </select></label>
    </div>
    {children}
    {!readable && <p>{t('onlySome')}</p>}
    {readable && rules.access === 'read-only' && <p>{t('readHint')} {t('serversOff')}</p>}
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
  </>;
}

/** Who set the rules, and that they rest once this person may no longer decide it. */
export function PhaseRulesOrigin({ t, rules, confirm }: { t: Text; rules: TeamPhaseRules; confirm?: () => void }) {
  return <>
    {rules.by && <p>{t('setBy', { name: rules.by })}</p>}
    {rules.resting && <p role="status">{t('rests')} {confirm && <button className="text-button" type="button" onClick={confirm}>{t('confirm')}</button>}</p>}
  </>;
}

export function ExampleCard({ t, cards, card, choose }: { t: Text; cards: readonly { id: string; title: string }[]; card: { id: string } | undefined; choose: (id: string) => void }) {
  return <label className="field-label">{t('example')}<select aria-label={t('example')} value={card?.id ?? ''} onChange={event => choose(event.target.value)}>
    {!cards.length && <option value="">{t('noCard')}</option>}
    {cards.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
  </select></label>;
}

/** Start and rights of one column, and what they do with a real card. Every choice is saved at once and starts nothing. */
export function PhaseRulesSettings({ language, column, snapshot, mutate }: { language: LanguagePreference; column: Column; snapshot: ProjectSnapshot; mutate: Mutate }) {
  const t = phaseRulesCopy(language, Boolean(snapshot.team)), shared: TeamPhaseRules | undefined = snapshot.phaseRules?.[column.id];
  const { start, access, next, nextColumnId } = columnRules(snapshot.phaseRules, column), rules: PhaseRules = { start, access, next, nextColumnId };
  const agent = snapshot.agents.find(item => item.id === column.agentId);
  const cards = snapshot.cards.filter(card => !card.archivedAt && !card.completedAt);
  const [chosen, setChosen] = useState<string | null>(null);
  const card = cards.find(item => item.id === chosen) ?? exampleOf(cards, snapshot.columns, column);
  // A field that is locked while saving would drop the focus.
  const saving = useRef(false);

  async function save(change: Partial<PhaseRules>) {
    if (saving.current) return;
    saving.current = true;
    await mutate(() => window.studio.setPhaseRules({ projectId: column.projectId, columnId: column.id, rules: { ...rules, ...change }, expected: rules }));
    saving.current = false;
  }

  return <section className="column-settings-section phase-rules" aria-labelledby="phase-rules-title">
    <h3 id="phase-rules-title">{t('title')}</h3>
    {shared && <PhaseRulesOrigin t={t} rules={shared} confirm={() => void save({})} />}
    <PhaseRuleFields t={t} rules={rules} ready={Boolean(agent)} readable={!agent || canOnlyRead(agent.kind)} later={laterColumns(snapshot.columns, column)} byItself={laterColumns(snapshot.columns, column, true)} save={save}>
      {!agent && <p>{t('needsAgent')}</p>}</PhaseRuleFields>
    <ExampleCard t={t} cards={cards} card={card} choose={setChosen} />
    <PhaseSteps language={language} column={column} card={card ?? null} rules={rules} snapshot={snapshot}
      changed={JSON.stringify([rules, shared?.resting, snapshot.columns.map(item => [item.id, item.name, item.autoStart]), column.agentId, column.model, column.effort, agent?.enabled, card?.columnId, snapshot.cardAgents?.[card?.id ?? ''], snapshot.sessions.filter(item => item.state === 'running').length])} />
  </section>;
}

function PhaseSteps({ language, column, card, rules, snapshot, changed }: { language: LanguagePreference; column: Column; card: Card | null; rules: PhaseRules; snapshot: ProjectSnapshot; changed: string }) {
  const t = phaseRulesCopy(language, Boolean(snapshot.team));
  const [preview, setPreview] = useState<PhasePreview | null>(null), [failed, setFailed] = useState(false), [round, setRound] = useState(0);
  const { projectId, id: columnId } = column, cardId = card?.id ?? null;
  useEffect(() => {
    let current = true;
    setFailed(false);
    window.studio.phasePreview({ projectId, columnId, cardId }).then(next => { if (current) setPreview(next); }, () => { if (current) { setPreview(null); setFailed(true); } });
    return () => { current = false; };
  }, [projectId, columnId, cardId, changed, round]);
  if (failed) return <p className="inline-error" role="alert">{t('unread')} <button className="text-button" type="button" onClick={() => setRound(value => value + 1)}>{t('again')}</button></p>;
  return preview && <PhaseStepList language={language} t={t} preview={preview} rules={rules} startsThere={id => startsThere(t, snapshot, card, id)} />;
}

/** Arrival, end of a run and leaving, in the order a card goes through them. */
export function PhaseStepList({ language, t, preview, rules, startsThere }: { language: LanguagePreference; t: Text; preview: PhasePreview; rules: PhaseRules; startsThere: (columnId: string) => string | null }) {
  const { entry, turnEnd, leave } = preview, agent = entry.agent?.name ?? t('anyAgent'), run = entry.outcome === 'asks' || entry.outcome === 'starts';
  const details = [entry.agent?.model, entry.agent?.effort && levelName(entry.agent.effort, language), entry.own === null ? null : t(entry.own ? 'own' : 'project'),
    rules.access === 'read-only' && t('readOnly'), entry.fixed && t('fixed')].filter(Boolean).join(' · ');
  return <dl className="phase-rules-steps" aria-label={t('preview')}>
    <dt>{t('entry')}</dt>
    <dd>{t(entry.outcome, { agent })}{run && details && <small>{details}</small>}
      {entry.blockers.length > 0 && <>{' '}{t(entry.outcome === 'asks' ? 'blockedAsk' : 'blockedAuto')}<ul>{entry.blockers.map(item => <li key={item}>{item}</li>)}</ul></>}</dd>
    <dt>{t('turnEnd')}</dt>
    <dd>{turnEnd.outcome === 'moves' ? t('moves', { column: turnEnd.column.name }) : t(turnEnd.outcome === 'waits' ? 'waitsToGo' : 'stays')}</dd>
    <dt>{t('leave')}</dt>
    <dd>{leave.outcome === 'reviewed' ? t('reviewed', { open: String(leave.open) }) : leave.outcome === 'free' ? t('free')
      : leave.column ? <>{t('goesTo', { column: leave.column.name })} {startsThere(leave.column.id)}</> : t('goesOn')}</dd>
  </dl>;
}

/** An approval that would also start the agent of the next column says so. */
function startsThere(t: Text, snapshot: ProjectSnapshot, card: Card | null, columnId: string): string | null {
  const column = snapshot.columns.find(item => item.id === columnId);
  if (!column?.autoStart || !column.agentId || card && snapshot.references?.includes(card.id)) return null;
  const own = card && agentOfCard(snapshot, card, columnId);
  if (own?.problem) return null;
  const agent = own ? own.agent : snapshot.agents.find(item => item.id === column.agentId);
  return t('startsThere', { agent: agent?.name ?? t('anyAgent'), column: column.name });
}

/** On the card: what waits for the person here, and the narrower rights of its column. */
export function PhaseNotice({ language, snapshot, card, blocked, mutate }: { language: LanguagePreference; snapshot: ProjectSnapshot; card: Card; blocked: boolean; mutate: Mutate }) {
  const t = phaseRulesCopy(language, Boolean(snapshot.team)), wait = snapshot.phaseWaits?.[card.id];
  const rules = snapshot.phaseRules?.[card.columnId], reads = rules?.access === 'read-only';
  const column = snapshot.columns.find(item => item.id === card.columnId), later = column && rules?.next === 'approval' ? laterColumns(snapshot.columns, column) : [];
  const next = later.find(item => item.id === rules?.nextColumnId) ?? later[0];
  const taken = snapshot.sessions.some(session => session.cardId === card.id && session.state === 'running')
    || snapshot.phaseBusy?.includes(card.id) || snapshot.workflows.some(flow => (flow.state === 'running' || flow.state === 'paused') && flow.cardIds.includes(card.id));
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
export function PhaseMark({ language, rules, team = false }: { language: LanguagePreference; rules?: PhaseRules; team?: boolean }) {
  const t = phaseRulesCopy(language, team), Icon = rules?.start === 'ask' || rules?.next === 'approval' ? LockKeyhole : rules?.next === 'move' ? ArrowRight : Eye;
  const label = rules && [rules.start === 'ask' && t('markAsk'), rules.access === 'read-only' && t('readOnly'), rules.next === 'approval' && t('markApproval'), rules.next === 'move' && t('nextMove')].filter(Boolean).join(' · ');
  return label ? <span className="column-indicator" role="img" aria-label={label} title={label}><Icon size={13} aria-hidden="true" /></span> : null;
}

/** In the move dialog, next to the hint of an automatic start. */
export function PhaseMoveHint({ language, snapshot, card, column }: { language: LanguagePreference; snapshot: ProjectSnapshot; card: Card; column: Column }) {
  const t = phaseRulesCopy(language, Boolean(snapshot.team)), rules = snapshot.phaseRules?.[column.id];
  const task = !snapshot.references?.includes(card.id);
  const text = [wantsApproval(snapshot.phaseRules, snapshot.columns, card.columnId, column.id) && t('leaveRule'),
    task && rules?.start === 'ask' && column.agentId && t('moveAsk'), task && rules?.access === 'read-only' && t('moveReads')].filter(Boolean).join(' ');
  return text ? <p className="field-help">{text}</p> : null;
}
