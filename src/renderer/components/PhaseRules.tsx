import { useEffect, useRef, useState } from 'react';
import { COLUMN_EFFORTS } from '../../shared/column-settings';
import { canOnlyRead, columnRules, type PhasePreview, type PhaseRules } from '../../shared/phase-rules';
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

  async function save(change: Partial<PhaseRules>) {
    if (saving.current) return;
    saving.current = true;
    await mutate(() => window.studio.setPhaseRules({ projectId: column.projectId, columnId: column.id, rules: { ...rules, ...change }, expected: rules }));
    saving.current = false;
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
    {readable && rules.access === 'read-only' && <p>{t('readHint')}{agent?.kind === 'codex' && ` ${t('mcpHint')}`}</p>}
    <label className="field-label">{t('example')}<select aria-label={t('example')} value={card?.id ?? ''} onChange={event => setChosen(event.target.value)}>
      {!cards.length && <option value="">{t('noCard')}</option>}
      {cards.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
    </select></label>
    <PhaseSteps language={language} column={column} cardId={card?.id ?? null} rules={rules}
      changed={JSON.stringify([rules, column.agentId, column.model, column.effort, agent?.enabled, card?.columnId, snapshot.cardAgents?.[card?.id ?? ''], snapshot.sessions.filter(item => item.state === 'running').length])} />
  </section>;
}

function PhaseSteps({ language, column, cardId, rules, changed }: { language: LanguagePreference; column: Column; cardId: string | null; rules: PhaseRules; changed: string }) {
  const t = phaseRulesCopy(language);
  const [preview, setPreview] = useState<PhasePreview | null>(null), [failed, setFailed] = useState(false), [round, setRound] = useState(0);
  const { projectId, id: columnId } = column;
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
    <dd>{turnEnd.outcome === 'moves' ? t('moves', { column: turnEnd.column.name }) : t('stays')}</dd>
    <dt>{t('leave')}</dt>
    <dd>{leave.outcome === 'reviewed' ? t('reviewed', { open: String(leave.open) }) : t('free')}</dd>
  </dl>;
}

/** On the card: an arrival that waits for the person, and the narrower rights of its column. */
export function PhaseStartNotice({ language, snapshot, card, blocked, mutate }: { language: LanguagePreference; snapshot: ProjectSnapshot; card: Card; blocked: boolean; mutate: Mutate }) {
  const t = phaseRulesCopy(language), wait = snapshot.phaseWaits?.[card.id];
  const reads = snapshot.phaseRules?.[card.columnId]?.access === 'read-only';
  const [starting, setStarting] = useState(false), sent = useRef(false);
  if (card.archivedAt || (!wait && !reads)) return null;

  async function approve() {
    if (sent.current || !wait) return;
    sent.current = true; setStarting(true);
    await mutate(() => window.studio.approvePhaseStart({ projectId: card.projectId, cardId: card.id, entry: wait.entry }));
    sent.current = false; setStarting(false);
  }

  return <div className="phase-start">
    {wait && <><p role="status">{t('waits', { agent: snapshot.agents.find(item => item.id === wait.agentId)?.name ?? t('anyAgent') })}</p>
      <button className="primary-button small" type="button" disabled={blocked || starting} onClick={() => void approve()}>{t(starting ? 'starting' : 'approve')}</button></>}
    {reads && <p className="field-help">{t('cardReads')}</p>}
  </div>;
}

/** In the move dialog, next to the hint of an automatic start. */
export function PhaseMoveHint({ language, snapshot, column }: { language: LanguagePreference; snapshot: ProjectSnapshot; column: Column }) {
  const t = phaseRulesCopy(language), rules = snapshot.phaseRules?.[column.id];
  const text = [rules?.start === 'ask' && column.agentId && t('moveAsk'), rules?.access === 'read-only' && t('moveReads')].filter(Boolean).join(' ');
  return text ? <p className="field-help">{text}</p> : null;
}
