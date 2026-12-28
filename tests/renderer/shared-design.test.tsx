// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SharedDesignView } from '../../src/renderer/components/SharedDesignView';
import { DesignGuidePanel } from '../../src/renderer/components/DesignGuidePanel';

it('allows explicit CLI setup and a design question without approving the reply', async () => {
  const node = document.createElement('div'), root = createRoot(node);
  document.body.append(node);
  const guide = { projectId: 'p', workspaceId: null, history: [], draft: { text: '', requestScreenshot: false }, approved: null, revision: 0 };
  const setWorkflow = vi.fn();
  const saveConversationAgent = vi.fn(async choice => ({ settings: { agentId: choice.agentId }, overrideId: choice.agentId, workflowId: null }));
  const discuss = vi.fn(async () => ({ ...guide, history: [{ question: 'Question', reply: 'Answer' }], revision: 1,
    suggestedText: 'New rule' }));
  const decide = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    designGuide: async () => guide, decideDesignGuide: decide, discussDesign: discuss,
    agents: async () => [{ id: 'planner', kind: 'codex', enabled: true, name: 'Local Codex' }],
    conversationAgent: async () => ({ settings: { agentId: null }, overrideId: null, workflowId: null }),
    saveConversationAgent, saveWorkflowAgentSettings: setWorkflow,
  });
  try {
    await act(async () => { root.render(<DesignGuidePanel projectId="p" />); });
    const field = node.querySelector<HTMLTextAreaElement>('form textarea')!;
    const ask = node.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Question');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(ask.disabled).toBe(true);
    await act(async () => { node.querySelector<HTMLButtonElement>('.ideas-agent-controls > button.secondary-button')!.click(); });
    expect(saveConversationAgent).toHaveBeenCalledWith({ scope: { projectId: 'p', role: 'design' }, agentId: 'planner' });
    expect(setWorkflow).not.toHaveBeenCalled();
    expect(node.querySelector('.conversation-agent summary')?.textContent).toContain('Local Codex');
    expect(ask.disabled).toBe(false);
    await act(async () => { ask.click(); });
    expect(discuss).toHaveBeenCalledWith({ projectId: 'p', workspaceId: null, expectedRevision: 0, question: 'Question', draft: guide.draft, previewChanges: true });
    expect(node.querySelector<HTMLTextAreaElement>('#design-rule-text')!.value).toBe('');
    expect(node.querySelector('.design-rule-review ins')?.textContent).toBe('New rule');
    expect(decide).not.toHaveBeenCalled();
  } finally { await act(async () => { root.unmount(); }); node.remove(); vi.unstubAllGlobals(); }
});

it('shows approved team rules to a reader and a separate explicit decision to the owner', async () => {
  const node = document.createElement('div'), root = createRoot(node);
  const scope = { workspaceId: 'w', projectId: 'p' };
  const draft = { text: 'Private proposal', requestScreenshot: false };
  const approved = { text: 'Tall signs', revision: 1, workspaceId: 'w', requestScreenshot: true };
  const ownerGuide = { ...scope, history: [], draft, approved, revision: 2 };
  const decideTeamDesign = vi.fn(async () => ({ ...ownerGuide, revision: 3, approved: { ...draft, revision: 3, workspaceId: 'w' } }));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    teamDesignGuide: vi.fn().mockResolvedValueOnce({ ...scope, memberId: 'm', approved })
      .mockResolvedValueOnce({ ...scope, memberId: 'o', approved, ownerGuide }),
    teamWorkspace: vi.fn().mockResolvedValueOnce({ member: { id: 'm' }, projects: [{ id: 'p' }] })
      .mockResolvedValueOnce({ member: { id: 'o' }, projects: [{ id: 'p' }] }),
    teamDesignProofs: async () => [{ sessionId: 'run', cardId: 'card', cardTitle: 'Market', revision: 1,
      source: 'agent', capturedAt: '2026-03-01T10:00:00Z', image: 'data:image/png;base64,c3ludGhldGlj' }],
    decideTeamDesign,
  });
  try {
    await act(async () => { root.render(<SharedDesignView {...scope} />); });
    expect(node.textContent).toContain('Tall signs');
    expect(node.querySelector('textarea')).toBeNull();
    expect(node.querySelector('[data-design-view="chat"]')).toBeNull();
    await act(async () => { root.render(<SharedDesignView key="owner" {...scope} />); });
    await act(async () => node.querySelector<HTMLButtonElement>('[data-design-view="rules"]')!.click());
    expect(node.querySelector<HTMLTextAreaElement>('#design-rule-text')!.value).toBe('Private proposal');
    expect(decideTeamDesign).not.toHaveBeenCalled();
    await act(async () => { [...node.querySelectorAll('button')].find(button => button.textContent === 'Für Team freigeben')!.click(); });
    expect(decideTeamDesign).toHaveBeenCalledWith({ ...scope, action: 'approve', expectedRevision: 2, expectedMemberId: 'o' });
    expect(node.textContent).toContain('Version 3');
    await act(async () => { [...node.querySelectorAll('button')].find(button => button.textContent === 'Kartenaufnahmen')!.click(); });
    expect(node.querySelector('figure')!.textContent).toContain('Regeln v1 · inzwischen freigegeben v3');
  } finally { await act(async () => { root.unmount(); }); vi.unstubAllGlobals(); }
});
