// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { AgentView, DiagnosticStatus, diagnosticHint } from '../../src/renderer/components/AgentView';
import { AgentProfileFields, agentProfileInput, emptyAgentDraft } from '../../src/renderer/components/AgentProfileFields';
import { ConversationAssignments } from '../../src/renderer/components/ConversationAssignments';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { AgentDetection, AgentPreset, ProjectSnapshot } from '../../src/shared/types';

const agent: AgentPreset = { id: 'a', name: 'Ridge {0}', kind: 'codex', role: 'coding',
  command: 'sample-command', args: ['--arg', '{prompt}'], model: 'test-model', enabled: true };
const snapshot = {
  project: { id: 'p', name: 'Atlas', path: 'example', createdAt: '2026-03-01T10:00:00Z' },
  columns: [{ id: 'c', projectId: 'p', name: 'Trail', position: 0, autoStart: false, agentId: 'a', model: null, effort: null }],
  cards: [], agents: [agent], sessions: [], workflows: [], notes: [],
} as ProjectSnapshot;
const check: AgentDetection = { kind: 'codex', available: true, command: 'sample-command', status: 'ready', version: 'sample' };

it.each([
  ['de', 'Agent anlegen', 'Programmierung', 'manueller Start', 'CLI geprüft', 'Anmeldung', 'Modellkennung'],
  ['en', 'Add agent', 'Coding', 'manual start', 'CLI checked', 'Sign-in', 'Model ID'],
  ['fr', 'Ajouter un agent', 'Programmation', 'démarrage manuel', 'CLI vérifiée', 'connexion au compte', 'Identifiant du modèle'],
  ['zh-CN', '添加智能体', '编程', '手动启动', '已检查 CLI', '登录', '模型标识符'],
  ['ru', 'Добавить агента', 'Разработка', 'ручной запуск', 'CLI проверен', 'Вход', 'Идентификатор модели'],
] as const)('uses %s for the local agent overview, diagnostics, roles and input labels', (language, add, role, start, status, signIn, model) => {
  const draft = { ...emptyAgentDraft, ...agent, argumentsText: agent.args.join('\n') };
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
    <AgentView snapshot={snapshot} mutate={vi.fn()} />
    <DiagnosticStatus item={check} />
    <AgentProfileFields draft={draft} onChange={vi.fn()} />
  </UiLanguageContext.Provider>);
  expect(host.querySelector('.agent-overview-heading button')?.textContent?.trim()).toBe(add);
  expect(host.querySelector('.agent-identity')?.getAttribute('aria-label')).toBe('Ridge {0} · Codex · ' + role);
  expect(host.querySelector('.agent-deployments')?.textContent).toContain('Trail · ' + start);
  expect(host.querySelector('.available-badge')?.textContent).toBe(status);
  expect(diagnosticHint(check, language)).toContain(signIn);
  expect(diagnosticHint({ ...check, status: 'missing' }, language)).toContain('sample-command');
  expect(diagnosticHint({ ...check, kind: 'antigravity', status: 'timeout' }, language)).toContain('20');
  expect(host.querySelector('input[name="model"]')?.getAttribute('placeholder')).toBe(model);
  expect(host.querySelector('select[name="role"] option[value="coding"]')?.textContent).toBe(role);
  expect(agentProfileInput(draft)).toEqual(agent);
});

it('updates conversation assignments on a language change without querying the CLI or changing the profile', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const read = vi.fn(async () => ({ settings: { agentId: agent.id }, overrideId: null }));
  vi.stubGlobal('studio', { conversationAgent: read, workflowAgentSettings: async () => ({ agentId: agent.id }) });
  const render = (language: 'en' | 'fr') => act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <ConversationAssignments projectId="p" agents={[agent]} />
  </UiLanguageContext.Provider>));
  try {
    await render('en');
    expect(host.textContent).toContain('Workflow default');
    await render('fr');
    expect(host.textContent).toContain('Profil par défaut du flux');
    expect(host.textContent).toContain(agent.name);
    expect(read).toHaveBeenCalledTimes(2);
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});
