// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { AgentSettings, type LocalAgentRoles } from '../../src/renderer/components/AgentSettings';
import { ColumnAgentSettings } from '../../src/renderer/components/BoardView';
import { settingsSectionText } from '../../src/renderer/components/settings-section-language';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { ConversationProfile, ConversationScope } from '../../src/shared/conversation-agent';
import type { AgentPreset, Column, WorkflowAgentSettings } from '../../src/shared/types';
import { chooseEffort, effortSlider } from './effort-slider';

const planner: AgentPreset = { id: 'planner', kind: 'codex', command: 'codex', enabled: true, model: 'model-a', name: 'Plan', args: [] };
const creator: AgentPreset = { ...planner, id: 'maker', kind: 'claude', command: 'claude', model: 'model-b', name: 'Build' };
const project = { id: 'local', name: 'Sample', path: 'example', createdAt: '' };
const column: Column = { projectId: project.id, id: 'code', position: 0, name: 'Implementation', agentId: planner.id,
  model: 'model-c', effort: 'high', autoStart: false };

function setup() {
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  let standard: WorkflowAgentSettings = { agentId: planner.id, model: 'model-a', effort: 'low' };
  const api = {
    agents: vi.fn().mockResolvedValue([planner, creator]),
    workflowAgentSettings: vi.fn(async () => standard),
    saveWorkflowAgentSettings: vi.fn(async (value: WorkflowAgentSettings) => standard = value),
    conversationAgent: vi.fn(async ({ role }: ConversationScope): Promise<ConversationProfile> => role === 'design'
      ? { settings: { agentId: creator.id, model: null, effort: null }, overrideId: creator.id, workflowId: standard.agentId }
      : { settings: standard, overrideId: null, workflowId: standard.agentId, codexStatus: 'found', claudeStatus: 'found' }),
    saveConversationAgent: vi.fn(), updateColumn: vi.fn().mockResolvedValue(column), customRoles: vi.fn(),
    teamManagerSettings: vi.fn(), saveTeamManagerSettings: vi.fn(), agentProgramAction: vi.fn(), detectAgents: vi.fn(),
    codexModels: async () => ['model-a', 'model-c'].map(id => ({ id, efforts: ['low', 'high'] })),
  };
  vi.stubGlobal('studio', api);
  const onOpenChecks = vi.fn(), onOpen = vi.fn();
  const roles: LocalAgentRoles = { snapshot: { project, columns: [column, { ...column, id: 'other', projectId: 'other', name: 'Other project' }] },
    editColumn: (item, agents) => <ColumnAgentSettings column={item} agents={agents} mutate={action => action()} /> };
  const render = (language: LanguagePreference = 'de') => act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <AgentSettings projectId={project.id} language={language} roles={roles} onOpen={onOpen} onOpenChecks={onOpenChecks} onNavigate={vi.fn()} />
  </UiLanguageContext.Provider>));
  const click = (selector: string) => act(async () => host.querySelector<HTMLElement>(selector)!.click());
  const choose = (selector: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLSelectElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return { host, api, roles, render, click, choose, onOpenChecks, onOpen };
}

it.each(LANGUAGE_OPTIONS)('names the private manager and project entries in $value', async ({ value }) => {
  const { host, api, render } = setup();
  await render(value);
  const t = settingsSectionText(value);
  expect(host.querySelector('.agent-role-settings h4')?.textContent).toBe(t('roleSettings'));
  expect(host.querySelector('.assignment-target')?.textContent).toContain(t('privateManager'));
  for (const key of ['roleScope', 'cardRoles', 'cardRoleHint', 'reviewers', 'teamRoleScope', 'roleSetup'] as const) {
    if (value !== 'de') expect(t(key)).not.toBe(settingsSectionText('de')(key));
    if (key !== 'teamRoleScope' && key !== 'roleSetup') expect(host.textContent).toContain(t(key));
  }
  expect(api.teamManagerSettings).not.toHaveBeenCalled();
  expect(api.agentProgramAction).not.toHaveBeenCalled();
  expect(api.detectAgents).not.toHaveBeenCalled();
});

it('saves the private manager level, preserves a project override and edits only the chosen local column', async () => {
  const { host, api, render, click, choose, onOpenChecks } = setup();
  await render();
  await click('[data-task=workflows] .assignment-edit');
  await act(async () => chooseEffort(effortSlider(host), 'high'));
  await click('.assignment-form .secondary-button');
  expect(api.saveWorkflowAgentSettings).toHaveBeenCalledExactlyOnceWith({ agentId: 'planner', model: 'model-a', effort: 'high' });
  expect(host.querySelector('[data-task=ideas]')?.textContent).toContain('model-a · High');
  expect(host.querySelector('[data-task=design]')?.textContent).toContain('model-b');
  expect(api.saveConversationAgent).not.toHaveBeenCalled();
  await click('.settings-column-roles summary');
  expect(host.querySelector('.settings-column-roles')?.textContent).not.toContain('Other project');
  expect(host.querySelector('.role-line .agent-setup')?.getAttribute('title')).toContain('model-c · High');
  await click('.settings-column-roles .role-line');
  await choose('.column-settings select', creator.id);
  expect(api.updateColumn).toHaveBeenCalledExactlyOnceWith({ id: column.id, agentId: creator.id, model: null, effort: null, autoStart: false });
  await click('.agent-overview > .role-trigger');
  expect(onOpenChecks).toHaveBeenCalledOnce();
  expect(api.saveTeamManagerSettings).not.toHaveBeenCalled();
});

it('keeps an unavailable profile visible and checks the CLI and login only on request', async () => {
  const { host, api, render, click } = setup();
  api.conversationAgent.mockResolvedValue({ settings: { agentId: planner.id, model: null, effort: null }, overrideId: null,
    workflowId: planner.id, codexStatus: 'missing', claudeStatus: 'found' });
  api.detectAgents.mockResolvedValue([{ profileId: planner.id, kind: planner.kind, command: planner.command, available: true, status: 'ready' }]);
  api.agentProgramAction.mockResolvedValue('unconfirmed');
  await render();
  await click('[data-task=workflows] .assignment-edit');
  expect(host.querySelector<HTMLOptionElement>('option[value=planner]')!.disabled).toBe(true);
  expect(host.querySelector('.agent-program-help [aria-haspopup=dialog]')).not.toBeNull();
  await click('.conversation-programs .agent-profiles-head button');
  expect(api.detectAgents).toHaveBeenCalledExactlyOnceWith({ profileIds: [planner.id, creator.id] });
  expect(api.agentProgramAction).not.toHaveBeenCalled();
  await click('.agent-program-help details summary');
  await click('.agent-program-help details .secondary-button');
  expect(api.agentProgramAction).toHaveBeenCalledExactlyOnceWith({ action: 'loginStatus', kind: 'codex', profileId: planner.id });
  expect(host.textContent).toContain('Anmeldung nicht bestätigt');
  expect(api.saveWorkflowAgentSettings).not.toHaveBeenCalled();
});

it('keeps the hosted team manager separate from the device default and lists custom roles in this project', async () => {
  const { host, api, roles, render, click } = setup();
  roles.snapshot.team = { workspaceId: 'host', revisions: {} };
  api.teamManagerSettings.mockResolvedValue({ workspaceId: 'host', revision: 1, agentId: creator.id, agentName: creator.name,
    initiative: 'balanced', model: 'team-model', effort: 'high' });
  api.customRoles.mockResolvedValue({ roles: [], agents: [creator], revision: 1, available: [] });
  await render();
  expect(api.teamManagerSettings).toHaveBeenCalledExactlyOnceWith('host');
  expect(host.querySelector('.team-manager-settings summary')?.textContent).toContain('team-model · High');
  expect(host.querySelector('[data-task=workflows]')?.textContent).toContain('model-a · Low');
  expect(host.querySelector('[data-task=workflows] button.assignment-target')).toBeNull();
  await click('.role-library .role-trigger');
  expect(api.customRoles).toHaveBeenCalledExactlyOnceWith({ action: 'list', projectId: project.id, team: undefined });
  expect(api.saveTeamManagerSettings).not.toHaveBeenCalled();
  expect(api.saveWorkflowAgentSettings).not.toHaveBeenCalled();
});
