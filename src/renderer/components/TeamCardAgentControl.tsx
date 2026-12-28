import { Pin } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import { FIXABLE_KINDS, validTeamModel, type AgentKind, type TeamAgentSetting } from '../../shared/team-card-agent';
import type { ColumnEffort } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { teamAgentName, teamAgentOf } from '../team-card-agent-view';
import { teamFailure } from '../team-failure';
import { useCardChoice } from '../use-card-choice';
import { agentKindName } from './AgentIdentity';
import { AgentModelFields, levelNeedsProof, useCodexModels } from './AgentSetup';
import { cardAgentCopy } from './card-agent-language';
import { cardFieldLabels } from './team-card-fields-language';
import './card-agent-choice.css';

type Card = Pick<CollaborativeTeamBoard['cards'][number], 'id' | 'columnId' | 'revision' | 'agent' | 'memberRun' | 'runningSince'>;
// One text per choice, so that an unsent one can be compared with what the team has saved meanwhile.
const packed = (agent: TeamAgentSetting | null | undefined) => agent ? JSON.stringify([agent.kind, agent.model, agent.effort]) : null;
function unpacked(value: string | null): TeamAgentSetting | null {
  if (!value) return null;
  const [kind, model, effort] = JSON.parse(value) as [AgentKind, string | null, ColumnEffort | null];
  return { kind, model, effort };
}

/** The agent the team set for this card, its origin, and the device that works on it. A person in charge is a separate field. */
export function TeamCardAgentControl({ language, workspaceId, projectId, expectedMemberId, card, columns, members, canManageTask, onReload, onSaved }: {
  language: LanguagePreference; workspaceId: string; projectId: string; expectedMemberId: string;
  card: Card; columns: CollaborativeTeamBoard['columns']; members: Pick<TeamProjectMember, 'id' | 'displayName'>[] | null;
  canManageTask: boolean; onReload: () => Promise<void>; onSaved?: () => void;
}) {
  const t = cardAgentCopy(language), field = cardFieldLabels(language);
  const [choosing, setChoosing] = useState(Boolean(card.agent));
  const draft = useCardChoice({ cardId: card.id, revision: card.revision, current: packed(card.agent), reload: onReload,
    onSaved, send: (value, request) => window.studio.setTeamCardAgent({ workspaceId, projectId, cardId: card.id, expectedMemberId, agent: unpacked(value), ...request }) });
  const agent = unpacked(draft.value);
  const view = teamAgentOf({ columns }, card);
  const fixing = Boolean(agent) || (choosing && !draft.pending);
  const profile = agent ? { id: agent.kind, kind: agent.kind, model: null } : undefined;
  const codex = useCodexModels(canManageTask && fixing && agent?.kind === 'codex');
  const badModel = Boolean(agent?.model && !validTeamModel(agent.model));
  const unproven = levelNeedsProof(profile, { model: agent?.model ?? '', effort: agent?.effort ?? '' },
    card.agent && { agentId: card.agent.kind, model: card.agent.model, effort: card.agent.effort }, codex.models, 'card-run');
  const by = card.agent && members?.find(item => item.id === card.agent!.by)?.displayName;
  const run = card.memberRun;
  const choose = (next: Partial<TeamAgentSetting>) => draft.choose(packed({ ...(agent ?? { kind: 'codex', model: null, effort: null }), ...next }));

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!badModel && !unproven) void draft.apply();
  }
  return <section className="team-card-assignee card-agent-setting team-card-agent-control" aria-label={t('title')}>
    <dl className="team-card-fact"><dt>{t('agent')}</dt><dd>{!view ? t('teamNoAgent') : view.source === 'card'
      ? <><Pin size={14} aria-hidden="true" />{t('fixed')} · {teamAgentName(language, view.setting)}</>
      : <>{t('follows', { column: view.columnName })} · {teamAgentName(language, view.setting)}</>}</dd></dl>
    {!view && <p className="field-help">{t('teamNone')}</p>}
    {view?.replaces && <p className="field-help">{t('replaces', { agent: teamAgentName(language, view.replaces), column: view.columnName })}</p>}
    {by && <p className="field-help">{t('fixedBy', { name: by })}</p>}
    {card.agent?.hostReady === false && <p className="field-help">{t('hostUnreleased')}</p>}
    <dl className="team-card-fact"><dt>{t('device')}</dt><dd>{run
      ? [t('deviceOf', { name: run.actorName }), run.agent && teamAgentName(language, run.agent)].filter(Boolean).join(' · ')
      : t(card.runningSince ? 'deviceHost' : 'deviceNone')}</dd></dl>
    {canManageTask && <form className="card-agent-form" onSubmit={submit}>
      <div className="card-agent-modes" role="radiogroup" aria-label={t('title')}>
        <label><input type="radio" name={`team-agent-${card.id}`} checked={!fixing} disabled={draft.busy}
          onChange={() => { setChoosing(false); draft.choose(null); }} />{t('byColumn')}</label>
        <label><input type="radio" name={`team-agent-${card.id}`} checked={fixing} disabled={draft.busy}
          onChange={() => { setChoosing(true); draft.choose(packed(card.agent)); }} />{t('fix')}</label>
      </div>
      {fixing && <>
        <label className="field-label">{t('agent')}<select value={agent?.kind ?? ''} disabled={draft.busy}
          onChange={event => choose({ kind: event.currentTarget.value as AgentKind, model: null, effort: null })}>
          {!agent && <option value="" disabled>{t('choose')}</option>}
          {FIXABLE_KINDS.map(kind => <option key={kind} value={kind}>{agentKindName(kind, language)}</option>)}
        </select></label>
        {agent && <AgentModelFields profile={profile} model={agent.model ?? ''} effort={agent.effort ?? ''} codex={codex} place="card-run" disabled={draft.busy}
          onModel={(model, effort) => choose({ model: model.trim() || null, effort: effort || null })} onEffort={effort => choose({ effort: effort || null })} />}
      </>}
      {(draft.pending || fixing) && <button type="submit" className="secondary-button small" disabled={draft.busy || !draft.pending || badModel || unproven}>
        {draft.busy ? field('saving') : draft.uncertain ? field('resend') : t('teamSave')}</button>}
      {badModel && <p className="inline-error" role="alert">{t('badModel')}</p>}
      {fixing && <p className="field-help">{t('teamHint')}</p>}
    </form>}
    {draft.problem && <p className="inline-error" role="alert">{teamFailure(draft.problem, language)}{' '}
      <button type="button" className="text-button" onClick={() => void draft.refresh()}>{field('reload')}</button></p>}
  </section>;
}
