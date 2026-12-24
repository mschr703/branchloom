// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { AgentDetection, AgentPreset } from '../../src/shared/types';
import { DesignGuidePanel } from '../../src/renderer/components/DesignGuidePanel';
import { SharedAgentView } from '../../src/renderer/components/SharedAgentView';
import { ConversationAgentSetup } from '../../src/renderer/components/ConversationAgentSetup';
import { ConversationAssignments } from '../../src/renderer/components/ConversationAssignments';
import { choiceProblem } from '../../src/renderer/components/ConversationAgentOptions';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const preset: AgentPreset = { id: 'planner', enabled: true, command: 'codex', kind: 'codex', name: 'Codex CLI', args: [], model: null };
const absent: AgentDetection = { profileId: preset.id, command: preset.command, kind: 'codex', status: 'missing', version: null, available: false };
const initial = { projectId: 'setup', workspaceId: null, approved: null, revision: 1,
  draft: { text: '', requestScreenshot: false }, history: [] };
const profile = { settings: { agentId: preset.id }, overrideId: null, workflowId: preset.id, codexStatus: 'missing' };
const ready = { ...absent, status: 'ready', available: true, version: 'sample' };
const scope = { projectId: 'setup', role: 'design' } as const;

function setup(api: object = {}) {
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  const studio = {
    agents: vi.fn().mockResolvedValue([preset]), conversationAgent: vi.fn().mockResolvedValue(profile),
    locateAgents: vi.fn().mockResolvedValue([{ ...ready, version: null, status: 'found' }]),
    detectAgents: vi.fn().mockResolvedValue([ready]), agentProgramAction: vi.fn().mockResolvedValue('installed'),
    discussDesign: vi.fn(), saveConversationAgent: vi.fn(), saveWorkflowAgentSettings: vi.fn(),
    designGuide: vi.fn().mockResolvedValue(initial), ...api,
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', studio);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!;
  const click = (selector: string) => act(async () => button(selector).click());
  const type = (value: string) => act(async () => {
    const field = host.querySelector<HTMLTextAreaElement>('.design-chat-footer textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { host, root, studio, button, click, type };
}

it('does not present a missing first-run command as ready, keeps the question and rechecks without changing defaults', async () => {
  const { host, root, studio, button, click, type } = setup();
  const open = vi.fn();
  const render = () => act(async () => root.render(<DesignGuidePanel projectId="setup" onOpenAgents={open} />));
  await render();
  await type('Keep the open space?');
  expect(host.querySelector('.conversation-agent')?.textContent).toContain('findet die Codex CLI');
  expect(button('.design-chat-footer button[type=submit]').disabled).toBe(true);
  await click('.conversation-agent button');
  expect(open).toHaveBeenCalledOnce();
  await render();
  expect(studio.conversationAgent).toHaveBeenCalledExactlyOnceWith(scope);
  studio.conversationAgent.mockResolvedValueOnce({ ...profile, codexStatus: 'found' });
  await click('.conversation-agent button:last-child');
  expect(studio.conversationAgent).toHaveBeenCalledTimes(2);
  expect(host.querySelector<HTMLTextAreaElement>('.design-chat-footer textarea')!.value).toBe('Keep the open space?');
  expect(button('.design-chat-footer button[type=submit]').disabled).toBe(false);
  await type('');
  for (const action of [studio.detectAgents, studio.agentProgramAction, studio.discussDesign, studio.saveConversationAgent,
    studio.saveWorkflowAgentSettings]) expect(action).not.toHaveBeenCalled();
});

it('retries the profile list separately from the design guide', async () => {
  const { root, studio, click, host } = setup();
  studio.agents.mockRejectedValueOnce(new Error('private data'));
  await act(async () => root.render(<DesignGuidePanel projectId="setup" />));
  expect(host.textContent).toContain('Agentenprofile konnten nicht geladen werden');
  expect(host.textContent).not.toContain('private data');
  expect(studio.conversationAgent).not.toHaveBeenCalled();
  await click('.conversation-agent[role=alert] button');
  expect(studio.agents).toHaveBeenCalledTimes(2);
  expect(studio.designGuide).toHaveBeenCalledTimes(1);
  expect(studio.conversationAgent).toHaveBeenCalledExactlyOnceWith(scope);
});

it.each(['de', 'en', 'fr', 'ru', 'zh-CN'] as const)('leaves custom paths selectable alongside a missing default in %s', async language => {
  const { root, studio, host, click } = setup();
  const alternate = { ...preset, id: 'second', name: 'Design', command: 'separate-program' };
  const onReadyChange = vi.fn();
  const render = () => act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <ConversationAgentSetup scope={scope} agents={[preset, alternate]} disabled={false} onReadyChange={onReadyChange} />
  </UiLanguageContext.Provider>));
  await render();
  expect(onReadyChange).toHaveBeenLastCalledWith(false);
  expect(host.querySelector<HTMLOptionElement>('option[value=planner]')!.disabled).toBe(true);
  expect(host.querySelector<HTMLOptionElement>('option[value=second]')!.disabled).toBe(false);
  expect(studio.saveConversationAgent).not.toHaveBeenCalled();
  studio.saveConversationAgent.mockResolvedValueOnce({ ...profile, settings: { agentId: alternate.id }, overrideId: alternate.id });
  await click('.conversation-agent .secondary-button');
  expect(studio.saveConversationAgent).toHaveBeenCalledExactlyOnceWith({ scope, agentId: alternate.id });
  expect(onReadyChange).toHaveBeenLastCalledWith(true);
  expect(host.querySelector('summary')?.textContent).toContain(alternate.name);
  expect(studio.detectAgents).not.toHaveBeenCalled();
});

it('ignores stale paths, different profiles, timeouts and unsupported version probes', () => {
  expect(choiceProblem(preset, [absent])).toBe('missing');
  for (const hint of [{ ...absent, command: 'previous' }, { ...absent, profileId: 'other' },
    { ...absent, status: 'timeout' }, { ...absent, status: 'error' }, { ...absent, kind: 'claude' }] as AgentDetection[])
    expect(choiceProblem(preset, [hint])).toBeNull();
});

it('provides interactive setup to a remote owner and does not run CLI probes on access refresh or navigation', async () => {
  const workspaceId = 'room', projectId = scope.projectId;
  const member = { workspaceId, role: 'owner', id: 'person', projectAccess: 'edit', roleRevision: 1 };
  const { root, host, studio, click } = setup({
    teamWorkspace: async () => ({ member, projects: [{ id: projectId }] }), teamProjectMembers: async () => [member],
    teamBoard: async () => ({ columns: [] }), teamManagerSettings: async () => ({ workspaceId, repliesSupported: false }),
  });
  const open = vi.fn();
  await act(async () => root.render(<SharedAgentView workspaceId={workspaceId} projectId={projectId}
    expectedMemberId={member.id} onOpenConversation={open} />));
  await click('[data-task=design] .assignment-edit');
  const disabled = () => host.querySelector<HTMLOptionElement>('option[value=planner]')!.disabled;
  expect(disabled()).toBe(true);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(studio.detectAgents).not.toHaveBeenCalled();
  expect(studio.agentProgramAction).not.toHaveBeenCalled();
  await click('.conversation-programs [aria-haspopup=dialog]');
  expect(studio.agentProgramAction).toHaveBeenCalledExactlyOnceWith({ action: 'install', kind: 'codex', language: 'de' });
  expect(studio.detectAgents).not.toHaveBeenCalled();
  expect(studio.locateAgents).toHaveBeenCalledExactlyOnceWith({ profileIds: [preset.id], refresh: true });
  expect(disabled()).toBe(false);
  expect(host.querySelector('.conversation-programs code')?.textContent).toBe('codex login');
  expect(host.querySelector<HTMLDetailsElement>('.conversation-programs details')?.open).toBe(true);
  await click('.conversation-programs .agent-profiles-head button');
  expect(studio.detectAgents).toHaveBeenCalledExactlyOnceWith({ profileIds: [preset.id] });
  await click('[data-task=design] .assignment-target');
  expect(open).toHaveBeenCalledExactlyOnceWith('design');
  expect(studio.detectAgents).toHaveBeenCalledOnce();
  expect(studio.saveConversationAgent).not.toHaveBeenCalled();
  expect(studio.saveWorkflowAgentSettings).not.toHaveBeenCalled();
});

it.each([
  ['found', 'found', null, null], ['found', 'missing', null, null], ['missing', 'found', null, null],
  ['missing', 'missing', null, 'findet weder die Codex CLI noch Claude Code'],
  ['found', 'missing', 'claude', 'findet Claude Code auf diesem Gerät nicht'],
  ['missing', 'found', 'planner', 'findet die Codex CLI auf diesem Gerät nicht'],
] as const)('names a missing program only when it stands in the way (codex %s, claude %s, chosen %s)', async (codexStatus, claudeStatus, chosen, text) => {
  const claude: AgentPreset = { ...preset, id: 'claude', name: 'Claude Code', kind: 'claude', command: 'claude' };
  const { root, host } = setup({ conversationAgent: vi.fn().mockResolvedValue({ settings: { agentId: chosen }, overrideId: chosen,
    workflowId: null, codexStatus, claudeStatus }) });
  await act(async () => root.render(<ConversationAgentSetup scope={scope} agents={[claude, preset]} disabled={false} onReadyChange={vi.fn()} />));
  const disabled = (id: string) => host.querySelector<HTMLOptionElement>(`option[value=${id}]`)?.disabled;
  if (codexStatus === 'found' || claudeStatus === 'found') {
    expect(disabled('planner')).toBe(codexStatus === 'missing');
    expect(disabled('claude')).toBe(claudeStatus === 'missing');
  }
  if (text) expect(host.textContent).toContain(text);
  else expect(host.textContent).not.toContain('findet');
});

it('checks both programs in the team view', async () => {
  const claude: AgentPreset = { ...preset, id: 'claude', name: 'Claude Code', kind: 'claude', command: 'claude' };
  const { root, host, studio, button } = setup({ agents: vi.fn().mockResolvedValue([claude, preset, { ...preset, id: 'gem', kind: 'gemini', command: 'gemini' }]) });
  await act(async () => root.render(<ConversationAssignments projectId="setup" showPrograms team={{ workspaceId: 'w', memberId: 'm', owner: false }} />));
  expect([...host.querySelectorAll('.conversation-program > strong')].map(item => item.textContent)).toEqual(['Claude Code', 'Codex CLI']);
  await act(async () => button('.conversation-programs .agent-profiles-head button').click());
  expect(studio.detectAgents).toHaveBeenCalledExactlyOnceWith({ profileIds: ['claude', 'planner'] });
});
