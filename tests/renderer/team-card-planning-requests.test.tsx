// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamCardPlanningRequests } from '../../src/renderer/components/TeamCardPlanningRequests';
import type { TeamCardPlanningRequest } from '../../src/main/team-card-planning-requests';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const workspaceId = 'c0d80a08-c5b2-4c73-b523-81bc7964d8c6';
const projectId = '207ade91-4598-4ed1-b81e-d8d40bff0078';
const card = { id: '39aef13e-b110-4e27-a824-218952aa2ef0', planningArea: 'Access',
  nextStep: 'Check the review', revision: 1 };
let mount: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;
afterEach(async () => {
  await act(async () => { root?.unmount(); });
  mount?.remove(); mount = null; root = null;
  Reflect.deleteProperty(window, 'studio');
});

function setup(requests: TeamCardPlanningRequest[] = []) {
  const teamCardPlanningRequests = vi.fn(async () => requests);
  const proposeTeamCardPlanning = vi.fn(async () => ({ request: requests[0], repeated: false }));
  const decideTeamCardPlanning = vi.fn(async () => ({ request: requests[0], repeated: false }));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamCardPlanningRequests, proposeTeamCardPlanning, decideTeamCardPlanning,
  } });
  mount = document.createElement('div'); document.body.append(mount); root = createRoot(mount);
  return { teamCardPlanningRequests, proposeTeamCardPlanning, decideTeamCardPlanning };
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

it('submits a member proposal without directly editing the canonical card', async () => {
  const api = setup();
  await act(async () => { root!.render(<TeamCardPlanningRequests workspaceId={workspaceId}
    projectId={projectId} card={card} canPropose canDecide={false} offline={false}
    onReload={async () => undefined} />); });
  const rationale = mount!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Begründung des Planungsvorschlags"]')!;
  await act(async () => { change(input('Vorgeschlagener nächster Schritt'), 'Confirm roles');
    change(rationale, 'The team needs a named next action.'); });
  await act(async () => { (mount!.querySelector('button[type="submit"]') as HTMLButtonElement).click(); });
  expect(api.proposeTeamCardPlanning).toHaveBeenCalledWith(expect.objectContaining({ cardId: card.id,
    nextStep: 'Confirm roles', baseRevision: 1, rationale: 'The team needs a named next action.' }));
  expect(mount?.textContent).toContain('bestätigte Karte bleibt unverändert');
});
