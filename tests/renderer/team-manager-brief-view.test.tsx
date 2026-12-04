// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamManagerActivity } from '../../src/renderer/components/TeamManagerActivity';

const event = { sequence: 7, projectId: 'project', cardId: 'card', cardTitle: 'Synthetic card',
  runId: 'run', actorId: 'member', actorName: 'Colleague', kind: 'failed' as const,
  occurredAt: new Date().toISOString() };
const settings = { workspaceId: 'workspace', agentId: 'agent', agentName: 'Codex',
  model: null, effort: null, initiative: 'attentive', revision: 1, updatedAt: new Date().toISOString() };

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(window, 'studio');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('lets the owner explicitly request a brief, inspect source events, and open the cited card', async () => {
  const teamManagerBrief = vi.fn().mockResolvedValue({ projectId: 'project', generated: true,
    summary: 'A member reported a failed run.', sources: [event], observedAt: event.occurredAt });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [event], hasMore: false }),
    teamManagerBrief,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenCard = vi.fn();
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace"
      projectId="project" visibleCards={['card']} isOwner onOpenCard={onOpenCard} />); });
    const request = [...host.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Aktivität zusammenfassen'));
    expect(request).toBeTruthy();
    expect(host.querySelector('.team-manager-update-list')?.textContent).toContain('Fehler gemeldet');
    await act(async () => { request!.click(); });
    expect(teamManagerBrief).toHaveBeenCalledWith({ workspaceId: 'workspace', projectId: 'project' });
    expect(host.querySelector('.team-manager-brief')?.textContent).toContain('A member reported a failed run.');
    expect(host.querySelector('.team-manager-brief')?.textContent).toContain('Belege (1)');
    const source = host.querySelector('.team-manager-brief .text-button') as HTMLButtonElement;
    await act(async () => { source.click(); });
    expect(onOpenCard).toHaveBeenCalledWith('card');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('does not offer the model action to a regular project member', async () => {
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [event], hasMore: false }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace"
      projectId="project" visibleCards={['card']} isOwner={false} onOpenCard={() => undefined} />); });
    expect(host.querySelector('.team-manager-brief-action')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});
