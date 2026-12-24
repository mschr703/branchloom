// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { TeamManagerBrief } from '../../src/main/team-manager-brief';
import type { AgentFeedItem } from '../../src/renderer/agent-feed-types';
import { FeedManagerBrief } from '../../src/renderer/components/FeedManagerBrief';

const target = { workspaceId: 'team', projectId: 'project', expectedMemberId: 'reader' };
const workspace = { member: { id: 'reader', workspaceId: 'team', role: 'owner', revokedAt: null },
  projects: [{ id: 'project', name: 'Board', archived: false, canManageTask: true }] };
const settings = { workspaceId: 'team', agentId: 'agent', agentName: 'Alex', agentKind: 'codex',
  agentEnabled: true, repliesSupported: true, revision: 1, model: 'model', effort: 'low' };
const source = { projectId: 'project', cardId: 'card', cardTitle: 'Shop', actorId: 'worker',
  actorName: 'Ada', sequence: 10, runId: 'run', kind: 'succeeded' as const, occurredAt: '2026-03-16T08:30:00Z' };
const item: AgentFeedItem = { id: 'team-run', projectId: 'project', source: 'team', agentName: 'Ada',
  at: source.occurredAt, cardId: 'card', cardTitle: 'Shop', runId: 'run', state: 'finished',
  label: 'Success reported', canOpenCard: true };
const local: AgentFeedItem = { ...item, id: 'local', source: 'local', report: 'private', cardTitle: 'private' };
const report: TeamManagerBrief = { projectId: 'project', generated: true, summary: 'Success reported.', language: 'en',
  observedAt: '2026-03-16T08:31:00Z', sources: [source] };

function setup() {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const api = {
    teamWorkspace: vi.fn().mockResolvedValue(workspace),
    teamProjectLink: vi.fn().mockResolvedValue({ workspaceId: 'team' }),
    hostedTeamMemberActivity: vi.fn().mockResolvedValue({ ownerMemberId: 'reader' }),
    hostedTeamProject: vi.fn(),
    teamManagerSettings: vi.fn().mockResolvedValue(settings),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [source], hasMore: false }),
    teamManagerBrief: vi.fn().mockResolvedValue(report),
  };
  vi.stubGlobal('studio', api);
  const mount = document.createElement('div');
  const root = createRoot(mount);
  const onCard = vi.fn();
  const button = () => mount.querySelector<HTMLButtonElement>('.agent-feed-action');
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    hidden.mockRestore();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  return { mount, api, onCard, button,
    render: (overrides: Partial<ComponentProps<typeof FeedManagerBrief>> = {}) => act(async () => {
      root.render(<FeedManagerBrief items={[local, item]} target={{ ...target }} language="en" onCard={onCard} {...overrides} />);
    }),
    click: () => act(async () => { button()!.click(); }),
    tick: () => act(async () => { await vi.advanceTimersByTimeAsync(5000); }),
    visible: (visible: boolean) => act(async () => {
      hidden.mockReturnValue(!visible);
      document.dispatchEvent(new Event('visibilitychange'));
    }),
  };
}

it('asks once on a deliberate click, sends only the pinned scope and links verified team evidence', async () => {
  const f = setup();
  const live = { ...item, id: 'ongoing', state: 'running' as const, runId: 'live', cardId: 'second' };
  await f.render({ items: [local, live, item] });
  await f.tick();
  for (const language of ['de', 'fr', 'ru', 'zh-CN', 'en'] as const) {
    await f.render({ language, items: [local, live, item] });
    expect(f.button()?.title).toContain('Alex');
  }
  expect(f.api.teamManagerBrief).not.toHaveBeenCalled();
  expect(f.api.hostedTeamMemberActivity).not.toHaveBeenCalled();
  await f.click();
  expect(f.api.teamManagerBrief).toHaveBeenCalledExactlyOnceWith({ ...target, language: 'en' });
  expect(f.api.teamManagerSettings).toHaveBeenLastCalledWith('team', 'reader');
  expect(f.api.teamMemberRunEvents).toHaveBeenLastCalledWith(target);
  expect(f.mount.querySelector('.agent-feed-brief p[lang="en"]')?.textContent).toBe(report.summary);
  expect(f.mount.textContent).not.toContain('private');
  const link = f.mount.querySelector<HTMLButtonElement>('.agent-feed-brief-sources button')!;
  expect(link.textContent).toContain('#10');
  expect(link.title).toContain('Ada');
  await act(async () => { link.click(); });
  expect(f.onCard).toHaveBeenCalledExactlyOnceWith('card');
  await f.render({ items: [{ ...item }, { ...live, at: '2026-03-16T08:30:04Z' }] });
  await f.tick();
  expect(f.mount.textContent).toContain(report.summary);
  expect(f.api.teamManagerBrief).toHaveBeenCalledTimes(1);
});

it('asks in the language the app has now and names the language the answer is really in', async () => {
  const f = setup();
  await f.render();
  await f.render({ language: 'fr' });
  await f.click();
  expect(f.api.teamManagerBrief).toHaveBeenCalledExactlyOnceWith({ ...target, language: 'fr' });
  // An older server answers in German whatever it was asked for.
  f.api.teamManagerBrief.mockResolvedValueOnce({ ...report, summary: 'Ein Lauf war erfolgreich.', language: 'de' });
  await f.click();
  expect(f.mount.querySelector('.agent-feed-brief p')?.getAttribute('lang')).toBe('de');
  // Nothing happened: the sentence comes from the app itself.
  f.api.teamMemberRunEvents.mockResolvedValue({ events: [], hasMore: false });
  f.api.teamManagerBrief.mockResolvedValueOnce({ ...report, generated: false, summary: '', sources: [], language: 'de' });
  await f.click();
  expect(f.mount.querySelector('.agent-feed-brief p')?.getAttribute('lang')).toBe('fr');
});

it('does not offer a request for private items, foreign projects, non-owners, revoked access or unsupported managers', async () => {
  const f = setup();
  await f.render({ items: [local, { ...item, projectId: 'other' }] });
  expect(f.api.teamWorkspace).not.toHaveBeenCalled();
  f.api.teamWorkspace.mockResolvedValueOnce({ ...workspace, member: { ...workspace.member, role: 'admin' } })
    .mockResolvedValueOnce({ ...workspace, member: { ...workspace.member, id: 'other' } })
    .mockResolvedValueOnce({ ...workspace, member: { ...workspace.member, revokedAt: 'revoked' } })
    .mockResolvedValueOnce({ ...workspace, projects: [{ id: 'project', archived: true }] });
  await f.render();
  for (let n = 0; n < 3; n++) { await f.tick(); expect(f.button()).toBeNull(); }
  expect(f.api.teamManagerSettings).not.toHaveBeenCalled();
  for (const override of [{ agentId: null }, { agentKind: 'gemini' }, { agentEnabled: false },
    { repliesSupported: false }, { repliesSupported: undefined }, { workspaceId: 'other' }]) {
    f.api.teamManagerSettings.mockResolvedValueOnce({ ...settings, ...override });
    await f.tick();
    expect(f.button()).toBeNull();
  }
  expect(f.api.teamManagerBrief).not.toHaveBeenCalled();
});

it('confirms the saved local owner and project link without starting a stopped host', async () => {
  const f = setup();
  f.api.teamProjectLink.mockResolvedValueOnce({ workspaceId: 'other' });
  await f.render({ target: { workspaceId: 'team', projectId: 'project' } });
  expect(f.api.hostedTeamMemberActivity).not.toHaveBeenCalled();
  expect(f.button()).toBeNull();
  f.api.hostedTeamMemberActivity.mockResolvedValueOnce({ ownerMemberId: 'other' });
  await f.tick();
  expect(f.button()).toBeNull();
  await f.tick();
  await f.click();
  expect(f.api.teamManagerBrief).toHaveBeenCalledExactlyOnceWith({ ...target, language: 'en' });
  f.api.teamProjectLink.mockResolvedValue(null);
  await f.tick();
  expect(f.mount.textContent).toBe('');
  expect(f.api.hostedTeamProject).not.toHaveBeenCalled();
});

it('validates the displayed manager before asking and rechecks access and profile after generation', async () => {
  const f = setup();
  await f.render();
  f.api.teamManagerSettings.mockResolvedValueOnce({ ...settings, revision: 2 });
  await f.click();
  expect(f.api.teamManagerBrief).not.toHaveBeenCalled();
  f.api.teamManagerSettings.mockResolvedValueOnce(settings).mockResolvedValueOnce({ ...settings, agentId: 'changed' });
  await f.click();
  expect(f.mount.textContent).not.toContain(report.summary);
  f.api.teamManagerBrief.mockImplementationOnce(async () => {
    f.api.teamWorkspace.mockResolvedValue({ ...workspace, projects: [] });
    return report;
  });
  await f.click();
  expect(f.mount.textContent).toBe('');
  expect(f.api.teamManagerBrief).toHaveBeenCalledTimes(2);
});

it('discards late answers on a feed change even when the previous item returns, and never retries a billable call', async () => {
  const f = setup();
  let resolve!: (value: TeamManagerBrief) => void;
  f.api.teamManagerBrief.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await f.render();
  await act(async () => { f.button()!.click(); f.button()!.click(); });
  expect(f.button()?.disabled).toBe(true);
  await f.tick();
  await f.render({ items: [{ ...item, state: 'attention' }] });
  await f.render();
  await act(async () => { resolve(report); });
  expect(f.mount.textContent).not.toContain(report.summary);
  expect(f.api.teamManagerBrief).toHaveBeenCalledTimes(1);
  f.api.teamManagerBrief.mockRejectedValueOnce(Error('private'));
  await f.click();
  await f.tick();
  expect(f.mount.textContent).not.toContain('private');
  expect(f.api.teamManagerBrief).toHaveBeenCalledTimes(2);
});

it('requires exact current citations and clears a published brief on changed facts or a manager update', async () => {
  const f = setup();
  await f.render();
  for (const override of [{ projectId: 'other' }, { sources: [] }, { sources: [{ ...source, actorId: 'other' }] },
    { sources: [{ ...source, cardTitle: 'different' }] }, { sources: [{ ...source, sequence: 11 }] }]) {
    f.api.teamManagerBrief.mockResolvedValueOnce({ ...report, ...override });
    await f.click();
    expect(f.mount.textContent).not.toContain(report.summary);
  }
  await f.click();
  expect(f.mount.textContent).toContain(report.summary);
  f.api.teamMemberRunEvents.mockResolvedValueOnce({ events: [source, { ...source, sequence: 11,
    occurredAt: '2026-03-16T08:32:00Z' }], hasMore: false });
  await f.tick();
  expect(f.mount.textContent).not.toContain(report.summary);
  await f.click();
  await act(async () => { window.dispatchEvent(new CustomEvent('branchloom:team-manager-settings-changed',
    { detail: { workspaceId: 'team' } })); });
  expect(f.mount.textContent).not.toContain(report.summary);
  await f.click();
  await f.visible(false);
  expect(f.mount.textContent).toBe('');
  await f.visible(true);
  expect(f.mount.textContent).not.toContain(report.summary);
});

it('offers the same request when the team manager runs with Claude Code', async () => {
  const f = setup();
  f.api.teamManagerSettings.mockResolvedValue({ ...settings, agentKind: 'claude' });
  await f.render();
  await f.click();
  expect(f.api.teamManagerBrief).toHaveBeenCalledOnce();
});
