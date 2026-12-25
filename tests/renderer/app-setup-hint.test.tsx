// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { SetupHint, SetupHintKind } from '../../src/shared/setup-hints';
import type { ProjectSnapshot } from '../../src/shared/types';

const opened: string[] = [];
vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: () => <div data-testid="board-content">Board</div> }));
vi.mock('../../src/renderer/components/AgentView', () => ({ AgentView: () => <div data-testid="agents">Agents</div> }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));
vi.mock('../../src/renderer/components/ProjectSettingsView', () => ({ ProjectSettingsView: ({ initialSection, initialTarget }: { initialSection?: string; initialTarget?: string }) => { opened.push(initialSection ?? ''); return <div data-testid="settings">{initialSection} {initialTarget}</div>; } }));

async function app(kind: SetupHintKind) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  const project = { id: 'garden', name: 'Garden', path: '/synthetic/garden', createdAt: '' };
  const setupHints = vi.fn(async (): Promise<SetupHint[]> => [{ kind, announced: false }]);
  vi.stubGlobal('studio', {
    projects: async () => [project], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: async () => ({ project, columns: [], cards: [], agents: [], sessions: [], notes: [], workflows: [], queue: { projectId: 'garden', state: 'off' }, runPause: { state: 'active', running: [] } } as unknown as ProjectSnapshot),
    setupHints, settleSetupHint: async () => undefined, onSetupHints: () => () => undefined,
    reviewInboxItems: async () => ({ items: [], hasMore: false }), agentQuestionDecisionCount: async () => 0,
    hostedTeamProject: async () => null, onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined,
  });
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount);
  onTestFinished(async () => { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); localStorage.clear(); });
  await act(async () => root.render(<App />));
  const settle = async (selector: string) => { for (let i = 0; i < 12 && !mount.querySelector(selector); i++) await act(async () => { await vi.dynamicImportSettled(); }); return mount.querySelector<HTMLElement>(selector); };
  await settle('[data-testid=board-content]');
  return { mount, settle, setupHints };
}

it.each<[SetupHintKind, string, string]>([['studio', '[data-testid=settings]', 'rights .roblox-studio-settings'], ['commands', '[data-testid=settings]', 'rights .claude-command-settings'], ['signin', '[data-testid=agents]', 'Agents']])(
  'leads from the hint about %s to the place where the person changes it', async (kind, place, text) => {
    const f = await app(kind), hint = await f.settle('.setup-hint');
    expect(f.setupHints).toHaveBeenCalledWith({ projectId: 'garden' });
    expect(hint!.closest('.manager-corner')).not.toBeNull();
    await act(async () => hint!.querySelector<HTMLButtonElement>('.secondary-button')!.click());
    expect((await f.settle(place))!.textContent).toBe(text);
    expect(f.mount.querySelector('.setup-hint')).toBeNull();
  });
