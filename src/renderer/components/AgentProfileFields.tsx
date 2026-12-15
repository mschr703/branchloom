import { AGENT_ROLES, type AgentPreset } from '../../shared/types';
import { AGENT_KIND_NAMES, AgentProviderMark, AgentRoleMark, agentRoleName } from './AgentIdentity';

export type AgentProfileDraft = Omit<AgentPreset, 'id' | 'args'> & { id?: string; argumentsText: string };
export const emptyAgentDraft: AgentProfileDraft = {
  name: '', kind: 'codex', role: null, command: '', argumentsText: '', model: null, enabled: true,
};

// Member profiles start from local defaults. Never seed a command or arguments
// from a card, its host or another profile.
export const memberPrograms = { codex: 'codex', claude: 'claude', gemini: 'gemini', antigravity: 'agy', custom: '' };

export function agentProfileInput({ argumentsText, ...draft }: AgentProfileDraft) {
  return { ...draft, name: draft.name.trim(), command: draft.command.trim(),
    args: argumentsText.split('\n').map(line => line.trim()).filter(Boolean), model: draft.model?.trim() || null };
}

export function AgentProfileFields({ draft, onChange, member = false }: {
  draft: AgentProfileDraft; onChange: (draft: AgentProfileDraft) => void; member?: boolean;
}) {
  const patch = (change: Partial<AgentProfileDraft>) => onChange({ ...draft, ...change });
  const custom = member && draft.kind === 'custom';
  return <>
    <label>Name<input name="name" autoFocus required maxLength={80} value={draft.name}
      onChange={event => patch({ name: event.target.value })} placeholder={AGENT_KIND_NAMES[draft.kind]} /></label>
    <div className="agent-profile-fields">
      <label><span><AgentProviderMark kind={draft.kind} />Typ</span>
        <select name="kind" value={draft.kind} onChange={event => {
          const kind = event.target.value as AgentPreset['kind'];
          patch(member ? { kind, command: memberPrograms[kind], argumentsText: '', model: null } : { kind });
        }}>
          {Object.entries(AGENT_KIND_NAMES).map(([kind, label]) => member && kind === 'custom'
            ? <optgroup key={kind} label="Erweitert"><option value={kind}>Eigene CLI</option></optgroup>
            : <option value={kind} key={kind}>{label}</option>)}
        </select>
      </label>
      <label><span><AgentRoleMark role={draft.role} />{member ? 'Profilrolle' : 'Rolle'} (optional)</span>
        <select name="role" value={draft.role ?? ''} onChange={event =>
          patch({ role: AGENT_ROLES.find(item => item === event.target.value) ?? null })}>
          <option value="">{agentRoleName(null)}</option>
          {AGENT_ROLES.map(role => <option value={role} key={role}>{agentRoleName(role)}</option>)}
        </select>
      </label>
    </div>
    {custom && <p>Verwende nur ein vertrautes lokales Programm. Trage keine Passwörter oder Schlüssel ein.
      Der Platzhalter <code>{'{prompt}'}</code> übergibt die Aufgabe als Argument.</p>}
    {(!member || custom) && <>
      <label>Programm<input name="command" required value={draft.command}
        onChange={event => patch({ command: event.target.value })} placeholder="codex, agy oder C:\Pfad\agent.exe" /></label>
      <label>Argumente – eine Zeile pro Argument<textarea name="arguments" rows={4} value={draft.argumentsText}
        onChange={event => patch({ argumentsText: event.target.value })} placeholder={custom ? '{prompt}' : '--agent\nmein-agent'} /></label>
    </>}
    {!custom && <label>Modell (optional)<input name="model" value={draft.model ?? ''}
      onChange={event => patch({ model: event.target.value })} placeholder="Modellkennung" /></label>}
    {!member && <label className="check-option"><input type="checkbox" checked={draft.enabled}
      onChange={event => patch({ enabled: event.target.checked })} /> Profil aktivieren</label>}
  </>;
}
