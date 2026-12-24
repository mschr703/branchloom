import { useState } from 'react';
import { useUiLanguage } from '../ui-language';
import { availabilityText } from './agent-availability-language';
import { agentPrograms } from '../../shared/agent-program';
import { agentLabels } from './agent-language';
import { AGENT_ROLES, type AgentPreset } from '../../shared/types';
import { AGENT_KIND_NAMES, agentKindName, AgentProviderMark, AgentRoleMark, agentRoleName } from './AgentIdentity';
import { AgentProgramPathButton } from './AgentProgramHelp';
import { profileRunRights } from './agent-run-rights-language';

export type AgentProfileDraft = Omit<AgentPreset, 'id' | 'args'> & { id?: string; argumentsText: string };
export const emptyAgentDraft: AgentProfileDraft = {
  name: '', kind: 'codex', role: null, command: agentPrograms.codex.command, argumentsText: '', model: null, enabled: true,
};

// Member profiles start from local defaults. Never seed a command or arguments
// from a card, its host or another profile.
export const memberPrograms = { codex: agentPrograms.codex.command, claude: agentPrograms.claude.command,
  gemini: agentPrograms.gemini.command, antigravity: agentPrograms.antigravity.command, custom: '' };

export function agentProfileInput({ argumentsText, ...draft }: AgentProfileDraft) {
  return { ...draft, name: draft.name.trim(), command: draft.command.trim(),
    args: argumentsText.split('\n').map(line => line.trim()).filter(Boolean), model: draft.model?.trim() || null };
}

export function AgentProfileFields({ draft, onChange, member = false }: {
  draft: AgentProfileDraft; onChange: (draft: AgentProfileDraft) => void; member?: boolean;
}) {
  const language = useUiLanguage();
  const t = agentLabels(language);
  const path = availabilityText(language);
  const [pending, setPending] = useState<AgentPreset['kind']>();
  const patch = (change: Partial<AgentProfileDraft>) => onChange({ ...draft, ...change });
  const custom = draft.kind === 'custom';
  const ownCommand = !!draft.command.trim() && draft.command.trim() !== memberPrograms[draft.kind];
  const rights = profileRunRights(language, agentProfileInput(draft));
  const hasValues = ownCommand || !!draft.argumentsText.trim() || !!draft.model?.trim();
  function changeKind(kind: AgentPreset['kind'], keep: boolean) {
    setPending(undefined);
    if (kind === draft.kind) return;
    patch({ kind, command: keep && ownCommand ? draft.command : memberPrograms[kind],
      name: draft.name === AGENT_KIND_NAMES[draft.kind] ? agentKindName(kind, language) : draft.name,
      argumentsText: keep ? draft.argumentsText : '', model: keep && kind !== 'custom' ? draft.model : null });
  }
  return <>
    <label>{t('name')}<input name="name" autoFocus required maxLength={80} value={draft.name}
      onChange={event => patch({ name: event.target.value })} placeholder={agentKindName(draft.kind, language)} /></label>
    <div className="agent-profile-fields">
      <label><span><AgentProviderMark kind={draft.kind} />{t('type')}</span>
        <select name="kind" value={pending ?? draft.kind} ref={node => node?.setCustomValidity(pending ? path('switch') : '')} onChange={event => {
          const kind = event.target.value as AgentPreset['kind'];
          if (kind !== draft.kind && hasValues) setPending(kind);
          else changeKind(kind, false);
        }}>
          {Object.entries(AGENT_KIND_NAMES).map(([kind, label]) => member && kind === 'custom'
            ? <optgroup key={kind} label={t('advanced')}><option value={kind}>{t('customCLI')}</option></optgroup>
            : <option value={kind} key={kind}>{kind === 'custom' ? t('custom') : label}</option>)}
        </select>
      </label>
      <label><span><AgentRoleMark role={draft.role} />{member ? t('profileRole') : t('role')} {t('optional')}</span>
        <select name="role" value={draft.role ?? ''} onChange={event =>
          patch({ role: AGENT_ROLES.find(item => item === event.target.value) ?? null })}>
          <option value="">{agentRoleName(null, language)}</option>
          {AGENT_ROLES.map(role => <option value={role} key={role}>{agentRoleName(role, language)}</option>)}
        </select>
      </label>
    </div>
    {pending && <div className="agent-kind-change" role="group" aria-label={path('custom')}>
      <p role="status">{path('switch')}</p>
      <button type="button" className="secondary-button small" onClick={() => changeKind(pending, false)}>{path('defaults')}</button>{' '}
      {!member && !(pending === 'custom' && draft.model) && <button type="button" className="text-button"
        onClick={() => changeKind(pending, true)}>{path('keep')}</button>}{' '}
      <button type="button" className="text-button" onClick={() => setPending(undefined)}>{t('cancel')}</button>
    </div>}
    {custom && <p>{t('trustLocal')} <code>{'{prompt}'}</code> {t('passTask')}</p>}
    {(!member || custom) && <>
      <label>{t('program')}<input name="command" required value={draft.command}
        onChange={event => patch({ command: event.target.value })} placeholder={t('commandHint')} /></label>
      <AgentProgramPathButton onPath={command => patch({ command })} />
      <label>{t('arguments')}<textarea name="arguments" rows={4} value={draft.argumentsText}
        onChange={event => patch({ argumentsText: event.target.value })} placeholder={custom ? '{prompt}' : '--agent\n' + t('example')} /></label>
    </>}
    {member && !custom && <AgentProgramPathButton onPath={command => patch({ command })} />}
    {!custom && <label>{t('model')}<input name="model" value={draft.model ?? ''}
      onChange={event => patch({ model: event.target.value })} placeholder={t('modelId')} /></label>}
    <p className="field-help agent-run-rights"><strong>{rights.title}</strong><br />{rights.text} {rights.scope}</p>
    {!member && <label className="check-option"><input type="checkbox" checked={draft.enabled}
      onChange={event => patch({ enabled: event.target.checked })} /> {t('enable')}</label>}
  </>;
}
