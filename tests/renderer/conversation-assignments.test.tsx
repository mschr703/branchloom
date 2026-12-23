// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ConversationScope } from '../../src/shared/conversation-agent';
import { ConversationAssignments } from '../../src/renderer/components/ConversationAssignments';

it('reports separate project profiles and drops owner-only selections for another membership', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const scope = { projectId: 'shop' };
  const host = document.createElement('div');
  const root = createRoot(host);
  const onOpen = vi.fn();
  const agents = ['Design', 'Planner'].map(id => ({
    id, name: id + ' helper', enabled: true, model: null, kind: 'codex' as const, command: 'codex', args: [],
  }));
  const conversationAgent = vi.fn(async (input: ConversationScope) => {
    const overrideId = input.role === 'design' ? 'Design' : null;
    return { settings: { agentId: overrideId ?? 'Planner' }, overrideId, workflowId: 'Planner' };
  });
  const workflowAgentSettings = vi.fn(async () => ({ agentId: 'Planner', model: 'model-a', effort: 'xhigh' }));
  vi.stubGlobal('studio', { agents: async () => agents, conversationAgent, workflowAgentSettings });
  try {
    await act(async () => root.render(<ConversationAssignments {...scope} onOpen={onOpen} />));
    const controls = [...host.querySelectorAll<HTMLButtonElement>('.assignment-target')];
    expect(controls).toHaveLength(3);
    expect(controls[0]?.textContent).toContain('Planner helper');
    expect(controls[0]?.textContent).toContain('Workflow-Standard');
    expect(controls[1]?.textContent).toContain('Design helper');
    expect(controls[1]?.textContent).toContain('Projekt');
    expect(controls[2]?.textContent).toContain('Planner helper');
    expect(controls[2]?.textContent).toContain('model-a · Extra High');
    controls[1]!.click();
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('design');
    const team = { workspaceId: 'room', memberId: 'one', owner: true };
    await act(async () => root.render(<ConversationAssignments {...scope} team={team} onOpen={onOpen} />));
    expect(host.querySelectorAll('.assignment-target')).toHaveLength(2);
    expect(host.querySelectorAll('.assignment-edit')).toHaveLength(2);
    expect(conversationAgent).toHaveBeenCalledWith({ ...scope, team: { workspaceId: 'room', expectedMemberId: 'one' }, role: 'design' });
    conversationAgent.mockClear();
    await act(async () => root.render(<ConversationAssignments {...scope} team={{ ...team, memberId: 'two', owner: false }} />));
    expect(conversationAgent).toHaveBeenCalledExactlyOnceWith({ ...scope, team: { workspaceId: 'room', expectedMemberId: 'two' }, role: 'ideas' });
    expect(host.textContent).not.toContain('Design helper');
    expect(host.querySelectorAll('.assignment-target')).toHaveLength(1);
    expect(host.querySelectorAll('.assignment-edit')).toHaveLength(1);
    expect(workflowAgentSettings).toHaveBeenCalledTimes(1);
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});
