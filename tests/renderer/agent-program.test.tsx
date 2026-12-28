// @vitest-environment jsdom
import { act } from 'react';
import { chooseEffort, effortSlider } from './effort-slider';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { AgentProgramHelp } from '../../src/renderer/components/AgentProgramHelp';
import { ConversationAssignments } from '../../src/renderer/components/ConversationAssignments';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import type { AgentDetection, AgentPreset } from '../../src/shared/types';

const missing: AgentDetection = { kind: 'codex', command: 'codex', profileId: 'one', status: 'missing', version: null, available: false };
const ready: AgentDetection = { ...missing, status: 'ready', available: true, version: 'sample' };

function setup(api: object) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const click = (selector: string) => act(async () => { host.querySelector<HTMLButtonElement>(selector)!.click(); });
  const change = (value: string) => act(async () => {
    const field = host.querySelector('select')!;
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return { host, root, click, change };
}

it.each(LANGUAGE_OPTIONS)('requests installation only on click and only by provider in $value', async ({ value }) => {
  const agentProgramAction = vi.fn().mockResolvedValue('cancelled');
  const chooseAgentProgram = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('selected-file');
  const { host, root, click } = setup({ agentProgramAction, chooseAgentProgram });
  const onPath = vi.fn(), onRecheck = vi.fn();
  await act(async () => root.render(<UiLanguageContext.Provider value={value}>
    <AgentProgramHelp item={missing} detecting={false} onRecheck={onRecheck} onPath={onPath} />
  </UiLanguageContext.Provider>));
  expect(agentProgramAction).not.toHaveBeenCalled();
  await click('[aria-haspopup="dialog"]');
  expect(agentProgramAction).toHaveBeenCalledExactlyOnceWith({ action: 'install', kind: 'codex', language: value });
  expect(onRecheck).not.toHaveBeenCalled();
  await click('.program-path');
  expect(onPath).not.toHaveBeenCalled();
  await click('.program-path');
  expect(onPath).toHaveBeenCalledExactlyOnceWith('selected-file');
  expect(host.querySelector('input, textarea')).toBeNull();
});

it('rechecks after installation and verifies login separately with no model request or credential prompt', async () => {
  const agentProgramAction = vi.fn().mockResolvedValueOnce('installed').mockResolvedValueOnce('unconfirmed').mockResolvedValueOnce('signedIn');
  const { host, root, click } = setup({ agentProgramAction });
  const render = (item: AgentDetection) => root.render(<AgentProgramHelp item={item} detecting={false} onRecheck={recheck} />);
  const recheck = vi.fn(async () => { render(ready); });
  await act(async () => render(missing));
  await click('[aria-haspopup="dialog"]');
  expect(recheck).toHaveBeenCalledTimes(1);
  expect(host.querySelector('details')?.open).toBe(true);
  expect(host.querySelector('code')?.textContent).toBe('codex login');
  expect(host.textContent).toContain('Anmeldung und Einsatz ungeprüft');
  await click('details .secondary-button');
  expect(agentProgramAction).toHaveBeenLastCalledWith({ action: 'loginStatus', kind: 'codex', profileId: 'one' });
  expect(host.textContent).toContain('Anmeldung nicht bestätigt');
  await click('details .secondary-button');
  expect(host.textContent).toContain('CLI meldet Anmeldung · Modellzugriff ungeprüft');
  await act(async () => render({ ...ready, version: 'new' }));
  expect(host.textContent).not.toContain('CLI meldet Anmeldung');
  expect(host.querySelector('input, textarea')).toBeNull();
});

const signIn = "& 'D:\\Profile\\Mila Berg\\.local\\bin\\claude.exe' auth login";
const claude: AgentDetection = { ...ready, kind: 'claude', command: 'claude' };

it.each(LANGUAGE_OPTIONS)('shows the command that works on this device and copies exactly that in $value', async ({ value }) => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  const { host, root, click } = setup({});
  const render = (item: AgentDetection) => act(async () => root.render(<UiLanguageContext.Provider value={value}>
    <AgentProgramHelp item={item} detecting={false} onRecheck={vi.fn()} /></UiLanguageContext.Provider>));
  await render({ ...claude, login: 'claude auth login' });
  expect(host.querySelector('code')!.textContent).toBe('claude auth login');
  expect(host.querySelector('details p')!.textContent).not.toContain('PowerShell');
  await click('.program-command button');
  expect(writeText).toHaveBeenLastCalledWith('claude auth login');
  expect(host.querySelector('.program-command [role=status]')!.textContent).toBe(host.querySelector('.program-command button')!.textContent);
  await render({ ...claude, login: signIn });
  // Another command was not copied yet.
  expect(host.querySelector('.program-command [role=status]')!.textContent).toBe('');
  expect(host.querySelector('code')!.textContent).toBe(signIn);
  expect(host.querySelector('details p')!.textContent).toContain('PowerShell');
  await click('.program-command button');
  expect(writeText).toHaveBeenLastCalledWith(signIn);
});

it('says so when the command could not be copied', async () => {
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
  const { host, root, click } = setup({});
  await act(async () => root.render(<AgentProgramHelp item={{ ...claude, login: signIn }} detecting={false} onRecheck={vi.fn()} />));
  await click('.program-command button');
  expect(host.querySelector('.program-command [role=status]')!.textContent).toContain('von Hand');
  expect(host.textContent).not.toContain('denied');
});

it('offers a guide instead of an install or login check for Google and keeps errors out of the renderer', async () => {
  const agentProgramAction = vi.fn().mockRejectedValue(new Error('private account data'));
  const { host, root, click } = setup({ agentProgramAction });
  await act(async () => root.render(<AgentProgramHelp item={{ ...missing, kind: 'gemini' }} detecting={false} onRecheck={vi.fn()} />));
  expect(host.querySelector('.secondary-button')).toBeNull();
  await click('.program-actions button');
  expect(agentProgramAction).toHaveBeenCalledExactlyOnceWith({ action: 'guide', kind: 'gemini' });
  expect(host.textContent).toContain('Aktion fehlgeschlagen');
  expect(host.textContent).not.toContain('private account data');
});

const profiles: AgentPreset[] = ['one', 'two', 'three', 'other', 'disabled'].map(id => ({
  id, kind: id === 'other' ? 'gemini' : id === 'three' ? 'claude' : 'codex', command: id === 'three' ? 'claude' : 'codex', name: id + ' helper', role: 'coding',
  enabled: id !== 'disabled', args: [], model: null,
}));

function assignments() {
  const workflowAgentSettings = vi.fn(async () => ({ agentId: 'one', model: 'old', effort: 'low' }));
  const conversationAgent = vi.fn(async () => ({ settings: await workflowAgentSettings(), workflowId: 'one', overrideId: null }));
  const saveConversationAgent = vi.fn(async ({ agentId }) => ({
    settings: { agentId: agentId || 'three' }, workflowId: 'three', overrideId: agentId,
  }));
  const saveWorkflowAgentSettings = vi.fn(async settings => settings);
  const view = setup({ conversationAgent, workflowAgentSettings, saveConversationAgent, saveWorkflowAgentSettings,
    codexModels: async () => [{ id: 'old', efforts: ['low', 'high'] }] });
  return { ...view, saveConversationAgent, saveWorkflowAgentSettings };
}

it('tunes the current device workflow independently from the project ideas assignment', async () => {
  const { root, host, click, change, saveConversationAgent, saveWorkflowAgentSettings } = assignments();
  await act(async () => root.render(<ConversationAssignments projectId="p" agents={profiles} />));
  await click('[data-task="workflows"] .assignment-edit');
  expect(effortSlider(host).getAttribute('aria-valuetext')).toBe('Low');
  await act(async () => chooseEffort(effortSlider(host), 'high'));
  await click('.assignment-form .secondary-button');
  expect(saveWorkflowAgentSettings).toHaveBeenCalledExactlyOnceWith({ agentId: 'one', model: 'old', effort: 'high' });
  expect(host.querySelector('[data-task="ideas"] .assignment-target')!.textContent).toContain('old · High');
  await click('[data-task="ideas"] .assignment-edit');
  await change('three');
  expect(effortSlider(host).getAttribute('aria-valuetext')).toBe('CLI-Standard');
  await act(async () => chooseEffort(effortSlider(host), 'xhigh'));
  await click('.assignment-form .secondary-button');
  expect(saveConversationAgent).toHaveBeenCalledExactlyOnceWith({ scope: { projectId: 'p', role: 'ideas' }, agentId: 'three', model: null, effort: 'xhigh' });
  expect(saveWorkflowAgentSettings).toHaveBeenCalledTimes(1);
});

it('offers a reasoning level for the project design agent without changing the manager', async () => {
  const { root, host, click, change, saveConversationAgent, saveWorkflowAgentSettings } = assignments();
  await act(async () => root.render(<ConversationAssignments projectId="p" agents={profiles} />));
  await click('[data-task="design"] .assignment-edit');
  await change('three');
  await act(async () => chooseEffort(effortSlider(host), 'high'));
  await click('.assignment-form .secondary-button');
  expect(saveConversationAgent).toHaveBeenCalledExactlyOnceWith({
    scope: { projectId: 'p', role: 'design' }, agentId: 'three', model: null, effort: 'high',
  });
  expect(saveWorkflowAgentSettings).not.toHaveBeenCalled();
  expect(host.querySelector('[data-task="workflows"] .assignment-target')!.textContent).toContain('old · Low');
});

it('keeps named project choices when changing the device default and restores inheritance explicitly', async () => {
  const { root, host, click, change, saveConversationAgent, saveWorkflowAgentSettings } = assignments();
  await act(async () => root.render(<ConversationAssignments projectId="p" agents={profiles} />));
  const row = (key: string) => host.querySelector('[data-task="' + key + '"] .assignment-target')!.textContent;
  expect(row('design')).toContain('one helper');
  await click('[data-task="design"] .assignment-edit');
  expect(host.querySelector<HTMLOptionElement>('option[value=other]')?.disabled).toBe(true);
  expect(host.querySelector<HTMLOptionElement>('option[value=disabled]')?.disabled).toBe(true);
  expect(host.querySelector<HTMLOptionElement>('option[value=three]')?.disabled).toBe(false);
  await change('two');
  expect(saveConversationAgent).not.toHaveBeenCalled();
  await click('.assignment-form .secondary-button');
  expect(saveConversationAgent).toHaveBeenCalledExactlyOnceWith({ agentId: 'two', scope: { projectId: 'p', role: 'design' } });
  expect(saveWorkflowAgentSettings).not.toHaveBeenCalled();
  expect(row('design')).toContain('two helper');
  expect(row('ideas')).toContain('one helper');
  await click('[data-task="workflows"] .assignment-edit');
  await change('three');
  await click('.assignment-form .secondary-button');
  expect(saveWorkflowAgentSettings).toHaveBeenCalledExactlyOnceWith({ agentId: 'three', model: null, effort: null });
  expect(row('ideas')).toContain('three helper');
  expect(row('design')).toContain('two helper');
  await click('[data-task="design"] .assignment-edit');
  await change('');
  await click('.assignment-form .secondary-button');
  expect(saveConversationAgent).toHaveBeenLastCalledWith({ agentId: null, scope: { projectId: 'p', role: 'design' } });
  expect(row('design')).toContain('three helper');
  expect(row('design')).toContain('Standard für alle');
});

it('blocks missing programs, scopes team changes and preserves the previous assignment after denial', async () => {
  const { root, host, click, change, saveConversationAgent, saveWorkflowAgentSettings } = assignments();
  const team = { workspaceId: 'w', memberId: 'member', owner: false };
  await act(async () => root.render(<ConversationAssignments projectId="p" agents={profiles} team={team} detections={[missing]} />));
  expect(host.querySelector('[data-task="design"], [data-task="workflows"]')).toBeNull();
  await click('.assignment-edit');
  expect(host.querySelector<HTMLOptionElement>('option[value=one]')?.disabled).toBe(true);
  await change('two');
  saveConversationAgent.mockRejectedValueOnce(new Error('private project details'));
  await click('.assignment-form .secondary-button');
  expect(saveConversationAgent).toHaveBeenCalledExactlyOnceWith({
    scope: { projectId: 'p', role: 'ideas', team: { workspaceId: 'w', expectedMemberId: 'member' } }, agentId: 'two',
  });
  expect(host.querySelector('.assignment-target')?.textContent).toContain('one helper');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Projektzugriff');
  expect(host.textContent).not.toContain('private project details');
  expect(saveWorkflowAgentSettings).not.toHaveBeenCalled();
});
