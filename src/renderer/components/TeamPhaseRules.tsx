import { useRef, useState } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { canOnlyRead, type PhaseRules } from '../../shared/phase-rules';
import { FIXABLE_KINDS, validTeamModel, type AgentKind, type TeamAgentSetting } from '../../shared/team-card-agent';
import type { TeamRulesChange, TeamRulesReceipt } from '../../shared/team-phase-rules';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import { teamAgentName, teamAgentOf } from '../team-card-agent-view';
import { teamFailure } from '../team-failure';
import { useInstantChoice } from '../use-instant-choice';
import { nextColumns, phaseColumns, teamApproval, teamPhasePreview } from '../team-phase-view';
import { agentKindName } from './AgentIdentity';
import { AgentModelFields, levelNeedsProof, useCodexModels } from './AgentSetup';
import { cardAgentCopy } from './card-agent-language';
import { phaseRulesCopy, type PhaseRulesText } from './phase-rules-language';
import { ExampleCard, exampleOf, PhaseRuleFields, PhaseRulesOrigin, PhaseStepList } from './PhaseRules';
import { hostBlocksMove, TeamAgentMoveHint } from './TeamAgentMoveHint';
import { useTeamReferences } from './TeamCardReferences';
import { cardFieldLabels } from './team-card-fields-language';

type Lane = CollaborativeTeamBoard['columns'][number];
type Item = CollaborativeTeamBoard['cards'][number];
type Text = ReturnType<typeof phaseRulesCopy>;
type Settings = {
  language: LanguagePreference; scope: Pick<TeamRulesChange, 'workspaceId' | 'projectId' | 'expectedMemberId'>;
  columns: Lane[]; cards: Item[]; column: Lane;
  /** No device runs the columns, so the team itself names their agents and nothing starts at once. */
  teamAgents: boolean; canEdit: boolean; reload: () => Promise<void>;
};

const startText: Record<PhaseRules['start'], PhaseRulesText> = { none: 'none', ask: 'ask', auto: 'auto' };
const nextText: Record<PhaseRules['next'], PhaseRulesText> = { project: 'nextProject', stay: 'nextStay', move: 'nextMove', approval: 'nextApproval' };

/** The rules of a shared column. Everybody reads them, owners and admins change them. */
export function TeamPhaseRulesSettings({ language, scope, columns, cards, column, teamAgents, canEdit, reload }: Settings) {
  const t = phaseRulesCopy(language, true), references = useTeamReferences()?.ids;
  const [sent, setSent] = useState<PhaseRules | null>(null), [problem, setProblem] = useState(''), [chosen, setChosen] = useState<string | null>(null);
  // A field that is locked while saving would drop the focus. A second choice waits its turn instead and builds on what the first one saved.
  const line = useRef<Promise<unknown>>(Promise.resolve()), receipt = useRef<TeamRulesReceipt | null>(null), latest = useRef(column);
  latest.current = column;
  if (!column.rules) return null;
  const { start, access, next, nextColumnId } = column.rules, saved: PhaseRules = { start, access, next, nextColumnId }, rules = sent ?? saved;
  const agent = column.agent ?? null, { later, byItself } = nextColumns(columns, column.id);
  const open = cards.filter(card => !card.completedAt), lanes = phaseColumns(columns);
  const card = open.find(item => item.id === chosen) ?? exampleOf(open, lanes, lanes.find(item => item.id === column.id)!);

  function save(change: Partial<PhaseRules>, nextAgent?: TeamAgentSetting | null): Promise<boolean> {
    const turn = line.current.then(() => send(change, nextAgent));
    line.current = turn;
    return turn;
  }

  async function send(change: Partial<PhaseRules>, nextAgent?: TeamAgentSetting | null): Promise<boolean> {
    const base = receipt.current && receipt.current.revision > (latest.current.revision ?? 0) ? receipt.current : latest.current;
    if (base.revision === undefined || !base.rules) return false;
    const { start, access, next, nextColumnId } = base.rules, wanted: PhaseRules = { start, access, next, nextColumnId, ...change };
    let done = false;
    setSent(wanted); setProblem('');
    try {
      receipt.current = await window.studio.setTeamPhaseRules({ ...scope, columnId: column.id, expectedRevision: base.revision, rules: wanted, ...(nextAgent !== undefined && { agent: nextAgent }) });
      done = true;
    } catch (reason) { setProblem(teamFailure(reason, language)); }
    try { await reload(); } catch { /* The board shows its own connection status. */ }
    setSent(null);
    return done;
  }

  return <section className="column-settings-section phase-rules" aria-labelledby="phase-rules-title">
    <h3 id="phase-rules-title">{t('title')}</h3>
    <PhaseRulesOrigin t={t} rules={column.rules} confirm={canEdit ? () => void save({}) : undefined} />
    {canEdit ? <>
      {teamAgents && <ColumnAgent language={language} t={t} agent={agent} rules={rules} save={save} />}
      <PhaseRuleFields t={t} rules={rules} ready={Boolean(agent)} readable={!agent || canOnlyRead(agent.kind)} later={later} byItself={byItself}
        auto={teamAgents ? 'absent' : 'locked'} widen={teamAgents} save={async change => { await save(change); }}>
        {!teamAgents && <p>{t('hostOnly')} {!agent && t('needsHost')}</p>}
      </PhaseRuleFields>
      {problem && <p className="inline-error" role="alert">{problem}</p>}
    </> : <>
      <dl className="phase-rules-steps">
        {agent && <><dt>{t('columnAgent')}</dt><dd>{teamAgentName(language, agent)}</dd></>}
        <dt>{t('start')}</dt><dd>{t(startText[rules.start])}</dd>
        <dt>{t('access')}</dt><dd>{t(rules.access === 'read-only' ? 'readOnly' : 'profile')}</dd>
        <dt>{t('next')}</dt><dd>{t(nextText[rules.next])}{rules.nextColumnId && <> · {columns.find(item => item.id === rules.nextColumnId)?.name}</>}</dd>
      </dl>
      <p>{t('onlyAdmins')}</p>
    </>}
    <ExampleCard t={t} cards={open} card={card} choose={setChosen} />
    <PhaseStepList language={language} t={t} rules={rules} preview={teamPhasePreview(language, columns, { ...column, rules: { ...column.rules, ...rules } }, card ?? null, Boolean(card && references?.has(card.id)))}
      startsThere={id => startsThere(language, t, columns, card, id, Boolean(card && references?.has(card.id)))} />
  </section>;
}

const same = (a: TeamAgentSetting | null, b: TeamAgentSetting | null) => a?.kind === b?.kind && a?.model === b?.model && a?.effort === b?.effort;

/** Where no device runs the project, the team names the agent that fits a column. Everybody starts it on their own device. */
function ColumnAgent({ language, t, agent, rules, save }: {
  language: LanguagePreference; t: Text; agent: TeamAgentSetting | null; rules: PhaseRules; save: (change: Partial<PhaseRules>, agent: TeamAgentSetting | null) => Promise<boolean>;
}) {
  const programOf = (value: TeamAgentSetting | null) => value ? { id: value.kind, kind: value.kind, model: null } : undefined;
  const choice = useInstantChoice<TeamAgentSetting | null>({
    saved: agent, same,
    ready: value => !(value?.model && !validTeamModel(value.model)) && !levelNeedsProof(programOf(value), { model: value?.model ?? '', effort: value?.effort ?? '' },
      agent && { agentId: agent.kind, model: agent.model, effort: agent.effort }, codex.models, 'card-run'),
    // Without an agent there is nothing to start, so the offer goes with it.
    send: value => save(value ? {} : { start: 'none' }, value),
  });
  const { value } = choice, codex = useCodexModels(value?.kind === 'codex');
  const badModel = Boolean(value?.model && !validTeamModel(value.model));

  return <form className="phase-rules-agent" onSubmit={event => { event.preventDefault(); void choice.settle(); }} onBlur={() => void choice.settle()}>
    <label className="field-label">{t('columnAgent')}<select aria-label={t('columnAgent')} value={value?.kind ?? ''}
      onChange={event => void choice.choose(event.target.value ? { kind: event.target.value as AgentKind, model: null, effort: null } : null)}>
      <option value="">{t('noAgent')}</option>
      {FIXABLE_KINDS.map(kind => <option key={kind} value={kind} disabled={rules.access === 'read-only' && !canOnlyRead(kind)}>{agentKindName(kind, language)}</option>)}
    </select></label>
    {value && <AgentModelFields profile={programOf(value)} model={value.model ?? ''} effort={value.effort ?? ''} codex={codex} place="card-run"
      onModel={(model, effort) => choice.type({ ...value, model: model.trim() || null, effort: effort || null })} onEffort={effort => void choice.choose({ ...value, effort: effort || null })} />}
    {badModel && <p className="inline-error" role="alert">{cardAgentCopy(language)('badModel')}</p>}
    <p>{t('agentHint')}</p>
    {choice.held && <p role="status">{boardLabels(language)('notSaved')}</p>}
  </form>;
}

/** An approval that would also start an agent on the device of the owner says so. */
function startsThere(language: LanguagePreference, t: Text, columns: Lane[], card: Pick<Item, 'agent' | 'columnId'> | null | undefined, columnId: string, reference: boolean): string | null {
  const column = columns.find(item => item.id === columnId);
  if (!column?.startsAgent || reference || card && hostBlocksMove(card, column)) return null;
  const agent = card ? teamAgentOf({ columns }, card, columnId)?.setting : column.agent;
  return t('startsThere', { agent: agent ? agentKindName(agent.kind, language) : t('anyAgent'), column: column.name });
}

/** Before a move: what the rules of both columns ask for. */
export function TeamPhaseMoveHint({ language, columns, card, columnId, reference = false }: {
  language: LanguagePreference; columns: Pick<Lane, 'id' | 'name' | 'startsAgent' | 'agent' | 'rules'>[]; card: Pick<Item, 'columnId' | 'agent' | 'phase' | 'workflowBound'>; columnId: string; reference?: boolean;
}) {
  const t = phaseRulesCopy(language, true), rules = columns.find(column => column.id === columnId)?.rules;
  const text = [card.workflowBound && cardFieldLabels(language)('workflowMove'), teamApproval(columns, card, columnId) && t('leaveRule'),
    !reference && rules?.start === 'ask' && teamAgentOf({ columns }, card, columnId) && t('moveAsk'), !reference && rules?.access === 'read-only' && t('moveReads')].filter(Boolean).join(' ');
  return text ? <p className="card-agent-move-hint" role="status">{text}</p> : null;
}

/** On a shared card: what waits here for somebody, and the narrower rights of its column. */
export function TeamPhaseNotice({ language, columns, card, approve, reachable = () => true, start, reference = false }: {
  language: LanguagePreference; columns: Lane[]; card: Item; reference?: boolean;
  /** Missing while this person cannot move the card. */
  approve?: (columnId: string) => void;
  /** Whether this person may move cards into that column at all. */
  reachable?: (columnId: string) => boolean;
  /** Leads to the start on this device. Missing for somebody who may not start agents. */
  start?: () => void;
}) {
  const t = phaseRulesCopy(language, true), place = useRef<HTMLDivElement>(null), [used, setUsed] = useState(false);
  const rules = columns.find(column => column.id === card.columnId)?.rules, wait = card.phase?.wait, reads = rules?.access === 'read-only';
  const later = rules?.next === 'approval' ? nextColumns(columns, card.columnId).later : [], next = later.find(item => item.id === rules?.nextColumnId) ?? later[0];
  if (wait !== 'start' && !reads && !next && !used) return null;
  const taken = Boolean(card.memberRun || card.runningSince), open = next && approve && !taken && reachable(next.id), blocked = next && hostBlocksMove(card, next, reference), then = next && !taken && startsThere(language, t, columns, card, next.id, reference);
  return <div className="phase-start" ref={place} tabIndex={-1}>
    {wait === 'start' && <><p role="status">{t('waitsMember')}</p>
      {start && <button className="primary-button small" type="button" onClick={start}>{t('toStart')}</button>}</>}
    {next && <>{wait === 'leave' ? <p role="status">{t('leaveWaits')} {then}</p> : <p>{t('leaveRule')} {then}</p>}
      {open && <TeamAgentMoveHint language={language} columns={columns} card={card} columnId={next.id} reference={reference} />}
      {open && !blocked && card.workflowBound && <p className="card-agent-move-hint" role="status">{cardFieldLabels(language)('workflowMove')}</p>}
      {open && !blocked && <button className={`${wait === 'leave' ? 'primary' : 'secondary'}-button small`} type="button" onClick={() => {
        // The button leaves with the approval. The focus stays here, so the keys of the card keep working.
        setUsed(true); place.current?.focus(); approve(next.id);
      }}>{t('approveTo', { column: next.name })}</button>}</>}
    {reads && <p className="field-help">{t('cardReads')}</p>}
  </div>;
}
