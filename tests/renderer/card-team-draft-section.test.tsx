// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { CardTeamDraftSection } from '../../src/renderer/components/CardTeamDraftSection';

vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({
  TeamCardDraftEditor: ({ cardId, canEdit, onCardChanged }: {
    cardId: string; canEdit: boolean; onCardChanged: () => void;
  }) => <button data-testid="shared-draft" data-edit={canEdit} onClick={onCardChanged}>{cardId}</button>,
}));

const priorApi = Object.getOwnPropertyDescriptor(window, 'studio');
const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (priorApi) Object.defineProperty(window, 'studio', priorApi); else Reflect.deleteProperty(window, 'studio');
  if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const hosted = { projectId: 'project', workspaceId: 'workspace' };
const rights = { id: 'project', canEditDraft: true, canAcceptPlan: true, canManageTask: true, canProposePlan: true };
const workspace = { member: { workspaceId: 'workspace', role: 'owner', revokedAt: null }, projects: [rights] };
const card = { id: 'card-a', revision: 3, planningArea: null, nextStep: null };
const focus = { cardId: card.id, requestId: 'review', token: 1 };
const proposal = { id: focus.requestId, cardId: card.id, projectId: 'project', authorName: 'Member', status: 'pending',
  createdAt: '2026-01-15T10:00:00.000Z', baseRevision: 3, nextStep: 'Check the plan', rationale: 'Ready for review' };

function setup(teamProjectLink: ReturnType<typeof vi.fn>) {
  const api = {
    teamProjectLink, hostedTeamProject: vi.fn(), teamWorkspace: vi.fn().mockResolvedValue(workspace),
    teamBoard: vi.fn().mockResolvedValue({ cards: [card] }),
    teamCardPlanningRequests: vi.fn().mockResolvedValue([proposal]),
    decideTeamCardPlanning: vi.fn().mockResolvedValue({}),
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: api });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  return { host, root, api, async cleanup() { await act(async () => { root.unmount(); }); host.remove(); } };
}

it('keeps the private card drawer quiet when no team workspace hosts the project', async () => {
  const view = setup(vi.fn().mockResolvedValue(null));
  try {
    await act(async () => { view.root.render(<CardTeamDraftSection projectId="project" cardId="card-a" cardTitle="Plan" />); });
    expect(view.host.querySelector('details')).toBeNull();
  } finally { await view.cleanup(); }
});

it('keeps local-only controls locked until a failed project lookup is retried successfully', async () => {
  const view = setup(vi.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue(hosted));
  const onWorkspace = vi.fn();
  try {
    await act(async () => { view.root.render(<CardTeamDraftSection projectId="project" cardId="card-a"
      cardTitle="Plan" onWorkspace={onWorkspace} />); });
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain('Unavailable');
    expect(onWorkspace).not.toHaveBeenCalled();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click(); });
    expect(onWorkspace).toHaveBeenCalledExactlyOnceWith(hosted.workspaceId);
  } finally { await view.cleanup(); }
});

it('opens the same provisional draft only after the owner chooses it and closes it on card change', async () => {
  const view = setup(vi.fn().mockResolvedValue({ workspaceId: 'workspace', projectId: 'project' }));
  try {
    await act(async () => { view.root.render(<CardTeamDraftSection projectId="project" cardId="card-a" cardTitle="Plan" />); });
    expect(view.host.textContent).toContain('Gemeinsamer Entwurf');
    expect(view.host.querySelector('[data-testid="shared-draft"]')).toBeNull();
    expect(view.api.teamWorkspace).not.toHaveBeenCalled();
    expect(view.api.teamBoard).not.toHaveBeenCalled();
    expect(view.api.hostedTeamProject).not.toHaveBeenCalled();
    await act(async () => {
      const details = view.host.querySelector('details')!;
      details.open = true; details.dispatchEvent(new Event('toggle', { bubbles: false }));
    });
    expect(view.host.querySelector('[data-testid="shared-draft"]')?.textContent).toBe('card-a');
    expect(view.host.textContent).toContain('Die Kartenbeschreibung ändert sich dadurch nicht.');
    await act(async () => { view.root.render(<CardTeamDraftSection projectId="project" cardId="card-b" cardTitle="Other" />); });
    expect(view.host.querySelector('[data-testid="shared-draft"]')).toBeNull();
  } finally { await view.cleanup(); }
});

it('opens the exact pending request on its board card and refreshes the owner after approval and live changes', async () => {
  const view = setup(vi.fn().mockResolvedValue(hosted));
  const refresh = vi.fn(async () => {});
  const render = (cardId: string) => view.root.render(<CardTeamDraftSection projectId="project" cardId={cardId}
    cardTitle="Plan" teamReviewFocus={focus} onTeamCardChanged={refresh} />);
  try {
    await act(async () => { render('card-b'); });
    expect(view.host.querySelector('details')?.open).toBe(false);
    await act(async () => { render(card.id); });
    expect(view.host.querySelector('details')?.open).toBe(true);
    expect(view.api.teamBoard).toHaveBeenCalledWith({ ...hosted, focusCardId: card.id });
    expect(view.api.teamCardPlanningRequests).toHaveBeenCalledWith({ ...hosted, cardId: card.id });
    expect(view.host.querySelector('[data-testid="shared-draft"]')?.getAttribute('data-edit')).toBe('true');
    const row = view.host.querySelector('#team-planning-request-review[data-focused="true"]');
    expect(row?.textContent).toContain(proposal.rationale);
    const accept = [...row!.querySelectorAll('button')].find((item) => item.textContent === 'Übernehmen')!;
    expect(accept.disabled).toBe(false);
    expect(view.api.decideTeamCardPlanning).not.toHaveBeenCalled();
    view.api.teamCardPlanningRequests.mockResolvedValue([]);
    await act(async () => { accept.click(); });
    expect(view.api.decideTeamCardPlanning).toHaveBeenCalledWith(expect.objectContaining({
      ...hosted, requestId: focus.requestId, cardId: card.id, expectedRevision: card.revision, decision: 'accept',
    }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(view.host.textContent).toContain('Vorschlag übernommen');
    expect(view.host.textContent).not.toContain('Der verknüpfte Antrag ist nicht mehr offen');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[data-testid="shared-draft"]')!.click(); });
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally { await view.cleanup(); }
});

it('limits editing and decisions to verified rights and removes revoked content', async () => {
  const view = setup(vi.fn().mockResolvedValue(hosted));
  view.api.teamWorkspace.mockResolvedValue({ ...workspace, projects: [{ ...rights,
    canEditDraft: false, canManageTask: false, canProposePlan: false }] });
  const render = (stamp: string) => view.root.render(<CardTeamDraftSection projectId="project" cardId={card.id}
    cardTitle="Plan" updatedAt={stamp} teamReviewFocus={focus} />);
  try {
    await act(async () => { render('a'); });
    expect(view.host.querySelector('[data-testid="shared-draft"]')?.getAttribute('data-edit')).toBe('false');
    expect(view.host.querySelector('.team-planning-request-actions')).toBeNull();
    expect(view.host.querySelector('.team-planning-requests form')).toBeNull();
    view.api.teamWorkspace.mockResolvedValue({ ...workspace, projects: [] });
    await act(async () => { render('b'); });
    expect(view.host.querySelector('[data-testid="shared-draft"]')).toBeNull();
    expect(view.host.textContent).not.toContain(proposal.rationale);
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain('Teamzugang');
    view.api.teamWorkspace.mockResolvedValue(workspace);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click(); });
    expect(view.host.querySelector('[data-testid="shared-draft"]')?.getAttribute('data-edit')).toBe('true');
  } finally { await view.cleanup(); }
});

it.each(['Coordinator is unavailable.', 'Coordinator request failed (HTTP 502).'])('keeps the active draft while the team server does not answer (%s) and blocks stale approvals until reconnection', async silence => {
  const view = setup(vi.fn().mockResolvedValue(hosted));
  const render = (stamp: string) => view.root.render(<CardTeamDraftSection projectId="project" cardId={card.id}
    cardTitle="Plan" updatedAt={stamp} teamReviewFocus={focus} />);
  try {
    await act(async () => { render('a'); });
    const draft = view.host.querySelector('[data-testid="shared-draft"]');
    expect(draft).not.toBeNull();
    view.api.teamBoard.mockRejectedValueOnce(new Error(silence));
    await act(async () => { render('b'); });
    expect(view.host.querySelector('[data-testid="shared-draft"]')).toBe(draft);
    expect(view.host.querySelector<HTMLButtonElement>('.team-planning-request-actions .secondary-button')?.disabled).toBe(true);
    view.api.teamBoard.mockResolvedValue({ cards: [{ ...card, revision: 4 }] });
    await act(async () => { render('c'); });
    expect(view.host.querySelector('[data-testid="shared-draft"]')).toBe(draft);
    expect(view.host.textContent).toContain('Die Karte hat sich seither geändert');
    expect(view.host.querySelector<HTMLButtonElement>('.team-planning-request-actions .secondary-button')?.disabled).toBe(true);
  } finally { await view.cleanup(); }
});

it('does not expose a late workspace result for a different project', async () => {
  let resolve!: (value: { workspaceId: string }) => void;
  const pending = new Promise<{ workspaceId: string }>((done) => { resolve = done; });
  const view = setup(vi.fn().mockReturnValueOnce(pending).mockResolvedValue(null));
  try {
    await act(async () => { view.root.render(<CardTeamDraftSection projectId="project" cardId="card-a" cardTitle="Plan" />); });
    await act(async () => { view.root.render(<CardTeamDraftSection projectId="other-project" cardId="card-b" cardTitle="Other" />); });
    await act(async () => { resolve({ workspaceId: 'workspace' }); });
    expect(view.host.querySelector('details')).toBeNull();
  } finally { await view.cleanup(); }
});
