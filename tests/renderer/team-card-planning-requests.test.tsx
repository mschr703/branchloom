// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamCardPlanningRequests } from '../../src/renderer/components/TeamCardPlanningRequests';
import type { TeamCardPlanningRequest, TeamCardPlanningSource } from '../../src/main/team-card-planning-requests';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const workspaceId = 'c0d80a08-c5b2-4c73-b523-81bc7964d8c6';
const projectId = '207ade91-4598-4ed1-b81e-d8d40bff0078';
const card = { id: '39aef13e-b110-4e27-a824-218952aa2ef0', planningArea: 'Access',
  nextStep: 'Check the review', plannedDueDate: '2026-12-09', revision: 1 };
const pendingRequest: TeamCardPlanningRequest = { id: '2b653f1a-a940-4e8d-a5ef-90bc4662b945',
  projectId, cardId: card.id, authorId: '4a91d4e5-2c7e-4eeb-aefd-c3e523e32155', authorName: 'Alex',
  planningArea: 'Review', nextStep: 'Check the source', plannedDueDate: null,
  updatesPlannedDueDate: false, rationale: 'Needs approval', baseRevision: 1,
  sourceMessageId: null, sourceManagerReplyId: null, status: 'pending', createdAt: '2026-12-05T05:00:00.000Z',
  decidedAt: null, decidedBy: null, decisionReason: null, committedRevision: null };
let mount: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;
afterEach(async () => {
  await act(async () => { root?.unmount(); });
  mount?.remove(); mount = null; root = null;
  Reflect.deleteProperty(window, 'studio');
});

function setup(requests: TeamCardPlanningRequest[] = [], source?: TeamCardPlanningSource) {
  const teamCardPlanningRequests = vi.fn(async () => requests);
  const proposeTeamCardPlanning = vi.fn(async (_input: Parameters<typeof window.studio.proposeTeamCardPlanning>[0]) =>
    ({ request: requests[0], repeated: false }));
  const decideTeamCardPlanning = vi.fn(async () => ({ request: requests[0], repeated: false }));
  const teamCardPlanningSource = vi.fn(async () => source!);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamCardPlanningRequests, teamCardPlanningSource, proposeTeamCardPlanning, decideTeamCardPlanning,
  } });
  mount = document.createElement('div'); document.body.append(mount); root = createRoot(mount);
  return { teamCardPlanningRequests, teamCardPlanningSource, proposeTeamCardPlanning, decideTeamCardPlanning };
}
const input = (label: string) => mount!.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
function change(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

it('keeps unsent member text after a canonical card revision and requires explicit reset', async () => {
  const api = setup();
  const render = (revision: number) => root!.render(<TeamCardPlanningRequests workspaceId={workspaceId}
    projectId={projectId} card={{ ...card, revision, nextStep: revision === 1 ? card.nextStep : 'New host plan' }}
    canPropose canDecide={false} offline={false} onReload={async () => undefined} />);
  await act(async () => { render(1); });
  await act(async () => { change(input('Vorgeschlagener nächster Schritt'), 'My unfinished idea'); });
  await act(async () => { render(2); });
  expect(input('Vorgeschlagener nächster Schritt').value).toBe('My unfinished idea');
  expect(mount?.textContent).toContain('Dein Entwurf bleibt erhalten');
  expect((mount?.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
  expect(api.proposeTeamCardPlanning).not.toHaveBeenCalled();
  const reset = [...mount!.querySelectorAll('button')].find((item) => item.textContent?.includes('Entwurf auf aktuellen Stand'))!;
  await act(async () => { reset.click(); });
  expect(input('Vorgeschlagener nächster Schritt').value).toBe('New host plan');
});

it('loads the initial review even when the owner window is backgrounded', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  try {
    const api = setup();
    await act(async () => { root!.render(<TeamCardPlanningRequests workspaceId={workspaceId}
      projectId={projectId} card={card} canPropose={false} canDecide offline={false}
      onReload={async () => undefined} />); });
    expect(api.teamCardPlanningRequests).toHaveBeenCalledTimes(1);
  } finally {
    if (descriptor) Object.defineProperty(document, 'hidden', descriptor);
    else Reflect.deleteProperty(document, 'hidden');
  }
});

it('focuses the exact linked pending request once per navigation, including a repeat click', async () => {
  const previous = Element.prototype.scrollIntoView;
  const scroll = vi.fn(); Element.prototype.scrollIntoView = scroll;
  try {
    setup([pendingRequest]);
    const render = (focusToken: number) => root!.render(<TeamCardPlanningRequests
      workspaceId={workspaceId} projectId={projectId} card={card} canPropose={false} canDecide
      offline={false} onReload={async () => undefined} focusRequestId={pendingRequest.id}
      focusToken={focusToken} />);
    await act(async () => { render(1); });
    expect(mount?.querySelector(`[id="team-planning-request-${pendingRequest.id}"]`)).not.toBeNull();
    expect(scroll).toHaveBeenCalledTimes(1);
    await act(async () => { render(1); });
    expect(scroll).toHaveBeenCalledTimes(1);
    await act(async () => { render(2); });
    expect(scroll).toHaveBeenCalledTimes(2);
  } finally { Element.prototype.scrollIntoView = previous; }
});

it('explains when a linked request is no longer among the current pending card reviews', async () => {
  const api = setup([]);
  await act(async () => { root!.render(<TeamCardPlanningRequests workspaceId={workspaceId}
    projectId={projectId} card={card} canPropose={false} canDecide offline={false}
    onReload={async () => undefined} focusRequestId={pendingRequest.id} />); });
  expect(mount?.textContent).toContain('nicht mehr offen oder liegt außerhalb der geladenen 100');
  expect(api.decideTeamCardPlanning).not.toHaveBeenCalled();
});

it.each([
  ['Übernehmen', 'Vorschlag übernommen.'],
  ['Ablehnen', 'Vorschlag mit Begründung abgelehnt.'],
])('shows only the confirmed decision for the current link after clicking %s', async (action, result) => {
  const api = setup([pendingRequest]);
  const render = (focusRequestId: string, focusToken: number) => root!.render(<TeamCardPlanningRequests
    workspaceId={workspaceId} projectId={projectId} card={card} canPropose={false} canDecide
    offline={false} onReload={async () => undefined} focusRequestId={focusRequestId} focusToken={focusToken} />);
  await act(async () => render(pendingRequest.id, 1));
  expect(mount!.querySelector('.team-planning-change')?.textContent).toContain(pendingRequest.rationale);
  expect(mount!.querySelector('.team-planning-request-actions')?.textContent).toContain('lässt die Karte unverändert');
  const reject = [...mount!.querySelectorAll('button')].find(item => item.textContent === 'Ablehnen')!;
  expect(reject.disabled).toBe(true);
  if (action === 'Ablehnen') {
    await act(async () => change(input('Entscheidungsgrund für Alex'), 'No longer needed.'));
    expect(reject.disabled).toBe(false);
  }
  api.teamCardPlanningRequests.mockResolvedValue([]);
  await act(async () => { [...mount!.querySelectorAll('button')].find((item) => item.textContent === action)!.click(); });
  expect(mount?.textContent).toContain(result);
  expect(mount?.textContent).not.toContain('Der verknüpfte Antrag ist nicht mehr offen');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(mount?.textContent).not.toContain('Der verknüpfte Antrag ist nicht mehr offen');
  await act(async () => render('different-request', 1));
  expect(mount?.textContent).toContain('Der verknüpfte Antrag ist nicht mehr offen');
  expect(mount?.textContent).not.toContain(result);
  await act(async () => render(pendingRequest.id, 2));
  expect(mount?.textContent).toContain('Der verknüpfte Antrag ist nicht mehr offen');
  expect(mount?.textContent).not.toContain(result);
});

it('retains the warning when the host did not confirm the linked decision and the proposal disappears', async () => {
  const api = setup([pendingRequest]);
  api.decideTeamCardPlanning.mockRejectedValueOnce(new Error('Host declined the decision.'));
  await act(async () => root!.render(<TeamCardPlanningRequests workspaceId={workspaceId} projectId={projectId}
    card={card} canPropose={false} canDecide offline={false} onReload={async () => undefined}
    focusRequestId={pendingRequest.id} />));
  await act(async () => { [...mount!.querySelectorAll('button')].find((item) => item.textContent === 'Übernehmen')!.click(); });
  expect(mount?.textContent).toContain('Host declined the decision.');
  api.teamCardPlanningRequests.mockResolvedValue([]);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(mount?.textContent).toContain('Der verknüpfte Antrag ist nicht mehr offen');
  expect(mount?.textContent).not.toContain('Vorschlag übernommen.');
});

it('keeps the missing-target warning when a different proposal was decided', async () => {
  const api = setup([pendingRequest]);
  await act(async () => root!.render(<TeamCardPlanningRequests workspaceId={workspaceId} projectId={projectId}
    card={card} canPropose={false} canDecide offline={false} onReload={async () => undefined}
    focusRequestId="unavailable" />));
  api.teamCardPlanningRequests.mockResolvedValue([]);
  await act(async () => { [...mount!.querySelectorAll('button')].find((item) => item.textContent === 'Übernehmen')!.click(); });
  expect(api.decideTeamCardPlanning).toHaveBeenCalledOnce();
  expect(mount?.textContent).toContain('Der verknüpfte Antrag ist nicht mehr offen');
});

it('submits a member proposal without directly editing the canonical card', async () => {
  const api = setup();
  await act(async () => { root!.render(<TeamCardPlanningRequests workspaceId={workspaceId}
    projectId={projectId} card={card} canPropose canDecide={false} offline={false}
    onReload={async () => undefined} />); });
  const rationale = mount!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Begründung des Planungsvorschlags"]')!;
  await act(async () => { change(input('Vorgeschlagener nächster Schritt'), 'Confirm roles');
    change(input('Vorgeschlagener Termin'), '2026-12-10');
    change(rationale, 'The team needs a named next action.'); });
  await act(async () => { (mount!.querySelector('button[type="submit"]') as HTMLButtonElement).click(); });
  expect(api.proposeTeamCardPlanning).toHaveBeenCalledWith(expect.objectContaining({ cardId: card.id,
    nextStep: 'Confirm roles', plannedDueDate: '2026-12-10', baseRevision: 1,
    rationale: 'The team needs a named next action.' }));
  expect(mount?.textContent).toContain('bestätigte Karte bleibt unverändert');
});

it.each([
  ['board card', false],
  ['planning table', true],
] as const)('omits an unchanged date for a %s proposal on an older coordinator', async (_path, focusProposal) => {
  const api = setup();
  api.proposeTeamCardPlanning.mockImplementation(async (proposal) => {
    if (Object.hasOwn(proposal, 'plannedDueDate')) throw new Error('Coordinator has no date capability');
    return { request: undefined, repeated: false };
  });
  await act(async () => { root!.render(<TeamCardPlanningRequests workspaceId={workspaceId}
    projectId={projectId} card={card} canPropose canDecide={false} offline={false}
    focusProposal={focusProposal} onReload={async () => undefined} />); });
  const rationale = mount!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Begründung des Planungsvorschlags"]')!;
  await act(async () => {
    change(input('Vorgeschlagener nächster Schritt'), 'Confirm roles');
    change(rationale, 'Only the next action changes.');
  });
  await act(async () => { (mount!.querySelector('button[type="submit"]') as HTMLButtonElement).click(); });
  expect(api.proposeTeamCardPlanning).toHaveBeenCalledTimes(1);
  const proposal = api.proposeTeamCardPlanning.mock.calls[0]![0];
  expect(Object.hasOwn(proposal, 'plannedDueDate')).toBe(false);
  expect(proposal.nextStep).toBe('Confirm roles');
  expect(mount?.textContent).toContain('Vorschlag eingereicht');
});

it('keeps an explicit date removal in the proposal so an older coordinator rejects before writing', async () => {
  const api = setup();
  api.proposeTeamCardPlanning.mockRejectedValue(new Error('No proposal was sent.'));
  await act(async () => { root!.render(<TeamCardPlanningRequests workspaceId={workspaceId}
    projectId={projectId} card={card} canPropose canDecide={false} offline={false}
    onReload={async () => undefined} />); });
  const rationale = mount!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Begründung des Planungsvorschlags"]')!;
  await act(async () => {
    change(input('Vorgeschlagener Termin'), '');
    change(rationale, 'Remove the outdated date.');
  });
  await act(async () => { (mount!.querySelector('button[type="submit"]') as HTMLButtonElement).click(); });
  expect(api.proposeTeamCardPlanning).toHaveBeenCalledWith(expect.objectContaining({ plannedDueDate: null }));
  expect(mount?.textContent).toContain('No proposal was sent.');
  expect(mount?.textContent).not.toContain('Vorschlag eingereicht');
});

it('requires a readable exact source before an admin accepts a sourced proposal', async () => {
  const sourceMessageId = 'c999e57c-8e80-4719-9cf1-4897a46d6b1f';
  const request: TeamCardPlanningRequest = { id: '2b653f1a-a940-4e8d-a5ef-90bc4662b945',
    projectId, cardId: card.id, authorId: '4a91d4e5-2c7e-4eeb-aefd-c3e523e32155', authorName: 'Alex',
    planningArea: 'Review', nextStep: 'Check the source', plannedDueDate: null,
    updatesPlannedDueDate: false, rationale: 'From chat', baseRevision: 1,
    sourceMessageId, sourceManagerReplyId: null, status: 'pending', createdAt: '2026-12-05T05:00:00.000Z',
    decidedAt: null, decidedBy: null, decisionReason: null, committedRevision: null };
  const source: TeamCardPlanningSource = { requestId: request.id, sourceMessageId,
    sourceManagerReplyId: null, available: true, managerReply: null,
    message: { id: sourceMessageId, authorName: 'Alex', body: 'Please review this exact plan.',
      createdAt: '2026-12-05T04:59:00.000Z', topicCardId: card.id } };
  const api = setup([request], source);
  await act(async () => { root!.render(<TeamCardPlanningRequests workspaceId={workspaceId}
    projectId={projectId} card={card} canPropose={false} canDecide offline={false}
    onReload={async () => undefined} />); });
  const accept = [...mount!.querySelectorAll('button')].find((item) => item.textContent === 'Übernehmen') as HTMLButtonElement;
  expect(accept.disabled).toBe(true);
  const inspect = [...mount!.querySelectorAll('button')].find((item) => item.textContent === 'Quelle prüfen')!;
  await act(async () => { inspect.click(); });
  expect(mount?.textContent).toContain('Please review this exact plan.');
  expect(accept.disabled).toBe(false);
  await act(async () => { accept.click(); });
  expect(api.teamCardPlanningSource).toHaveBeenCalledTimes(2);
  expect(api.decideTeamCardPlanning).toHaveBeenCalledWith(expect.objectContaining({
    requestId: request.id, decision: 'accept', expectedRevision: 1 }));
});

it('reports a removed source and leaves the sourced proposal rejectable', async () => {
  const sourceMessageId = 'c999e57c-8e80-4719-9cf1-4897a46d6b1f';
  const request: TeamCardPlanningRequest = { id: '2b653f1a-a940-4e8d-a5ef-90bc4662b945',
    projectId, cardId: card.id, authorId: '4a91d4e5-2c7e-4eeb-aefd-c3e523e32155', authorName: 'Alex',
    planningArea: 'Review', nextStep: 'Check the source', plannedDueDate: null,
    updatesPlannedDueDate: false, rationale: 'From chat', baseRevision: 1,
    sourceMessageId, sourceManagerReplyId: null, status: 'pending', createdAt: '2026-12-05T05:00:00.000Z',
    decidedAt: null, decidedBy: null, decisionReason: null, committedRevision: null };
  const api = setup([request], { requestId: request.id, sourceMessageId, sourceManagerReplyId: null,
    available: false, message: null, managerReply: null });
  await act(async () => { root!.render(<TeamCardPlanningRequests workspaceId={workspaceId}
    projectId={projectId} card={card} canPropose={false} canDecide offline={false}
    onReload={async () => undefined} />); });
  await act(async () => { [...mount!.querySelectorAll('button')].find((item) => item.textContent === 'Quelle prüfen')!.click(); });
  expect(mount?.textContent).toContain('nicht mehr verfügbar');
  expect((([...mount!.querySelectorAll('button')].find((item) => item.textContent === 'Übernehmen')) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { change(input('Entscheidungsgrund für Alex'), 'Source is gone.'); });
  await act(async () => { [...mount!.querySelectorAll('button')].find((item) => item.textContent === 'Ablehnen')!.click(); });
  expect(api.decideTeamCardPlanning).toHaveBeenCalledWith(expect.objectContaining({ decision: 'reject',
    reason: 'Source is gone.' }));
});

it('holds admin decisions until the coordinator confirms requests after reconnect', async () => {
  const api = setup([pendingRequest]);
  const render = (offline: boolean) => root!.render(<TeamCardPlanningRequests workspaceId={workspaceId}
    projectId={projectId} card={card} canPropose={false} canDecide offline={offline}
    onReload={async () => undefined} />);
  await act(async () => { render(false); });
  const accept = () => [...mount!.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === 'Übernehmen')!;
  expect(accept().disabled).toBe(false);
  await act(async () => { render(true); });
  expect(mount?.textContent).toContain('1 offen · letzter bestätigter Stand');
  expect(accept().disabled).toBe(true);
  let finish!: (value: TeamCardPlanningRequest[]) => void;
  api.teamCardPlanningRequests.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await act(async () => { render(false); });
  expect(mount?.textContent).toContain('Host-Stand wird geprüft');
  expect(accept().disabled).toBe(true);
  await act(async () => { accept().click(); });
  expect(api.decideTeamCardPlanning).not.toHaveBeenCalled();
  await act(async () => { finish([]); });
  expect(mount?.textContent).toContain('0 offen');
  expect(accept()).toBeUndefined();
});

it('refreshes a backgrounded admin request list as soon as the window is visible', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
  const api = setup();
  try {
    await act(async () => { root!.render(<TeamCardPlanningRequests workspaceId={workspaceId}
      projectId={projectId} card={card} canPropose={false} canDecide offline={false}
      onReload={async () => undefined} />); });
    expect(api.teamCardPlanningRequests).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(mount?.textContent).toContain('0 offen · letzter bestätigter Stand');
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(api.teamCardPlanningRequests).toHaveBeenCalledTimes(2);
    expect(mount?.textContent).toContain('0 offen');
  } finally {
    if (descriptor) Object.defineProperty(document, 'hidden', descriptor);
    else Reflect.deleteProperty(document, 'hidden');
  }
});

it('ignores a read started before the latest visibility change and waits for a new host answer', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
  const api = setup([pendingRequest]);
  try {
    await act(async () => { root!.render(<TeamCardPlanningRequests workspaceId={workspaceId}
      projectId={projectId} card={card} canPropose={false} canDecide offline={false}
      onReload={async () => undefined} />); });
    const accept = () => [...mount!.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === 'Übernehmen')!;
    expect(accept().disabled).toBe(false);
    let finishOld!: (value: TeamCardPlanningRequest[]) => void;
    let finishFresh!: (value: TeamCardPlanningRequest[]) => void;
    api.teamCardPlanningRequests.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishFresh = resolve; }));
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(api.teamCardPlanningRequests).toHaveBeenCalledTimes(2);
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => { finishOld([pendingRequest]); });
    expect(api.teamCardPlanningRequests).toHaveBeenCalledTimes(3);
    expect(mount?.textContent).toContain('Host-Stand wird geprüft');
    expect(accept().disabled).toBe(true);
    await act(async () => { accept().click(); });
    expect(api.decideTeamCardPlanning).not.toHaveBeenCalled();
    await act(async () => { finishFresh([]); });
    expect(mount?.textContent).toContain('0 offen');
    expect(accept()).toBeUndefined();
  } finally {
    if (descriptor) Object.defineProperty(document, 'hidden', descriptor);
    else Reflect.deleteProperty(document, 'hidden');
  }
});
