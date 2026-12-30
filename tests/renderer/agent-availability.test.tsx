// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { AgentAvailability, useAgentAvailability } from '../../src/renderer/components/AgentAvailability';
import { AgentProfileFields, emptyAgentDraft, type AgentProfileDraft } from '../../src/renderer/components/AgentProfileFields';
import { ConversationAgentSetup } from '../../src/renderer/components/ConversationAgentSetup';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { AgentPreset, AgentDetection } from '../../src/shared/types';

const agent: AgentPreset = { id: 'a', name: 'Local', command: 'claude', kind: 'claude',
  args: [], enabled: true, model: null };
const check: AgentDetection = { profileId: agent.id, command: agent.command, kind: agent.kind, status: 'found', available: true, version: null };
const missing = { ...check, status: 'missing' as const, available: false };

function Example({ language, scope, profile = agent, team = false }: {
  language: LanguagePreference; scope: string; profile?: AgentPreset; team?: boolean;
}) {
  return <UiLanguageContext.Provider value={language}>
    <Choice scope={scope} profile={profile} team={team} />
  </UiLanguageContext.Provider>;
}

function Choice({ scope, profile, team }: { scope: string; profile: AgentPreset; team: boolean }) {
  const list = [profile, { ...profile, id: 'other' }, { ...profile, id: 'disabled', enabled: false }];
  const lookup = useAgentAvailability(list, scope, team);
  return <>
    <select value={profile.id} onChange={() => {}}>
      {list.filter(row => row.enabled).map(row => <option value={row.id} key={row.id}>{lookup.label(row)}</option>)}
    </select>
    <AgentAvailability agent={profile} lookup={lookup} team={team} />
    <button id="start" disabled={lookup.blocked(profile)}>Start</button>
  </>;
}

function setup(api: object = {}) {
  const locateAgents = vi.fn().mockResolvedValue([missing]);
  const detectAgents = vi.fn();
  const agentProgramAction = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { locateAgents, detectAgents, agentProgramAction, ...api });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = (element: React.ReactNode) => act(async () => { root.render(element); });
  const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
  const select = (value: string) => act(async () => {
    const field = host.querySelector('select')!;
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const start = () => host.querySelector<HTMLButtonElement>('#start')!;
  return { locateAgents, detectAgents, agentProgramAction, host, render, click, select, start };
}

it.each([
  ['de', 'Programm fehlt', 'Programm gefunden', 'Anmeldung und Modellzugriff ungeprüft'],
  ['en', 'Program missing', 'Program found', 'Sign-in and model access unverified'],
  ['fr', 'Programme absent', 'Programme trouvé', 'Connexion et accès au modèle non vérifiés'],
  ['zh-CN', '未找到程序', '已找到程序', '未验证登录和模型访问权限'],
  ['ru', 'Программа не найдена', 'Программа найдена', 'Вход и доступ к модели не проверялись'],
] as const)('shows local path evidence in %s, never checks accounts and preserves the profile on a retry', async (language, absent, found, hint) => {
  const f = setup();
  await f.render(<Example language={language} scope="local" />);
  expect(f.locateAgents).toHaveBeenCalledExactlyOnceWith({ profileIds: ['a', 'other'], refresh: false });
  expect(f.host.textContent).toContain(absent);
  expect(f.host.textContent).toContain('#a');
  expect(f.host.textContent).toContain('#other');
  expect(f.host.textContent).toContain('Anthropic');
  expect(f.start().disabled).toBe(true);
  f.locateAgents.mockResolvedValue([check]);
  await f.click('.agent-availability button:last-of-type');
  expect(f.locateAgents).toHaveBeenLastCalledWith({ profileIds: ['a', 'other'], refresh: true });
  expect(f.host.textContent).toContain(found);
  expect(f.host.textContent).toContain(hint);
  expect(f.host.querySelector('select')!.value).toBe('a');
  expect(f.start().disabled).toBe(false);
  expect(f.detectAgents).not.toHaveBeenCalled();
  expect(f.agentProgramAction).not.toHaveBeenCalled();
});

it('keeps focus on a single path retry and leaves it alone when someone moves on', async () => {
  const f = setup();
  await f.render(<Example language="de" scope="local" />);
  const retry = f.host.querySelector<HTMLButtonElement>('.agent-availability button:last-of-type')!;
  const lookup = Promise.withResolvers<AgentDetection[]>();
  f.locateAgents.mockReturnValueOnce(lookup.promise);
  retry.focus();
  await act(async () => retry.click());
  expect(document.activeElement).toBe(retry);
  expect(retry.getAttribute('aria-disabled')).toBe('true');
  expect(f.start().disabled).toBe(true);
  await act(async () => retry.click());
  expect(f.locateAgents).toHaveBeenCalledTimes(2);
  await act(async () => lookup.resolve([check]));
  expect(document.activeElement).toBe(retry);
  expect(retry.hasAttribute('aria-disabled')).toBe(false);
  expect(f.start().disabled).toBe(false);

  const again = Promise.withResolvers<AgentDetection[]>();
  f.locateAgents.mockReturnValueOnce(again.promise);
  await act(async () => retry.click());
  const field = f.host.querySelector('select')!;
  field.focus();
  await act(async () => again.resolve([missing]));
  expect(document.activeElement).toBe(field);
  expect(f.start().disabled).toBe(true);
  expect(f.agentProgramAction).not.toHaveBeenCalled();
});

it('ignores a late result after changing members and rejects a different profile path or broken custom one-shot', async () => {
  const f = setup();
  let resolve!: (value: AgentDetection[]) => void;
  f.locateAgents.mockReturnValueOnce(new Promise<AgentDetection[]>(accept => { resolve = accept; }));
  await f.render(<Example language="de" scope="first" team />);
  expect(f.start().disabled).toBe(true);
  await f.render(<Example language="de" scope="second" team />);
  await act(async () => { resolve([check]); });
  expect(f.host.textContent).toContain('Programm fehlt');
  f.locateAgents.mockResolvedValue([check]);
  await f.render(<Example language="de" scope="second" profile={{ ...agent, command: 'replacement' }} team />);
  expect(f.host.textContent).toContain('Pfad prüfen');
  expect(f.start().disabled).toBe(true);
  await f.render(<Example language="de" scope="second" profile={{ ...agent, kind: 'custom' }} team />);
  expect(f.host.textContent).toContain('{prompt}');
  expect(f.start().disabled).toBe(true);
  await f.render(<Example language="de" scope="private" profile={{ ...agent, kind: 'custom' }} />);
  expect(f.host.textContent).not.toContain('{prompt}');
  expect(f.detectAgents).not.toHaveBeenCalled();
});

function Editor({ initial }: { initial: AgentProfileDraft }) {
  const [draft, setDraft] = useState(initial);
  return <form><AgentProfileFields draft={draft} onChange={setDraft} /></form>;
}

it('switches default commands, never silently overwrites user arguments and allows explicit reset or retention', async () => {
  const f = setup();
  const command = () => f.host.querySelector<HTMLInputElement>('[name=command]')!.value;
  await f.render(<Editor initial={{ ...emptyAgentDraft }} />);
  expect(command()).toBe('codex');
  for (const [kind, name] of [['claude', 'claude'], ['gemini', 'gemini'], ['antigravity', 'agy'], ['custom', '']] as const) {
    await f.select(kind);
    expect(command()).toBe(name);
  }
  await f.render(<Editor key="edited" initial={{ ...emptyAgentDraft, id: 'current', name: 'Custom profile',
    command: 'own-cli', argumentsText: '--custom', model: 'chosen-model' }} />);
  await f.select('claude');
  expect(f.host.querySelector('form')?.checkValidity()).toBe(false);
  expect(command()).toBe('own-cli');
  await f.click('.agent-kind-change button:last-of-type');
  expect(f.host.querySelector('select')?.value).toBe('codex');
  await f.select('claude');
  await f.click('.agent-kind-change .text-button');
  expect(f.host.querySelector('form')?.checkValidity()).toBe(true);
  expect(command()).toBe('own-cli');
  expect(f.host.querySelector('textarea')?.value).toBe('--custom');
  await f.select('gemini');
  await f.click('.agent-kind-change .secondary-button');
  expect(command()).toBe('gemini');
  expect(f.host.querySelector('textarea')?.value).toBe('');
  expect(f.host.querySelector<HTMLInputElement>('input[name=model]')?.value).toBe('');
});

it('requires a separate decision for an incompatible inherited design profile and keeps the original workflow intact', async () => {
  const profile = { ...agent, kind: 'codex' as const, command: 'codex' };
  const old = { ...profile, id: 'old', args: ['--extra'] };
  const settings = { workflowId: old.id, overrideId: null, settings: { agentId: old.id }, codexStatus: 'found',
    designSkill: { missing: [], eligible: [profile.id], inherited: null } };
  const api = { conversationAgent: vi.fn().mockResolvedValue(settings), onReady: vi.fn(), saveWorkflowAgentSettings: vi.fn(),
    saveConversationAgent: vi.fn().mockResolvedValue({ ...settings, settings: { agentId: profile.id }, overrideId: profile.id }) };
  const f = setup(api);
  await f.render(<ConversationAgentSetup agents={[old, profile]} onReadyChange={api.onReady}
    scope={{ role: 'design', projectId: 'p' }} disabled={false} />);
  expect(api.onReady).toHaveBeenLastCalledWith(false);
  expect(f.host.textContent).toContain('Standardprofil mit Codex oder Claude Code');
  expect(f.host.querySelector<HTMLOptionElement>('option[value=old]')?.disabled).toBe(true);
  expect(f.host.querySelector<HTMLOptionElement>('option[value=""]')?.disabled).toBe(true);
  expect(api.saveConversationAgent).not.toHaveBeenCalled();
  await f.select('a');
  await f.click('.ideas-agent-controls .secondary-button');
  expect(api.saveConversationAgent).toHaveBeenCalledExactlyOnceWith({ scope: { role: 'design', projectId: 'p' }, agentId: 'a' });
  expect(api.onReady).toHaveBeenLastCalledWith(true);
  expect(api.saveWorkflowAgentSettings).not.toHaveBeenCalled();
});

it('keeps a chosen Claude Code for the design skill, although only the standard command codex is missing', async () => {
  const codex = { ...agent, id: 'codex', name: 'Second', kind: 'codex' as const, command: 'codex' };
  const settings = { workflowId: null, overrideId: agent.id, settings: { agentId: agent.id }, codexStatus: 'missing', claudeStatus: 'found',
    designSkill: { missing: ['codex'], eligible: [agent.id, codex.id], inherited: null } };
  const api = { conversationAgent: vi.fn().mockResolvedValue(settings), onReady: vi.fn() };
  const f = setup(api);
  const render = () => f.render(<ConversationAgentSetup agents={[agent, codex]} onReadyChange={api.onReady}
    scope={{ role: 'design', projectId: 'p' }} disabled={false} />);
  await render();
  expect(api.onReady).toHaveBeenLastCalledWith(true);
  expect(f.host.querySelector('summary')?.textContent).toContain('Claude Code');
  expect(f.host.querySelector<HTMLOptionElement>('option[value=a]')?.disabled).toBe(false);
  const other = f.host.querySelector<HTMLOptionElement>('option[value=codex]')!;
  expect(other.disabled).toBe(true);
  expect(other.textContent).toContain('„codex“');
  api.conversationAgent.mockResolvedValue({ ...settings, claudeStatus: 'missing', designSkill: { ...settings.designSkill, missing: ['claude'] } });
  await f.click('.ideas-agent-controls .text-button:last-child');
  expect(api.onReady).toHaveBeenLastCalledWith(false);
  expect(f.host.querySelector('[role=status]')?.textContent).toContain('„claude“');
});
