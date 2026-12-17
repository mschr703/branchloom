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

const choices = [
  ['de', 'Deine Frage', 'Team-Manager', 'Vorschau ansehen', 'An Codex senden'],
  ['en', 'Your question', 'Team manager', 'View preview', 'Send to Codex'],
  ['fr', 'Votre question', 'Gestionnaire d’équipe', 'Afficher l’aperçu', 'Envoyer à Codex'],
  ['zh-CN', '你的问题', '团队管理器', '查看预览', '发送给 Codex'],
  ['ru', 'Ваш вопрос', 'Менеджер команды', 'Открыть предпросмотр', 'Отправить в Codex'],
] as const;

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
      profiles: [{ id: 'fixed', name: 'Projekt $&', model: null }] };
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
