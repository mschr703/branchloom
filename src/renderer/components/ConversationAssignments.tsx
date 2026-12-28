import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, Lightbulb, Palette, Workflow } from 'lucide-react';
import type { ConversationProfile, ConversationScope } from '../../shared/conversation-agent';
import { deviceManagerEfforts } from '../../shared/device-manager';
import type { AgentDetection, AgentPreset, ColumnEffort, WorkflowAgentSettings } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import { agentLabels } from './agent-language';
import { chatAgentText } from './chat-agent-language';
import { AgentIdentity, agentKindName, agentRoleName } from './AgentIdentity';
import { AgentModelFields, levelName, levelNeedsProof, useCodexModels } from './AgentSetup';
import { agentSetupText } from './agent-setup-language';
import { choiceProblem, ConversationAgentOptions, standardProgramChecks } from './ConversationAgentOptions';
import { ConversationPrograms } from './ConversationPrograms';

export type OpenConversation = (view: 'ideas' | 'design' | 'workflows') => void;
/** Who makes icons and pictures is chosen where they are made. */
type Role = Exclude<ConversationScope['role'], 'create' | 'picture' | 'build'> | 'workflows';
type Props = {
  projectId: string;
  agents?: AgentPreset[];
  detections?: AgentDetection[];
  showPrograms?: boolean;
  /** Settings names the device default by its use in private project questions. */
  managerLabel?: string;
  profileRevision?: number;
  team?: { workspaceId: string; memberId: string; owner: boolean };
  onOpen?: OpenConversation;
};
type Item = { role: Role; profile?: ConversationProfile };
type Results = { agents: AgentPreset[]; items: Item[] };
type Assignment = { role: Role; choice: string; model: string; effort: ColumnEffort | '' };

export function ConversationAssignments(props: Props) {
  const { projectId, team } = props;
  return <Assignments {...props} key={JSON.stringify([projectId, team?.workspaceId, team?.memberId, team?.owner])} />;
}

/** Device choices only. Never list another member's local profiles. */
function Assignments({ projectId, agents, team, onOpen, detections, showPrograms, profileRevision, managerLabel }: Props) {
  const language = useUiLanguage();
  const t = agentLabels(language);
  const rows = {
    ideas: { name: t('ideas'), icon: Lightbulb },
    design: { name: t('design'), icon: Palette },
    workflows: { name: managerLabel ?? t('defaultWorkflow'), icon: Workflow },
  };
  const [results, setResults] = useState<Results>();
  const [retry, setRetry] = useState(0);
  const [manualChecks, setManualChecks] = useState<AgentDetection[]>();
  const [editor, setEditor] = useState<Assignment>();
  const [status, setStatus] = useState<{ role: Role; state: 'saving' | 'saved' | 'error' }>();
  const pending = useRef(false);
  const context = team && { workspaceId: team.workspaceId, expectedMemberId: team.memberId };
  const supplied = Boolean(agents);
  const identity = JSON.stringify(agents?.map(agent => [agent.id, agent.kind, agent.command, agent.enabled, agent.args, agent.model]));
  useEffect(() => {
    if (!window.studio.conversationAgent) return;
    let active = true;
    const roles: Role[] = team ? team.owner ? ['ideas', 'design'] : ['ideas']
      : managerLabel ? ['workflows', 'ideas', 'design'] : ['ideas', 'design', 'workflows'];
    const read = async () => {
      const profiles = supplied ? [] : await window.studio.agents().catch(() => []);
      const items = await Promise.all(roles.map(async (role): Promise<Item> => {
        try {
          const profile: ConversationProfile = role === 'workflows'
            ? { settings: await window.studio.workflowAgentSettings(), workflowId: null, overrideId: null }
            : await window.studio.conversationAgent({ projectId, role, ...(context && { team: context }) });
          return { role, profile };
        } catch { return { role }; }
      }));
      if (active) setResults({ agents: profiles, items });
    };
    void read();
    return () => { active = false; };
  }, [retry, supplied, identity, profileRevision, manualChecks, Boolean(managerLabel)]);

  const profiles = agents ?? results?.agents ?? [];
  const codex = useCodexModels(Boolean(editor && editor.role !== 'design' && profiles.some(agent => agent.id === editor.choice && agent.kind === 'codex')));
  if (!results) return null;
  const standard = results.items.find(item => item.profile?.codexStatus ?? item.profile?.claudeStatus)?.profile;
  const checks = detections ?? manualChecks ?? standardProgramChecks(profiles, standard);
  const saving = status?.state === 'saving';
  async function save({ role, choice, model, effort }: Assignment) {
    if (pending.current) return;
    const tuning = { model: model.trim() || null, effort: (effort || null) as WorkflowAgentSettings['effort'] };
    pending.current = true;
    setStatus({ role, state: 'saving' });
    try {
      if (role === 'workflows') {
        const settings = await window.studio.saveWorkflowAgentSettings({ agentId: choice, ...tuning });
        if (settings.agentId !== choice) throw new Error();
        setResults(previous => previous && ({ ...previous, items: previous.items.map(item => {
          if (!item.profile) return item;
          const { overrideId } = item.profile;
          const skill = item.profile.designSkill;
          return { ...item, profile: { ...item.profile, workflowId: settings.agentId, settings: overrideId ? item.profile.settings : settings,
            ...(skill && { designSkill: { ...skill, inherited: skill.eligible.includes(choice) ? choice : null } }) } };
        }) }));
      } else {
        const scope = { projectId, role, ...(context && { team: context }) };
        const profile = await window.studio.saveConversationAgent({ scope, agentId: choice || null,
          ...(role === 'ideas' && choice && (tuning.model || tuning.effort) ? tuning : {}) });
        if (profile.overrideId !== (choice || null)) throw new Error();
        setResults(previous => previous && ({ ...previous, items: previous.items.map(item =>
          item.role === role ? { role, profile } : item) }));
      }
      setEditor(undefined);
      setStatus({ role, state: 'saved' });
    } catch { setStatus({ role, state: 'error' }); }
    finally { pending.current = false; }
  }

  return <section className="conversation-assignments" aria-label={t('conversations')}>
    {!managerLabel && <h3>{t('personal')}</h3>}
    {results.items.map(({ role, profile }) => {
      const { name, icon: Icon } = rows[role];
      const workflow = role === 'workflows';
      const id = profile?.settings.agentId;
      const agent = profiles.find(row => row.id === id);
      const skill = profile?.designSkill;
      const problem = agent && choiceProblem(agent, checks, skill, !profile?.overrideId);
      const stored = (workflow ? id : profile?.overrideId) ?? '';
      const editing = editor?.role === role;
      const choice = editing ? editor.choice : stored;
      const target = profiles.find(item => item.id === (choice || profile?.workflowId));
      const valid = target && !choiceProblem(target, checks, skill, !choice);
      const editable = editing && role !== 'design' && choice && valid;
      const changed = stored !== choice || (editable && (editor.model.trim() !== (profile?.settings.model ?? '') || editor.effort !== (profile?.settings.effort ?? '')));
      const unverified = editable && levelNeedsProof(target, editor, profile?.settings, codex.models, deviceManagerEfforts);
      const draft = (next: string): Assignment => {
        const own = next && next === stored && role !== 'design' ? profile?.settings : undefined;
        return { role, choice: next, model: own?.model ?? '', effort: own?.effort ?? '' };
      };
      const source = workflow ? t('device') : profile?.overrideId ? t('project') : managerLabel ?? t('defaultWorkflow');
      const navigate = workflow && managerLabel ? undefined : onOpen;
      const summary = <>
          <span><Icon size={16} aria-hidden />{name}{navigate && <ArrowUpRight size={14} aria-hidden />}</span>
          <span className="assignment-identity">
            {agent ? <><AgentIdentity agent={agent} />
              <small>{[agentKindName(agent.kind, language), agent.role && agentRoleName(agent.role, language), profile?.settings.model ?? agent.model,
                profile?.settings.effort ? levelName(profile.settings.effort, language) : agentSetupText(language)('cliDefault')].filter(Boolean).join(' · ')}</small>
            </> : !profile || id ? t('unavailable') : t('unassigned')}
          </span>
          <small>{source}{problem && ' · ' + t(problem, agent.kind)}</small>
      </>;
      return <div key={role} className="conversation-assignment" data-task={role}>
        {navigate ? <button className="assignment-target" type="button" disabled={saving} onClick={() => navigate(role)}>{summary}</button>
          : <div className="assignment-target">{summary}</div>}
        {profile ? <>
          <button type="button" className="assignment-edit text-button" aria-expanded={editing}
            aria-label={t('choose') + ' · ' + name} disabled={saving}
            onClick={() => { setStatus(undefined); setEditor(editing ? undefined : draft(stored)); }}>
            {t('choose')} <ChevronDown size={15} aria-hidden />
          </button>
          {editing && <div className="assignment-form">
            <label>{name}
              <select value={choice} disabled={saving} onChange={event => {
                setEditor(draft(event.currentTarget.value)); setStatus(undefined);
              }}>
                <ConversationAgentOptions agents={profiles} detections={checks} workflow={workflow} skill={skill}
                  fallbackId={profile.workflowId} selected={choice} />
              </select>
            </label>
            {editable && <AgentModelFields profile={target} model={editor.model} effort={editor.effort} name={name}
              codex={codex} place={deviceManagerEfforts} disabled={saving}
              onModel={(model, effort) => setEditor({ ...editor, model, effort })} onEffort={effort => setEditor({ ...editor, effort })} />}
            <button type="button" className="secondary-button" disabled={saving || !valid || !changed || !!unverified}
              onClick={() => void save(editor)}>
              {saving ? chatAgentText[language].saving : choice ? t('save') : t('useDefault')}
            </button>
            <button type="button" className="text-button" disabled={saving} onClick={() => {
              setEditor(undefined); setStatus(undefined);
            }}>{t('cancel')}</button>
            <small>{t(workflow ? 'workflowScope' : team ? 'teamScope' : 'projectScope')} {t('adviceOnly')}</small>
            {!workflow && profiles.some(agent => agent.role) && <small>{t('conversationRole')}</small>}
            {status?.role === role && status.state === 'error' && <p className="inline-error" role="alert">{t('choiceFailed')}</p>}
          </div>}
        </> : <button className="text-button" type="button" disabled={saving} onClick={() => {
          setEditor(undefined); setStatus(undefined); setResults(undefined); setManualChecks(undefined); setRetry(value => value + 1);
        }}>{t('retry')}</button>}
        {status?.role === role && status.state === 'saved' && <small className="assignment-feedback" role="status">{t('savedChoice')}</small>}
      </div>;
    })}
    {showPrograms && results.items.some(item => item.profile) && <ConversationPrograms agents={profiles}
      checks={checks} onChecked={setManualChecks} disabled={saving} />}
  </section>;
}
