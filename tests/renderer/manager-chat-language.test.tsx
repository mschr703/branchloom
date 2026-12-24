// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { ProjectSnapshot } from '../../src/shared/types';
import { DeviceTeamManager } from '../../src/renderer/components/DeviceTeamManager';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { TeamManagerSettingsPanel } from '../../src/renderer/components/TeamManagerSettingsPanel';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { ManagerNavigation } from '../../src/renderer/components/ManagerNavigation';

const choices = [
  ['de', 'Deine Frage', 'Team-Manager', 'Vorschau ansehen', 'An den Agenten senden'],
  ['en', 'Your question', 'Team manager', 'View preview', 'Send to the agent'],
  ['fr', 'Votre question', 'Gestionnaire d’équipe', 'Afficher l’aperçu', 'Envoyer à l’agent'],
  ['zh-CN', '你的问题', '团队管理器', '查看预览', '发送给智能体'],
  ['ru', 'Ваш вопрос', 'Менеджер команды', 'Открыть предпросмотр', 'Отправить агенту'],
] as const;

it.each([
  ['de', 'Im Projekt öffnen', 'Übergaben und Fachfragen', 'Freigaben'],
  ['en', 'Open in project', 'Handoffs and specialist questions', 'Approvals'],
  ['fr', 'Ouvrir dans le projet', 'Relais et avis spécialisés', 'Approbations'],
  ['zh-CN', '在项目中打开', '交接和专家咨询', '审批'],
  ['ru', 'Открыть в проекте', 'Передача работы и вопросы специалистам', 'Согласования'],
] as const)('uses the %s labels for private navigation without reading or starting the specialist', (language, name, handoff, decisions) => {
  const deviceManagerFollowup = vi.fn();
  vi.stubGlobal('studio', { deviceManagerFollowup });
  try {
    const markup = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
      <ManagerNavigation scope={{ workspaceId: 'ws', projectId: 'p', memberId: 'm' }}
        navigate={vi.fn()} manager handoffs decisions />
    </UiLanguageContext.Provider>);
    expect(markup).toContain(name);
    expect(markup).toContain(handoff);
    expect(markup).toContain(decisions);
    expect(deviceManagerFollowup).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

it.each(choices)('renders %s and keeps the private question unchanged without approving it',
  async (language, label, manager, preview, confirm) => {
    const snapshot = { project: { id: 'p', name: 'Senden · Demo', path: '/test', createdAt: '' }, columns: [], cards: [],
      agents: [], sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as ProjectSnapshot;
    const html = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
      <ProjectChat snapshot={snapshot} />
      <TeamManagerSettingsPanel workspaceId="ws" isOwner />
    </UiLanguageContext.Provider>);
    expect(html).toContain(label);
    expect(html).toContain(manager);
    expect(html).toContain(snapshot.project.name);

    const scope = { projectId: 'p', workspaceId: 'ws', memberId: 'm' };
    const board: CollaborativeTeamBoard = { projectName: 'Senden · Demo', observedAt: '2026-01-01T10:00:00Z', columns: [],
      queueState: 'off', projectPauseState: 'active', recentMemberRuns: [], truncated: false, cards: [] };
    const initialQuestion = 'Frage senden · Проверка · 草稿 $&';
    const settings = { ...scope, revision: 1, agentId: 'fixed', attempts: 0, limit: 5,
      profiles: [{ id: 'fixed', name: 'Projekt $&', kind: 'codex', model: null }] };
    const api = {
      deviceManagerSettings: vi.fn().mockResolvedValue(settings),
      previewDeviceManager: vi.fn().mockResolvedValue({ ...settings, approval: 'fixture', bytes: 42, truncated: false, question: initialQuestion, cards: [] }),
      saveDeviceManager: vi.fn(), startDeviceManager: vi.fn(), postTeamProjectMessage: vi.fn(),
    };
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', api);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => { root.render(<UiLanguageContext.Provider value={language}>
        <DeviceTeamManager {...scope} board={board} initialQuestion={initialQuestion} />
      </UiLanguageContext.Provider>); });
      const action = host.querySelector<HTMLButtonElement>('.device-manager-actions button')!;
      expect(action.textContent).toBe(preview);
      await act(async () => { action.click(); });
      expect(api.previewDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, question: initialQuestion });
      expect(host.querySelector('.device-manager-question')?.textContent).toBe(initialQuestion);
      expect(host.querySelector('.device-manager-actions .primary-button')?.textContent).toBe(confirm);
      expect(api.startDeviceManager).not.toHaveBeenCalled();
      expect(api.saveDeviceManager).not.toHaveBeenCalled();
      expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
    } finally {
      await act(async () => { root.unmount(); });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
