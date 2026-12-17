import { useUiLanguage } from '../ui-language';
import { agentLabels } from './agent-language';
import { useEffect, useState } from 'react';
import { ArrowUpRight, Lightbulb, Palette, Workflow } from 'lucide-react';
import type { ConversationProfile, ConversationScope } from '../../shared/conversation-agent';
import type { AgentPreset } from '../../shared/types';
import { AgentIdentity } from './AgentIdentity';

export type OpenConversation = (view: 'ideas' | 'design' | 'workflows') => void;
type Role = ConversationScope['role'] | 'workflows';
type Props = {
  projectId: string;
  agents?: AgentPreset[];
  team?: { workspaceId: string; memberId: string; owner: boolean };
  onOpen?: OpenConversation;
};
type Item = { role: Role; agent?: AgentPreset; fallback?: boolean; unavailable?: boolean };

/** Device choices only. Never list another member's local profiles. */
export function ConversationAssignments({ projectId, agents, team, onOpen }: Props) {
  const t = agentLabels(useUiLanguage());
  const rows = {
    ideas: { name: t('ideas'), icon: Lightbulb },
    design: { name: t('design'), icon: Palette },
    workflows: { name: t('defaultWorkflow'), icon: Workflow },
  };
  const workspaceId = team?.workspaceId, memberId = team?.memberId, owner = team?.owner;
  const key = JSON.stringify([projectId, workspaceId, memberId, owner]);
  const [results, setResults] = useState<{ key: string; items: Item[] }>();
  const inventory = JSON.stringify(agents?.map(item => [item.id, item.name, item.enabled, item.kind]));
  useEffect(() => {
    if (!window.studio.conversationAgent) return;
    let active = true;
    const context = workspaceId && memberId ? { workspaceId, expectedMemberId: memberId } : undefined;
    const roles: Role[] = workspaceId ? owner ? ['ideas', 'design'] : ['ideas'] : ['ideas', 'design', 'workflows'];
    const read = async () => {
      const profiles = agents ?? await window.studio.agents().catch(() => []);
      const items = await Promise.all(roles.map(async (role): Promise<Item> => {
        try {
          const data: ConversationProfile = role === 'workflows'
            ? { settings: await window.studio.workflowAgentSettings(), workflowId: null, overrideId: null }
            : await window.studio.conversationAgent({ projectId, role, ...(context && { team: context }) });
          const id = data.settings.agentId;
          const agent = profiles.find(row => row.id === id);
          return { role, agent, fallback: role !== 'workflows' && !data.overrideId,
            unavailable: Boolean(id && (!agent?.enabled || (role !== 'workflows' && agent.kind !== 'codex'))) };
        } catch { return { role, unavailable: true }; }
      }));
      if (active) setResults({ key, items });
    };
    void read();
    return () => { active = false; };
  }, [key, projectId, inventory, workspaceId, memberId, owner]);

  if (!results || results.key !== key) return null;
  return <section className="conversation-assignments" aria-label={t('conversations')}>
    {results.items.map(({ role, agent, fallback, unavailable }) => {
      const { name, icon: Icon } = rows[role];
      return <button key={role} type="button" disabled={!onOpen} onClick={() => onOpen?.(role)}>
        <span><Icon size={15} aria-hidden />{name}</span>
        {agent ? <AgentIdentity agent={agent} role={role === 'design' ? 'design' : 'planning'} /> :
          <span>{unavailable ? t('unavailable') : t('choose')}</span>}
        <small>{unavailable && agent ? t('inactive') : !agent ? '' : fallback ? t('defaultWorkflow') : role === 'workflows' ? t('device') : t('project')}</small>
        <ArrowUpRight size={14} aria-hidden />
      </button>;
    })}
  </section>;
}
