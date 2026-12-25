// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { HostedCardAssigneeControl } from '../../src/renderer/components/HostedCardAssigneeControl';
import type { ProjectSnapshot } from '../../src/shared/types';

const uuid = (end: string) => `00000000-0000-4000-8000-${end}`;
const projectId = uuid('000000000001');
const cardId = uuid('000000000002');
const memberId = uuid('000000000003');
const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');

afterEach(() => {
  vi.useRealTimers();
  if (previousApi) Object.defineProperty(window, 'studio', previousApi);
  else Reflect.deleteProperty(window, 'studio');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

async function refreshInterval() {
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
}

function setup(initialAssignee: string | null = null) {
  const options = { revision: 4, assigneeMemberId: initialAssignee,
    members: [{ id: memberId, displayName: 'Sam', role: 'developer', roleRevision: 0,
      projectAccess: 'edit', canEditDraft: true, canManageTask: true, canStartAgent: true }] };
  const hostedCardAssigneeOptions = vi.fn().mockResolvedValue(options);
  const assignHostedCard = vi.fn().mockResolvedValue({ cardId, assigneeMemberId: memberId, revision: 5, repeated: false });
  const hostedTeamProject = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    hostedCardAssigneeOptions, assignHostedCard, hostedTeamProject,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  return { host, root, options, hostedCardAssigneeOptions, assignHostedCard, hostedTeamProject,
    async render() { await act(async () => { root.render(<HostedCardAssigneeControl projectId={projectId} cardId={cardId} assigneeMemberId={initialAssignee} />); }); },
    async cleanup() { await act(async () => { root.unmount(); }); host.remove(); } };
}

it('reads owner assignment without starting the coordinator, then persists a human assignee', async () => {
  const view = setup();
  try {
    await view.render();
    expect(view.hostedCardAssigneeOptions).toHaveBeenCalledWith({ projectId, cardId });
    expect(view.hostedTeamProject).not.toHaveBeenCalled();
    const select = view.host.querySelector<HTMLSelectElement>('select[aria-label="Zuständige Person"]')!;
    expect(view.host.querySelector('.team-card-assignee-edit button')).toBeNull();
    view.hostedCardAssigneeOptions.mockResolvedValue({ ...view.options, revision: 5, assigneeMemberId: memberId });
    await act(async () => { select.value = memberId; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(view.host.querySelector('.team-card-assignee-edit button')).toBeNull();
    expect(view.assignHostedCard).toHaveBeenCalledWith({ projectId, cardId, assigneeMemberId: memberId,
      expectedRevision: 4, mutationId: expect.any(String) });
    expect(view.host.textContent).toContain('Sam');
  } finally { await view.cleanup(); }
});

it('shows a missing historical member honestly and allows an authorized owner to clear it', async () => {
  const view = setup(uuid('000000000099'));
  try {
    await view.render();
    expect(view.host.textContent).toContain('Zugewiesenes Mitglied nicht mehr verfügbar');
    const select = view.host.querySelector<HTMLSelectElement>('select[aria-label="Zuständige Person"]')!;
    await act(async () => { select.value = ''; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(view.assignHostedCard).toHaveBeenCalledWith(expect.objectContaining({ assigneeMemberId: null, expectedRevision: 4 }));
  } finally { await view.cleanup(); }
});

it('keeps assignment controls unavailable when no host team is configured', async () => {
  const view = setup();
  view.hostedCardAssigneeOptions.mockResolvedValue(null);
  try {
    await view.render();
    expect(view.host.textContent).toContain('Keine Person zugewiesen');
    expect(view.host.querySelector('select[aria-label="Zuständige Person"]')).toBeNull();
  } finally { await view.cleanup(); }
});

it('shares the owner revision with the title control on card changes while retaining an unsaved assignment', async () => {
  const view = setup();
  view.assignHostedCard.mockRejectedValue(new Error('Coordinator is unavailable.'));
  const onRevision = vi.fn();
  const render = (updatedAt: string) => view.root.render(<HostedCardAssigneeControl projectId={projectId}
    cardId={cardId} assigneeMemberId={null} updatedAt={updatedAt} onRevision={onRevision} />);
  try {
    await act(async () => { render('first'); });
    expect(onRevision).toHaveBeenLastCalledWith(4);
    const select = view.host.querySelector<HTMLSelectElement>('select[aria-label="Zuständige Person"]')!;
    await act(async () => { select.value = memberId; select.dispatchEvent(new Event('change', { bubbles: true })); });
    view.hostedCardAssigneeOptions.mockResolvedValue({ ...view.options, revision: 5 });
    await act(async () => { render('next'); });
    expect(onRevision).toHaveBeenLastCalledWith(5);
    expect(select.value).toBe(memberId);
    await act(async () => { render('next'); });
    expect(view.hostedCardAssigneeOptions).toHaveBeenCalledTimes(2);
    view.hostedCardAssigneeOptions.mockRejectedValueOnce(new Error('Access revoked'));
    await act(async () => { render('revoked'); });
    expect(onRevision).toHaveBeenLastCalledWith(null);
  } finally { await view.cleanup(); }
});

it('refreshes a card left open after another member changes its assignee', async () => {
  vi.useFakeTimers();
  const view = setup();
  const otherId = uuid('000000000004');
  try {
    await view.render();
    view.hostedCardAssigneeOptions.mockResolvedValue({ ...view.options, revision: 5, assigneeMemberId: otherId,
      members: [...view.options.members, { ...view.options.members[0], id: otherId, displayName: 'Alex' }] });
    await refreshInterval();
    expect(view.host.textContent).toContain('Alex');
    expect(view.host.querySelector<HTMLSelectElement>('select[aria-label="Zuständige Person"]')?.value).toBe(otherId);
    expect(view.hostedTeamProject).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('preserves an unsaved selection while refreshing the authoritative assignee', async () => {
  vi.useFakeTimers();
  const view = setup();
  const otherId = uuid('000000000004');
  try {
    await view.render();
    view.assignHostedCard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    const select = view.host.querySelector<HTMLSelectElement>('select[aria-label="Zuständige Person"]')!;
    await act(async () => { select.value = memberId; select.dispatchEvent(new Event('change', { bubbles: true })); });
    view.hostedCardAssigneeOptions.mockResolvedValue({ ...view.options, revision: 5, assigneeMemberId: otherId,
      members: [...view.options.members, { ...view.options.members[0], id: otherId, displayName: 'Alex' }] });
    await refreshInterval();
    expect(view.host.textContent).toContain('Alex');
    expect(view.host.querySelector<HTMLSelectElement>('select[aria-label="Zuständige Person"]')?.value).toBe(memberId);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-card-assignee-edit button')!.click(); });
    expect(view.assignHostedCard).toHaveBeenCalledWith(expect.objectContaining({ expectedRevision: 5, assigneeMemberId: memberId }));
  } finally { await view.cleanup(); }
});

it('assigns again by itself when only another field of the card changed', async () => {
  const view = setup();
  try {
    await view.render();
    view.assignHostedCard.mockRejectedValueOnce(new Error('Team card changed. Reload before retrying.'));
    view.hostedCardAssigneeOptions.mockResolvedValueOnce({ ...view.options, revision: 6 }).mockResolvedValue({ ...view.options, revision: 7, assigneeMemberId: memberId });
    const select = view.host.querySelector<HTMLSelectElement>('select[aria-label="Zuständige Person"]')!;
    await act(async () => { select.value = memberId; select.dispatchEvent(new Event('change', { bubbles: true })); });
    const [first, second] = view.assignHostedCard.mock.calls.map(([input]) => input);
    expect(second).toMatchObject({ expectedRevision: 6, assigneeMemberId: memberId });
    expect(second.mutationId).not.toBe(first.mutationId);
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
  } finally { await view.cleanup(); }
});

it('clears stale owner names and edit controls on failed or revoked reads', async () => {
  vi.useFakeTimers();
  const view = setup(memberId);
  try {
    await view.render();
    expect(view.host.textContent).toContain('Sam');
    view.hostedCardAssigneeOptions.mockRejectedValueOnce(new Error('Access revoked'));
    await refreshInterval();
    expect(view.host.textContent).not.toContain('Sam');
    expect(view.host.textContent).toContain('Zuständigkeit derzeit nicht auflösbar');
    expect(view.host.querySelector('select[aria-label="Zuständige Person"]')).toBeNull();
    view.hostedCardAssigneeOptions.mockResolvedValue(null);
    await refreshInterval();
    expect(view.host.textContent).not.toContain('Sam');
    expect(view.host.querySelector('select[aria-label="Zuständige Person"]')).toBeNull();
  } finally { await view.cleanup(); }
});

it('leaves the person out of a card only while the project has no team to choose from', async () => {
  const at = '2026-01-01T00:00:00.000Z', snapshot = { project: { id: projectId, name: 'Beispielprojekt', path: '/synthetic', createdAt: at }, agents: [], sessions: [], workflows: [], notes: [],
    columns: [{ id: 'todo', projectId, name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
    cards: [{ id: cardId, projectId, columnId: 'todo', title: 'Preis anzeigen', description: '', priority: 'none', labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null }],
    queue: { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } } as unknown as ProjectSnapshot;
  const shown = async (link: object | null, change: { snapshot?: object; card?: object } = {}) => {
    const view = setup(), known: Record<string, unknown> = { ...window.studio, teamProjectLink: async () => link };
    Object.defineProperty(window, 'studio', { configurable: true, value: new Proxy({}, { get: (_target, name) => known[String(name)] ?? (String(name).startsWith('on') ? () => () => undefined : () => new Promise(() => undefined)) }) });
    try {
      await act(async () => view.root.render(<CardPanel card={{ ...snapshot.cards[0]!, ...change.card }} snapshot={{ ...snapshot, ...change.snapshot }} mutate={async action => action()} onClose={() => undefined} onOpenCard={() => undefined} />));
      return [...view.host.querySelectorAll('.card-overview-facts dt')].map(item => item.textContent).includes('Zuständigkeit');
    } finally { await view.cleanup(); }
  };
  expect(await shown(null)).toBe(false);
  expect(await shown({ workspaceId: 'w' })).toBe(true);
  expect(await shown(null, { snapshot: { team: { workspaceId: 'w', revisions: {} } } })).toBe(true);
  // Somebody was assigned before the team was left.
  expect(await shown(null, { card: { assigneeMemberId: memberId } })).toBe(true);
});
